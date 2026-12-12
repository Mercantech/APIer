from datetime import datetime, timezone
from io import BytesIO
import json
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import build

NOW = datetime(2026, 12, 12, 14, tzinfo=timezone.utc)
RUN = {"id": 42, "run_number": 3, "run_attempt": 1, "event": "push", "status": "completed",
       "head_branch": "main", "head_sha": "a" * 40, "head_repository": {"full_name": "Mercantech/APIer"},
       "run_started_at": "2026-12-12T13:40:09Z"}
LIVE = {"name": "GET /api/Countries", "expectedStatus": 200, "actualStatus": 200,
        "durationMs": 12, "passed": True, "message": "private"}
CHECK = ["GET /api/Countries", "live", 200, 200, True, 12]


def response(**fields):
    return json.dumps(fields).encode()


class HistoryTests(unittest.TestCase):
    def test_only_template_and_typed_data_survive(self):
        report = [LIVE, {**LIVE, "name": "GET /api/Countries/name/private"},
                  {**LIVE, "durationMs": "private"}, {**LIVE, "actualStatus": "private"},
                  {**LIVE, "passed": "private"}, {"name": "Rutedækning"}, {"name": "GET /swagger"}]
        self.assertEqual(list(build.normalized("live", report, build.routes())), [CHECK])

    def test_repeated_checks_and_legacy_missing_duration(self):
        row = {"method": "POST", "route": "/api/v1/motorregister/lookup", "expected": 200,
               "status": 200, "anonymousStatus": 401, "anonymousDurationMs": 0, "ok": True}
        failed = {"method": "POST", "route": row["route"], "expected": 200, "status": None,
                  "durationMs": 16, "ok": False, "error": "private"}
        checks = list(build.normalized("integration", [row, failed], build.routes()))
        self.assertEqual([c[2:] for c in checks], [[401, 401, True, 0], [200, 200, True, None], [200, None, False, 16]])

    @patch("build.gh")
    def test_ongoing_run_and_skipped_integration(self, gh):
        data = BytesIO()
        with ZipFile(data, "w") as archive:
            archive.writestr("live.json", json.dumps([LIVE]))
            archive.writestr("swagger.json", "private")
        gh.side_effect = [
            response(workflow_runs=[{**RUN, "status": "in_progress"}]),
            response(jobs=[{"name": "Produktionsopslag", "conclusion": "success"},
                           {"name": "Isolerede API-flows", "conclusion": "skipped"}]),
            response(artifacts=[{"name": "produktion", "id": 9, "expired": False,
                                 "created_at": RUN["run_started_at"], "size_in_bytes": len(data.getvalue())}]),
            data.getvalue(),
        ]
        history = build.build(NOW, 42, {})
        run, = history["runs"]
        self.assertEqual((run["live"], run["integration"], run["checks"]), ("success", "skipped", [CHECK]))
        self.assertIn("GET /", history["routes"]["live"])
        self.assertNotIn("private", json.dumps(history))
        gh.assert_called_with("artifacts/9/zip")

    @patch("build.gh")
    def test_exclude_pr_fork_wrong_branch_old_and_incomplete(self, gh):
        gh.return_value = response(workflow_runs=[
            {**RUN, "event": "pull_request"}, {**RUN, "head_repository": {"full_name": "fork/APIer"}},
            {**RUN, "head_branch": "dev"}, {**RUN, "run_started_at": "2026-11-28T13:59:59Z"},
            {**RUN, "status": "queued", "run_started_at": None}, {**RUN, "status": "in_progress"},
        ])
        self.assertEqual(build.build(NOW, 0, {})["runs"], [])
        with self.assertRaises(RuntimeError):
            build.build(NOW, 999, {})

    @patch("build.gh")
    def test_cached_data_is_filtered_and_new_attempt_replaces_failed_attempt(self, gh):
        cache = {"version": 1, "runs": [{"id": 42, "attempt": 1, "live": "failure", "integration": "skipped",
                 "checks": [CHECK, ["private", *CHECK[1:]]], "error": "private"}]}
        gh.return_value = response(workflow_runs=[RUN])
        cached = build.build(NOW, 0, cache)
        self.assertEqual(gh.call_count, 1)
        self.assertEqual(cached["runs"][0]["checks"], [CHECK])
        self.assertNotIn("private", json.dumps(cached))
        gh.side_effect = [
            response(workflow_runs=[{**RUN, "run_attempt": 2}]),
            response(jobs=[{"name": "Produktionsopslag", "conclusion": "success"},
                           {"name": "Isolerede API-flows", "conclusion": "failure"}]),
            response(artifacts=[{"name": "produktion", "expired": False, "created_at": "2026-12-12T10:00:00Z"}]),
        ]
        run, = build.build(NOW, 42, cache)["runs"]
        self.assertEqual((run["attempt"], run["live"], run["integration"], run["checks"]), (2, "missing", "failure", []))

    @patch("build.MAX_RUNS_TO_FETCH", 1)
    @patch("build.gh")
    def test_bounded_backfill_and_retry_when_first_listing_missed_artifact(self, gh):
        cache = {"version": 1, "runs": [{"id": 42, "attempt": 1, "live": "missing", "integration": "skipped",
                                       "checks": []}]}
        gh.side_effect = [
            response(workflow_runs=[RUN, {**RUN, "id": 41, "run_started_at": "2026-12-11T13:40:09Z"}]),
            response(jobs=[{"name": "Produktionsopslag", "conclusion": "cancelled"},
                           {"name": "Isolerede API-flows", "conclusion": "skipped"}]),
            response(artifacts=[]),
        ]
        run, = build.build(NOW, 0, cache)["runs"]
        self.assertEqual((run["id"], run["live"]), (42, "cancelled"))
