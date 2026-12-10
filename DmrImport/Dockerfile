FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY DmrImport/DmrImport.csproj DmrImport/
RUN dotnet restore DmrImport/DmrImport.csproj
COPY DmrImport/ DmrImport/
COPY Dmr/ Dmr/
RUN dotnet publish DmrImport/DmrImport.csproj -c Release --no-restore -o /app

FROM mcr.microsoft.com/dotnet/runtime:10.0
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
RUN install -d -o app -g app /archive
WORKDIR /app
COPY --from=build /app/ ./
COPY ops/dmr-sync.py ops/dmr_storage.py ./
USER app
ENTRYPOINT ["python3", "/app/dmr-sync.py"]
