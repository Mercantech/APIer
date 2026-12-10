"""Verify the DMR filesystem limits and sample physical allocation on Linux."""
import json
import logging
import os
from pathlib import Path
import time


MAX_BYTES = 130_000_000_000


class StorageLimit(RuntimeError):
    pass


class StorageBudget:
    def __init__(self, archive, database, limit, reserve, stop=None):
        if not 0 < limit <= MAX_BYTES or not 0 < reserve < limit:
            raise ValueError("Ugyldigt diskloft eller rollback-reserve.")
        if stop is not None and not 0 < stop <= limit:
            raise ValueError("DMR_IMPORT_STOP_BYTES skal ligge inden for diskloftet.")
        self.limit = limit
        self.reserve = reserve
        self.stop = min(stop or limit, limit - reserve)
        self.paths = [archive, database]
        # A tmpfs superblock has a single size limit shared by every bind
        # mount of that instance. This also permits small isolated QA runs.
        self.filesystems = {}
        for mount in Path("/proc/self/mountinfo").read_text().splitlines():
            fields, details = mount.split(" - ", 1)
            self.filesystems[fields.split()[2]] = details.split()[0]
        self.peak = 0
        self.last_log = 0.0
        self.phase = ""

    def measure(self):
        devices = {}
        available_by_path = []
        device_by_path = []
        verified = True
        for path in self.paths:
            path = Path(path)
            st = path.stat()
            fs = os.statvfs(path)
            capacity = fs.f_frsize * fs.f_blocks
            available = fs.f_frsize * fs.f_bavail
            used = fs.f_frsize * (fs.f_blocks - fs.f_bfree)
            # statvfs excludes filesystem overhead. On ext4, a device can be
            # too large even when f_blocks appears to fit. Use the complete
            # kernel-reported block size and count bind mounts only once.
            dev = f"{os.major(st.st_dev)}:{os.minor(st.st_dev)}"
            backing = Path("/sys/dev/block") / dev / "size"
            block_bytes = 0
            if backing.is_file():
                block_bytes = int(backing.read_text().strip()) * 512
            kind = self.filesystems.get(dev)
            if kind == "tmpfs" and capacity > 0:
                key = ("tmpfs", dev)
            elif kind in ("ext4", "xfs") and block_bytes > 0:
                key = ("block", dev)
                capacity = block_bytes
                used = max(used, block_bytes - fs.f_frsize * fs.f_bfree)
            else:
                key = ("unverified", dev)
                verified = False
            if key in devices:
                old_capacity, old_used, old_available = devices[key]
                devices[key] = (max(capacity, old_capacity), max(used, old_used), min(available, old_available))
            else:
                devices[key] = (capacity, used, available)
            device_by_path.append(key)
            available_by_path.append(available)
        capacity = sum(device[0] for device in devices.values())
        used = sum(device[1] for device in devices.values())
        bounded = verified and 0 < capacity <= self.limit
        if bounded:
            self.peak = max(self.peak, used)
        return {
            "limit_bytes": self.limit,
            "capacity_bytes": capacity,
            "capacity_verified": verified,
            "bounded": bounded,
            "used_bytes": used if bounded else None,
            "peak_observed_bytes": self.peak if bounded else None,
            "min_volume_available_bytes": min(device[2] for device in devices.values()),
            "database_available_bytes": available_by_path[1],
            "archive_available_bytes": available_by_path[0],
            "shared_filesystem": device_by_path[0] == device_by_path[1],
            "stop_bytes": self.stop,
            "reserve_bytes": self.reserve,
        }

    def check(self, phase, *, planned_bytes=0, destination=None, force_log=False):
        m = self.measure()
        now = time.monotonic()
        reason = None
        if not m["bounded"]:
            reason = "Filsystemerne for PGDATA og arkiv har ikke et samlet verificeret loft inden for budgettet."
        elif m["used_bytes"] + planned_bytes >= self.stop:
            reason = "DMR-importens pladsgrænse er nået."
        elif m["database_available_bytes"] <= self.reserve:
            reason = "Der er for lidt ledig plads til PostgreSQL og oprydning."
        elif destination is not None:
            floor = self.reserve if m["shared_filesystem"] else 1024**2
            if m["archive_available_bytes"] - planned_bytes <= floor:
                reason = "Arkivet kan ikke rummes med sikkerhedsreserven."
        if reason or force_log or self.phase != phase or now - self.last_log >= 30:
            logging.info("DMR_STORAGE %s", json.dumps({"phase": phase, **m, "blocked": bool(reason)}))
            self.last_log = now
            self.phase = phase
        if reason:
            raise StorageLimit(reason)
        return m
