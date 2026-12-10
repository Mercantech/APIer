# APIer

API’er med data til elevopgaver på tværs af hovedforløb.

**Host:** [https://api-opgaver.mercantec.tech](https://api-opgaver.mercantec.tech)

Den danske [API-reference](https://api-opgaver.mercantec.tech/docs/) samler vejledninger, parametre og kodeeksempler for begge backends. .NET-ruterne læses fra Swagger ved sidevisning. Ved ændringer i Go-ruterne opdateres deres [OpenAPI-fil](web/public/docs/go-openapi.json).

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

Åbn `http://localhost:8080/demo/motorregister/`. Lokal Compose bruger de første 5.000 faktiske kildeposter til hurtig test. Det er en stikprøve i filrækkefølge. I produktion publicerer første opstart en stikprøve, henter hele ZIP-filen og skifter automatisk til `full` efter validering. Workerens navngivne volumen kan genoptage en ufuldstændig download. Den tjekker som standard kilden hver 12. time. FTP-adgangen læses fra [Motorstyrelsens side om statistikudtræk](https://motorst.dk/erhverv/motorregistret-for-virksomheder/faa-adgang-til-motorregistret/andre-adgange).

I databasen `motorregister` findes hver oprindelig XML-post i `dmr.raw_record`, identificeret af udtræk og rækkenummer. `dmr.vehicle` bruger Motorregistrets køretøjs-ID. `dmr.kind`, `dmr.make`, `dmr.model`, `dmr.variant` og deres relationstabeller beskriver kataloget. Nummerplade og stelnummer kan gå igen. Manglende koder med kendt tekst får et deterministisk id med præfikset `text-`. Kataloget læser det udtræk, som `dmr.active_dataset` peger på.

Indlæsningen læser XML direkte fra ZIP, kontrollerer længde og CRC ved fuld import og gemmer arkivets SHA-256. Før en ny indlæsning frigøres pladsen fra det foregående inaktive datasæt. Den aktive version betjener opslag under importen. Efter et godkendt skift findes begge versioner indtil næste indlæsning. En identisk kilde springes over.

De interne SQL-views `dmr.engine`, `dmr.fuel`, `dmr.inspection`, `dmr.permit` og `dmr.equipment` viser tekniske felter fra en kilderække. Brug datasæt og kilderækkens nummer som filter. PostgreSQL læser de relevante XML-poster ved forespørgslen. API'ens databasebruger kan kun læse kataloget og udtrækkets metadata. DMR-databasen genererer selv adskilte adgangskoder til API og import og gendanner deres passfiler fra sit persistente volumen ved genstart. En valgfri `DMR_POSTGRES_PASSWORD` gælder ved første oprettelse.

Filen fra 6. december 2026 fyldte 7,15 GB som ZIP og 130,52 GB som XML. Dimensionér lagring til to databaseversioner, indekser, WAL, sortering og ZIP-arkiver. Standardopsætningen bruger lokale Docker-volumener på samme filsystem. `DMR_DISK_RESERVE_GIB` måler fri plads på arkivets filsystem. Ved separat database-storage skal pladsen dér overvåges særskilt. En ny fuld import med under 90 % af forrige kildepostantal afvises. Grænsen kan justeres med `DMR_MIN_FULL_RATIO` efter kontrol af kilden.

## Endpoints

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
| `POST /LeagueOfLegends/sync-images` | Spejl champion-billeder fra Data Dragon → MinIO (`X-Seed-Key`) |
| `GET /assets/lol/champions/{id}.png` | Lokale champion-ikoner (MinIO via gateway) |
| `GET/POST/DELETE /api/ApiKeys` | Elev-API-nøgler (Mercantec Bearer) |
| `/swagger` | OpenAPI UI |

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
