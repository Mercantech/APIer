# Plads og tilgængelighed ved import fra Motorregistret

Målingen bruger decimal GB, hvor 1 GB er 1.000.000.000 byte. Den fysiske lagergrænse gælder også mellem to målinger. Importørens `peak_observed_bytes` viser det højeste observerede forbrug af arkiv, PostgreSQL, indekser, WAL, sorteringsfiler og filsystemets metadata på prøvelageret.

## Nationale kildefiler

| Ugeudtræk | Hentet ZIP | XML ifølge ZIP-kataloget |
| --- | ---: | ---: |
| 29. november 2026 | 7.137.111.447 byte | 130.383.728.663 byte |
| 6. december 2026 | 7.146.468.721 byte | 130.521.195.921 byte |

Begge overførsler nåede FTP-serverens angivne filstørrelse, hvorefter kontrolforbindelsen udløb under venten på slutsvaret. Prøven genoptog de færdige filer uden ny download. Fra `2538b88` fortsætter workeren direkte til ZIP-valideringen ved denne afslutning. Ved en afbrudt dataoverførsel bevares den delvise fil til næste forsøg. Fem afgrænsede tests dækker normal overførsel, genoptagelse og fejl på begge forbindelser.

Under den første nationale import fik den oprindelige kontrolforespørgsel korrekte svar ved 561 af 565 forsøg. Fire forespørgsler ramte PostgreSQLs tidsgrænse på fem sekunder. `EXPLAIN ANALYZE` viste, at forespørgslen gennemlæste tabellen med tekniske data for at finde en enkelt kilderække.

Den rettede [læseprøve](../ops/probe-dmr-active.sql) binder både nummerplade og stelnummer til det aktive datasæt og henter den enkelte XML-post via dens primærnøgle. Den læser køretøj, tekniske data og kildedato fra samme databasesnapshot. Under importen tog den kontrollerede forespørgsel 3,65 ms på den aktive stikprøve. Begge nøgleindeks og primærnøglen blev brugt, og de inaktive partitioner havde nul læsninger. De efterfølgende målinger anvender samme tidsgrænse på fem sekunder.

## Versionsskift på Dokploy

Den 10. december 2026 blev de første 25.000 rækker af hver af to rigtige ugefiler indlæst i den samme isolerede PostgreSQL 16-database. Importarkiv og database delte et testvolumen med et fysisk loft på 805.306.368 byte.

| Ugeudtræk | Kilderækker | Registrerede køretøjer | Højeste målte forbrug |
| --- | ---: | ---: | ---: |
| 29. november 2026 | 25.000 | 3.406 | 253.677.568 byte |
| 6. december 2026 | 25.000 | 3.399 | 458.207.232 byte |

Alle 14 læseprøver slog nummerplade og stelnummer op og fandt samme køretøj med tekniske data. Tretten prøver læste den første version, og én læste den nye. Testvolumenet var et flygtigt tmpfs. Begge importer afsluttede med kode 0, hvorefter prøvestakken blev fjernet.

## Fremprovokeret pladsmangel

Den automatiske prøve brugte to syntetiske udtræk på henholdsvis 8.197 og 8.198 kilderækker i PostgreSQL 16. Den standsede opdateringen to gange ved samme stopgrænse og publicerede derefter næste version. Testen holdt også en læsetransaktion åben, mens importøren forsøgte at oprette næste datasæts partitioner.

| Måling | Resultat |
| --- | ---: |
| Fysisk testloft | 536.870.912 byte |
| Stopgrænse ved de to afbrydelser | 211.218.432 byte |
| Højeste målte forbrug ved afbrydelserne | 216.412.160 og 216.461.312 byte |
| Højeste målte forbrug ved vellykket versionsskift | 122.007.552 byte |
| Nye læseforbindelser med korrekt svar | 57 af 57 |

Begge afbrydelser gav exitkode 75, mens den hidtidige version fortsat svarede. Forskellen på stopgrænsen og det målte maksimum var op til 5.242.880 byte i den lille prøve. Behold en særskilt driftsreserve ved fuld import. Prøven kan gentages med `python ops/test-dmr-capacity.py`.

## Produktionslager

Den eksisterende installations PostgreSQL og arkiv optog tilsammen 18.227.269.632 byte ved målingen den 10. december. Databasen og arkivet lå på værtens fælles ext4-filsystem. Docker afviste en anmodning om et testvolumen med en størrelsesgrænse på 16 MiB med beskeden `quota size requested but no quota support`.

Efter den målrettede udrulning af importøren fra `24e5840` registrerede den fysiske kontrol en fælles kapacitet på 508.831.989.760 byte og afviste importen inden download. Database, API og web beholdt deres kørende containere. Alle 66 HTTP-kontrolkald til forsiden, kataloget og datasætstatus gav 200. På måletidspunktet betjente produktionskataloget fortsat stikprøven med 5.000 kilderækker. [Produktionskatalogets datasætstatus](https://api-opgaver.mercantec.tech/api/v1/motorregister/dataset)

Ved udrulningen af FTP-rettelsen `2538b88` blev kun importcontaineren udskiftet. Alle 24 kontrolkald gav HTTP 200, og vagten afviste igen det fælles filsystem før download.

Motorstyrelsen beskriver gratis adgang til udtrækkets offentlige tekniske oplysninger og en normalt ugentlig opdatering. Kildesiden angiver ingen udtrykkelig licens for skolens videreudstilling gennem et elev-API. Afklar vilkårene for den anvendelse før åbning af individuelle opslag. [Motorstyrelsens beskrivelse af statistikudtrækket](https://motorst.dk/erhverv/motorregistret-for-virksomheder/faa-adgang-til-motorregistret/andre-adgange)
