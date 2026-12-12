"""Build the download with --pack. Run with no arguments to verify it and test the sample."""
import argparse
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[2]
SAMPLE = ROOT / "web/public/teori/http/dotnet"
ARCHIVE = SAMPLE / "BogApi.zip"
FILES = ["BogApi.csproj", "Program.cs", "Klient.cs", "Dockerfile", "README.txt"]


def source(name):
    file = SAMPLE / (name if name == "README.txt" else name + ".txt")
    return file.read_text(encoding="utf-8").encode("utf-8")


def pack():
    with ZipFile(ARCHIVE, "w") as archive:
        for name in FILES:
            archive.writestr(ZipInfo(name), source(name), compress_type=ZIP_DEFLATED)


def check_sample(work):
    with ZipFile(ARCHIVE) as archive:
        assert archive.namelist() == FILES
        for name in FILES:
            assert archive.read(name) == source(name), f"Rebuild {ARCHIVE.name} with --pack"
            archive.extract(name, work)

    subprocess.run(["dotnet", "build", "-warnaserror"], check=True, cwd=work, timeout=120)
    app = ["dotnet", "bin/Debug/net10.0/BogApi.dll"]
    env = {**os.environ, "ASPNETCORE_URLS": "http://127.0.0.1:0", "ASPNETCORE_ENVIRONMENT": "Production"}
    log = work / "server.log"
    with log.open("wb") as stream:
        server = subprocess.Popen(app, cwd=work, env=env, stdout=stream, stderr=subprocess.STDOUT)
        try:
            for _ in range(150):
                match = re.search(r"Now listening on: http://127\.0\.0\.1:(\d+)", log.read_text(encoding="utf-8"))
                if match:
                    break
                time.sleep(0.1)
            else:
                raise RuntimeError("The teaching server did not start")

            port = int(match[1])
            env["BOG_API_URL"] = f"http://127.0.0.1:{port}/"
            client = subprocess.check_output([*app, "klient"], env=env, cwd=work, timeout=35)
            codes = re.findall(rb"^(?:GET|POST|DELETE) /api/[^\r\n]+? (\d{3})\b", client, re.MULTILINE)
            assert codes == [b"200", b"404", b"400", b"201", b"200", b"204"], client
            assert b"Location: /api/boeger/2" in client
            assert b"Den lille prins" in client and b"Hobbitten" in client

            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            for path, code in [("/api/boeger/2", 404), ("/demo/fejl", 500)]:
                connection.request("GET", path, headers={"Accept": "application/problem+json"})
                reply = connection.getresponse()
                assert reply.status == code and reply.headers.get_content_type() == "application/problem+json"
                body = reply.read()
                assert json.loads(body)["status"] == code and b"Simuleret driftsfejl" not in body
            connection.close()
            print("BogApi.zip OK: six client requests, deleted record and 500 ProblemDetails")
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack", action="store_true")
    if parser.parse_args().pack:
        pack()
    artifacts = ROOT / "artifacts"
    artifacts.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=artifacts) as folder:
        check_sample(Path(folder))
