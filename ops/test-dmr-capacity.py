"""Run a synthetic two-week import and disk-pressure drill on an isolated PostgreSQL 16.

From the repo root: python ops/test-dmr-capacity.py
Requires Docker with Linux containers. The named tmpfs volume caps the combined
physical space for PGDATA (including WAL), temporary database files and archives.
Its scaled measurements are for fault recovery, not a national storage forecast.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import threading
import time
import uuid
import zipfile


ROOT = Path(__file__).resolve().parents[1]
MIB = 1024**2
BUDGET = 512 * MIB
NAMESPACE = "http://skat.dk/dmr/2007/05/31/"
WEEK_A = "ESStatistikListeModtag-20260104-100000.zip"
WEEK_B = "ESStatistikListeModtag-20260111-100000.zip"


def command(*args, sql=None, env=None, check=True, timeout=120):
    result = subprocess.run(
        list(args), input=sql, capture_output=True, text=True, encoding="utf-8",
        errors="replace", timeout=timeout, check=False,
        env={**os.environ, **(env or {})},
    )
    if check and result.returncode:
        raise RuntimeError(f"{args[0]} returned {result.returncode}: {result.stderr.strip()}")
    return result


def make_archive(path, rows):
    second_week = path.name == WEEK_B

    def fuels(*codes):
        items = "".join(f"<DrivmiddelStruktur><DrivkraftTypeStruktur><DrivkraftTypeNummer>{code}"
                        "</DrivkraftTypeNummer></DrivkraftTypeStruktur></DrivmiddelStruktur>" for code in codes)
        return ("<KoeretoejDrivmiddelSamlingStruktur><KoeretoejDrivmiddelSamling>" + items +
                "</KoeretoejDrivmiddelSamling></KoeretoejDrivmiddelSamlingStruktur>")

    def equipment(codes):
        items = "".join(f"<KoeretoejUdstyrStruktur><KoeretoejUdstyrTypeStruktur>"
                        f"<KoeretoejUdstyrTypeNummer>{code}</KoeretoejUdstyrTypeNummer>"
                        "</KoeretoejUdstyrTypeStruktur></KoeretoejUdstyrStruktur>" for code in codes)
        return ("<KoeretoejUdstyrSamlingStruktur><KoeretoejUdstyrSamling>" + items +
                "</KoeretoejUdstyrSamling></KoeretoejUdstyrSamlingStruktur>") if items else ""

    def permits(codes):
        items = "".join(f"<Tilladelse><TilladelseStruktur><TilladelseTypeStruktur>"
                        f"<TilladelseTypeNummer>{code}</TilladelseTypeNummer>"
                        "</TilladelseTypeStruktur></TilladelseStruktur></Tilladelse>" for code in codes)
        return f"<TilladelseSamling>{items}</TilladelseSamling>" if items else ""

    def record(vehicle, plate, vin, status="Registreret", year=2020, day="02",
               leasing="", nested="", power=50, engine_fuels=None, equipment_codes=(), permit_codes=()):
        if engine_fuels is None:
            engine_fuels = (("qa-a", "qa-b"), ("qa-c",)) if vehicle == "QA-A" else ((), ())
        first_fuels, second_fuels = (fuels(*codes) if codes else "" for codes in engine_fuels)
        return f"""<Statistik><KoeretoejIdent>{vehicle}</KoeretoejIdent>
<KoeretoejArtNummer>1</KoeretoejArtNummer><KoeretoejArtNavn>QA</KoeretoejArtNavn>
<RegistreringNummerNummer>{plate}</RegistreringNummerNummer>
<KoeretoejRegistreringStatus>{status}</KoeretoejRegistreringStatus>
<KoeretoejRegistreringStatusDato>2026-01-{day}T08:00:00Z</KoeretoejRegistreringStatusDato>
{leasing}
<KoeretoejOplysningGrundStruktur>
<KoeretoejOplysningStatus>Registreret</KoeretoejOplysningStatus>
<KoeretoejOplysningStatusDato>2026-01-01T08:00:00Z</KoeretoejOplysningStatusDato>
<KoeretoejOplysningModelAar>{year}</KoeretoejOplysningModelAar>
<KoeretoejOplysningStelNummer>{vin}</KoeretoejOplysningStelNummer>
<KoeretoejBetegnelseStruktur><KoeretoejMaerkeTypeNummer>qa</KoeretoejMaerkeTypeNummer>
<Model><KoeretoejModelTypeNummer>qa-model</KoeretoejModelTypeNummer></Model></KoeretoejBetegnelseStruktur>
<KoeretoejMotorStruktur><KoeretoejMotorStoersteEffekt>{power}</KoeretoejMotorStoersteEffekt>{first_fuels}</KoeretoejMotorStruktur>
<KoeretoejMotorStruktur><KoeretoejMotorStoersteEffekt>42</KoeretoejMotorStoersteEffekt>{second_fuels}</KoeretoejMotorStruktur>
{nested}{equipment(equipment_codes)}
</KoeretoejOplysningGrundStruktur>{permits(permit_codes)}</Statistik>""".encode()

    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        with archive.open("ESStatistikListeModtag.xml", "w") as xml:
            xml.write(f'<ESStatistikListeModtag_I xmlns="{NAMESPACE}"><StatistikSamling>'.encode())
            xml.write(record("QA-A", "QA-TEST", "QA-SHORT", year=2021 if second_week else 2020))
            # Deliberately put the older positive row AFTER the newer revocation.
            if second_week:
                xml.write(record("QA-B", "QA-GONE", "QA-FORMER", status="Afmeldt", day="10"))
            xml.write(record("QA-B", "QA-GONE", "QA-FORMER"))
            xml.write(record("QA-C", "QA-NEVER", "QA-INACTIVE", status="Afmeldt"))
            xml.write(record("QA-TIED", "QA-LEFT", "QA-FIRST"))
            xml.write(record("QA-TIED", "QA-RIGHT", "QA-SECOND"))
            nested = "<QaTeknikGruppe><LeasingGyldigTil>nested-marker</LeasingGyldigTil></QaTeknikGruppe>"
            xml.write(record("QA-LEASE", "QA-LEASE-PLATE", "QA-LEASE-VIN", nested=nested,
                             leasing="<LeasingGyldigFra>2024-01-01</LeasingGyldigFra>"
                                     "<LeasingGyldigTil>2025-01-01</LeasingGyldigTil>"))
            xml.write(record("QA-LEASE", "QA-LEASE-PLATE", "QA-LEASE-VIN", nested=nested,
                             leasing="<LeasingGyldigFra>2025-01-02</LeasingGyldigFra>"))
            xml.write(record("QA-POWER", "QA-POWER-PLATE", "QA-POWER-VIN", power=50))
            xml.write(record("QA-POWER", "QA-POWER-PLATE", "QA-POWER-VIN", power=60))
            xml.write(record("QA-ORDER", "QA-ORDER-PLATE", "QA-ORDER-VIN",
                             engine_fuels=(("A", "B"), ("C",)), equipment_codes=("X", "Y"),
                             permit_codes=("P", "Q"), leasing="<LeasingGyldigFra>2024-02-01</LeasingGyldigFra>"))
            xml.write(record("QA-ORDER", "QA-ORDER-PLATE", "QA-ORDER-VIN",
                             engine_fuels=(("B", "A"), ("C",)), equipment_codes=("Y", "X"),
                             permit_codes=("Q", "P"), leasing="<LeasingGyldigFra>2024-03-01</LeasingGyldigFra>"))
            for engine_fuels in ((("A", "B"), ("C",)), (("A", "C"), ("B",))):
                xml.write(record("QA-PARENT", "QA-PARENT-PLATE", "QA-PARENT-VIN", engine_fuels=engine_fuels))
            for equipment_codes in (("X", "Y"), ("X", "Y", "Y")):
                xml.write(record("QA-REPEAT", "QA-REPEAT-PLATE", "QA-REPEAT-VIN", equipment_codes=equipment_codes))
            for i in range(rows):
                xml.write(record(f"QA-{i}", f"QA-TAG-{i}", f"QA-ID-{i}",
                                 status="Afmeldt" if i % 4 == 0 else "Registreret"))
            xml.write(b"</StatistikSamling></ESStatistikListeModtag_I>")


# Query both identifiers against the same MVCC snapshot. Each read requires the
# payload for the actual indexed vehicle, and checks its two nested motor values.
LOOKUP = """
PREPARE lookup(text,text) AS
WITH active AS (
  SELECT d.id,d.source_name, to_char(d.source_time AT TIME ZONE 'UTC','YYYY-MM-DD')
         AS source_day FROM dmr.active_dataset a JOIN dmr.dataset d ON d.id=a.dataset_id
  WHERE d.scope='full' AND d.projection_version IN (2,3)
), hits AS (
  SELECT v.dataset_id,v.source_ordinal,v.model_year,1 AS method FROM active a
  JOIN dmr.vehicle v ON v.dataset_id=a.id
  WHERE NOT v.ambiguous_latest AND upper(regexp_replace(v.plate,'[[:space:]-]+','','g'))=$1
  UNION ALL
  SELECT v.dataset_id,v.source_ordinal,v.model_year,2 AS method FROM active a
  JOIN dmr.vehicle v ON v.dataset_id=a.id
  WHERE NOT v.ambiguous_latest AND upper(btrim(v.vin))=$2
)
SELECT a.source_name,a.source_day,
  (SELECT string_agg(h.method || ':' || h.model_year, ',' ORDER BY h.method)
   FROM hits h JOIN dmr.raw_record r ON (r.dataset_id,r.ordinal)=(h.dataset_id,h.source_ordinal)
   WHERE xpath('//*[local-name()="KoeretoejMotorStoersteEffekt"]/text()',XMLPARSE(DOCUMENT r.payload))::text[]
         = ARRAY['50','42']),
  (SELECT COUNT(*) FROM dmr.vehicle v WHERE v.dataset_id=a.id AND v.plate='QA-GONE'),
  (SELECT COUNT(*) FROM dmr.vehicle v WHERE v.dataset_id=a.id AND v.plate='QA-NEVER'),
  (SELECT COUNT(*) FROM dmr.ambiguous_identifier i WHERE i.dataset_id=a.id AND (i.kind,i.key)
      IN (('plate','QALEFT'),('plate','QARIGHT'),('vin','QA-FIRST'),('vin','QA-SECOND')))
FROM active a;
EXECUTE lookup('QATEST','QA-SHORT');
"""
EXPECTED_A = f"{WEEK_A}|2026-01-04|1:2020,2:2020|1|0|4"
EXPECTED_B = f"{WEEK_B}|2026-01-11|1:2021,2:2021|0|0|4"
FUELS = """
SELECT f.fuel_code,f.fuel_ordinal,f.engine_ordinal FROM dmr.active_dataset a
JOIN dmr.vehicle v ON v.dataset_id=a.dataset_id
JOIN dmr.fuel f ON f.dataset_id=v.dataset_id AND f.source_ordinal=v.source_ordinal
WHERE v.vehicle_id='QA-A' ORDER BY f.fuel_ordinal;
"""
EXPECTED_FUELS = ["qa-a|1|1", "qa-b|2|1", "qa-c|3|2"]
TECHNICAL_TIES = """
WITH active AS (SELECT d.id FROM dmr.dataset d JOIN dmr.active_dataset a ON a.dataset_id=d.id
                WHERE d.projection_version=3),
     technical AS (SELECT v.vehicle_id,XMLPARSE(DOCUMENT r.payload) AS xml FROM active a
                 JOIN dmr.vehicle v ON v.dataset_id=a.id AND v.vehicle_id IN ('QA-LEASE','QA-ORDER')
                 JOIN dmr.raw_record r ON r.dataset_id=v.dataset_id AND r.ordinal=v.source_ordinal
                 WHERE NOT v.ambiguous_latest),
     ns AS (SELECT ARRAY[ARRAY['d','http://skat.dk/dmr/2007/05/31/']] AS dmr)
SELECT (SELECT count(*) FROM technical, ns
        WHERE vehicle_id='QA-LEASE' AND
          NOT xpath_exists('/d:Statistik/d:LeasingGyldigFra | /d:Statistik/d:LeasingGyldigTil',xml,dmr)
          AND xpath('/d:Statistik/d:KoeretoejOplysningGrundStruktur/d:QaTeknikGruppe/d:LeasingGyldigTil/text()',xml,dmr)::text[]
              = ARRAY['nested-marker']
          AND xpath('//d:KoeretoejMotorStruktur/d:KoeretoejMotorStoersteEffekt/text()',xml,dmr)::text[] = ARRAY['50','42']),
       (SELECT count(*) FROM technical, ns WHERE vehicle_id='QA-ORDER'
        AND xpath('//d:KoeretoejMotorStruktur[1]//d:DrivkraftTypeNummer/text()',xml,dmr)::text[] = ARRAY['B','A']
        AND xpath('//d:KoeretoejMotorStruktur[2]//d:DrivkraftTypeNummer/text()',xml,dmr)::text[] = ARRAY['C']
        AND xpath('//d:KoeretoejUdstyrTypeNummer/text()',xml,dmr)::text[] = ARRAY['Y','X']
        AND xpath('//d:TilladelseTypeNummer/text()',xml,dmr)::text[] = ARRAY['Q','P']),
       (SELECT count(*) FROM active a JOIN dmr.vehicle v ON v.dataset_id=a.id
        WHERE v.vehicle_id IN ('QA-POWER','QA-PARENT','QA-REPEAT') AND v.ambiguous_latest
          AND NOT EXISTS (SELECT FROM dmr.raw_record r WHERE r.dataset_id=v.dataset_id AND r.vehicle_id=v.vehicle_id)),
       (SELECT count(*) FROM active a JOIN dmr.ambiguous_identifier i ON i.dataset_id=a.id
        WHERE (i.kind,i.key) IN (('plate','QAPOWERPLATE'),('vin','QA-POWER-VIN')));
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rows", type=int, default=8192, help="filler records per week")
    parser.add_argument("--import-image", help="use a prebuilt image of the current DmrImport")
    args = parser.parse_args()
    if not 1 <= args.rows <= 40000:
        parser.error("--rows must be 1..40000 for this deliberately small filesystem")

    image = args.import_image or "apier-dmr-capacity-probe:local"
    if not args.import_image:
        subprocess.run(["docker", "build", "-q", "-f", "DmrImport/Dockerfile", "-t", image, "."],
                       check=True, cwd=ROOT, timeout=600)
    prefix = "dmr-capacity-" + uuid.uuid4().hex[:12]
    network, volume, db, worker = (prefix + "-" + suffix for suffix in ("net", "data", "db", "worker"))
    password = secrets.token_hex(18)
    reader_password = secrets.token_hex(18)
    samples, failed_probes = [], []
    source = f"Host={db};Database=motorregister;Username=postgres;Password={password}"
    stop = threading.Event()

    def sql(statement, reader=False, check=True):
        user, pw = ("probe_reader", reader_password) if reader else ("postgres", password)
        return command("docker", "exec", "-i", "-e", "PGPASSWORD", db, "psql", "-XAtq",
                       "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-U", user, "-d", "motorregister",
                       env={"PGPASSWORD": pw}, sql=statement, check=check, timeout=12).stdout.strip()

    def worker_python(code):
        return command("docker", "exec", worker, "python3", "-c", code).stdout.strip()

    def used():
        return int(worker_python("import shutil; print(shutil.disk_usage('/capacity').used)"))

    def read_continuously():
        while not stop.is_set():
            try:
                reply = sql(LOOKUP, reader=True)
                samples.append((time.monotonic(), reply))
            except Exception as error:
                failed_probes.append(str(error))
            stop.wait(0.1)

    def launch(name, soft_limit):
        return subprocess.Popen(
            ["docker", "exec", "-e", f"DMR_IMPORT_STOP_BYTES={soft_limit}", worker,
             "python3", "/app/dmr-sync.py", "--once", "--import-file", f"/capacity/archives/{name}"],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
        )

    def finish(process, expected_exit):
        output = process.communicate(timeout=120)[0]
        if process.returncode != expected_exit:
            raise RuntimeError(f"Unexpected importer exit {process.returncode}: {output[-4000:]}")
        measurements = [
            json.loads(line.split(marker, 1)[1])
            for line in output.splitlines()
            for marker in ("DMR_STORAGE ", "DMR_STORAGE_FINISH ") if marker in line
        ]
        if not measurements or any(m["capacity_bytes"] != BUDGET for m in measurements):
            raise AssertionError("Missing or incorrect filesystem measurements")
        if expected_exit == 75 and not any(m.get("blocked") and m["phase"] == "import" for m in measurements):
            raise AssertionError("Budget guard did not report a stop during import")
        return max(m["peak_observed_bytes"] for m in measurements)

    def cleanup(*args):
        result = command("docker", *args, check=False)
        if result.returncode:
            raise RuntimeError(f"Could not release isolated test resource: {result.stderr.strip()}")

    def wait_for(test, label, timeout=65):
        end = time.monotonic() + timeout
        while not test():
            if time.monotonic() > end:
                raise TimeoutError(label)
            time.sleep(.25)

    @contextmanager
    def hold_maintenance_on_active_leaves():
        dataset_id = int(sql("SELECT dataset_id FROM dmr.active_dataset"))
        raw, vehicle = (f"dmr.{table}_s{dataset_id}" for table in ("raw_record", "vehicle"))
        holder = subprocess.Popen(
            ["docker", "exec", "-i", "-e", "PGPASSWORD", "-e", "PGAPPNAME=qa_active_leaf_maintenance",
             db, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1",
             "-U", "postgres", "-d", "motorregister"],
            stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True,
            env={**os.environ, "PGPASSWORD": password},
        )
        def both_granted():
            if holder.poll() is not None:
                raise RuntimeError("Maintenance connection exited: " + holder.stderr.read())
            return sql(f"""SELECT count(*)=2 FROM pg_locks l
                    JOIN pg_stat_activity a ON a.pid=l.pid
                    WHERE a.application_name='qa_active_leaf_maintenance' AND l.granted
                    AND l.mode='ShareUpdateExclusiveLock'
                    AND l.relation IN (to_regclass('{raw}'), to_regclass('{vehicle}'))""") == "t"
        try:
            holder.stdin.write(f"BEGIN;\nLOCK TABLE ONLY {raw}, ONLY {vehicle} IN SHARE UPDATE EXCLUSIVE MODE;\n")
            holder.stdin.flush()
            wait_for(both_granted, "active leaf maintenance locks were not granted", timeout=12)
            yield both_granted
        finally:
            if holder.poll() is None:
                try:
                    holder.communicate("ROLLBACK;\n", timeout=12)
                except subprocess.TimeoutExpired:
                    holder.kill()
                    holder.communicate()
                    raise

    with tempfile.TemporaryDirectory() as temp_dir, ExitStack() as stack:
        command("docker", "network", "create", "--internal", network)
        stack.callback(cleanup, "network", "rm", network)
        command("docker", "volume", "create", "--driver", "local", "--opt", "type=tmpfs",
                "--opt", "device=tmpfs", "--opt", f"o=size={BUDGET}", volume)
        stack.callback(cleanup, "volume", "rm", volume)
        command("docker", "run", "-d", "--name", db, "--network", network,
                "-v", volume + ":/capacity", "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_DB=motorregister",
                "-e", "PGDATA=/capacity/database", "postgres:16",
                env={"POSTGRES_PASSWORD": password})
        stack.callback(cleanup, "rm", "-f", db)
        wait_for(lambda: sql("select 1", check=False) == "1", "database startup")
        command("docker", "exec", db, "mkdir", "/capacity/archives")
        command("docker", "exec", db, "chmod", "0777", "/capacity/archives")
        command("docker", "run", "-d", "--name", worker, "--network", network,
                "-v", volume + ":/capacity", "-e", "DMR_CONNECTION_STRING",
                "-e", "DMR_DB_STORAGE_PATH=/capacity/database", "-e", "DMR_ARCHIVE_DIR=/capacity/archives",
                "-e", f"DMR_BUDGET_BYTES={BUDGET}", "-e", "DMR_DISK_RESERVE_GIB=0",
                "-e", f"DMR_IMPORT_RESERVE_BYTES={16*MIB}", "--entrypoint", "sleep", image, "infinity",
                env={"DMR_CONNECTION_STRING": source})
        stack.callback(cleanup, "rm", "-f", worker)
        if int(worker_python("import shutil; print(shutil.disk_usage('/capacity').total)")) != BUDGET:
            raise RuntimeError("The test storage driver did not apply the physical cap")

        for week in (WEEK_A, WEEK_B):
            file = Path(temp_dir, week)
            make_archive(file, args.rows)
            command("docker", "cp", str(file), f"{worker}:/capacity/archives/{week}")
        rejected = command("docker", "exec", "-e", f"DMR_BUDGET_BYTES={BUDGET-1}", worker,
                           "python3", "/app/dmr-sync.py", "--once", "--import-file",
                           f"/capacity/archives/{WEEK_A}", check=False)
        if rejected.returncode != 75 or sql("SELECT to_regclass('dmr.dataset') IS NULL") != "t":
            raise AssertionError("Preflight should reject oversized storage before initializing any database tables")
        first_peak = finish(launch(WEEK_A, BUDGET - 16*MIB), 0)
        sql(f"""CREATE ROLE probe_reader LOGIN PASSWORD '{reader_password}';
            GRANT USAGE ON SCHEMA dmr TO probe_reader;
            GRANT SELECT ON dmr.dataset,dmr.active_dataset,dmr.vehicle,dmr.raw_record,
                            dmr.ambiguous_identifier,dmr.fuel TO probe_reader;""")
        if sql(LOOKUP, reader=True) != EXPECTED_A:
            raise AssertionError("A failed its initial plate, short VIN, status or technical field checks")
        if sql(FUELS, reader=True).splitlines() != EXPECTED_FUELS:
            raise AssertionError("Fuel list lost its order or parent engine in A")
        if sql(TECHNICAL_TIES, reader=True) != "1|1|3|2":
            raise AssertionError("A failed technical field selection or conflicting engine checks")

        # Only the writer waits at this test-only barrier. This makes the
        # pressure failure deterministic at the final, expensive commit phase.
        sql("""CREATE FUNCTION public.qa_hold_publish() RETURNS trigger LANGUAGE plpgsql AS
               $$ BEGIN PERFORM pg_sleep(180); RETURN NEW; END $$;
               CREATE TRIGGER qa_hold BEFORE INSERT ON dmr.active_dataset
               FOR EACH ROW EXECUTE FUNCTION public.qa_hold_publish();""")
        stats = {"fixture_rows_a": args.rows+15, "fixture_rows_b": args.rows+16,
                 "hard_filesystem_bytes": BUDGET, "first_import_peak_bytes": first_peak,
                 "baseline_bytes": used(), "aborted_attempts":[]}
        soft = stats["baseline_bytes"] + 128*MIB
        reader = threading.Thread(target=read_continuously)
        reader.start()
        stack.callback(reader.join)
        stack.callback(stop.set)
        slow_client = stack.enter_context(ThreadPoolExecutor(max_workers=1))
        for attempt in range(2):
            if attempt == 0:
                # The read holds the vehicle lock when the importer needs two
                # partition locks. It must still be able to read raw_record.
                delayed = slow_client.submit(sql, "BEGIN READ ONLY; "
                    "LOCK TABLE ONLY dmr.vehicle IN ACCESS SHARE MODE; "
                    "SELECT pg_sleep(4) /* overlap_partition_creation */; " + LOOKUP + "COMMIT;", True)
                wait_for(lambda: sql("""SELECT EXISTS (SELECT FROM pg_stat_activity
                    WHERE wait_event='PgSleep' AND query LIKE '%overlap_partition_creation%')""") == "t",
                    "the test reader did not obtain its first lock")
            else:
                # Autovacuum takes this mode on the active leaves. Keep the
                # transaction open across failed B cleanup and final publication.
                active_leaves_locked = stack.enter_context(hold_maintenance_on_active_leaves())
            process = launch(WEEK_B, soft)
            if attempt == 0 and delayed.result() != EXPECTED_A:
                raise AssertionError("Reader overlapping partition creation lost access to A")
            def candidate_waiting():
                if process.poll() is not None:
                    raise RuntimeError("Candidate exited before publication barrier: " + process.stdout.read()[-3000:])
                return sql("""SELECT EXISTS (SELECT FROM pg_stat_activity WHERE wait_event='PgSleep'
                    AND query LIKE '%INSERT INTO dmr.active_dataset%')""") == "t"

            wait_for(candidate_waiting, "candidate did not reach publication barrier")
            if attempt == 1:
                candidate_id = int(sql("SELECT id FROM dmr.dataset WHERE record_count=0"))
                candidate_leaves = f"""SELECT num_nonnulls(to_regclass('dmr.raw_record_s{candidate_id}'),
                                                          to_regclass('dmr.vehicle_s{candidate_id}'))"""
                if sql(candidate_leaves) != "2" or not active_leaves_locked():
                    raise AssertionError("B did not create its leaves alongside maintenance on A")
            before = len(samples)
            wait_for(lambda: len(samples) >= before + 2, "fresh readers blocked by unfinished candidate")
            # Allocate real pages in OUR quota volume only, keeping rollback headroom.
            worker_python(f"""import os,shutil
with open('/capacity/archives/probe.pressure','wb') as f:
    os.posix_fallocate(f.fileno(),0,max(1,{soft + 5*MIB} - shutil.disk_usage('/capacity').used))""")
            peak = finish(process, 75)
            if sql(LOOKUP, reader=True) != EXPECTED_A:
                raise AssertionError("Failed candidate replaced A")
            worker_python("import os; os.unlink('/capacity/archives/probe.pressure')")
            if sql("SELECT count(*) FROM dmr.dataset WHERE record_count=0") != "0":
                raise AssertionError("Interrupted candidate left unfinished dataset metadata")
            if attempt == 1 and (sql(candidate_leaves) != "0" or not active_leaves_locked()):
                raise AssertionError("B did not prune its aborted leaves alongside maintenance on A")
            if peak >= BUDGET or peak < soft:
                raise AssertionError("The injected pressure did not cross only the soft limit")
            stats["aborted_attempts"].append({"pressure_peak_bytes":peak,
                                             "after_cleanup_bytes":used(), "soft_stop_bytes":soft})
        if any(reply != EXPECTED_A for _, reply in samples):
            raise AssertionError("A reader observed the unfinished week during a failed update")

        sql("DROP TRIGGER qa_hold ON dmr.active_dataset; DROP FUNCTION public.qa_hold_publish();")
        stats["second_import_peak_bytes"] = finish(launch(WEEK_B, BUDGET - 16*MIB), 0)
        wait_for(lambda: any(reply == EXPECTED_B for _, reply in samples), "B not visible to fresh client")
        if not active_leaves_locked():
            raise AssertionError("Active A leaf maintenance locks ended before B became visible")
        stats["previous_active_leaves_locked_during_switch"] = 2
        if sql(FUELS, reader=True).splitlines() != EXPECTED_FUELS:
            raise AssertionError("Fuel list lost its order or parent engine in B")
        if sql(TECHNICAL_TIES, reader=True) != "1|1|3|2":
            raise AssertionError("B failed technical field selection or conflicting engine checks")
        stop.set()
        reader.join()
        if failed_probes:
            logs = command("docker", "logs", "--tail", "80", db)
            details = [line for line in (logs.stdout + logs.stderr).splitlines()
                       if "DROP TABLE dmr." in line or "PARTITION OF dmr." in line
                       or "ALTER TABLE dmr." in line or "Process " in line]
            raise AssertionError(f"{len(failed_probes)} reader errors: {failed_probes[0]}\n"
                                 + "\n".join(details[-20:]))
        replies = [reply for _, reply in samples]
        switch = replies.index(EXPECTED_B)
        if replies != [EXPECTED_A] * switch + [EXPECTED_B] * (len(replies) - switch):
            raise AssertionError("A reader observed mixed data or a backwards version switch")
        stats.update({"successful_fresh_reads_a": switch, "successful_fresh_reads_b":len(replies)-switch,
                      "read_errors":len(failed_probes), "final_allocated_bytes":used()})
        print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
