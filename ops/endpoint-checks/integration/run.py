"""Build the current checkout and run isolated API lifecycles in a fresh Docker project."""
import http.client
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time

from fixtures import write_sources
from scenarios import Checks, exercise

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
PROTECTED = HERE.parent / "protected"
ARTIFACTS = REPO / "artifacts" / "endpoint-checks"


def report(results):
    (ARTIFACTS / "integration.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if not summary:
        return
    failed = [entry for entry in results if not entry["ok"]]
    with Path(summary).open("a", encoding="utf-8") as file:
        print(f"## Isolerede API-flows\n\n{len(results) - len(failed)} af {len(results)} kontroller bestod.\n", file=file)
        if failed:
            print("| Kald | Forventet | Modtaget | Fejl |\n|---|---:|---:|---|", file=file)
            for entry in failed:
                operation = (entry.get("method", "") + " " + entry.get("route", entry.get("scenario", ""))).strip()
                print(f"|`{operation}`|{entry.get('expected', '–')}|{entry.get('status', '–')}|{entry['error']}|", file=file)


def ready(port, path, *, timeout=120):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            if response.status == 200:
                return json.loads(response.read())
        except (OSError, http.client.HTTPException):
            pass
        finally:
            connection.close()
        time.sleep(2)
    raise RuntimeError(f"Local service did not become ready: {path}")


def run():
    project = "api-checks-" + secrets.token_hex(5)
    results = []
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    (ARTIFACTS / "swagger.json").unlink(missing_ok=True)
    with tempfile.TemporaryDirectory(prefix=project) as temp:
        tmp = Path(temp)
        seed_key = secrets.token_hex(24)
        env = {**os.environ, "CHECKS_TMP": tmp.as_posix(), "PGPASSWORD": secrets.token_hex(24),
               "CHECKS_JWT_KEY": secrets.token_hex(40), "CHECKS_SEED_KEY": seed_key}
        command = ["docker", "compose", "--project-name", project, "-f", str(HERE / "compose.yml"),
                   "-f", str(PROTECTED / "compose.yml")]

        def compose(*args, **kwargs):
            return subprocess.run(command + list(args), env=env, cwd=REPO, check=True, text=True, **kwargs)

        def sql(statement):
            result = compose("exec", "-T", "postgres", "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
                             "--single-transaction", "-U", "checks", "-d", "checks", "-f", "-",
                             input=statement, capture_output=True)
            return result.stdout.strip()

        try:
            write_sources(tmp / "sources")
            subprocess.run(["node", str(PROTECTED / "identity.cjs"), temp], check=True)
            compose("up", "--detach", "--build")
            socket = compose("port", "proxy", "80", capture_output=True).stdout.strip()
            host, _, value = socket.rpartition(":")
            if host != "127.0.0.1":
                raise RuntimeError("The test proxy must be bound to loopback")
            port = int(value)
            spec = ready(port, "/swagger/v1/swagger.json")
            (ARTIFACTS / "swagger.json").write_text(json.dumps(spec, indent=2), encoding="utf-8")
            ready(port, "/go/health")
            checks = Checks(f"http://127.0.0.1:{port}")
            results = checks.results
            checks.op("GET /", expected=302, location="/swagger")
            exercise(checks, sql, seed_key, (tmp / "mercantec.token").read_text(), secrets.token_urlsafe(24))

            expected = json.loads((HERE / "operations.json").read_text(encoding="utf-8"))
            seen = {(r.get("method"), r.get("route")) for r in results}
            for entry in expected:
                if (entry["method"], entry["route"]) not in seen:
                    results.append({**entry, "ok": False, "error": "Testens forudsætning fejlede"})
            available = {(r["method"], r["route"]) for r in expected}
            if any(r.get("route") and (r["method"], r["route"]) not in available for r in results):
                raise RuntimeError("Test operation is missing from integration/operations.json")
            protected_report = tmp / "protected.json"
            try:
                sql("\n".join(f.read_text(encoding="utf-8") for f in
                              (REPO / "Dmr/schema.sql", PROTECTED / "fixture.sql", REPO / "Dmr/lookup.sql")))
                subprocess.run([sys.executable, str(PROTECTED / "check.py"), "--base-url", f"http://127.0.0.1:{port}",
                                "--token-file", str(tmp / "mercantec.token"), "--report", str(protected_report)], check=True)
            except subprocess.CalledProcessError:
                results.append({"scenario": "protected-flows", "ok": False, "error": "Beskyttet testforløb fejlede"})
            else:
                if not protected_report.is_file():
                    raise RuntimeError("Missing protected test report")
            if protected_report.exists():
                results.extend(json.loads(protected_report.read_text(encoding="utf-8")))
        except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
            print(f"Setup or test failed: {error}", file=sys.stderr)
            results.append({"scenario": "integration", "ok":False, "error":type(error).__name__})
        finally:
            try:
                compose("down", "--volumes", "--remove-orphans", "--rmi", "local")
            finally:
                report(results)
    failed = [r for r in results if not r["ok"]]
    for entry in failed:
        print("FAIL", entry.get("method", ""), entry.get("route", entry.get("scenario")), entry.get("error", ""))
    print(f"{len(results)-len(failed)}/{len(results)} isolated checks passed.")
    return int(bool(failed))


if __name__ == "__main__":
    sys.exit(run())
