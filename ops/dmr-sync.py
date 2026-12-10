"""Fetch Motorstyrelsen's weekly archive and run the transactional .NET importer."""
import argparse
import ftplib
import json
import logging
import os
from pathlib import Path
import re
import signal
import struct
import subprocess
import time
import urllib.request
import xml.etree.ElementTree as ET
import zlib
from contextlib import contextmanager
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit

from dmr_storage import MAX_BYTES, StorageBudget, StorageLimit


SOURCE_PAGE = "https://motorst.dk/erhverv/motorregistret-for-virksomheder/faa-adgang-til-motorregistret/andre-adgange"
ARCHIVE_NAME = re.compile(r"ESStatistikListeModtag-\d{8}-\d{6}\.zip")


class DownloadLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ftp_urls = []

    def handle_starttag(self, tag, attrs):
        href = dict(attrs).get("href") or ""
        if tag == "a" and href.startswith("ftp://"):
            self.ftp_urls.append(urlsplit(href))


@contextmanager
def source():
    host = os.getenv("DMR_FTP_HOST")
    if host:
        user, password = os.environ["DMR_FTP_USER"], os.environ["DMR_FTP_PASSWORD"]
    else:
        links = DownloadLinks()
        with urllib.request.urlopen(SOURCE_PAGE, timeout=30) as response:
            links.feed(response.read().decode("utf-8"))
        link = next((url for url in links.ftp_urls if url.hostname and url.username and url.password), None)
        if not link:
            raise RuntimeError("Motorstyrelsens offentlige FTP-link kunne ikke findes.")
        host, user, password = link.hostname, unquote(link.username), unquote(link.password)
    ftp = ftplib.FTP(host, timeout=90)
    try:
        ftp.login(user, password)
        ftp.cwd("ESStatistikListeModtag")
        yield ftp
    finally:
        ftp.close()


def latest():
    with source() as ftp:
        name = max(f for f in ftp.nlst() if ARCHIVE_NAME.fullmatch(f))
        ftp.voidcmd("TYPE I")
        size = ftp.size(name)
        if not size or size <= 0:
            raise ValueError("Ugyldig størrelse på FTP-udtrækket.")
        return name, size


def fetch_sample(name, directory, count, budget):
    """Write complete source records under the original root, from a bounded FTP stream."""
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / name.replace(".zip", ".xml")
    temp = target.with_suffix(".partial")
    records = 0
    with source() as ftp:
        ftp.voidcmd("TYPE I")
        with ftp.transfercmd("RETR " + name) as sock, sock.makefile("rb") as stream, temp.open("wb") as out:
            header = stream.read(30)
            if header[:4] != b"PK\x03\x04" or struct.unpack_from("<H", header, 8)[0] != 8:
                raise ValueError("Uventet komprimering i ZIP-udtrækket.")
            name_len, extra_len = struct.unpack_from("<HH", header, 26)
            if stream.read(name_len) != b"ESStatistikListeModtag.xml":
                raise ValueError("Uventet XML-fil i ZIP-udtrækket.")
            stream.read(extra_len)
            inflater = zlib.decompressobj(-15)
            parser = ET.XMLPullParser(("start", "end"))
            depth = 0
            closures = []
            while records < count:
                chunk = stream.read(65536)
                if not chunk or inflater.eof:
                    raise ValueError("Udtrækket har færre poster end ønsket.")
                budget.check("sample-download")
                parser.feed(inflater.decompress(chunk))
                for event, node in parser.read_events():
                    if event == "start":
                        depth += 1
                        if depth <= 2:
                            expected = ("ESStatistikListeModtag_I", "StatistikSamling")[depth - 1]
                            if node.tag.rsplit("}", 1)[-1] != expected:
                                raise ValueError(f"Forventede {expected} i begyndelsen af DMR-udtrækket.")
                            collection = node
                            envelope = ET.tostring(ET.Element(node.tag, node.attrib), encoding="utf-8", short_empty_elements=False)
                            start, end = envelope.split(b"></", 1)
                            out.write(start + b">")
                            closures.append(b"</" + end)
                    else:
                        if depth == 3:
                            if node.tag.rsplit("}", 1)[-1] == "Statistik":
                                out.write(ET.tostring(node, encoding="utf-8"))
                                records += 1
                            collection.remove(node)
                        depth -= 1
                        if records == count:
                            break
            for close_tag in reversed(closures):
                out.write(close_tag)
    temp.replace(target)
    return target


def fetch_archive(name, size, directory, budget):
    target = directory / name
    if target.exists() and target.stat().st_size == size:
        return target
    partial = target.with_suffix(".zip.partial")
    offset = partial.stat().st_size if partial.exists() else 0
    if offset > size:
        partial.unlink()
        offset = 0
    budget.check("download", planned_bytes=size - offset, destination=directory)
    if offset < size:
        logging.info("Henter %s fra byte %d af %d", name, offset, size)
        with source() as ftp, partial.open("ab") as out:
            checkpoint = offset
            ftp.voidcmd("TYPE I")
            with ftp.transfercmd("RETR " + name, rest=offset or None) as data:
                while block := data.recv(262144):
                    out.write(block)
                    if out.tell() - checkpoint >= 32 * 1024**2:
                        checkpoint = out.tell()
                        budget.check("download", planned_bytes=max(0, size - checkpoint), destination=directory)
            # The source sometimes omits the final 226 after a clean data EOF.
            # The importer still validates the ZIP entry's length and CRC.
            try:
                ftp.voidresp()
            except TimeoutError:
                if out.tell() != size:
                    raise
                logging.warning("FTP-slutsvar udeblev efter alle %d bytes; importen kontrollerer ZIP-filen.", size)
    if partial.stat().st_size != size:
        raise IOError("ZIP-størrelse afviger fra kildens størrelse.")
    partial.replace(target)
    return target


def run_import(path, budget, sample_count=None):
    args = ["dotnet", "/app/DmrImport.dll", str(path)]
    if sample_count:
        args.extend(["--sample", str(sample_count)])
    budget.check("import", force_log=True)
    child_env = {**os.environ, "DMR_STORAGE_GUARD": "1", "DMR_ARCHIVE_DIR": str(budget.paths[0])}
    with subprocess.Popen(args, env=child_env) as process:
        try:
            while process.poll() is None:
                budget.check("import")
                try:
                    process.wait(timeout=0.5)
                except subprocess.TimeoutExpired:
                    pass
            if process.returncode:
                if process.returncode == 75:
                    raise StorageLimit("Pladsgrænsen blev nået før publicering.")
                raise subprocess.CalledProcessError(process.returncode, args)
        finally:
            if process.poll() is None:
                process.terminate()
                deadline = time.monotonic() + 60
                while process.poll() is None:
                    budget.measure()
                    if time.monotonic() >= deadline:
                        process.kill()
                        process.wait()
                        break
                    try:
                        process.wait(timeout=0.5)
                    except subprocess.TimeoutExpired:
                        pass
            logging.info("DMR_STORAGE_FINISH %s", json.dumps(budget.measure()))


def sync(args):
    directory = args.directory
    budget = args.budget
    budget.check("preflight", force_log=True)
    if args.import_file:
        path = args.import_file.resolve(strict=True)
        if not path.is_relative_to(directory.resolve()) or path.stat().st_dev != directory.stat().st_dev:
            raise ValueError("--import-file skal ligge på det målte arkivvolumen.")
        run_import(path, budget, args.sample_records if args.mode == "sample" else None)
        return
    name, size = latest()
    logging.info("Seneste DMR-udtræk: %s (%d bytes)", name, size)
    sample_dir = directory / f"sample-{args.sample_records}"
    if args.fetch_sample or args.mode == "sample":
        sample = sample_dir / name.replace(".zip", ".xml")
        if not sample.exists():
            sample = fetch_sample(name, sample_dir, args.sample_records, budget)
        if args.fetch_sample:
            print(sample)
            return
        run_import(sample, budget, args.sample_records)
    if args.mode == "full":
        archive = fetch_archive(name, size, directory, budget)
        try:
            run_import(archive, budget)
        except subprocess.CalledProcessError as error:
            if error.returncode == 65:
                # The importer's integrity check rejected this cached transfer.
                archive.unlink()
            raise
        # Keep the current and previous completed source archives for replay.
        completed = sorted(p for p in directory.iterdir() if ARCHIVE_NAME.fullmatch(p.name))
        for old in completed[:-2]:
            old.unlink()
    # Sample files are reproducible and contain the original vehicle records.
    for old in sample_dir.glob("ESStatistikListeModtag-*.xml"):
        if old.name != name.replace(".zip", ".xml") and ARCHIVE_NAME.fullmatch(old.with_suffix(".zip").name):
            old.unlink()


def main():
    def terminate(signum, _frame):
        # Unwind run_import's finally block and let PostgreSQL roll back.
        raise SystemExit(128 + signum)

    signal.signal(signal.SIGTERM, terminate)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--fetch-sample", action="store_true", help="Hent kun en XML-stikprøve.")
    action.add_argument("--import-file", type=Path, help="Importér én lokal kildefil fra arkivet med pladsvagt.")
    action.add_argument("--storage-status", action="store_true", help="Kontrollér de fysiske lagergrænser uden import.")
    parser.add_argument("--directory", type=Path, default=Path(os.getenv("DMR_ARCHIVE_DIR", "/archive")))
    parser.add_argument("--mode", choices=("sample", "full"), default=os.getenv("DMR_IMPORT_MODE", "full"))
    parser.add_argument("--sample-records", type=int, default=int(os.getenv("DMR_SAMPLE_RECORDS", "5000")))
    args = parser.parse_args()
    limit = int(os.getenv("DMR_BUDGET_BYTES", str(MAX_BYTES)))
    reserve = int(os.getenv("DMR_IMPORT_RESERVE_BYTES")
                  or int(os.getenv("DMR_DISK_RESERVE_GIB", "24")) * 1024**3)
    stop = os.getenv("DMR_IMPORT_STOP_BYTES")
    interval = int(os.getenv("DMR_POLL_HOURS", "12"))
    if args.sample_records < 1 or interval < 1 or args.mode not in ("sample", "full"):
        parser.error("Ugyldige importindstillinger.")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    # The importer also takes a database lock. This lock guards shared ZIP/partial files.
    args.directory.mkdir(parents=True, exist_ok=True)
    args.budget = StorageBudget(args.directory, os.getenv("DMR_DB_STORAGE_PATH", "/budget/pgdata"),
                                limit, reserve, int(stop) if stop else None)
    if args.storage_status:
        try:
            args.budget.check("status", force_log=True)
        except StorageLimit:
            raise SystemExit(75)
        return
    if os.name == "posix":
        import fcntl
        lock = (args.directory / ".sync.lock").open("a")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("En DMR-synkronisering bruger allerede arkivet.")
    while True:
        try:
            sync(args)
            if args.once or args.fetch_sample or args.import_file:
                return
            time.sleep(interval * 3600)
        except StorageLimit as error:
            logging.error("%s", error)
            if args.once or args.fetch_sample or args.import_file:
                raise SystemExit(75)
            time.sleep(900)
        except Exception:
            logging.exception("DMR-synkronisering mislykkedes")
            if args.once or args.fetch_sample or args.import_file:
                raise SystemExit(1)
            time.sleep(900)


if __name__ == "__main__":
    main()
