Bog-API i .NET 10

Pak hele ZIP-filen ud. Åbn to terminaler i mappen med BogApi.csproj.
Vælg enten .NET 10 SDK eller Docker. Du behøver ingen database eller nøgle.

Med .NET 10 SDK

  1. Start serveren i terminal 1
     dotnet run

  2. Når serveren lytter på port 5187, kør i terminal 2
     dotnet run --no-build -- klient

Med Docker

  1. Byg og start serveren i terminal 1
     docker build -t bog-api .
     docker run --rm --name bog-api -p 127.0.0.1:5187:5187 bog-api

  2. Kør klienten inde i den samme container fra terminal 2
     docker exec bog-api dotnet BogApi.dll klient

Stop serveren med Ctrl+C. Bøgerne ligger kun i hukommelsen.
Eksemplet er til lokal undervisning. Undlad at udstille det på internettet.

Følg de seks kald

  200   GET henter Den lille prins. Læs felterne id og titel som JSON.
  404   GET med id 0 giver ProblemDetails. Serveren har svaret.
  400   POST med blank titel giver en fejl i errors.titel.
  201   POST opretter Hobbitten. Se stien i svarheaderen Location.
  200   GET bruger stien og læser den oprettede bog.
  204   DELETE fjerner bogen. Der er intet JSON-dokument at læse.

Et nyt id tildeles ved hver oprettelse. Klienten følger kun stien til
den bog, som den netop har oprettet. Hvis et POST rammer tidsgrænsen,
kan ændringen allerede være gemt. Undersøg resultatet før et nyt forsøg.

Undersøg selv svarene

  curl -i http://127.0.0.1:5187/api/boeger/1
  curl -i http://127.0.0.1:5187/api/boeger/0
  curl -i -H "Accept: application/problem+json" http://127.0.0.1:5187/demo/fejl

Brug curl.exe i Windows PowerShell, hvis curl er et alias.
Den sidste rute fremkalder bevidst en fejl. Sammenlign 500-svaret med
loggen i terminal 1. Kun serveren skal vise fejlens interne detaljer.

Program.cs registrerer ruterne og deres svar. Klient.cs håndterer
statuskode og Content-Type før JSON. Kaldet og læsningen kan afbrydes
med Ctrl+C. Porten kan ændres med ASPNETCORE_URLS på serveren og
BOG_API_URL i klientens proces. Brug kun din egen lokale server.

Læs videre

  https://learn.microsoft.com/aspnet/core/fundamentals/minimal-apis/responses?view=aspnetcore-10.0
  https://learn.microsoft.com/aspnet/core/fundamentals/error-handling-api?view=aspnetcore-10.0
  https://learn.microsoft.com/dotnet/fundamentals/networking/http/httpclient-guidelines
  https://www.rfc-editor.org/rfc/rfc9110.html#section-15
  https://www.rfc-editor.org/rfc/rfc9457.html
