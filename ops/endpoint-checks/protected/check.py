"""Verify the real database lookup, JWT middleware and telemetry stores in disposable Compose."""
import argparse
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class IngestPending(Exception):
    pass


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def wait_for(description, check):
    deadline = time.monotonic() + 120
    while True:
        try:
            return check()
        except IngestPending as error:
            if time.monotonic() >= deadline:
                raise AssertionError(f"{description}: {error}") from None
            time.sleep(4)


def run(base_url, token_file, results):
    origin = urllib.parse.urlsplit(base_url)
    if origin.scheme != "http" or origin.hostname != "127.0.0.1" or not origin.port or origin.path.rstrip("/") or origin.query or origin.fragment:
        raise ValueError("The test requires the disposable Compose port on http://127.0.0.1.")
    token = token_file.read_text().strip()
    require(bool(token), "Missing local test token")
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def passed(route):
        results[route]["ok"] = True
        results[route].pop("error")

    def request(route, *, data=None, suffix="", timeline_id=None, authenticated=True, demo=False, ingest=False):
        result = results[route]
        method = result["method"]
        path = route if timeline_id is None else route.replace("{id}", timeline_id)
        headers = {"Accept": "application/json"}
        if authenticated:
            headers["Authorization"] = "Bearer " + token
        if data is not None:
            headers["Content-Type"] = "application/json"
        if demo:
            headers["X-Mercantec-Demo"] = "1"
        message = urllib.request.Request(base_url.rstrip("/") + path + suffix, method=method, headers=headers,
                                         data=None if data is None else json.dumps(data).encode())
        result["error"] = "Could not reach the isolated endpoint"
        # For ingestion retries, keep the last HTTP attempt only, excluding the wait between attempts.
        status_key = "status" if authenticated else "anonymousStatus"
        time_key = "durationMs" if authenticated else "anonymousDurationMs"
        result[status_key] = None
        started = time.perf_counter_ns()
        try:
            try:
                response = client.open(message, timeout=35)
            except urllib.error.HTTPError as error:
                response = error
            with response:
                result[status_key] = response.status
                raw = response.read()
        finally:
            result[time_key] = (time.perf_counter_ns() - started) // 1_000_000
        if not authenticated:
            result["error"] = f"Access check expected 401, received {response.status}"
            require(response.status == 401, f"{method} {route}: expected 401, received {response.status}")
            result["error"] = "Authenticated check did not run"
            return
        result["error"] = "Unexpected HTTP status" if response.status != 200 else "Response contract did not pass"
        if ingest and response.status == 503:
            raise IngestPending(f"{method} {route}: store is not ready (503)")
        require(response.status == 200, f"{method} {route}: expected 200, received {response.status}")
        require(response.headers.get_content_type() == "application/json", f"{route}: expected JSON")
        return json.loads(raw)

    lookup = "/api/v1/motorregister/lookup"
    recent = "/api/v1/motorregister/recent"
    overview = "/api/v1/logging/overview"
    timelines = "/api/v1/logging/timelines"
    detail = timelines + "/{id}"

    # Assert authentication through the same HTTP handlers as the successful calls.
    for route in results:
        request(route, data={"kind": "plate", "value": "QA00001"} if route == lookup else None,
                timeline_id="0" * 32 if route == detail else None, authenticated=False)

    found = []
    for kind, value in [("plate", "qa 00-001"), ("vin", "syntheticvin00001")]:
        result = request(lookup, data={"kind": kind, "value": value}, demo=True)
        require((result["make"], result["model"]) == ("Testfabrik", "Testmodel"), f"{kind}: wrong vehicle")
        require(result["technicalData"]["fields"][0]["value"] == "2026", f"{kind}: wrong technical fields")
        found.append(result)
    require(found[0] == found[1], "Plate and VIN should resolve to exactly the same synthetic record")
    passed(lookup)
    items = request(recent)
    require([entry["kind"] for entry in items[:2]] == ["vin", "plate"], "The two demo lookups are missing")
    require(all(entry["make"] == "Testfabrik" and entry["model"] == "Testmodel" for entry in items[:2]),
            "Recent activity references the wrong record")
    passed(recent)
    print("PASS  plate and VIN lookup, technical payload and recent activity", flush=True)

    def verify_overview():
        payload = request(overview, suffix="?days=1", ingest=True)
        require(payload["stepSeconds"] == 3600 and payload["points"], "Missing hourly series")
        if not any(r["route"] == lookup and r["method"] == "POST"
                   and any(s["status"] == 200 and s["calls"] >= 2 for s in r["statuses"])
                   for r in payload["routes"]):
            raise IngestPending("Prometheus has not recorded both successful POST lookups")

    def get_completed_trace():
        result = request(timelines, suffix="?example=vehicle&limit=5", ingest=True)
        for trace in result["items"]:
            if trace["route"] == lookup and trace["method"] == "POST" and trace["status"] == 200:
                require(re.fullmatch(r"[a-f0-9]{32}", trace["id"]), "Invalid timeline ID")
                return trace["id"]
        raise IngestPending("Loki has not indexed a successful lookup")

    def verify_detail():
        payload = request(detail, timeline_id=trace_id, ingest=True)
        require(payload["id"] == trace_id, "Timeline ID does not match the list")
        names = [event["name"] for event in payload["events"]]
        if len(names) < 5:
            raise IngestPending("The timeline is still being indexed")
        require(names == ["http.start", "vehicle.validate", "vehicle.query", "vehicle.result", "http.finish"],
                "Unexpected vehicle lookup event sequence")
        require(payload["events"][3]["fields"]["outcome"] == "found"
                and payload["events"][-1]["fields"]["status"] == 200, "Incorrect lookup outcome")
        encoded = json.dumps(payload).upper()
        require("QA00001" not in encoded and "SYNTHETICVIN00001" not in encoded, "Log contained an identifier")

    trace_id = wait_for("List of timelines", get_completed_trace)
    passed(timelines)
    wait_for("Timeline detail", verify_detail)
    passed(detail)
    wait_for("Logging overview", verify_overview)
    passed(overview)
    require(all(row["ok"] for row in results.values()), "Some declared protected operations were not checked")
    print(f"PASS  logging overview, timeline list and events; {len(results)} protected operations", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--token-file", required=True, type=Path)
    parser.add_argument("--report", type=Path, help="Write one JSON result per protected operation")
    arguments = parser.parse_args()
    operations = json.loads(Path(__file__).with_name("operations.json").read_text(encoding="utf-8"))
    results = {op["route"]: {**op, "expected": 200, "status": None, "anonymousExpected": 401, "anonymousStatus": None,
                             "ok": False, "error": "Check did not run"}
               for op in operations}
    try:
        run(arguments.base_url, arguments.token_file, results)
    finally:
        if arguments.report:
            arguments.report.parent.mkdir(parents=True, exist_ok=True)
            arguments.report.write_text(json.dumps(list(results.values()), indent=2), encoding="utf-8")
