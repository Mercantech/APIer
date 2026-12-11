"""Check both retention boundaries on disposable Docker volumes. Run with Python 3.10+."""

import json
import subprocess
import tempfile
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib import parse, request
from urllib.error import URLError


CONFIG = Path(__file__).resolve().parent
PREFIX = "apier-history-test-" + uuid.uuid4().hex[:12]
NOW = int(time.time()) - 25
DAY = 86400


def docker(*args, check=True):
    result = subprocess.run(["docker", *args], text=True, capture_output=True)
    if check and result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def http(url, payload=None):
    raw = None if payload is None else json.dumps(payload).encode()
    req = request.Request(url, data=raw, headers={"Content-Type": "application/json"})
    with request.urlopen(req, timeout=7) as res:
        return res.read().decode()


def wait_for(description, fn, seconds=100):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            if value := fn():
                return value
        except (URLError, TimeoutError, ConnectionError):
            pass
        time.sleep(1)
    raise RuntimeError("Timed out waiting for " + description)


def base_url(name, port):
    binding = docker("port", name, str(port) + "/tcp").splitlines()[0]
    return "http://" + binding


def pinned_image(service):
    for line in (CONFIG / service / "Dockerfile").read_text().splitlines():
        if line.startswith("FROM "):
            return line.split()[1]
    raise ValueError(f"No base image for {service}")


def check_prometheus(temp):
    image = pinned_image("prometheus")
    config = CONFIG / "prometheus" / "prometheus.yml"
    reference = temp / "reference.yml"
    reference.write_text(config.read_text().replace("time: 90d", "time: 120d"))
    ages = [91, 89, 0]
    fixture = temp / "series.om"
    samples = [f'apier_retention_fixture{{age="{a}"}} {a + 1} {NOW - a * DAY}' for a in ages]
    fixture.write_bytes(("\n".join(["# TYPE apier_retention_fixture gauge", *samples, "# EOF"]) + "\n").encode())
    name = PREFIX + "-prometheus"
    volume = name + "-data"
    docker("volume", "create", volume)
    try:
        # Create actual timestamped TSDB blocks. A live scraper only writes today's observations.
        docker("run", "--rm", "--entrypoint=/bin/promtool", "-v", f"{fixture}:/tmp/series.om:ro",
               "-v", volume + ":/prometheus", image, "tsdb", "create-blocks-from", "openmetrics",
               "/tmp/series.om", "/prometheus")
        for cfg in [reference, config]:
            docker("run", "--name", name, "-d", "-p", "127.0.0.1::9090", "-v", volume + ":/prometheus",
                   "-v", f"{cfg}:/etc/prometheus/prometheus.yml:ro",
                   "-v", f"{CONFIG / 'prometheus' / 'rollups.yml'}:/etc/prometheus/rollups.yml:ro", image,
                   "--config.file=/etc/prometheus/prometheus.yml", "--storage.tsdb.path=/prometheus")
            base = base_url(name, 9090)
            wait_for("Prometheus", lambda: http(base + "/-/ready"))

            def counts():
                results = {}
                for age in ages:
                    query = parse.urlencode({"query": f'apier_retention_fixture{{age="{age}"}}',
                                             "time": NOW - age * DAY + 1})
                    results[age] = len(json.loads(http(base + "/api/v1/query?" + query))["data"]["result"])
                return results

            expected = {91: int(cfg == reference), 89: 1, 0: 1}
            wait_for(f"Prometheus counts {expected}", lambda: counts() == expected)
            print(f"Prometheus {'120d control' if cfg == reference else 'project config'}: {expected}", flush=True)
            docker("rm", "-f", "-v", name)
    finally:
        docker("rm", "-f", "-v", name, check=False)
        docker("volume", "rm", volume)


def check_loki():
    image = pinned_image("loki")
    name = PREFIX + "-loki"
    volume = name + "-data"
    ages = [31, 29, 0]
    docker("volume", "create", volume)
    try:
        for reference in [True, False]:
            # Exercises query lookback. The compactor's asynchronous deletion of chunk files has its own schedule.
            # Read freshly backfilled fixtures before normal index shipping, and flush to the same disk when restarting.
            flags = ["-config.file=/etc/loki/apier.yaml", "-querier.query-ingesters-within=0",
                     "-ingester.query-store-max-look-back-period=-1ns", "-ingester.flush-on-shutdown=true"]
            if reference:
                flags += ["-validation.reject-old-samples=false", "-querier.max-query-lookback=960h",
                          "-compactor.retention-enabled=false"]
            docker("run", "--name", name, "-d", "-p", "127.0.0.1::3100", "-v", volume + ":/loki",
                   "-v", f"{CONFIG / 'loki' / 'loki.yaml'}:/etc/loki/apier.yaml:ro", image, *flags)
            base = base_url(name, 3100)
            wait_for("Loki", lambda: http(base + "/ready"))
            if reference:
                for age in ages:
                    ns = str((NOW - age * DAY) * 10**9)
                    http(base + "/loki/api/v1/push", {"streams": [{
                        "stream": {"service_name": "apier_test", "age": str(age)},
                        "values": [[ns, f"fixture-{age}"]]
                    }]})

            def counts():
                results = {}
                for age in ages:
                    at = NOW - age * DAY
                    query = parse.urlencode({"query": f'{{service_name="apier_test",age="{age}"}}',
                                             "start": str((at - 60) * 10**9), "end": str((at + 5) * 10**9)})
                    rows = json.loads(http(base + "/loki/api/v1/query_range?" + query))["data"]["result"]
                    results[age] = sum(len(row["values"]) for row in rows)
                return results

            expected = {31: int(reference), 29: 1, 0: 1}
            wait_for(f"Loki counts {expected}", lambda: counts() == expected)
            print(f"Loki {'40d control' if reference else 'project lookback'}: {expected}", flush=True)
            docker("stop", name)
            docker("rm", "-v", name)
    finally:
        docker("rm", "-f", "-v", name, check=False)
        docker("volume", "rm", volume)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory, ThreadPoolExecutor(2) as pool:
        futures = [pool.submit(check_prometheus, Path(directory)), pool.submit(check_loki)]
        for future in futures:
            future.result()
