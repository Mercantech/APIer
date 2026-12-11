import { date, number } from "./chart.js";

// These are excerpts of the source-generated logging methods in Telemetry/TeachingEvents.cs.
const examples = {
  "http.start": ["Kaldet begynder", "Middleware markerer begyndelsen, så alle efterfølgende hændelser kan tidsplaceres.",
    '[LoggerMessage((int)TeachingEvent.HttpStart, LogLevel.Information, "API-kaldet er begyndt")]\ninternal static partial void HttpStart(ILogger log);'],
  "http.finish": ["HTTP-svaret er klar", "Skabelonen gemmer status, varighed og udfald i hvert sit felt. Samme hændelse kan tælles og søges på tværs af kald.",
    '[LoggerMessage(EventId = (int)TeachingEvent.HttpFinish, Message = "API-kaldet sluttede med {status} efter {duration_ms} ms ({outcome})")]\ninternal static partial void HttpFinish(ILogger log, LogLevel level, int status, double duration_ms, string outcome);'],
  "country.query": ["Opslag i MongoDB", "Controlleren registrerer, hvornår søgningen begynder. Hændelsen gemmer kun, at databasen blev forespurgt.",
    '[LoggerMessage((int)TeachingEvent.CountryQuery, LogLevel.Information, "Søger i MongoDB")]\ninternal static partial void CountryQuery(ILogger log);'],
  "country.result": ["Resultat af landeopslaget", "Udfaldet gør det muligt at skelne et tomt søgeresultat fra en fejl i databasekaldet.",
    '[LoggerMessage(EventId = (int)TeachingEvent.CountryResult, Message = "Landesøgningen gav {outcome}")]\ninternal static partial void CountryResult(ILogger log, LogLevel level, string outcome);'],
  "vehicle.validate": ["Validering af opslaget", "Opslagstypen angiver nummerplade eller stelnummer. Selve søgeværdien indgår ikke i hændelsen.",
    '[LoggerMessage((int)TeachingEvent.VehicleValidate, LogLevel.Information, "Validering af opslagstypen {lookup_kind} gav {outcome}")]\ninternal static partial void VehicleValidate(ILogger log, string lookup_kind, string outcome);'],
  "vehicle.query": ["Opslag i PostgreSQL", "Opslagstypen kan sammenlignes på tværs af kald uden at gemme køretøjets identifikator.",
    '[LoggerMessage((int)TeachingEvent.VehicleQuery, LogLevel.Information, "Søger i PostgreSQL med opslagstypen {lookup_kind}")]\ninternal static partial void VehicleQuery(ILogger log, string lookup_kind);'],
  "vehicle.result": ["Resultat af køretøjsopslaget", "Udfaldet angiver blandt andet, om søgningen fandt ét, ingen eller flere match.",
    '[LoggerMessage(EventId = (int)TeachingEvent.VehicleResult, Message = "Køretøjsopslaget af typen {lookup_kind} gav {outcome}")]\ninternal static partial void VehicleResult(ILogger log, LogLevel level, string lookup_kind, string outcome);'],
  "job.start": ["Billedsynkronisering starter", "Et job har sit eget forløb, så arbejdet kan følges, selv om ingen har kaldt et HTTP-endpoint.",
    '[LoggerMessage((int)TeachingEvent.JobStart, LogLevel.Information, "Billedsynkroniseringen er begyndt")]\ninternal static partial void JobStart(ILogger log);'],
  "job.dataset.start": ["Et datasæt startes", "Hvert datasæt har sin egen begyndelse. Tidsforskydningen viser, hvordan delopgaver i samme kørsel overlapper.",
    '[LoggerMessage((int)TeachingEvent.JobDatasetStart, LogLevel.Information, "Starter billedsynkronisering for {dataset}")]\ninternal static partial void JobDatasetStart(ILogger log, string dataset);'],
  "job.dataset": ["Status for et datasæt", "Tællerne viser, hvor mange billeder tjenesten har gemt, og hvor mange der fortsat afventer.",
    '[LoggerMessage(EventId = (int)TeachingEvent.JobDataset, Message = "Datasæt {dataset}: {stored} af {expected} gemt, {missing} mangler ved kilden, {pending} afventer. Udfald: {outcome}")]\ninternal static partial void JobDataset(ILogger log, LogLevel level, string dataset, int stored, int expected, int missing, int pending, string outcome);'],
  "job.finish": ["Billedsynkronisering afsluttes", "Jobbets udfald og varighed viser, om arbejdet blev færdigt i denne kørsel.",
    '[LoggerMessage(EventId = (int)TeachingEvent.JobFinish, Message = "Billedsynkroniseringen sluttede med {outcome} efter {duration_ms} ms")]\ninternal static partial void JobFinish(ILogger log, LogLevel level, string outcome, double duration_ms);']
};

const outcomeLabels = {
  success: "Gennemført", found: "Fundet", missing: "Intet match", ambiguous: "Flere match",
  valid: "Gyldigt opslag", invalid: "Ugyldigt opslag", limited: "For mange kald",
  unauthenticated: "Login påkrævet", forbidden: "Adgang afvist", unavailable: "Utilgængelig",
  error: "Fejl", failed: "Mislykkedes", cancelled: "Afbrudt", redirect: "Viderestillet",
  "client-error": "Klientfejl", complete: "Fuldført", pending: "Afventer nyt forsøg",
  "rate-limited": "Afventer adgang"
};
const levelLabels = {
  Information: "Info", Warning: "Advarsel", Error: "Fejl", Critical: "Kritisk", Debug: "Debug", Trace: "Trace"
};
const datasetLabels = {
  countries: "Lande", pokemon: "Pokémon", minecraft: "Minecraft", rickandmorty: "Rick and Morty"
};
const templateField = /\{([a-z][a-z0-9_]*)\}/g;

function text(tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function relativeTime(milliseconds) {
  if (milliseconds < 1000) return "+" + number(milliseconds) + " ms";
  if (milliseconds < 60000) return "+" + number(milliseconds / 1000) + " s";
  const seconds = Math.floor(milliseconds / 1000);
  return "+" + Math.floor(seconds / 60) + " min " + seconds % 60 + " s";
}

function eventHeading(event, example) {
  const fields = event.fields ?? {};
  const outcome = outcomeLabels[fields.outcome] ?? "";
  const dataset = datasetLabels[fields.dataset] ?? fields.dataset;
  if (event.name === "job.dataset.start" && dataset) return dataset + " starter";
  if (event.name === "job.dataset" && dataset) {
    if (fields.outcome === "complete") return dataset + " er synkroniseret";
    if (fields.outcome === "pending") return dataset + " afventer næste forsøg";
    return outcome ? dataset + " (" + outcome + ")" : dataset;
  }
  if (event.name === "country.result" || event.name === "vehicle.result") {
    const country = event.name === "country.result";
    if (fields.outcome === "found") return country ? "Landet blev fundet" : "Køretøjet blev fundet";
    if (fields.outcome === "missing") return country ? "Ingen lande matchede" : "Ingen køretøjer matchede";
    if (fields.outcome === "ambiguous") return "Opslaget gav flere aktuelle match";
    if (outcome) return (country ? "Landeopslag" : "Køretøjsopslag") + " (" + outcome + ")";
  }
  if (event.name === "http.finish" && Number.isInteger(fields.status))
    return "HTTP " + fields.status + (outcome ? " (" + outcome + ")" : "");
  if (event.name === "job.finish" && outcome) return "Billedsynkronisering (" + outcome + ")";
  return example?.[0] ?? event.name;
}

function makeSummary(event, example) {
  const fields = event.fields ?? {};
  const summary = document.createElement("summary");
  summary.dataset.focusPart = "summary";
  const title = text("span", eventHeading(event, example), "trace-title");
  const key = text("code", event.name, "trace-key");
  const description = document.createElement("span");
  description.className = "trace-description";
  description.append(title, key);
  const meta = document.createElement("span");
  meta.className = "trace-meta";
  if (fields.level) {
    const level = text("span", levelLabels[fields.level] ?? fields.level, "trace-level");
    level.dataset.level = fields.level;
    meta.append(level);
  }
  const time = text("time", Number.isFinite(fields.offset_ms) ? relativeTime(fields.offset_ms) : date(event.at));
  time.dateTime = event.at;
  time.title = date(event.at);
  meta.append(time);
  summary.append(description, meta);
  return summary;
}

// Mark the same named argument in the original C# template and the published JSON response.
function markTemplateFields(code, names) {
  for (const token of code.querySelectorAll(".apier-code-string")) {
    const source = token.textContent;
    const fragments = document.createDocumentFragment();
    let start = 0;
    for (const match of source.matchAll(templateField)) {
      if (!names.includes(match[1])) continue;
      const marker = text("span", match[0]);
      marker.dataset.binding = match[1];
      fragments.append(source.slice(start, match.index), marker);
      start = match.index + match[0].length;
    }
    if (start) {
      fragments.append(source.slice(start));
      token.replaceChildren(fragments);
    }
  }
}

function markJsonFields(code, names) {
  for (const property of code.querySelectorAll(".apier-code-property")) {
    const key = JSON.parse(property.textContent);
    if (!names.includes(key)) continue;
    property.dataset.binding = key;
    const value = property.nextElementSibling?.nextElementSibling;
    if (value) value.dataset.binding = key;
  }
}

function sourcePanel(label, filename, data, language, names) {
  const panel = document.createElement("figure");
  panel.className = "trace-source";
  const header = document.createElement("figcaption");
  header.append(text("strong", label), text("span", filename, "trace-source-name"));
  const block = document.createElement("pre");
  block.dataset.focusPart = language;
  block.setAttribute("aria-label", label + " fra " + filename);
  window.ApierCode.render(block, data, language);
  if (language === "csharp") markTemplateFields(block, names);
  else markJsonFields(block, names);
  panel.append(header, block);
  return panel;
}

function fieldSelector(body, details, names, fields, previousField) {
  const fieldset = document.createElement("fieldset");
  fieldset.className = "trace-fields";
  fieldset.append(text("legend", "Fremhæv et felt i kode og JSON"));
  const buttons = [];
  const tokens = body.querySelectorAll("[data-binding]");
  function select(key) {
    details.dataset.selectedField = key;
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.field === key));
    for (const token of tokens) token.classList.toggle("trace-match", token.dataset.binding === key);
  }
  for (const name of names) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.field = name;
    button.dataset.focusPart = "field-" + name;
    button.append(text("code", name), text("span", String(fields[name])));
    button.setAttribute("aria-label", "Fremhæv " + name + " med værdien " + String(fields[name]));
    button.addEventListener("click", () => select(details.dataset.selectedField === name ? "" : name));
    buttons.push(button);
    fieldset.append(button);
  }
  select(previousField === undefined ? (names.includes("outcome") ? "outcome" : names[0]) :
    names.includes(previousField) ? previousField : "");
  return fieldset;
}

function eventBody(details, event, example, previousField) {
  const body = document.createElement("div");
  body.className = "trace-body";
  const fields = event.fields ?? {};
  if (example) body.append(text("p", example[1], "trace-explanation"));
  const bindings = example ? [...example[2].matchAll(templateField)].map(match => match[1]) : [];
  const names = [...new Set(bindings.filter(key => Object.hasOwn(fields, key)))];
  const comparison = document.createElement("div");
  comparison.className = "trace-comparison";
  if (example) comparison.append(sourcePanel("C#", "TeachingEvents.cs", example[2], "csharp", names));
  comparison.append(sourcePanel("JSON", "Loghændelse", event, "json", names));
  body.append(comparison);
  if (names.length) body.insertBefore(fieldSelector(body, details, names, fields, previousField), comparison);
  if (fields.retry_at) body.append(text("p", "Næste forsøg er planlagt til " + date(fields.retry_at) + ".", "trace-retry"));
  if (/^[a-f0-9]{32}$/.test(fields.previous_run_id ?? "")) {
    const url = new URL(location.href);
    url.searchParams.set("forloeb", fields.previous_run_id);
    const link = text("a", "Åbn det foregående forsøg", "trace-previous");
    link.dataset.focusPart = "previous";
    link.href = url.href;
    body.append(link);
  }
  return body;
}

export function captureEventState(container) {
  const details = [...container.querySelectorAll("details[data-event]")];
  if (!details.length) return undefined;
  const focusedPart = document.activeElement?.closest("[data-focus-part]");
  const focusedEvent = focusedPart?.closest("details[data-event]");
  return {
    opened: details.filter(item => item.open).map(item => item.dataset.event),
    fields: new Map(details.map(item => [item.dataset.event, item.dataset.selectedField])),
    focus: focusedEvent && container.contains(focusedEvent) ? [focusedEvent.dataset.event, focusedPart.dataset.focusPart] : null
  };
}

export function restoreEventFocus(container, state) {
  if (!state?.focus) return;
  const [id, part] = state.focus;
  const details = [...container.querySelectorAll("details[data-event]")].find(item => item.dataset.event === id);
  const target = [...(details?.querySelectorAll("[data-focus-part]") ?? [])].find(item => item.dataset.focusPart === part);
  target?.focus({preventScroll: true});
}

export function renderEvents(events, state) {
  if (!events.length) return text("p", "Der er ingen tilgængelige hændelser i dette forløb.", "trace-empty");
  const list = document.createElement("ol");
  list.className = "trace-steps";
  list.setAttribute("aria-label", "Hændelser i tidsorden");
  const opened = Array.isArray(state) ? state : state?.opened;
  const firstResult = events.findIndex(event => ["country.result", "vehicle.result", "job.dataset"].includes(event.name));
  const firstProblem = events.findIndex(event => ["Warning", "Error", "Critical"].includes(event.fields?.level));
  const initial = firstProblem >= 0 ? firstProblem : Math.max(firstResult, 0);
  const occurrences = new Map();
  events.forEach((event, index) => {
    const example = Object.hasOwn(examples, event.name) ? examples[event.name] : undefined;
    const item = document.createElement("li");
    const details = document.createElement("details");
    const identity = [event.name, event.at, event.fields?.dataset ?? ""].join("|");
    const repeat = occurrences.get(identity) ?? 0;
    occurrences.set(identity, repeat + 1);
    const key = identity + "|" + repeat;
    details.dataset.event = key;
    details.open = opened ? opened.includes(key) : index === initial;
    details.append(makeSummary(event, example));
    let rendered = false;
    function populate() {
      if (!details.open || rendered) return;
      details.append(eventBody(details, event, example, state?.fields?.get(key)));
      rendered = true;
    }
    populate();
    details.addEventListener("toggle", populate);
    item.append(details);
    list.append(item);
  });
  return list;
}
