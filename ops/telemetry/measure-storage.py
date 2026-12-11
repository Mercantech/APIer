"""Report allocated bytes for this Compose project's two telemetry volumes."""
import argparse
import datetime
import json
import subprocess


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def volume_name(project, logical_name):
    matches = docker(
        "volume", "ls", "--quiet",
        "--filter", f"label=com.docker.compose.project={project}",
        "--filter", f"label=com.docker.compose.volume={logical_name}",
    ).splitlines()
    if len(matches) != 1:
        raise SystemExit(f"Expected one {logical_name} volume for {project}, found {len(matches)}")
    return matches[0]


def allocated_bytes(volume):
    # The helper only needs its read-only volume and does not join any network.
    result = docker(
        "run", "--rm", "--network", "none", "--read-only",
        "--cap-drop", "ALL", "--cap-add", "DAC_READ_SEARCH",
        "--mount", f"type=volume,source={volume},target=/measure,readonly,volume-nocopy",
        "busybox:1.37.0", "du", "-sk", "/measure",
    )
    return int(result.split()[0]) * 1024


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", help="Compose project name from docker compose ls")
    args = parser.parse_args()
    sample = {"utc": datetime.datetime.now(datetime.timezone.utc).isoformat(), "project": args.project}
    for store, logical_name in (("prometheus", "opgaver_metrics"), ("loki", "opgaver_logs")):
        sample[store + "_bytes"] = allocated_bytes(volume_name(args.project, logical_name))
    print(json.dumps(sample))


if __name__ == "__main__":
    main()
