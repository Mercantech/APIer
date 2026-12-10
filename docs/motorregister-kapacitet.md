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

### Registreringer med flere samtidige kilderækker

Første gennemløb af hele novemberfilen gav 14.193.955 kilderækker og 5.143.148 registrerede køretøjer. Version 2 af sammenligningen markerede 339.201 af dem som tvetydige. Under den efterfølgende indlæsning af tekniske data blev PostgreSQL-forbindelsen afbrudt. Det højeste målte forbrug var 22.773.170.176 byte, og den aktive stikprøve blev bevaret.

I de første 25.000 kilderækker markerede version 2 i alt 53 køretøjer som tvetydige. Deres 123 lige aktuelle observationer havde samme nummerplade, stelnummer og tekniske indhold. Leasingperioderne varierede, og i 52 tilfælde kom ens medlemmer af en samling i forskellig rækkefølge. Version 3 sammenligner udstyr, en motors drivmidler og tilladelser uafhængigt af medlemsrækkefølgen. Den bevarer antal og tilhørsforhold. Den gemte tekniske XML følger den valgte kilderækkes orden og udelader de to administrative leasingdatoer.

Da den samme stikprøve blev genindlæst i PostgreSQL, blev alle 3.406 registrerede køretøjer entydige. Kataloget havde 191 mærker, 1.632 modeller og 4.774 varianter. I 64 intervaller over udtrækket blev 256 køretøjer sammenholdt med den tekniske XML. Alle plade- og stelnummeropslag stemte, herunder 22 stelnumre med en anden længde end 17. Kontrollen af 243 motorer og 248 drivmidler fandt ingen afvigelser.

### Godkendt landsudtræk fra 29. november

Den fulde v3-import på et afgrænset ext4-testlager afsluttede på 1 time og 47 minutter. Begge originale ZIP-filer lå på prøvevolumenet under hele importen. Det fysiske loft var 48.000.000.000 byte, driftsreserven var 4.000.000.000 byte, og spidsforbruget var **31.095.754.752 byte**. Efter publicering fyldte PostgreSQL-databasen 14.459.001.879 byte. Heraf tegnede partitionen med tekniske data og dens indeks sig for 12.321.660.928 byte.

| Resultat for november | Antal |
| --- | ---: |
| Kilderækker | 14.193.955 |
| Registrerede køretøjer | 5.143.148 |
| Med entydig teknisk observation | 5.142.294 |
| Med modstridende, lige aktuelle kilderækker | 854 |
| Køretøjer uden nummerplade / uden stelnummer | 314 / 0 |
| Tvetydige pladenøgler / stelnummernøgler | 856 / 39.885 |
| Mærker / modeller / varianter i kataloget | 6.122 / 50.989 / 154.244 |

Tvetydighed for en nøgle og modstridende observationer for samme køretøjs-ID optælles hver for sig. Et stelnummer kan eksempelvis matche flere køretøjs-ID'er. Kataloget omfatter alle kilderækker i udtrækket.

Ved kontrol efter publicering fandt prøven 240 entydige køretøjer i 60 af 64 kildeintervaller. Hvert køretøj kunne findes på både plade og stelnummer. Kontrol af registreringsstatus, 227 motorer og 235 drivmidler mod XML viste ingen afvigelser. Prøven omfattede 14 stelnumre med en anden længde end 17 og 12 køretøjer med flere drivmidler.

### Første skift mellem de to fulde landsudtræk

Første forsøg på at indlæse decemberfilen stoppede efter 20 sekunders venten på en PostgreSQL-lås med fejlkode `55P03`. En autovacuum-proces holdt `ShareUpdateExclusiveLock` på novemberudtrækkets aktive partition med tekniske data. Importøren forsøgte at tage en eksklusiv lås på samme partition, fordi låsningen af forældretabellerne også omfattede deres underliggende partitioner. Novemberudtrækket forblev aktivt, og alle 19 læseprøver gav korrekt svar.

Ved oprettelse og oprydning af partitioner tager importøren nu kun de låse, som den enkelte operation kræver. Ved oprettelse låser den de to forældretabeller med `LOCK TABLE ONLY` og de fem tabeller, som fremmednøglerne refererer til. Ved oprydning låser den forældretabellerne og den pensionerede versions egne partitioner. Hvis en nødvendig lås er optaget, frigiver importøren sine låse før næste forsøg.

På en isoleret PostgreSQL 16-instans holdt regressionstesten samme låsetype på det første syntetiske udtræks to aktive partitioner, mens importøren håndterede en afbrudt kandidat og publicerede næste udtræk. Den tidligere importør fik igen `55P03`. Den rettede importør gennemførte med begge vedligeholdelseslåse holdt gennem skiftet. Alle 48 nye læseforbindelser gav korrekte svar. Også en læsetransaktion, der var åben under partitionsændringen, kunne fuldføre sit opslag.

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

### Tvunget stop med de fulde landsudtræk

Med det fulde novemberudtræk aktivt startede prøven en opdatering fra decemberfilen under en bevidst sænket stopgrænse på 31.163.199.488 byte. Det højeste observerede forbrug var 31.163.248.640 byte, altså 49.152 byte over stopgrænsen og fortsat under testlagerets fysiske loft på 48.000.000.000 byte. Importen standsede, kandidaten blev ryddet, og novemberudtrækket forblev aktivt.

Alle 12 opslag via PostgreSQLs lokale socket gav korrekt svar. For forbindelser via TCP var tallet 11 af 12. Årsagen til den ene afvigelse er uafklaret.

## Produktionslager

Den eksisterende installations PostgreSQL og arkiv optog tilsammen 18.227.269.632 byte ved målingen den 10. december. Databasen og arkivet lå på værtens fælles ext4-filsystem. Docker afviste en anmodning om et testvolumen med en størrelsesgrænse på 16 MiB med beskeden `quota size requested but no quota support`.

Efter den målrettede udrulning af importøren fra `24e5840` registrerede den fysiske kontrol en fælles kapacitet på 508.831.989.760 byte og afviste importen inden download. Database, API og web beholdt deres kørende containere. Alle 66 HTTP-kontrolkald til forsiden, kataloget og datasætstatus gav 200. På måletidspunktet betjente produktionskataloget fortsat stikprøven med 5.000 kilderækker. [Produktionskatalogets datasætstatus](https://api-opgaver.mercantec.tech/api/v1/motorregister/dataset)

Ved udrulningen af FTP-rettelsen `2538b88` blev kun importcontaineren udskiftet. Alle 24 kontrolkald gav HTTP 200, og vagten afviste igen det fælles filsystem før download.

Motorstyrelsen beskriver gratis adgang til udtrækkets offentlige tekniske oplysninger og en normalt ugentlig opdatering. Kildesiden angiver ingen udtrykkelig licens for skolens videreudstilling gennem et elev-API. Afklar vilkårene for den anvendelse før åbning af individuelle opslag. [Motorstyrelsens beskrivelse af statistikudtrækket](https://motorst.dk/erhverv/motorregistret-for-virksomheder/faa-adgang-til-motorregistret/andre-adgange)
