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
function text(tag, value) { const el = document.createElement(tag); el.textContent = value; return el; }
function code(value, language) {
  const block = document.createElement("pre"); window.ApierCode.render(block,value,language); return block;
}
export function renderEvents(events, opened) {
  const list = document.createElement("ol"); list.className = "event-log";
  const firstDomain = events.findIndex(e=>["country.result","vehicle.result","job.dataset"].includes(e.name));
  events.forEach((event,index)=>{
    const example = Object.hasOwn(examples,event.name) ? examples[event.name] : undefined;
    const li = document.createElement("li"), details = document.createElement("details");
    const id = event.name + "_" + index;
    details.dataset.event = id; details.open = opened ? opened.includes(id) : index === (firstDomain >= 0 ? firstDomain : 0);
    const summary = text("summary",example?.[0] || event.name);
    const timestamp = text("time",Number.isFinite(event.fields?.offset_ms) ? "+"+number(event.fields.offset_ms)+" ms" : date(event.at));
    timestamp.dateTime = event.at; summary.append(timestamp); details.append(summary);
    if (event.fields?.level) summary.append(text("small",event.fields.level));
    if (example) details.append(text("p",example[1]),text("h4","C# i TeachingEvents.cs"),code(example[2],"csharp"));
    details.append(text("h4","Struktureret hændelse"),code({event:event.name,at:event.at,...event.fields},"json"));
    if (event.fields?.retry_at) details.append(text("p","Næste forsøg er planlagt til "+date(event.fields.retry_at)+"."));
    const previousId=event.fields?.previous_run_id;
    if (/^[a-f0-9]{32}$/.test(previousId || "")) {
      const url = new URL(location.href); url.searchParams.set("forloeb",previousId);
      const link=text("a","Åbn det foregående forsøg"); link.href=url; details.append(link);
    }
    li.append(details); list.append(li);
  });
  return list;
}
