# APIer

API’er med data til elevopgaver på tværs af hovedforløb.

**Host:** [https://api-opgaver.mercantec.tech](https://api-opgaver.mercantec.tech)

Den danske [API-reference](https://api-opgaver.mercantec.tech/docs/) samler vejledninger, parametre og kodeeksempler for begge backends. .NET-ruterne læses fra Swagger ved sidevisning. Ved ændringer i Go-ruterne opdateres deres [OpenAPI-fil](web/public/docs/go-openapi.json).

## HTTP i undervisningen

[HTTP fra kald til svar](https://api-opgaver.mercantec.tech/teori/http/) kan bruges uafhængigt af Blazor-forløbet. Bogsimulatoren gemmer ændringer i fanens hukommelse. Kun afsnittet om rigtige API-kald sender de valgte GET-opslag til platformen. Statuskodeopslaget bruger et lokalt udtræk af IANA-registret med referencer til standarderne.

Kilderne til elevprojektet ligger som tekst i [dotnet](web/public/teori/http/dotnet). Efter en ændring gendanner `python ops/http-lesson/dotnet.py --pack` downloadfilen og tester den. Workflowet HTTP-lektion sammenligner kilder og ZIP, bygger med .NET 10 og kører klienten mod et midlertidigt API på loopback. Kør simulatorens test med `node --test ops/http-lesson/*.test.mjs`.

## Løbende endpoint-tests

[Endpoint-tests i GitHub Actions](https://github.com/Mercantech/APIer/actions/workflows/endpoint-tests.yml) har to kørsler.

| Kørsel | Hvornår | Hvad undersøges |
|---|---|---|
| Produktionsopslag | Hver time 17 minutter over, ved push til `main` og ved manuel start | GET gennem den offentlige gateway, anonym adgang til beskyttede læseruter samt HEAD og OPTIONS. Hver rute har en forventet status. Læsetestene kontrollerer også felter, kendte værdier eller svarheaders. |
| Isolerede API-flows | Ved push og pull requests til `main`, hver sjette time (00.17, 06.17, 12.17 og 18.17 UTC) og ved manuel start | Den aktuelle revision starter med egne databaser i Docker. Testene bruger fiktive brugere, spil, quizzer og køretøjer til at afprøve skrivning, login, API-nøgler og de beskyttede læsninger. |

Prøv **Run workflow** på Actions-siden for at køre begge dele. Åbn kørselsresuméet for at se fejl. JSON-rapporterne ligger som artifacts i 14 dage. De offentlige testkald tæller med i platformens almindelige kaldsstatistik.

### [API-status](https://api-opgaver.mercantec.tech/status/)

Statussiden viser den seneste test af hver HTTP-metode og ruteskabelon. En rute i begge miljøer tæller én gang og kræver, at begge miljøer består. Ved timekørsler uden Docker-test bevarer siden resultatet af den seneste Docker-test. En manglende rapport eller et fejlet job vises særskilt. Efter tre timer uden produktionsmåling eller ni timer uden Docker-måling markerer siden data som ældre.

Grafen viser én søjle pr. produktionskontrol og en stiplet median. Tiden i listen prioriterer produktion og viser ellers en isoleret måling. Åbn en række for at se alle scenarier med faktisk og forventet HTTP-status, tid og link til kørslen. Produktionsmålingen inkluderer svarvalidering, mens Docker måler HTTP-kaldet på loopback. En adgangstest med forventet 401 måler afvisning uden login. Historikken viser stikprøver fra Actions og kan ikke bruges til at beregne oppetid.

Jobbet **Offentlig testhistorik** kører også ved testfejl på `main`. [build.py](ops/endpoint-checks/history/build.py) henter rapporter fra de seneste 14 dage og udgiver kun [history.json](https://mercantech.github.io/APIer/history.json) via GitHub Pages med GitHub Actions som kilde. Udgivelsen indeholder kørselsmetadata, godkendte ruteskabeloner, miljø, statuskoder, resultat og varighed. Rå svar, parameterværdier, fejltekster og tokens følger aldrig med. Siden læser filen uden login hvert femte minut, når fanen er synlig. En tom Actions-cache genopbygges med op til 20 kørsler ad gangen.

Kør rapport- og visningstestene fra repoets rod med Python 3 og Node.js 22.12 eller nyere.

```sh
python -m unittest discover -s ops/endpoint-checks/history
node --test ops/endpoint-checks/history/status.test.mjs
```

### Lokal kørsel af endpoint-tests

Kør fra repoets rod med .NET 10. Integrationskørslen bruger desuden Docker Compose, Python 3 og Node.js.

```sh
dotnet run --project ops/endpoint-checks -- live
python ops/endpoint-checks/integration/run.py
dotnet run --project ops/endpoint-checks -- coverage artifacts/endpoint-checks/swagger.json
```

Ved en ny rute tilføjes en kontrakt i [produktionsopslagene](ops/endpoint-checks/public.json), [adgangstjekkene](ops/endpoint-checks/access.json) eller et passende isoleret testforløb. Suiten sammenholder operationernes HTTP-metode og ruteskabelon med C#-tjenestens Swagger og [Go-tjenestens ruteregister](go/routes.json). En manglende eller udgået test gør kørslen rød. Quizzer kan være tomme i produktion. Derfor testes et ukendt quiz-id dér, mens integrationstesten opretter og genlæser en rigtig testquiz.

## Arkitektur

```text
Browser → Cloudflare → Traefik → gateway (nginx)
                              ├─ /            → apier-web (katalog)
                              ├─ /go/*        → go-api
                              └─ /api|/Opgaver|/LeagueOfLegends|/swagger
                                              → opgaver-api (.NET)
                                                 ├─ opgaver-db (Postgres)
                                                 └─ opgaver-mongo
```

| Mappe | Service | Rolle |
|-------|---------|--------|
| `gateway/` | `gateway` | Nginx API-gateway (eneste offentlige entry) |
| `web/` | `apier-web` | Endpoint-katalog (datakilde + sprog + server) |
| `go/` | `go-api` | Golang backend (`/go/...`) |
| rod (C#) | `opgaver-api` | OpgaverAPI .NET 10 |
| `DmrImport/`, `Dmr/` og `ops/dmr-sync.py` | `opgaver-dmr-import` og `opgaver-dmr-db` | Motorstyrelsens ugeudtræk og et normaliseret PostgreSQL-katalog |

## Struktureret logging i C#

[Logging-dashboardet](https://api-opgaver.mercantec.tech/demo/logging/) viser egne data efter Mercantec-login. Vælg en rute for at se trafik, HTTP-status og p95-svartid. I et gemt forløb kan du åbne en hændelse og sammenligne dens C#-skabelon med de felter, koden skrev. Et link til tidslinjen kan genåbnes i 30 dage.

| Del | Ansvar |
|---|---|
| `Middleware/TeachingRequestMiddleware.cs` og `Telemetry/` | Måler kald til registrerede ruter i begge C#-tjenester. Strukturerede hændelser fra landeopslag, Motorregister og billedsynkronisering kommer fra en særskilt logger. |
| `ops/telemetry/collector/` | Modtager OTLP på det private Compose-net. Filtrerer på tjeneste og instrumenteringsnavn og videresender i begrænsede køer. |
| `ops/telemetry/prometheus/` | Gemmer målinger i 90 dage. Timetotaler gør det muligt at vise de lange perioder. |
| `ops/telemetry/loki/` | Gemmer hændelser i 30 dage. Tjenestenavnet er indeksfelt. Hvert forløbs id og hændelsens øvrige felter er strukturerede metadata. |
| `/api/v1/logging/overview`, `/timelines` og `/timelines/{id}` under samme præfiks | C#-API med Mercantec-login, faste forespørgsler og et begrænset antal svar pr. minut. |

Alle afsluttede kald til de målte endpoints bidrager til histogrammet. De faste eksempler er `GET /api/Countries/name/{commonName}` og `POST /api/v1/motorregister/lookup`. Opslagene kan vise udfald som `missing` eller `ambiguous` uden at skrive søgeværdi, nummerplade, stelnummer eller brugeridentitet til undervisningsloggen. Billedsynkroniseringen har en fælles tidslinje pr. kørsel med delresultater og eventuelle genforsøg.

Standardgrænserne er 60 eksempler pr. rute pr. time. Øvrige svar med 5xx eller mindst 1.000 ms kan få en tidslinje, op til 12 ekstra pr. rute og 120 ekstra pr. tjeneste pr. time. Justér i Dokploy med `TELEMETRY_EXAMPLES_PER_ROUTE_HOUR`, `TELEMETRY_SLOW_MS`, `TELEMETRY_EXTRAS_PER_ROUTE_HOUR` og `TELEMETRY_EXTRAS_PER_SERVICE_HOUR`. Grænserne gælder pr. proces.

### Drift og lager

Dokploy starter de tre interne tjenester via `docker-compose.dmr-live.yml`. API-kald kan fortsætte, når et telemetrilager er nede. Længere afbrydelser kan give huller, når køerne er fyldt. Dashboardet viser en fejl, hvis et lager ikke kan læses. Nye grafer opbygges fra første eksport.

Prometheus og Loki har hver sin persistente Docker-volume, adskilt fra Motorregistrets kvote. Mål faktisk allokeret plads på Docker-værten med `python ops/telemetry/measure-storage.py <compose-projekt>`. Kommandoen skriver én JSON-linje med UTC-tid og bytes for hvert lager. Sammenlign målinger på samme tidspunkt over flere døgn med både normal trafik og billedsynkronisering. Dimensionér ud fra vækst efter komprimering og med ledig plads til WAL og komprimering. Sletning af udløbne blokke og chunks sker i baggrunden.

Kør `python ops/telemetry/check-retention.py` på en maskine med Docker for at efterprøve tidsgrænserne med daterede testdata i særskilte lagre. Testen for Prometheus-reglerne ligger i `ops/telemetry/prometheus/rollups.test.yml` og dækker bl.a. procesgenstart og huller i indsamlingen.

## Motorregistret

Afprøv [mærker, modeller og varianter](https://api-opgaver.mercantec.tech/demo/motorregister/) eller brug API'et direkte. De offentlige katalogsvar indeholder koder og betegnelser. Swagger findes på `/swagger`.

| GET under `/api/v1/motorregister` | Resultat |
|---|---|
| `/dataset` | Kildetidspunkt, importtid, antal kildeposter og omfang (`sample` eller `full`) |
| `/kinds` | Køretøjsarter |
| `/makes?kindId=1` | Mærker for personbiler |
| `/makes/{makeId}/models` | Modeller under mærket |
| `/makes/{makeId}/models/{modelId}/variants` | Varianter under modellen |

Brug id'erne fra det foregående svar som tekst. Listerne accepterer `q`, `limit` (1–1.000) og `offset`; model- og variantlister accepterer også `kindId`. Ved første opstart viser `/dataset` feltet `ready`. Indtil første import er klar, svarer kataloget med HTTP 503.

### Lokal test og drift

Udfyld en lokal `.env` ud fra `.env.example`. Kør derefter:

```sh
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
docker compose logs -f opgaver-dmr-import
```

Åbn `http://localhost:8080/demo/motorregister/`. Lokal Compose bruger de første 5.000 faktiske kildeposter i stikprøvetilstand. I produktion henter `full` hele ZIP-filen og publicerer efter validering. Begge kræver lager inden for det fysiske loft nedenfor. Workeren kan genoptage en delvis download og tjekker som standard kilden hver 12. time. [Motorstyrelsens statistikudtræk](https://motorst.dk/erhverv/motorregistret-for-virksomheder/faa-adgang-til-motorregistret/andre-adgange).

Katalogtabellerne `dmr.kind`, `dmr.make`, `dmr.model`, `dmr.variant` og deres relationer dannes fra hele det indlæste udtræk. Manglende koder med kendt tekst får et deterministisk id med præfikset `text-`. Kataloget læser den version, som `dmr.active_dataset` peger på.

Fra projektionsversion 2 læser importen kilden to gange. Første gennemløb sammenholder registreringsstatus og dato på tværs af observationer af samme køretøjs-ID. `dmr.vehicle` indeholder de registrerede køretøjer ved udtrækkets kildetid. Andet gennemløb gemmer den valgte tekniske XML for hvert entydigt køretøj i `dmr.raw_record`. Kilderækkens nummer gør det muligt at genfinde posten i ZIP-filen.

I projektionsversion 3 udelader importen de administrative felter `LeasingGyldigFra` og `LeasingGyldigTil` direkte under `Statistik`, både når den sammenligner lige aktuelle observationer, og når den gemmer teknisk XML. ZIP-filen bevarer begge felter.

Når importen kontrollerer for modstridende observationer, sammenligner den udstyret i hver `KoeretoejUdstyrSamling`, drivmidlerne i hver motors `KoeretoejDrivmiddelSamling` og tilladelserne i hver `TilladelseSamling` uafhængigt af rækkefølgen af deres medlemmer. Antal, indhold, tilknytning til den enkelte motor og de øvrige elementers rækkefølge indgår fortsat i sammenligningen. Den gemte tekniske XML følger rækkefølgen i den valgte kilderække.

Nummerplader og stelnumre kan mangle eller gå igen. `dmr.ambiguous_identifier` bevarer alternative nøgler, når lige aktuelle observationer af et køretøj er i konflikt. `dmr.dataset` angiver antal registrerede, manglende identifikatorer og tvetydige nøgler for den indlæste version. Under opgradering genindlæses en kildefil med den nye projektionsversion. Den tidligere godkendte version og dens egne optællinger forbliver aktive indtil versionsskiftet.

Indlæsningen læser XML direkte fra ZIP, kontrollerer længde og CRC ved fuld import og gemmer arkivets SHA-256. Før en ny indlæsning frigøres pladsen fra det foregående inaktive datasæt. Den aktive version betjener opslag under importen. Efter et godkendt skift findes begge versioner indtil næste indlæsning. En identisk kilde springes over.

De interne SQL-views `dmr.engine`, `dmr.fuel`, `dmr.inspection`, `dmr.permit` og `dmr.equipment` viser tekniske felter fra en kilderække. Brug datasæt og kilderækkens nummer som filter. PostgreSQL læser de relevante XML-poster ved forespørgslen. API'ens databasebruger kan kun læse kataloget og udtrækkets metadata. DMR-databasen genererer selv adskilte adgangskoder til API og import og gendanner deres passfiler fra sit persistente volumen ved genstart. En valgfri `DMR_POSTGRES_PASSWORD` gælder ved første oprettelse.

Filen fra 6. december 2026 fyldte 7,15 GB som ZIP og 130,52 GB som XML. En ny fuld import med under 90 % af forrige kildepostantal afvises. Grænsen kan justeres med `DMR_MIN_FULL_RATIO` efter kontrol af kilden.

#### Fysisk pladsbudget og måling

Skiftet mellem de fulde udtræk fra 29. november og 6. december 2026 toppede ved 45,56 GB på et fysisk afgrænset lager i lokal Docker. Alle 1.397 kontrolopslag gennem det vellykkede skift gav korrekt svar. [Målerapport for import og samtidige opslag](docs/motorregister-kapacitet.md)

Kør den interne læseprøve mod en godkendt version med `psql -X -d motorregister -f ops/verify-dmr-snapshot.sql`. Når begge ugeversioner er bevaret, kontrollerer `psql -X -d motorregister -v old_id=4 -v new_id=6 -f ops/verify-dmr-rollover.sql` også tilkomne og udgåede køretøjer. Brug installationens egne ID'er for den forrige og den aktive version. Prøverne udskriver kun metadata og optællinger.

Brug et afgrænset, persistent Linux-filsystem til arkiv og PGDATA. Budgettet er højst **130.000.000.000 byte** inklusive indekser, WAL, midlertidige arbejdsfiler, delvise ZIP-filer og lokale DMR-backups. Opbevar også backups inden for samme fysiske budget. Hvis en eksisterende installation og en separat prøve deler de 130 GB, skal prøvevolumenets kapacitet reduceres med installationens pladsbehov. SQL-tabellernes størrelser alene opgør ikke det samlede fysiske forbrug.

`docker-compose.yml` bruger fortsat stackens eksisterende navngivne volumener. Til klargjort, persistent lager kan Dokploy bruge Compose-filen `./docker-compose.dmr-bounded.yml`. Den kræver to eksisterende Docker-volumener. Compose afviser et manglende navn eller volumen. Filerne kan fysisk ligge på samme afgrænsede blokdevice med hver sin mappe.

På Dokploy-værtens delte ext4-filsystem gav Dockers lokale volumendriver fejlen `quota size requested but no quota support` med `driver_opts.size`. XFS-projektkvoter kræver understøttelse på værten. Importvagten kan verificere et afgrænset ext4-/XFS-blokdevice via kernens sektorantal. En særskilt projektkvote på et større device kræver yderligere kontrol af den håndhævede kvote, før workeren kan bruge den. Det begrænsede tmpfs-lager i den automatiske prøve er flygtigt og bruges kun til test.

Compose afsætter som standard 129 GB til datavolumenerne. Den sidste GB i serverbudgettet er margin til Docker-logfiler og små driftsfiler uden for volumenerne. Både DMR-databasen og importworkeren roterer deres containerlog ved 10 MiB og beholder tre filer hver. Ved samtidige prøver skal også prøvecontainernes logfiler og eksisterende DMR-data tælles med.

På den delte ext4-vært kan en administrator klargøre lageret uden en ny partition. Kør engangsscriptet på selve Linux-værten. Vælg en eksisterende, root-ejet mappe på persistent ext4/XFS, og angiv de GB, som alle eksisterende DMR-data højst må fylde, mens begge installationer lever. Eksemplet reserverer 100 decimal-GB til det nye lager, op til 29 GB til eksisterende data og 1 GB til logfiler, metadata og drift. Scriptet sammenholder reserven med det aktuelle forbrug i DMR-volumener med stackens Compose-labels. Medregn også eksterne backups, andre DMR-mapper og forventet vækst.

```sh
sudo bash ops/provision-dmr-storage.sh --check /var/lib 100 29
sudo bash ops/provision-dmr-storage.sh /var/lib 100 29
```

Scriptet allokerer imagefilen fysisk, opretter et ext4-filsystem og aktiverer en systemd-mount ved boot. PostgreSQL- og arkivmapperne findes kun inde i mountet, så Docker ikke kan starte disse bind-volumener på rodfilsystemet ved en mountfejl. Eksisterende filer, volumennavne eller mountpunkter afbryder klargøringen. Sæt de tre udskrevne miljøvariabler i Dokploy, og brug den afgrænsede Compose-fil. En anden mulighed på en **ny** installation er at anvende en allerede klargjort, begrænset partition på `/mnt/dmr`:

```sh
mountpoint -q /mnt/dmr || exit 1
mkdir /mnt/dmr/pgdata /mnt/dmr/archives
chown 1654:1654 /mnt/dmr/archives
docker volume create --driver local --opt type=none --opt o=bind --opt device=/mnt/dmr/pgdata apier-dmr-bounded-pg
docker volume create --driver local --opt type=none --opt o=bind --opt device=/mnt/dmr/archives apier-dmr-bounded-archive
```

Sæt `DMR_POSTGRES_VOLUME=apier-dmr-bounded-pg` og `DMR_ARCHIVE_VOLUME=apier-dmr-bounded-archive` i miljøet. Afprøv de nye volumes i en separat installation. Et nyt databasevolumen på den eksisterende instans ville også skifte dens aktive PGDATA. Workeren standser inden import, hvis filsystemernes fysiske loft ikke kan verificeres. Brug `--storage-status` før første indlæsning.

```sh
docker compose -f docker-compose.dmr-bounded.yml run --rm --no-deps opgaver-dmr-import --storage-status
docker compose -f docker-compose.dmr-bounded.yml run --rm opgaver-dmr-import --mode full --once
```

En kørende worker har arkivlåsen. Til en separat prøve bruges et separat arkiv og en separat database. En arkiveret kildefil kan indlæses uden FTP med `--mode full --import-file /archive/ESStatistikListeModtag-YYYYMMDD-HHMMSS.zip`. Det målte maksimum fremgår af `peak_observed_bytes` i workerens `DMR_STORAGE`-log. Det er maksimum af stikprøver under kørslen. Filsystemets eller kvotens kapacitet er den øvre grænse mellem målingerne.

`DMR_BUDGET_BYTES` kan sænke det fysiske loft. `DMR_DISK_RESERVE_GIB` er som standard 24 GiB til rollback og fortsat databasearbejde. Til en lille prøve kan `DMR_IMPORT_RESERVE_BYTES` og en lavere `DMR_IMPORT_STOP_BYTES` sættes i byte. Et budgetstop giver exitkode 75 ved engangskørsel. Workeren logger årsagen og forsøger senere igen i automatisk drift. Den sidst godkendte version betjener fortsat opslag.

## Endpoints

### Opslag i Motorregistret

Mærke- og modelkataloget kan læses uden login. Med Mercantec-login kan du prøve køretøjsopslag i [API-kataloget](https://api-opgaver.mercantec.tech/#motorregister-opslag), i [API-docs](https://api-opgaver.mercantec.tech/docs/#post-api-v1-motorregister-lookup) eller på [Motorregister-siden](https://api-opgaver.mercantec.tech/demo/motorregister/). Du skal bruge et Mercantec-access-token. En elev-API-nøgle giver ikke adgang.

Send en POST til `/api/v1/motorregister/lookup` med `Authorization: Bearer <access-token>` og `Content-Type: application/json`. Prøv først nummerpladen og derefter stelnummeret på [Umove-bus 7571](https://myldretid.dk/busbasen/historik.php?BusID=6067&myl=3z1er8yt1w2). Hvert eksempel er én separat request body.

```json
{ "kind": "plate", "value": "ED41717" }
```

```json
{ "kind": "vin", "value": "LZYTDGCW9R1015814" }
```

Svaret indeholder kildedato, mærke, model, variant og de tilgængelige tekniske felter med underfelter i `technicalData`. Et opslag uden træffer giver HTTP 404. Hvis den aktuelle kilde har modstridende observationer eller flere køretøjer på samme nøgle, giver opslaget HTTP 409. Nummerplade og stelnummer sendes i request body og gemmes ikke af opslaget.

På produktionsværten bruger Dokploy `./docker-compose.dmr-live.yml` med det klargjorte lager fra ovenstående trin. Den separate Motorregister-API bruger det private Compose-net. Installer `Dmr/lookup.sql` som databaseejer ved overtagelse af en eksisterende PostgreSQL-volumen, og kontrollér den fulde version med `ops/verify-dmr-lookup.sql`. Stop den indledende prøveinstans, før Dokploy starter PostgreSQL på samme datavolumen.

### Web / Go
| Endpoint | Beskrivelse |
|----------|-------------|
| `GET /` | Katalogside (datakilde, sprog, server) |
| `GET /demo` | Demo-oversigt (Pokémon, Minecraft, LoL, Countries, Opgaver, Spil) |
| `GET /demo/pokemon` | Live Pokémon-demo (Go API) |
| `GET /demo/minecraft` | Live Minecraft-demo (Go API) |
| `GET /demo/lol` | Live LoL-demo (.NET, kræver X-Api-Key) |
| `GET /demo/countries` | Live Countries-demo (.NET / Mongo) |
| `GET /demo/braendstof` | Diesel + Miles95 diagram |
| `GET /demo/bilbasen` | Bilbasen JSON-parse demo |
| `GET /demo/status` | Health + Opgaver Stats |
| `GET /demo/countries-raw` | Rå lande-JSON (/Opgaver/CountriesRAW) |
| `GET /demo/spil` | 63 mini-spil (+ tilfældig picker) |
| `GET /go/` | Go-service info |
| `GET /go/health` | Go health |
| `GET /go/pokemon` | Pokémon (Postgres, PokeAPI CSV) |
| `GET /go/pokemon/{id}` | Én Pokémon |
| `GET /go/pokemon/types` | Typer |
| `GET /go/pokemon/type/{type}` | Efter type |
| `GET /go/pokemon/{id}/evolutions` | Evolution chain |
| `GET /go/minecraft/items` | Minecraft items (PrismarineJS) |
| `GET /go/minecraft/blocks` | Blocks |
| `GET /go/minecraft/mobs` | Mobs |
| `GET /go/minecraft/biomes` | Biomes |
| `GET /go/minecraft/recipes` | Recipes |
| `GET /go/minecraft/recipes/{name}` | Recipe for item |
| `POST /go/seed` | Force re-seed (`X-Seed-Key`) |

### .NET OpgaverAPI
| Endpoint | Beskrivelse |
|----------|-------------|
| `GET /Opgaver/Diesel` | Dieselpriser (JSON) |
| `GET /Opgaver/Miles95` | Miles95-priser |
| `GET /Opgaver/Bilbasen` | Bilbasen-data |
| `GET /Opgaver/Wordle` | Wordle-ord |
| `GET /Opgaver/CountriesRAW` | Rå lande-data |
| `GET /Opgaver/Stats` | Kaldestatistik |
| `GET /api/Countries` | Lande (Mongo) |
| `POST /api/Countries/bulk` | Seed lande (`X-Seed-Key`) |
| `GET /LeagueOfLegends*` | Champions (Postgres) — kræver `X-Api-Key` |
| `POST /LeagueOfLegends/bulk` | Seed champions (`X-Seed-Key`) |
| `POST /LeagueOfLegends/sync-images` | Udfyld manglende champion-billeder i MinIO (`X-Seed-Key`) |
| `GET /assets/lol/champions/{id}.png` | Lokale champion-ikoner (MinIO via gateway) |
| `GET/POST/DELETE /api/ApiKeys` | Elev-API-nøgler (Mercantec Bearer) |
| `/swagger` | OpenAPI UI |

## Billeder i demoerne

API-billeder fra Pokémon, Rick and Morty, Countries og Minecraft spejles til den eksisterende MinIO-bucket og leveres under `/assets/` på samme origin som demoen. League of Legends bruger fortsat champion-portrætterne i samme bucket under `/assets/lol/champions/`.

Synkroniseringen starter automatisk, medmindre `S3_SYNC_DEMO_IMAGES_ON_STARTUP=false`. Den genbruger eksisterende objekter, gemmer en status pr. datakilde og venter efter en upstream-ratebegrænsning. `GET /api/Status/demo-images` viser antal gemte billeder, filer der mangler ved kilden og filer der afventer synkronisering.

Minecraft og Rick and Morty bruger versionslåste arkiver fra deres udgivere. Rick and Morty-arkivet indeholder samme portrætmappe som det offentlige avatar-endpoint.

Lokale reserveillustrationer bruges, hvor datasættet ikke har et kildebillede. De oprindelige kilde-URL’er i de indlæste datasæt bruges ved senere synkroniseringer.

## Auth og API-nøgler

1. Log ind på kataloget via **Mercantec Auth** (OAuth PKCE, klient `apier-web`).
2. Under **API-nøgler** opret en nøgle — plaintext vises **én gang**. Hold den hemmelig.
3. Kald beskyttede endpoints med header `X-Api-Key: apier_…`.
4. League of Legends GET er bag API-nøgle; `/Opgaver/*` m.m. er stadig offentlige.

## Lokal kørsel

```bash
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

- Katalog: [http://localhost:8080/](http://localhost:8080/)
- Swagger: [http://localhost:8080/swagger](http://localhost:8080/swagger)
- Go: [http://localhost:8080/go/health](http://localhost:8080/go/health)

## Fremtid

Flere backends (Node, Rust): tilføj mappe + service med unikt navn, og en `location` i [`gateway/nginx.conf`](gateway/nginx.conf). C# kan senere flyttes til `opgaver/`.
