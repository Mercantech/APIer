// The routes, parameters, models and access requirements come from the deployed controllers.
(() => {
  const registry = "/api/v1/motorregister";
  const tagNames = {
    Motorregister: "Motorregistret",
    ApiKeys: "Personlige API-nøgler",
    Countries: "Lande",
    LeagueOfLegends: "League of Legends",
    RickAndMorty: "Rick and Morty",
    StarWars: "Star Wars",
    Opgaver: "Opgavedata",
    Game: "Spil og highscores",
    StudentQuiz: "Elevquizzer",
    Status: "Serverstatus"
  };
  const registryRoutes = {
    "/dataset": {
      title: "Aktivt udtræk",
      description: "Se hvornår data er hentet, og om kataloget bygger på en stikprøve (sample) eller et fuldt udtræk (full). Før første publicerede import er ready false.",
      example: { ready: true, scope: "full", sourceName: "ESStatistikListeModtag-20261206-193857.zip", sourceTime: "2026-12-06T18:38:57Z", importedAt: "2026-12-10T19:27:25.712942Z", recordCount: 14204872, sampleLimit: null }
    },
    "/kinds": {
      title: "Køretøjsarter", examplePath: "/kinds?q=Personbil&limit=1",
      description: "Find en køretøjsart, og brug dens id som kindId ved opslag af mærker, modeller og varianter.",
      example: [{ id: "1", name: "Personbil" }]
    },
    "/makes": {
      title: "Mærker", examplePath: "/makes?kindId=1&q=volvo&limit=1",
      description: "Find mærker efter navn. Med kindId afgrænser du listen til én køretøjsart.",
      example: [{ id: "10280", name: "VOLVO" }]
    },
    "/makes/{makeId}/models": {
      title: "Modeller for et mærke", examplePath: "/makes/10280/models?kindId=1&q=C40&limit=1",
      description: "Hent modellerne under et mærke. Brug modellens id sammen med mærkets id for at finde varianter.",
      example: [{ id: "70019859", name: "C40" }]
    },
    "/makes/{makeId}/models/{modelId}/variants": {
      title: "Varianter for en model", examplePath: "/makes/10280/models/70019859/variants?kindId=1&q=Recharge+Extended+RWD+Aut.&limit=1",
      description: "Hent varianterne under det valgte mærke og den valgte model.",
      example: [{ id: "7000076591", name: "Recharge Extended RWD Aut." }]
    }
  };
  const registryParams = {
    Q: ["q", "En del af navnet. Søgningen ser bort fra store og små bogstaver."],
    Limit: ["limit", "Maksimalt antal rækker pr. svar.", 100],
    Offset: ["offset", "Antal rækker som springes over før første resultat.", 0],
    kindId: ["kindId", "Køretøjsartens id fra /kinds, f.eks. 1 for personbil."],
    makeId: ["makeId", "Mærkets id fra /makes, f.eks. 10280 for VOLVO."],
    modelId: ["modelId", "Modellens id under det valgte mærke, f.eks. 70019859 for C40."]
  };
  // Selected fields from successful public GETs. The link opens the complete response.
  const filteredExamples = {
    "/api/StarWars/starships": {
      query: "name=Millennium+Falcon",
      description: "Søg på navnet Millennium Falcon for at finde skibets model og producent.",
      example: [{ apiId: 10, name: "Millennium Falcon", model: "YT-1300 light freighter", manufacturer: "Corellian Engineering Corporation" }]
    },
    "/api/RickAndMorty/characters": {
      query: "name=Morty+Smith&status=Alive&species=Human&limit=1",
      description: "Kombinér navn, status og art for at finde en levende, menneskelig Morty Smith.",
      example: [{ apiId: 2, name: "Morty Smith", status: "Alive", species: "Human", location: { name: "Citadel of Ricks", url: "https://rickandmortyapi.com/api/location/3" } }]
    },
    "/api/Terraria/items": {
      query: "category=weapon&damageType=melee&limit=1",
      description: "Vælg våben med nærkampsskade, og hent det første resultat.",
      example: [{ itemId: 4, name: "Iron Broadsword", category: "weapon", damage: 12, damageType: "Melee", defense: null, hasRecipe: true }]
    }
  };
  const parameterExamples = {
    name: "Ahri", className: "Mage", commonName: "Denmark", topic: "geografi", keyword: "geografi",
    region: "Europe", status: "Alive", species: "Human", dimension: "C-137", season: 1,
    episodeId: 4, gameName: "demo", userId: "BRUGER_ID"
  };
  const resourceTitles = {
    "/api/StarWars/people/{id}": "Hent en person",
    "/api/StarWars/planets/{id}": "Hent en planet",
    "/api/StarWars/films/{id}": "Hent en film",
    "/api/StarWars/films/episode/{episodeId}": "Find en film efter episodenummer",
    "/api/StarWars/species/{id}": "Hent en art",
    "/api/StarWars/starships/{id}": "Hent et rumskib",
    "/api/Terraria/items/{id}": "Hent en genstand og dens opskrifter",
    "/api/Terraria/items/weapons": "Find våben",
    "/api/Terraria/items/armor": "Find rustninger",
    "/api/Terraria/bosses/{id}": "Hent en boss"
  };

  function vehicleLookup(operation) {
    operation.summary = "Opslag på nummerplade eller stelnummer";
    operation.description = "Hent tekniske oplysninger om et registreret køretøj i det seneste udtræk. Begge eksempler bruger den samme rutebus. Vælg nummerplade (plate) eller stelnummer (VIN), og sammenlign svarene.";
    const descriptions = {
      200: "Køretøjet blev fundet. De tekniske oplysninger ligger i technicalData.",
      400: "Vælg plate eller vin i kind, og angiv en værdi i value.",
      401: "Log ind med Mercantec igen. Dit access-token mangler eller er ugyldigt.",
      404: "Ingen registrerede køretøjer matcher i det seneste udtræk.",
      409: "Opslaget giver flere mulige resultater.",
      429: "Du kan foretage 30 opslag i minuttet. Vent lidt, og prøv igen.",
      503: "Køretøjsopslag er midlertidigt utilgængeligt."
    };
    for (const [status, description] of Object.entries(descriptions)) {
      operation.responses[status] = { ...operation.responses[status], description };
    }
    const result = operation.responses["200"].content["application/json"];
    result.example = { sourceTime: "2026-12-06T18:38:57Z", make: "Yutong", model: "ZK6890BEVG", variant: "240kW 9,0m" };
    result["x-example-excerpt"] = true;
  }

  function registryOperation(relativePath, operation) {
    if (relativePath === "/lookup") return vehicleLookup(operation);
    if (relativePath === "/recent") {
      operation.summary = "Seneste køretøjsopslag";
      operation.description = "Hent op til ti gennemførte opslag fra sidens formularer, med det nyeste først. Hver post viser opslagstypen (plate eller vin), mærke, model og tidspunkt i UTC. Listen er tom før første fund.";
      operation.responses["200"].content["application/json"].example = [];
      operation.responses["401"] = { description: "Log ind med Mercantec for at hente listen." };
      operation.responses["503"] = { description: "Seneste opslag er midlertidigt utilgængelige." };
      return;
    }
    const doc = registryRoutes[relativePath];
    if (!doc) return;
    operation.summary = doc.title;
    operation.description = doc.description;
    operation["x-example-path"] = registry + (doc.examplePath || relativePath);
    const success = operation.responses["200"];
    success.content["application/json"].example = doc.example;
    operation.responses["503"] = { description: "Databasen kan midlertidigt ikke kontaktes." };
    if (relativePath === "/dataset") return;
    operation.description += " Resultaterne sorteres efter navn og id. Ingen træffere giver en tom liste.";
    success.headers = {
      "X-DMR-Scope": { description: "Omfanget af kildeudtrækket.", schema: { type: "string", enum: ["sample", "full"] } },
      "X-DMR-Source-Time": { description: "Kildens tidspunkt i UTC.", schema: { type: "string", format: "date-time" } }
    };
    operation.responses["400"] = { description: "En parameter har en ugyldig værdi eller er uden for det tilladte interval." };
    operation.responses["503"].description += " Kataloget kan også afvente første import.";
    for (const param of operation.parameters) {
      const meta = registryParams[param.name];
      if (!meta) continue;
      const [name, description, defaultValue] = meta;
      param.name = name;
      param.description = description;
      if (defaultValue !== undefined) param.schema.default = defaultValue;
    }
  }

  const string = { type: "string" };
  const integer = { type: "integer" };
  const date = { type: "string", format: "date-time" };
  const array = items => ({ type: "array", items });
  const object = properties => ({ type: "object", properties });
  const ref = name => ({ $ref: "#/components/schemas/" + name });
  const boolean = { type: "boolean" };
  const sourceSummary = { source: string, endpoints: array(string) };
  const storageStatus = object({ status: string, database: string, timestamp: date });
  const healthCheck = object({ status: string, database: { ...string, nullable: true }, error: { ...string, nullable: true }, isError: boolean });
  const endpointStats = array(object({ method: string, path: string, calls: integer, lastCalledAt: { ...date, nullable: true }, category: string, categoryTitle: string }));
  const groupStats = array(object({ id: string, title: string, totalCalls: integer, endpointCount: integer, endpoints: endpointStats }));
  const highscore = object({ id: string, score: integer, achievedAt: date, userId: string, gameId: string, createdAt: date, updatedAt: date });
  const priceHistory = array(object({ Price: string, Date: { type: "string", format: "date" } }));
  const quizOverview = object({ id: string, madeBy: string, topic: string, numberOfQuestions: integer, createdAt: date });
  const apiKeyList = array(object({ id: string, name: string, keyPrefix: string, createdAt: date, lastUsedAt: { ...date, nullable: true } }));
  const apiKeyCreated = object({ id: string, name: string, keyPrefix: string, key: { type: "string", description: "Den nye nøgle vises kun i dette svar." }, warning: string });
  // IActionResult doesn't convey a payload type or a non-200 success status to Swagger.
  const responses = {
    "GET /Opgaver/Diesel": [200, priceHistory, [{ Price: "9.01", Date: "2015-01-02" }]],
    "GET /Opgaver/Miles95": [200, priceHistory, [{ Price: "10.04", Date: "2015-01-02" }]],
    "GET /Opgaver/Wordle": [200, object({ wordlist: array(string) }), { wordlist: ["aahed", "aalii", "aargh"] }],
    "GET /Opgaver/Bilbasen": [200, array({ type: "object" })],
    "GET /Opgaver/CountriesRAW": [200, array({ type: "object" })],
    "GET /Opgaver/Stats": [200, object({ dieselCalls: integer, miles95Calls: integer, bilbasenCalls: integer, wordleCalls: integer, countriesCalls: integer, totalCalls: integer, endpointCount: integer, categoryCount: integer, source: string, categories: groupStats, endpoints: endpointStats })],
    "GET /api/RickAndMorty": [200, object({ characters: integer, locations: integer, episodes: integer, ...sourceSummary }), { characters: 826, locations: 126, episodes: 51, source: "https://rickandmortyapi.com/", endpoints: ["/api/RickAndMorty/characters", "/api/RickAndMorty/locations", "/api/RickAndMorty/episodes"] }],
    "GET /api/StarWars": [200, object({ people: integer, planets: integer, films: integer, species: integer, starships: integer, ...sourceSummary }), { people: 82, planets: 60, films: 6, species: 37, starships: 36, source: "https://swapi.info/ (SWAPI)", endpoints: ["/api/StarWars/people", "/api/StarWars/planets", "/api/StarWars/films", "/api/StarWars/species", "/api/StarWars/starships"] }],
    "GET /api/Terraria": [200, object({ items: integer, recipes: integer, npcs: integer, bosses: integer, license: string, images: string, ...sourceSummary })],
    "GET /api/Status": [200, object({ status: string, timestamp: date }), { status: "Server is running", timestamp: "2026-12-10T10:30:48Z" }],
    "GET /api/Status/mongo": [200, storageStatus],
    "GET /api/Status/postgres": [200, storageStatus],
    "GET /api/Status/all": [200, object({ server: object({ status: string }), mongodb: healthCheck, postgresql: healthCheck, timestamp: date })],
    "GET /api/Countries": [200, array(ref("Country"))],
    "GET /api/Countries/{id}": [200, ref("Country")],
    "GET /api/Countries/name/{commonName}": [200, ref("Country")],
    "PUT /api/Countries/name/{commonName}": [200, ref("Country")],
    "PUT /api/Countries/mapillary": [200, ref("Country")],
    "GET /api/Countries/filter": [200, array(ref("Country"))],
    "GET /api/Countries/region/{region}": [200, array(ref("Country"))],
    "GET /api/Countries/borders/{commonName}": [200, array(ref("Country"))],
    "GET /api/Countries/with-mapillary": [200, { oneOf: [array(ref("Country")), string] }],
    "GET /api/Countries/simplified": [200, array(object({ name: object({ common: string }), flags: object({ png: string, svg: string, alt: string }), cca3: string, altSpellings: array(string) }))],
    "GET /api/StudentQuiz": [200, array(quizOverview)],
    "GET /api/StudentQuiz/{id}": [200, ref("StudentQuiz")],
    "GET /api/StudentQuiz/search": [200, array(ref("StudentQuiz"))],
    "GET /api/StudentQuiz/topic/{topic}": [200, array(ref("StudentQuiz"))],
    "POST /api/StudentQuiz": [201, object({ quiz: ref("StudentQuiz"), message: string, secretKey: string })],
    "PUT /api/StudentQuiz/{id}": [204],
    "DELETE /api/StudentQuiz/{id}": [204],
    "PATCH /api/StudentQuiz/{id}": [200, ref("StudentQuiz")],
    "GET /api/StudentQuiz/stats": [200, array(object({ topic: string, count: integer, averageQuestions: { type: "number" } }))],
    "GET /api/ApiKeys": [200, apiKeyList, []],
    "POST /api/ApiKeys": [200, apiKeyCreated, { id: "NØGLE_ID", name: "Skoleprojekt", keyPrefix: "PRÆFIKS", key: "<PERSONLIG_NØGLE>", warning: "Gem nøglen nu. Den vises ikke igen." }],
    "DELETE /api/ApiKeys/{id}": [204],
    "GET /api/Game/{gameName}/top10": [200, array(object({ score: integer, achievedAt: date, playerName: string, gameName: string }))],
    "GET /api/Game/top5/{userId}": [200, object({ highscores: array(object({ position: integer, score: integer, achievedAt: date, playerName: string, isRequestedUser: boolean })), totalPlayers: integer })],
    "GET /api/Game/score/{userId}": [200, highscore],
    "POST /api/Game/highscore": [200, highscore],
    "POST /api/Game/create": [200, object({ id: string, name: string, description: { ...string, nullable: true }, createdAt: date, updatedAt: date, highscores: array(highscore) })],
    "POST /LeagueOfLegends": [201, ref("LolChampion")],
    "PUT /LeagueOfLegends/{id}": [204],
    "DELETE /LeagueOfLegends/{id}": [204],
    "GET /api/Terraria/items/{id}": [200, object({ item: ref("TerrariaItem"), recipes: array(ref("TerrariaRecipe")) })]
  };

  function annotate(path, method, operation) {
    const key = method.toUpperCase() + " " + path;
    if (method === "get" && !operation.summary && resourceTitles[path]) operation.summary = resourceTitles[path];
    if (responses[key]) {
      const [status, schema, example] = responses[key];
      if (status !== 200) delete operation.responses["200"];
      const result = operation.responses[status] = { description: status === 204 ? "Gennemført. Svaret har ingen body." : status === 201 ? "Ressourcen er oprettet." : "OK" };
      if (schema) result.content = { "application/json": { schema, ...(example !== undefined && { example }) } };
    }
    if (path.startsWith(registry + "/")) registryOperation(path.slice(registry.length), operation);
    if (key === "GET /Opgaver/Stats") {
      operation.summary = "Statistik for alle endpoints";
      operation.description = "Antal kald og seneste kald for hver kombination af HTTP-metode og rute i .NET og Go. En rute med nul kald har lastCalledAt sat til null.";
      operation.responses["503"] = { description: "Statistikken er midlertidigt utilgængelig." };
    }
    if (method === "get" && Object.hasOwn(filteredExamples, path)) {
      const filter = filteredExamples[path];
      operation["x-example-path"] = path + "?" + filter.query;
      operation.description = [operation.description, filter.description].filter(Boolean).join(" ");
      const response = operation.responses["200"].content["application/json"];
      response.example = filter.example;
      response["x-example-excerpt"] = true;
    }
    if (operation.requestBody || operation.parameters?.some(p => p.in === "query" && (p.required || ["integer", "number", "boolean"].includes(p.schema?.type))))
      operation.responses["400"] ??= { description: "Anmodningen indeholder ugyldige eller manglende værdier." };
    if (path.startsWith("/api/Status/"))
      operation.responses["500"] = { description: "Tjenesten kunne ikke bekræfte forbindelsen til databasen." };
    if (path === "/api/Status/mongo")
      operation.responses["400"] = { description: "MongoDB-forbindelsen er ikke konfigureret." };
    if (path === "/api/Game/highscore")
      operation.responses["404"] = { description: "Spillets navn findes ikke." };
    if (/\{[^}]+\}/.test(path) && !path.startsWith(registry + "/") && path !== "/api/Game/{gameName}/top10" && path !== "/api/Game/top5/{userId}" && path !== "/api/Countries/region/{region}") {
      operation.responses["404"] ??= { description: "Den angivne ressource blev ikke fundet." };
    }
    for (const param of operation.parameters || []) {
      if (param.in !== "path" && !param.required) continue;
      if (param.name === "id") {
        param.example = param.schema.type === "integer" ? 1 : path.startsWith("/api/ApiKeys/") ? "NØGLE_ID" : "RESSOURCE_ID";
      } else if (param.name in parameterExamples) {
        param.example = parameterExamples[param.name];
      }
    }
    if (path === "/api/StudentQuiz" && method === "head") {
      operation.responses["200"].headers = { "X-Total-Count": { description: "Samlet antal quizzer.", schema: integer } };
    }
    if (path === "/api/StudentQuiz" && method === "options") {
      operation.responses["200"].headers = { Allow: { description: "Understøttede HTTP-metoder.", schema: string } };
    }
    if (path === "/api/ApiKeys" && method === "post")
      operation.requestBody.content["application/json"].example = { name: "Skoleprojekt" };
    if (path === "/api/Game/create" && method === "post")
      operation.requestBody.content["application/json"].example = { name: "Min quiz", description: "Point for rigtige svar." };
    if (path === "/api/Countries/with-mapillary") {
      operation.description = "Tomt resultat giver en kort tekstbesked. Ved træffere returneres en liste over lande.";
      operation.responses["200"].content["text/plain"] = { schema: string, example: "No countries with Mapillary images found." };
    }
    if (path === "/api/StudentQuiz" && method === "post")
      operation.requestBody.content["application/json"].example = { topic: "Geografi", madeBy: "Hold A", questions: [{ questionText: "Hvad er Danmarks hovedstad?", options: ["Aarhus", "København"], correctAnswerIndex: 1 }] };
    if (path === "/api/StudentQuiz/{id}" && method === "patch") {
      const patch = operation.requestBody.content["application/json-patch+json"];
      patch.example = [{ op: "replace", path: "/topic", value: "Geografi" }];
      operation.requestBody.content = { "application/json-patch+json": patch };
    }
    if (path.startsWith("/api/Game/") && operation.security?.length)
      operation.description = "Dette spil-endpoint anvender OpgaverAPI’s ældre Bearer-token.";
    if (path.startsWith("/Opgaver/") && responses[key]?.[2])
      operation.description = "I eksempelsvaret vises et kort udsnit af datasættet.";
    operation.tags = operation.tags.map(tag => tagNames[tag] || tag);
  }

  async function load() {
    const response = await fetch("/swagger/v1/swagger.json", { headers: { Accept: "application/json" }, cache: "no-cache" });
    if (!response.ok) throw new Error("Swagger returnerede HTTP " + response.status);
    const spec = await response.json();
    for (const [path, methods] of Object.entries(spec.paths)) {
      // Only public gateway resources used in teaching; omit legacy accounts and operations for seeding.
      if (!/^\/(?:api\/|Opgaver\/|LeagueOfLegends(?:\/|$))/.test(path) || /^\/api\/Users(?:\/|$)/i.test(path)) {
        delete spec.paths[path];
        continue;
      }
      for (const [method, operation] of Object.entries(methods)) {
        if (!operation.responses) continue;
        if (operation.security?.some(requirement => "SeedKey" in requirement)) delete methods[method];
        else annotate(path, method, operation);
      }
      if (!Object.values(methods).some(operation => operation.responses)) delete spec.paths[path];
    }
    return spec;
  }

  window.ApiDocsDotnet = { load };
})();
