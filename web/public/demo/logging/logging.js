import { createChart, date, metrics, number } from "./chart.js";
import { renderEvents } from "./events.js";

const el = id => document.getElementById(id);
const api = "/api/v1/logging";
const auth = window.ApierAuth;
const chart = createChart();
const params = new URLSearchParams(location.search);
const services = { "opgaver-api": "Hoved-API", "opgaver-dmr-http": "Motorregistret" };
const outcomes = { complete:"Gennemført", pending:"Afventer", failed:"Fejlet", cancelled:"Annulleret" };
const reasons = { example: "Eksempelrute", error: "Fejlkald", slow: "Langsomt kald", job: "Baggrundsjob" };
const validId = id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
let overview, items = [], selected = "", metric = "calls", filter, gateAction;
const requests = new Map();

function textElement(tag, value, className) {
  const node = document.createElement(tag); node.textContent = value;
  if (className) node.className = className;
  return node;
}
function setParam(key, value) {
  const url = new URL(location.href);
  if (value) url.searchParams.set(key, value); else url.searchParams.delete(key);
  history.replaceState(null, "", url);
}
function choice(id, value) {
  if ([...el(id).options].some(o => o.value === value)) el(id).value = value;
}
choice("days",params.get("days")); choice("kind",params.get("kind")); choice("service",params.get("service"));
if (Object.hasOwn(metrics,params.get("metric"))) metric = params.get("metric");
if (params.get("route")?.length <= 220 && /^[A-Z]{2,12}$/.test(params.get("method") || "")) {
  filter = { route:params.get("route"), method:params.get("method") };
}
function cancel(key) { requests.get(key)?.abort(); requests.delete(key); }
async function fetchData(key, path, apply, onError) {
  cancel(key);
  const controller = new AbortController(); requests.set(key,controller);
  try {
    const res = await auth.apiFetch(api + path,{signal:controller.signal,cache:"no-store"});
    if (controller.signal.aborted) return;
    if (res.status === 401) { auth.logoutLocal(); return; }
    if (res.status === 403) { showGate("Denne konto har ikke adgang. Log ind med en Mercantec-konto.", "login"); return; }
    if (!res.ok) { onError(res.status); return; }
    const data = await res.json();
    if (controller.signal.aborted || !auth.isLoggedIn()) return;
    el("gate").hidden = true; el("workspace").hidden = false; el("session-actions").hidden = false;
    apply(data);
  } catch {
    if (controller.signal.aborted) return;
    if (!auth.isLoggedIn()) { showGate("Log ind for at åbne platformens egne målinger og tidslinjer.", "login"); return; }
    onError(0);
  } finally { if (requests.get(key) === controller) requests.delete(key); }
}
function notice(id, msg) { el(id).textContent = msg; el(id).hidden = !msg; }
function selectedExample() {
  const path = filter?.route.toLowerCase();
  if (filter?.method === "GET" && path === "/api/countries/name/{commonname}") return "country";
  if (filter?.method === "POST" && path === "/api/v1/motorregister/lookup") return "vehicle";
  return "";
}
function privateMessage(msg) {
  if (!el("workspace").hidden) return;
  el("gate-title").textContent = "Data kunne ikke hentes"; el("gate-msg").textContent = msg;
  gateAction = "retry"; el("login").textContent = "Prøv igen"; el("login").hidden = false;
}
function showGate(message, action) {
  for (const key of requests.keys()) cancel(key);
  overview = null; items = []; selected = ""; chart.clear();
  el("workspace").hidden = true; el("session-actions").hidden = true; el("gate").hidden = false;
  el("metrics-content").hidden = true; el("copy").hidden = true;
  for (const id of ["metric-picker","statuses","job-outcomes","routes-table","timeline-list","detail-content","data-table","chart-value","chart-from","chart-to","scope-name","route-count"]) el(id).replaceChildren();
  el("scope").hidden = true; el("detail-title").textContent = "Tidslinje"; notice("detail-msg","Vælg et forløb for at se hændelser, kode og JSON-felter.");
  gateAction = action; el("gate-title").textContent = action === "login" ? "Adgang med Mercantec-login" : "Åbner dashboardet";
  el("gate-msg").textContent = message; el("login").textContent = "Log ind med Mercantec"; el("login").hidden = action !== "login";
}
function loadOverview({clear = false} = {}) {
  const query = new URLSearchParams({days:el("days").value});
  if (el("service").value) query.set("service",el("service").value);
  if (filter) { query.set("route",filter.route); query.set("method",filter.method); }
  if (clear) { overview = null; el("metrics-content").hidden = true; }
  notice("metrics-msg","Henter målinger …");
  return fetchData("metrics","/overview?"+query,data=>{
    overview = data; el("metrics-content").hidden = false; notice("metrics-msg","");
    el("scope").hidden = !filter; el("scope-name").textContent = filter ? filter.method + " " + filter.route : "";
    el("route-timelines").hidden = !selectedExample();
    updateMetrics(); showBreakdown("statuses",data.statuses || [], r => "HTTP "+r.status,r=>r.calls,"Ingen HTTP-svar i perioden.");
    showBreakdown("job-outcomes",data.jobs || [],r=>outcomes[r.outcome] || r.outcome,r=>r.runs,"Ingen registrerede jobkørsler i perioden.");
    el("job-outcomes").classList.add("job-distribution"); renderRoutes();
  },status => {
    const msg = status === 429 ? "Der er sendt mange forespørgsler. Prøv igen om et minut." : "Prometheus-målingerne er utilgængelige. Prøv at opdatere igen.";
    notice("metrics-msg",overview ? msg + " Viser seneste hentning." : msg); privateMessage(msg);
  });
}
function updateMetrics() {
  if (!overview) return;
  const nodes=[];
  for (const [key,def] of Object.entries(metrics)) {
    const button = textElement("button","","metric"); button.type="button"; button.dataset.metric = key;
    button.setAttribute("aria-pressed",String(key === metric)); button.setAttribute("aria-controls","chart");
    const amount = overview[key === "jobs" ? "jobRuns" : key];
    button.append(textElement("small",def.label),textElement("strong",number(amount)+(key==="p95Ms" && Number.isFinite(amount) ? " ms" : "")));
    nodes.push(button);
  }
  const wasFocused = el("metric-picker").contains(document.activeElement);
  el("metric-picker").replaceChildren(...nodes); if (wasFocused) nodes.find(n=>n.dataset.metric === metric)?.focus();
  chart.show(overview,metric);
}
function showBreakdown(id, rows, label, amount, emptyMsg) {
  const root=el(id); root.replaceChildren();
  if (!rows.length) { root.append(textElement("p",emptyMsg,"hint")); return; }
  const max=Math.max(...rows.map(amount),1), list=textElement("div","","breakdown");
  for (const row of rows) {
    const track=textElement("span","","bar-track"); track.setAttribute("aria-hidden","true");
    const bar=textElement("span","","bar-fill"); bar.style.width = (100 * Math.max(0,amount(row)) / max)+"%"; track.append(bar);
    list.append(textElement("span",label(row)),track,textElement("span",number(amount(row))));
  }
  root.append(list);
}
function clearRoute() {
  filter=undefined; for (const key of ["route","method"]) setParam(key,"");
}
function renderRoutes() {
  const root=el("routes-table"), search=el("route-search").value.toLocaleLowerCase("da").trim();
  const all=overview?.routes || [], rows=all.filter(r=>[r.route,r.method,r.service,services[r.service]].join(" ").toLocaleLowerCase("da").includes(search));
  el("route-count").textContent = "(" + all.length.toLocaleString("da-DK") + ")";
  if (!rows.length) { root.replaceChildren(textElement("p",search ? "Ingen ruter matcher søgningen." : "Der er endnu ingen ruter med målinger i perioden.","hint")); return; }
  const table=document.createElement("table"), head=table.createTHead().insertRow(), body=table.createTBody();
  for (const title of ["Rute","Tjeneste","Kald","HTTP-status (antal)","Svartid p95"]) { const th=textElement("th",title); th.scope="col"; head.append(th); }
  for (const r of rows) {
    const row=body.insertRow(), button=textElement("button",r.method+" "+r.route,"route-button"); button.type="button";
    button.title="Vis målinger for denne rute";
    button.addEventListener("click",()=>{ filter={route:r.route,method:r.method}; choice("service",r.service); setParam("service",el("service").value);
      setParam("route",r.route); setParam("method",r.method); loadOverview({clear:true}); el("metrics").scrollIntoView(); });
    row.insertCell().append(button); row.insertCell().textContent=services[r.service] || r.service;
    row.insertCell().textContent=number(r.calls); row.insertCell().textContent=(r.statuses || []).map(s=>s.status+" ("+number(s.calls)+")").join(", ") || "–";
    row.insertCell().textContent=Number.isFinite(r.p95Ms) ? number(r.p95Ms)+" ms" : "–";
  }
  root.replaceChildren(table);
}
function titleFor(item) {
  if (item?.kind === "job") return "Billedsynkronisering";
  return item ? [item.method,item.route].filter(Boolean).join(" ") || "API-kald" : "Tidslinje";
}
function linkFor(id) { const url=new URL(location.href); url.searchParams.set("forloeb",id); url.hash=""; return url; }
function renderList() {
  const nodes=items.map(item=>{
    const li=document.createElement("li"), link=document.createElement("a");
    link.href=linkFor(item.id); link.dataset.trace=item.id; if (selected === item.id) link.setAttribute("aria-current","true");
    link.append(textElement("span",titleFor(item),"run-route"),textElement("span",Number.isFinite(item.status)&&item.kind!=="job" ? item.status : (outcomes[item.outcome] || item.outcome || ""),"tag"));
    const meta=[date(item.at), reasons[item.reason] || (item.kind==="job"?"Baggrundsjob":""), Number.isFinite(item.durationMs) ? number(item.durationMs)+" ms":""];
    link.append(textElement("span",meta.filter(Boolean).join(" / "),"run-meta")); li.append(link); return li;
  });
  el("timeline-list").replaceChildren(...nodes);
}
function loadList({clear = false}={}) {
  if (clear) {items=[];renderList();}
  notice("list-msg","Henter seneste forløb …");
  const kind=el("kind").value;
  const query=new URLSearchParams({limit:50});
  const example=kind==="country" || kind==="vehicle";
  if (kind) query.set("kind",example ? "http" : kind);
  if (example) query.set("example",kind);
  return fetchData("list","/timelines?"+query,data=>{
    items=(data.items || []).filter(r=>validId(r.id));
    notice("list-msg",items.length ? "" : "Ingen gemte forløb i dette udvalg endnu.");
    if (!items.length && example) {
      const link=textElement("a",kind==="country" ? "Åbn landedemoen" : "Åbn køretøjsopslaget");
      link.href=kind==="country" ? "/demo/countries/" : "/demo/motorregister/#opslag";
      el("list-msg").append(" ",link);
    }
    renderList();
    const id=new URL(location.href).searchParams.get("forloeb");
    if (!selected) {
      if (validId(id)) loadDetail(id);
      else if (items.length) loadDetail(items[0].id);
    }
  },status=>{const msg=status===429 ? "Der er sendt mange forespørgsler. Prøv igen om et minut." : "Loki kunne ikke levere listen. Prøv at opdatere igen.";notice("list-msg",msg);privateMessage(msg);});
}
function loadDetail(id,{focus=false}={}) {
  if (!validId(id)) return;
  const same = selected === id;
  selected=id;
  el("timeline-list").querySelectorAll("a").forEach(a=> { if (a.dataset.trace===id) a.setAttribute("aria-current","true"); else a.removeAttribute("aria-current"); });
  const item=items.find(r=>r.id===id);el("detail-title").textContent=titleFor(item);
  if (!same) el("detail-content").replaceChildren();
  notice("detail-msg","Henter hændelser …"); el("copy").hidden=true;
  if (focus) {el("detail").focus({preventScroll:true});if (window.matchMedia("(max-width:760px)").matches) el("detail").scrollIntoView({block:"start"});}
  return fetchData("detail","/timelines/"+id,data=>{
    const events=data.events || [], name=events.find(e=>e.fields?.route)?.fields;
    if (!item && name) el("detail-title").textContent=titleFor({kind:name.method==="JOB"?"job":"http",method:name.method,route:name.route});
    el("copy").hidden=false;
    const previousEvents = same && el("detail-content").querySelector("details[data-event]");
    const opened = previousEvents
      ? [...el("detail-content").querySelectorAll("details[open]")].map(d => d.dataset.event)
      : undefined;
    el("detail-content").replaceChildren(textElement("p",date(item?.at || events[0]?.at)+" / "+id,"detail-meta"),renderEvents(events,opened));
    notice("detail-msg",events.length?"":"Der er endnu ingen hændelser for dette forløb.");
  },status=>{el("detail-content").replaceChildren();notice("detail-msg",status===404 ?
    "Dette forløb findes ikke længere. Detaljer udløber efter 30 dage." : "Hændelserne kunne ikke hentes. Prøv at opdatere igen.");});
}

function load() {
  if (!auth?.isLoggedIn()) {showGate("Log ind for at åbne platformens egne målinger og tidslinjer.","login");return;}
  if (el("workspace").hidden) showGate("Henter målinger og gemte forløb …","loading");
  loadOverview(); loadList();
  const id = selected || new URL(location.href).searchParams.get("forloeb");
  if (validId(id)) loadDetail(id);
}
el("login").addEventListener("click",async()=>{
  if (gateAction === "retry") {load();return;}
  try {await auth.beginLogin(location.pathname+location.search);}
  catch {el("gate-msg").textContent="Login kunne ikke startes. Prøv igen.";}
});
el("logout").addEventListener("click",()=>auth.logoutLocal());
window.addEventListener("apier:logout",()=>showGate("Log ind for at åbne platformens egne målinger og tidslinjer.","login"));
window.addEventListener("pagehide",()=>showGate("Kontrollerer adgang …","loading"));
window.addEventListener("pageshow",e=>{if (e.persisted) load();});
el("refresh").addEventListener("click",load);
el("days").addEventListener("change",()=>{setParam("days",el("days").value);loadOverview({clear:true});});
el("service").addEventListener("change",()=>{setParam("service",el("service").value);clearRoute();loadOverview({clear:true});});
el("clear-route").addEventListener("click",()=>{clearRoute();loadOverview({clear:true});});
el("route-timelines").addEventListener("click",()=>{
  const example=selectedExample();
  if (!example) return;
  el("kind").value=example;el("kind").dispatchEvent(new Event("change"));
  el("timelines").scrollIntoView();el("kind").focus({preventScroll:true});
});
el("kind").addEventListener("change",()=>{setParam("kind",el("kind").value);setParam("forloeb","");selected="";cancel("detail");
  el("detail-content").replaceChildren();el("detail-title").textContent="Tidslinje";el("copy").hidden=true;notice("detail-msg","Vælg et forløb.");loadList({clear:true});});
el("metric-picker").addEventListener("click",e=>{const key=e.target.closest("[data-metric]")?.dataset.metric;
  if (Object.hasOwn(metrics,key)) {metric=key;setParam("metric",key);updateMetrics();}});
el("route-search").addEventListener("input",renderRoutes);
el("timeline-list").addEventListener("click",e=>{
  const link=e.target.closest("a[data-trace]");if(!link || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button!==0) return;
  e.preventDefault();setParam("forloeb",link.dataset.trace);loadDetail(link.dataset.trace,{focus:true});
});
el("copy").addEventListener("click",async()=>{
  if (!validId(selected)) return;
  const url=linkFor(selected);setParam("forloeb",selected);
  try {await navigator.clipboard.writeText(url.href); notice("detail-msg","Linket er kopieret.");}
  catch {notice("detail-msg","Kopiér linket fra adresselinjen.");}
});
load();
