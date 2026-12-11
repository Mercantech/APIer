import { createChart, date, metrics, number } from "./chart.js";
import { renderEvents, captureEventState, restoreEventFocus } from "./events.js";

const el = (id) => document.getElementById(id);
const api = "/api/v1/logging";
const auth = window.ApierAuth;
const chart = createChart();
const narrow = matchMedia("(max-width:700px)");
const services = { "opgaver-api": "Hoved-API", "opgaver-dmr-http": "Motorregistret" };
const outcomes = { complete: "Gennemført", pending: "Afventer", failed: "Fejlet", cancelled: "Annulleret" };
const reasons = { example: "Eksempelrute", error: "Serverfejl", slow: "Langsomt kald" };
const requests = new Map();
const snapshots = {};
let state,
  overview,
  items = [],
  selected = "",
  gateAction;
let visibleEvents, listSignature, latestMetrics, latestTimelines;
const validId = (id) => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);

function textElement(tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}
function readLocation() {
  const params = new URLSearchParams(location.search);
  const option = (id, name, fallback = "") =>
    Array.from(el(id).options).find((o) => o.value === params.get(name))?.value ?? fallback;
  const id = validId(params.get("forloeb")) ? params.get("forloeb") : "";
  const kind = option("kind", "kind");
  const explicit = params.get("view");
  const path = params.get("route");
  const method = params.get("method");
  return {
    view:
      explicit === "overview" ? "overview" : explicit === "timelines" || id || kind ? "timelines" : "overview",
    id,
    kind,
    days: option("days", "days", "1"),
    service: option("service", "service"),
    metric: Object.hasOwn(metrics, params.get("metric")) ? params.get("metric") : "calls",
    route: path?.startsWith("/") && path.length <= 256 && /^[A-Z]{2,12}$/.test(method || "") ? path : "",
    method: method || "",
  };
}
function urlWith(changes) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(changes)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  url.hash = "";
  return url;
}
function navigate(changes, { focus, top = false } = {}) {
  const url = urlWith(changes);
  if (url.href !== location.href) history.pushState(null, "", url);
  applyLocation();
  if (focus) el(focus).focus({ preventScroll: true });
  if (top) el("workspace").scrollIntoView({ block: "start" });
}
function notice(id, msg) {
  el(id).textContent = msg;
  el(id).hidden = !msg;
}
function cancel(key) {
  requests.get(key)?.abort();
  requests.delete(key);
}
function permit() {
  if (document.body.dataset.access === "open") return;
  document.body.dataset.access = "open";
  el("gate").hidden = true;
  el("pipeline").hidden = true;
  el("public-examples").hidden = true;
  el("workspace").hidden = false;
  el("session-actions").hidden = false;
}
async function fetchData(key, path, apply, onError) {
  cancel(key);
  const controller = new AbortController();
  requests.set(key, controller);
  try {
    const res = await auth.apiFetch(api + path, { signal: controller.signal, cache: "no-store" });
    if (controller.signal.aborted) return;
    if (res.status === 401) {
      auth.logoutLocal();
      return;
    }
    if (res.status === 403) {
      auth.logoutLocal();
      showGate("Denne konto har ikke adgang. Log ind med en Mercantec-konto.", "login");
      return;
    }
    if (!res.ok) {
      onError(res.status);
      return;
    }
    const data = await res.json();
    if (controller.signal.aborted || !auth.isLoggedIn()) return;
    permit();
    apply(data);
  } catch {
    if (controller.signal.aborted) return;
    if (!auth.isLoggedIn()) {
      showGate("Dashboardet kræver Mercantec-login.", "login");
      return;
    }
    onError(0);
  } finally {
    if (requests.get(key) === controller) requests.delete(key);
  }
}
function privateMessage(msg) {
  if (!el("workspace").hidden) return;
  el("gate-msg").textContent = msg;
  gateAction = "retry";
  el("login").textContent = "Prøv igen";
  el("login").hidden = false;
  if (!requests.has("access-check")) {
    // The other store can still serve its view. Reveal navigation only on an authorized success.
    const probe = state.view === "overview" ? "/timelines?limit=1" : "/overview?days=1";
    fetchData(
      "access-check",
      probe,
      () => {},
      () => {},
    );
  }
}
function showGate(message, action) {
  for (const key of requests.keys()) cancel(key);
  overview = null;
  items = [];
  selected = "";
  visibleEvents = null;
  listSignature = null;
  delete snapshots.metrics;
  delete snapshots.list;
  latestMetrics = null;
  latestTimelines = null;
  document.body.removeAttribute("data-access");
  el("workspace").hidden = true;
  el("session-actions").hidden = true;
  el("gate").hidden = false;
  el("pipeline").hidden = false;
  el("public-examples").hidden = false;
  el("metrics-content").hidden = true;
  el("metrics-tables").hidden = true;
  el("copy").hidden = true;
  el("retry-detail").hidden = true;
  chart.clear();
  for (const id of [
    "metric-picker",
    "statuses",
    "job-outcomes",
    "routes-table",
    "timeline-list",
    "detail-content",
    "data-table",
    "chart-value",
    "chart-from",
    "chart-to",
    "scope-name",
    "route-count",
    "metrics-msg",
    "list-msg",
    "last-sync",
  ])
    el(id).replaceChildren();
  el("scope").hidden = true;
  el("detail-title").textContent = "Tidslinje";
  notice("detail-msg", "Vælg et forløb for at se hændelser, kode og JSON-felter.");
  gateAction = action;
  el("gate-msg").textContent = message;
  el("login").textContent = "Log ind med Mercantec";
  el("login").hidden = action !== "login";
}
function selectedExample() {
  if (state.method === "GET" && state.route.toLowerCase() === "/api/countries/name/{commonname}")
    return "country";
  if (state.method === "POST" && state.route.toLowerCase() === "/api/v1/motorregister/lookup") return "vehicle";
  return "";
}
const timeFormat = new Intl.DateTimeFormat("da-DK", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Copenhagen",
});
function syncTime() {
  const time = state.view === "overview" ? latestMetrics : latestTimelines;
  el("last-sync").textContent = time ? "Hentet kl. " + timeFormat.format(time) : "";
}
function loadOverview(refresh) {
  const query = new URLSearchParams({ days: state.days });
  if (state.service) query.set("service", state.service);
  if (state.route) {
    query.set("route", state.route);
    query.set("method", state.method);
  }
  const key = query.toString();
  if (overview && !refresh && snapshots.metrics === key) {
    updateMetrics();
    return;
  }
  if (snapshots.metrics !== key) {
    overview = null;
    latestMetrics = null;
    el("metrics-content").hidden = true;
    el("metrics-tables").hidden = true;
    syncTime();
  }
  snapshots.metrics = key;
  notice("metrics-msg", "Henter målinger …");
  return fetchData(
    "metrics",
    "/overview?" + key,
    (data) => {
      overview = data;
      latestMetrics = new Date();
      syncTime();
      el("metrics-content").hidden = false;
      el("metrics-tables").hidden = false;
      notice("metrics-msg", "");
      el("scope").hidden = !state.route;
      el("scope-name").textContent = state.route ? state.method + " " + state.route : "";
      el("route-timelines").hidden = !selectedExample();
      updateMetrics();
      showBreakdown(
        "statuses",
        data.statuses || [],
        (r) => "HTTP " + r.status,
        (r) => r.calls,
        "Ingen HTTP-svar i perioden.",
      );
      showBreakdown(
        "job-outcomes",
        data.jobs || [],
        (r) => outcomes[r.outcome] || r.outcome,
        (r) => r.runs,
        "Ingen registrerede jobkørsler i perioden.",
      );
      el("job-outcomes").classList.add("job-distribution");
      renderRoutes();
    },
    (status) => {
      const msg =
        status === 429
          ? "Der er sendt mange forespørgsler. Prøv igen om et minut."
          : "Målingerne er utilgængelige. Prøv at opdatere igen.";
      notice("metrics-msg", overview ? msg + " Viser seneste hentning." : msg);
      privateMessage(msg);
    },
  );
}
function updateMetrics() {
  if (!overview) return;
  const root = el("metric-picker");
  for (const [key, def] of Object.entries(metrics)) {
    let button = root.querySelector('[data-metric="' + key + '"]');
    if (!button) {
      button = textElement("button", "", "metric");
      button.type = "button";
      button.dataset.metric = key;
      button.setAttribute("aria-controls", "chart");
      button.append(textElement("small", def.label), textElement("strong", ""));
      root.append(button);
    }
    button.setAttribute("aria-pressed", String(key === state.metric));
    const amount = overview[key === "jobs" ? "jobRuns" : key];
    button.lastElementChild.textContent =
      number(amount) + (key === "p95Ms" && Number.isFinite(amount) ? " ms" : "");
  }
  chart.show(overview, state.metric);
}
function showBreakdown(id, rows, label, amount, emptyMsg) {
  const root = el(id);
  if (!rows.length) {
    root.replaceChildren(textElement("p", emptyMsg, "hint"));
    return;
  }
  const max = Math.max(...rows.map(amount), 1),
    list = textElement("div", "", "breakdown");
  for (const row of rows) {
    const track = textElement("span", "", "bar-track");
    track.setAttribute("aria-hidden", "true");
    const bar = textElement("span", "", "bar-fill");
    bar.style.width = (100 * Math.max(0, amount(row))) / max + "%";
    track.append(bar);
    list.append(textElement("span", label(row)), track, textElement("span", number(amount(row))));
  }
  root.replaceChildren(list);
}
function renderRoutes() {
  const root = el("routes-table"),
    search = el("route-search").value.toLocaleLowerCase("da").trim();
  const all = overview?.routes || [],
    rows = all.filter((r) =>
      [r.route, r.method, r.service, services[r.service]].join(" ").toLocaleLowerCase("da").includes(search),
    );
  el("route-count").textContent = "(" + all.length.toLocaleString("da-DK") + ")";
  if (!rows.length) {
    root.replaceChildren(
      textElement(
        "p",
        search ? "Ingen ruter matcher søgningen." : "Der er endnu ingen ruter med målinger i perioden.",
        "hint",
      ),
    );
    return;
  }
  const focused = root.contains(document.activeElement) ? document.activeElement.dataset.row : null;
  const table = document.createElement("table"),
    head = table.createTHead().insertRow(),
    body = table.createTBody();
  for (const title of ["Rute", "Tjeneste", "Kald", "HTTP-status (antal)", "Svartid p95"]) {
    const th = textElement("th", title);
    th.scope = "col";
    head.append(th);
  }
  for (const r of rows) {
    const row = body.insertRow(),
      button = textElement("button", r.method + " " + r.route, "route-button");
    button.type = "button";
    button.title = "Vis målinger for denne rute";
    button.dataset.row = [r.service, r.method, r.route].join(" ");
    button.addEventListener("click", () => {
      navigate({ view: "overview", service: r.service, method: r.method, route: r.route });
      el("service").focus({ preventScroll: true });
      el("metrics").scrollIntoView();
    });
    row.insertCell().append(button);
    row.insertCell().textContent = services[r.service] || r.service;
    row.insertCell().textContent = number(r.calls);
    row.insertCell().textContent =
      (r.statuses || []).map((s) => s.status + " (" + number(s.calls) + ")").join(", ") || "–";
    row.insertCell().textContent = Number.isFinite(r.p95Ms) ? number(r.p95Ms) + " ms" : "–";
  }
  root.replaceChildren(table);
  if (focused)
    Array.from(root.querySelectorAll("button"))
      .find((b) => b.dataset.row === focused)
      ?.focus({ preventScroll: true });
}
function titleFor(item) {
  if (item?.kind === "job") return "Billedsynkronisering";
  if (item?.route?.toLowerCase() === "/api/countries/name/{commonname}") return "Landeopslag";
  if (item?.route?.toLowerCase() === "/api/v1/motorregister/lookup") return "Køretøjsopslag";
  return item ? [item.method, item.route].filter(Boolean).join(" ") || "API-kald" : "Tidslinje";
}
function linkFor(id) {
  return urlWith({ view: "timelines", forloeb: id });
}
function updateSelected() {
  for (const a of el("timeline-list").querySelectorAll("a")) {
    if (a.dataset.trace === selected) a.setAttribute("aria-current", "true");
    else a.removeAttribute("aria-current");
  }
}
function renderList() {
  const root = el("timeline-list"),
    signature = JSON.stringify(items);
  if (signature === listSignature) {
    updateSelected();
    return;
  }
  listSignature = signature;
  const focused = root.contains(document.activeElement) ? document.activeElement.dataset.trace : null;
  const scroll = root.scrollTop;
  const nodes = items.map((item) => {
    const li = document.createElement("li"),
      link = document.createElement("a");
    link.href = linkFor(item.id);
    link.dataset.trace = item.id;
    const tag = textElement(
      "span",
      Number.isFinite(item.status) ? item.status : outcomes[item.outcome] || item.outcome || "",
      "tag",
    );
    tag.dataset.tone =
      item.status >= 500 || item.outcome === "failed"
        ? "error"
        : item.status >= 400 || item.outcome === "pending"
          ? "warn"
          : "good";
    const meta = [
      date(item.at),
      reasons[item.reason],
      Number.isFinite(item.durationMs) ? number(item.durationMs) + " ms" : "",
    ];
    link.append(
      textElement("span", titleFor(item), "run-route"),
      tag,
      textElement("span", meta.filter(Boolean).join(" / "), "run-meta"),
    );
    li.append(link);
    return li;
  });
  root.replaceChildren(...nodes);
  root.scrollTop = scroll;
  updateSelected();
  if (focused) root.querySelector('[data-trace="' + focused + '"]')?.focus({ preventScroll: true });
}
function clearDetail() {
  cancel("detail");
  selected = "";
  visibleEvents = null;
  el("copy").hidden = true;
  el("retry-detail").hidden = true;
  el("detail-content").replaceChildren();
  el("detail-title").textContent = "Tidslinje";
  notice("detail-msg", "Vælg et forløb for at se hændelser, kode og JSON-felter.");
  updateSelected();
}
function loadList(refresh) {
  const kind = state.kind,
    example = kind === "country" || kind === "vehicle";
  const changed = snapshots.list !== kind;
  if (changed) {
    cancel("list");
    items = [];
    listSignature = null;
    latestTimelines = null;
    syncTime();
    renderList();
    clearDetail();
    snapshots.list = kind;
  }
  if (!refresh && !changed && latestTimelines) {
    chooseDetail(false);
    return;
  }
  notice("list-msg", "Henter seneste forløb …");
  const query = new URLSearchParams({ limit: 50 });
  if (kind) query.set("kind", example ? "http" : kind);
  if (example) query.set("example", kind);
  fetchData(
    "list",
    "/timelines?" + query,
    (data) => {
      items = (data.items || []).filter((r) => validId(r.id));
      latestTimelines = new Date();
      syncTime();
      renderList();
      notice("list-msg", items.length ? "" : "Ingen gemte forløb i dette udvalg endnu.");
      if (!items.length && example) {
        const link = textElement("a", kind === "country" ? "Åbn landedemoen" : "Åbn køretøjsopslaget");
        link.href = kind === "country" ? "/demo/countries/" : "/demo/motorregister/#opslag";
        el("list-msg").append(" ", link);
      }
      chooseDetail(false);
    },
    (status) => {
      const msg =
        status === 429
          ? "Der er sendt mange forespørgsler. Prøv igen om et minut."
          : "Listen kunne ikke hentes. Prøv at opdatere igen.";
      notice("list-msg", msg);
      privateMessage(msg);
    },
  );
  chooseDetail(refresh);
}
function chooseDetail(refresh) {
  const id =
    state.id || (!narrow.matches ? (items.some((r) => r.id === selected) ? selected : items[0]?.id) : "");
  el("inspector").dataset.detail = String(Boolean(state.id));
  if (!id) {
    if (selected) clearDetail();
    return;
  }
  if (id !== selected || refresh || (!visibleEvents && !requests.has("detail"))) loadDetail(id);
}
function loadDetail(id) {
  const same = selected === id;
  if (!same) clearDetail();
  selected = id;
  updateSelected();
  const item = items.find((r) => r.id === id);
  if (!same || item) el("detail-title").textContent = titleFor(item);
  el("retry-detail").hidden = true;
  notice("detail-msg", "Henter hændelser …");
  fetchData(
    "detail",
    "/timelines/" + id,
    (data) => {
      const events = data.events || [],
        name = events.find((e) => e.fields?.route)?.fields;
      const route = item?.route || name?.route;
      const method = item?.method || name?.method;
      el("detail-title").textContent = titleFor(
        item || (route ? { kind: method === "JOB" ? "job" : "http", method, route } : null),
      );
      const signature = JSON.stringify(events);
      const container = el("detail-content");
      if (visibleEvents !== signature) {
        const previous =
          same && container.querySelector("details[data-event]") ? captureEventState(container) : undefined;
        const source = method === "JOB" ? "Baggrundsjob" : [method, route].filter(Boolean).join(" ");
        const meta = textElement(
          "p",
          [source, date(item?.at || events[0]?.at)].filter(Boolean).join(" / "),
          "detail-meta",
        );
        container.replaceChildren(meta, renderEvents(events, previous));
        if (previous) restoreEventFocus(container, previous);
        visibleEvents = signature;
      }
      el("copy").hidden = false;
      notice("detail-msg", "");
    },
    (status) => {
      let msg = "Hændelserne kunne ikke hentes. Prøv at opdatere igen.";
      if (status === 404) {
        visibleEvents = null;
        el("copy").hidden = true;
        el("detail-content").replaceChildren();
        msg = "Dette forløb findes ikke længere. Detaljer udløber efter 30 dage.";
      }
      el("retry-detail").hidden = status === 404;
      notice("detail-msg", msg);
      privateMessage(msg);
    },
  );
}
function setViewControls() {
  el("metrics").hidden = state.view !== "overview";
  el("timelines").hidden = state.view !== "timelines";
  for (const a of document.querySelectorAll("[data-view]")) {
    a.href = urlWith({ view: a.dataset.view });
    if (a.dataset.view === state.view) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  for (const a of document.querySelectorAll("[data-example]"))
    a.href = urlWith({ view: "timelines", kind: a.dataset.example, forloeb: "" });
  for (const id of ["days", "kind", "service"]) el(id).value = state[id];
  syncTime();
}
function applyLocation(refresh = false) {
  cancel("access-check");
  const previous = state;
  state = readLocation();
  setViewControls();
  if (!auth?.isLoggedIn()) {
    showGate("Dashboardet kræver Mercantec-login.", "login");
    return;
  }
  if (el("workspace").hidden) {
    gateAction = "loading";
    el("login").hidden = true;
    el("gate-msg").textContent = "Kontrollerer adgang …";
  }
  if (state.view === "overview") {
    cancel("list");
    cancel("detail");
    loadOverview(refresh);
    return;
  }
  cancel("metrics");
  if (previous && state.id !== previous.id && !state.id) clearDetail();
  loadList(refresh);
}
function simpleClick(event) {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}
function openExample(kind) {
  navigate({ view: "timelines", kind, forloeb: "" }, { focus: "kind", top: true });
}
el("login").addEventListener("click", async () => {
  if (gateAction === "retry") {
    applyLocation(true);
    return;
  }
  try {
    await auth.beginLogin(location.pathname + location.search);
  } catch {
    el("gate-msg").textContent = "Login kunne ikke startes. Prøv igen.";
  }
});
for (const link of document.querySelectorAll("[data-entry]"))
  link.addEventListener("click", async (e) => {
    if (!simpleClick(e)) return;
    e.preventDefault();
    if (auth?.isLoggedIn()) {
      openExample(link.dataset.entry);
      return;
    }
    try {
      const target = new URL(link.href);
      await auth.beginLogin(target.pathname + target.search);
    } catch {
      el("gate-msg").textContent = "Login kunne ikke startes. Prøv igen.";
    }
  });
el("logout").addEventListener("click", () => auth.logoutLocal());
window.addEventListener("apier:logout", () => showGate("Dashboardet kræver Mercantec-login.", "login"));
window.addEventListener("pagehide", () => showGate("Kontrollerer adgang …", "loading"));
window.addEventListener("pageshow", (e) => {
  if (e.persisted) applyLocation(true);
});
window.addEventListener("popstate", () => applyLocation());
narrow.addEventListener("change", () => {
  if (state?.view === "timelines" && auth?.isLoggedIn() && !el("workspace").hidden) chooseDetail(false);
});
el("refresh").addEventListener("click", () => applyLocation(true));
el("retry-detail").addEventListener("click", () => {
  if (!validId(selected)) return;
  el("detail").focus({ preventScroll: true });
  loadDetail(selected);
});
for (const a of document.querySelectorAll("[data-view]"))
  a.addEventListener("click", (e) => {
    if (simpleClick(e)) {
      e.preventDefault();
      navigate({ view: a.dataset.view });
    }
  });
for (const a of document.querySelectorAll("[data-example]"))
  a.addEventListener("click", (e) => {
    if (simpleClick(e)) {
      e.preventDefault();
      openExample(a.dataset.example);
    }
  });
el("days").addEventListener("change", () => navigate({ view: "overview", days: el("days").value }));
el("service").addEventListener("change", () =>
  navigate({ view: "overview", service: el("service").value, route: "", method: "" }),
);
el("clear-route").addEventListener("click", () => {
  navigate({ route: "", method: "" });
  el("service").focus({ preventScroll: true });
});
el("route-timelines").addEventListener("click", () => openExample(selectedExample()));
el("kind").addEventListener("change", () => navigate({ view: "timelines", kind: el("kind").value, forloeb: "" }));
el("metric-picker").addEventListener("click", (e) => {
  const key = e.target.closest("[data-metric]")?.dataset.metric;
  if (Object.hasOwn(metrics, key)) navigate({ view: "overview", metric: key });
});
el("route-search").addEventListener("input", renderRoutes);
el("timeline-list").addEventListener("click", (e) => {
  const a = e.target.closest("a[data-trace]");
  if (!a || !simpleClick(e)) return;
  e.preventDefault();
  navigate({ view: "timelines", forloeb: a.dataset.trace }, { focus: "detail" });
  if (narrow.matches) el("detail").scrollIntoView({ block: "start" });
});
el("back-to-list").addEventListener("click", () => {
  const id = state.id;
  navigate({ view: "timelines", forloeb: "" });
  (el("timeline-list").querySelector('[data-trace="' + id + '"]') || el("list-title")).focus({
    preventScroll: true,
  });
  el("list-title").scrollIntoView({ block: "start" });
});
el("copy").addEventListener("click", async () => {
  if (!validId(selected)) return;
  const url = linkFor(selected);
  try {
    await navigator.clipboard.writeText(url.href);
    notice("detail-msg", "Linket er kopieret.");
  } catch {
    history.replaceState(null, "", url);
    state = readLocation();
    notice("detail-msg", "Kopiér linket fra adresselinjen.");
  }
});
applyLocation();
