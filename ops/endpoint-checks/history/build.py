"""Build the public endpoint history from main's GitHub Actions reports."""
from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
from zipfile import BadZipFile, ZipFile

REPO = "Mercantech/APIer"
WORKFLOW = "endpoint-tests.yml"
SUITES = {
    # GitHub job name, artifact name, test manifests
    "live": ("Produktionsopslag", "produktion", ["public.json", "access.json"]),
    "integration": ("Isolerede API-flows", "integration", ["integration/operations.json", "protected/operations.json"]),
}
RESULTS = {"success", "failure", "skipped", "cancelled", "missing"}
CHECKS = Path(__file__).resolve().parents[1]
OUTPUT = CHECKS.parents[1] / "artifacts/status/history.json"
MAX_RUNS_TO_FETCH = 20  # Backfill a cold cache over multiple hourly runs.


def gh(path):
    return subprocess.check_output(["gh", "api", f"repos/{REPO}/actions/{path}"], timeout=45)


def routes():
    allowed = {}
    for source, (_, _, manifests) in SUITES.items():
        keys = set()
        for filename in manifests:
            for op in json.loads((CHECKS / filename).read_text(encoding="utf-8")):
                keys.add(f"{op['method'].upper()} {op['route'].rstrip('/') or '/'}")
        allowed[source] = sorted(keys)
    return allowed


def valid(row, allowed):
    # This applies to both downloaded and cached data. Never forward a free-form
    # value (e.g. captured URL, error, stack trace or response body) to Pages.
    if not isinstance(row, list) or len(row) != 6:
        return False
    key, source, expected, actual, passed, ms = row
    return (isinstance(source, str) and key in allowed.get(source, ())
            and all(n is None or (type(n) is int and 100 <= n <= 599) for n in (expected, actual))
            and type(passed) is bool
            and (ms is None or (type(ms) in (float, int) and 0 <= ms < 3_600_000)))


def normalized(source, report, allowed):
    for entry in report:
        if source == "live":
            row = [entry.get("name"), source, entry.get("expectedStatus"), entry.get("actualStatus"),
                   entry.get("passed"), entry.get("durationMs")]
        else:
            key = f"{entry.get('method')} {entry.get('route')}"
            row = [key, source, entry.get("expected"), entry.get("status"), entry.get("ok"), entry.get("durationMs")]
            # The protected POST has no anonymous equivalent in the live checks.
            status = entry.get("anonymousStatus")
            if key not in allowed["live"] and (status is not None or entry.get("anonymousDurationMs") is not None):
                anonymous = [key, source, 401, status, status == 401, entry.get("anonymousDurationMs")]
                if valid(anonymous, allowed):
                    yield anonymous
        if valid(row, allowed):
            yield row


def checks_from_zip(source, artifact, allowed):
    # Read only one small JSON file in memory. Never unpack the zip into the site.
    if artifact["size_in_bytes"] > 4_000_000:
        return []
    with ZipFile(BytesIO(gh(f"artifacts/{artifact['id']}/zip"))) as archive:
        member = archive.getinfo(f"{source}.json")
        if member.file_size > 1_000_000:
            return []
        return list(normalized(source, json.loads(archive.read(member)), allowed))


def download(run, allowed):
    path = f"runs/{run['id']}"
    jobs = json.loads(gh(f"{path}/attempts/{run['attempt']}/jobs"))["jobs"]
    conclusions = {job["name"]: job["conclusion"] for job in jobs}
    artifacts = json.loads(gh(f"{path}/artifacts"))["artifacts"]
    # A rerun may still carry older artifacts with the same name.
    files = {a["name"]: a for a in sorted(artifacts, key=lambda a: a["created_at"])
             if not a["expired"] and a["created_at"] >= run["at"]}
    for source, (name, filename, _) in SUITES.items():
        result = conclusions.get(name)
        run[source] = result if result in RESULTS else "failure" if result else "missing"
        if run[source] in ("skipped", "missing"):
            continue
        rows = []
        if filename in files:
            try:
                rows = checks_from_zip(source, files[filename], allowed)
            except (BadZipFile, KeyError, ValueError, TypeError, AttributeError):
                print(f"Invalid {source} report for run {run['id']}")
        if not rows and result == "success":
            run[source] = "missing"
        run["checks"].extend(rows)


def recent_runs(cutoff, current):
    # Ignore PRs and forks even when their branch is named main.
    for page in range(1, 11):
        query = f"branch=main&created=%3E%3D{cutoff[:10]}&per_page=100&page={page}"
        records = json.loads(gh(f"workflows/{WORKFLOW}/runs?{query}"))["workflow_runs"]
        for item in records:
            if (item["event"] not in ("push", "schedule", "workflow_dispatch")
                    or item["head_branch"] != "main" or (item["head_repository"] or {}).get("full_name") != REPO
                    or (item["run_started_at"] or "") < cutoff
                    or (item["status"] != "completed" and item["id"] != current)):
                continue
            yield {"id": item["id"], "number": item["run_number"], "attempt": item["run_attempt"],
                   "at": item["run_started_at"], "event": item["event"], "sha": item["head_sha"], "checks": []}
        if len(records) < 100:
            break


def build(now, current, previous):
    allowed = routes()
    cache = {(r["id"], r["attempt"]): r for r in previous.get("runs", [])} if previous.get("version") == 1 else {}
    cutoff = (now - timedelta(days=14)).strftime("%Y-%m-%dT%H:%M:%SZ")
    runs = []
    remaining = MAX_RUNS_TO_FETCH
    for run in sorted(recent_runs(cutoff, current), key=lambda r: r["at"], reverse=True):
        saved = cache.get((run["id"], run["attempt"]))
        # A new artifact may not yet be visible on its first listing.
        if saved and saved == previous["runs"][0] and any(saved.get(s) == "missing" for s in SUITES):
            saved = None
        if saved and all(saved.get(source) in RESULTS for source in SUITES):
            for source in SUITES:
                run[source] = saved[source]
            run["checks"] = [c for c in saved["checks"] if valid(c, allowed)]
        elif remaining:
            download(run, allowed)
            remaining -= 1
        else:
            continue
        runs.append(run)
    if current and not any(r["id"] == current for r in runs):
        raise RuntimeError("The current main run isn't visible in GitHub Actions")
    return {"version": 1, "generatedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "routes": allowed, "runs": runs}


if __name__ == "__main__":
    previous = json.loads(OUTPUT.read_text(encoding="utf-8")) if OUTPUT.exists() else {}
    history = build(datetime.now(timezone.utc), int(os.getenv("GITHUB_RUN_ID", "0")), previous)
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(history, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    print(f"Endpoint history: {len(history['runs'])} runs, {OUTPUT.stat().st_size} bytes")
