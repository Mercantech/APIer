import { displayRows, includeHealth, statsLink } from "../../stats/traffic.js";

(() => {
  "use strict";

  const byId = id => document.getElementById(id);
  const refresh = byId("usage-refresh");
  const filter = byId("usage-filter");
  const status = byId("usage-status");
  const error = byId("usage-error");
  const topicsHost = byId("usage-topics");
  const numbers = new Intl.NumberFormat("da-DK");
  const percentages = new Intl.NumberFormat("da-DK", { style: "percent", maximumFractionDigits: 1 });
  const names = new Intl.Collator("da-DK", { numeric: true });
  const zone = "Europe/Copenhagen";
  const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  const weekday = new Intl.DateTimeFormat("da-DK", { timeZone: "UTC", weekday: "short" });
  const longDay = new Intl.DateTimeFormat("da-DK", { timeZone: "UTC", dateStyle: "full" });
  const timestamp = new Intl.DateTimeFormat("da-DK", { timeZone: zone, dateStyle: "medium", timeStyle: "medium" });
  let snapshot;
  let fetching = false;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function text(id, value) {
    const target = byId(id);
    if (target) target.textContent = value;
  }

  function percent(fraction) {
    return fraction > 0 && fraction < 0.001 ? "< 0,1 %" : percentages.format(fraction);
  }

  function readSnapshot(body, fetchedAt) {
    if (!Array.isArray(body?.endpoints)) throw new Error("Ugyldigt statistikformat");
    const rows = body.endpoints.map(row => {
      if (!row || typeof row.path !== "string" || !row.path.startsWith("/") || typeof row.method !== "string"
          || !row.method || !Number.isSafeInteger(row.calls) || row.calls < 0) throw new Error("Ugyldig rute");
      const last = row.lastCalledAt == null ? null : Date.parse(row.lastCalledAt);
      if (last !== null && !Number.isFinite(last)) throw new Error("Ugyldigt tidspunkt");
      const category = row.category || "other";
      const title = row.categoryTitle || (category === "other" ? "Øvrige" : category);
      if (typeof category !== "string" || typeof title !== "string") throw new Error("Ugyldigt emne");
      return { path: row.path, method: row.method.toUpperCase(), calls: row.calls, last, category, title };
    });
    const total = rows.reduce((sum, row) => sum + row.calls, 0);
    if (!Number.isSafeInteger(total)) throw new Error("Samlet kaldstal uden for interval");
    return { allRows: rows, fetchedAt };
  }

  function updateScope() {
    if (!snapshot) return;
    const rows = displayRows(snapshot.allRows);
    const topics = new Map();
    for (const row of rows) {
      if (!topics.has(row.category)) topics.set(row.category, { key: row.category, title: row.title, calls: 0 });
      topics.get(row.category).calls += row.calls;
    }
    snapshot.rows = rows;
    snapshot.topics = topics;
    renderTopics();
    renderSelection();
  }

  function bar(value, max, vertical = false) {
    const track = element("span", vertical ? "day-track" : "chart-track");
    track.setAttribute("aria-hidden", "true");
    const fill = element("span", vertical ? "day-fill" : "chart-fill");
    const extent = (max > 0 ? 100 * value / max : 0) + "%";
    fill.style.setProperty(vertical ? "height" : "width", extent);
    track.append(fill);
    return track;
  }

  function renderRows(host, rows, message) {
    host.replaceChildren(...(rows.length ? rows : [element("p", "chart-empty", message)]));
  }

  function routeName(row) {
    const name = element("span", "route-name");
    const method = element("span", "verb", row.method);
    method.dataset.method = row.method;
    name.append(method, element("code", null, row.path));
    return name;
  }

  function renderTopics() {
    const selected = snapshot.topics.has(filter.value) ? filter.value : new URLSearchParams(location.search).get("category");
    const topics = [...snapshot.topics.values()].sort((a, b) => names.compare(a.title, b.title));
    filter.replaceChildren(new Option("Alle emner", ""), ...topics.map(t => new Option(t.title, t.key)));
    filter.value = snapshot.topics.has(selected) ? selected : "";
    filter.disabled = topics.length === 0;
    topics.sort((a, b) => b.calls - a.calls || names.compare(a.title, b.title));
    const max = topics[0]?.calls || 0;
    const focusKey = topicsHost.contains(document.activeElement) ? document.activeElement.dataset.category : null;
    const buttons = topics.map(t => {
      const button = element("button", "topic-row");
      button.type = "button";
      button.dataset.category = t.key;
      button.setAttribute("aria-label", t.title + ", " + numbers.format(t.calls) + " kald");
      button.append(element("span", "chart-label", t.title), bar(t.calls, max), element("span", "chart-value", numbers.format(t.calls)));
      return button;
    });
    renderRows(topicsHost, buttons, "Der er endnu ingen emner i statistikken.");
    if (focusKey) buttons.find(button => button.dataset.category === focusKey)?.focus({ preventScroll: true });
  }

  function renderMethods(rows, total) {
    const calls = new Map();
    for (const row of rows) calls.set(row.method, (calls.get(row.method) || 0) + row.calls);
    const methods = [...calls].sort(([a, x], [b, y]) => y - x || names.compare(a, b));
    renderRows(byId("usage-methods"), methods.map(([method, count]) => {
      const group = element("div", "method-row");
      const value = numbers.format(count) + (total ? " (" + percent(count / total) + ")" : "");
      group.append(element("span", "chart-label", method), bar(count, total), element("span", "chart-value", value));
      return group;
    }), "Der er ingen HTTP-metoder i dette udvalg.");
  }

  function renderRanks(rows) {
    const order = (a, b) => names.compare(a.path, b.path) || names.compare(a.method, b.method);
    const used = rows.filter(row => row.calls > 0);
    const top = used.sort((a, b) => b.calls - a.calls || order(a, b)).slice(0, 5);
    renderRows(byId("usage-routes"), top.map(route => {
      const item = element("div", "route-row");
      item.append(routeName(route), bar(route.calls, top[0].calls), element("span", "chart-value", numbers.format(route.calls)));
      return item;
    }), "Der er endnu ingen registrerede kald i dette udvalg.");
    const latest = used.filter(row => row.last !== null).sort((a, b) => b.last - a.last || order(a, b)).slice(0, 6);
    renderRows(byId("usage-latest"), latest.map(route => {
      const item = element("div", "latest-row");
      const time = element("time", null, timestamp.format(route.last));
      time.dateTime = new Date(route.last).toISOString();
      item.append(routeName(route), time);
      return item;
    }), "Ingen ruter i dette udvalg har et registreret kaldetidspunkt.");
  }

  function renderWeek(rows) {
    // Work in calendar dates: Danish days can have 23 or 25 hours across a clock change.
    const today = calendar.format(snapshot.fetchedAt);
    const day = new Date(today + "T12:00:00Z");
    day.setUTCDate(day.getUTCDate() - 6);
    const days = new Map();
    for (let i = 0; i < 7; i++) {
      days.set(day.toISOString().slice(0, 10), { date: day.getTime(), count: 0 });
      day.setUTCDate(day.getUTCDate() + 1);
    }
    for (const row of rows) {
      if (row.calls === 0 || row.last === null) continue;
      const bucket = days.get(calendar.format(row.last));
      if (bucket) bucket.count++;
    }
    const buckets = [...days.values()];
    const max = Math.max(...buckets.map(b => b.count));
    byId("usage-week").replaceChildren(...buckets.map(({ date, count }) => {
      const column = element("div", "day-col");
      const label = longDay.format(date) + ", " + numbers.format(count) + (count === 1 ? " rute" : " ruter");
      column.title = label;
      column.setAttribute("role", "img");
      column.setAttribute("aria-label", label);
      column.append(element("span", "day-count", numbers.format(count)), bar(count, max, true),
        element("span", "day-label", weekday.format(date)));
      return column;
    }));
    text("usage-week-total", numbers.format(buckets.reduce((sum, b) => sum + b.count, 0)));
  }

  function renderSelection() {
    const selected = filter.value;
    const rows = selected ? snapshot.rows.filter(row => row.category === selected) : snapshot.rows;
    const active = rows.filter(row => row.calls > 0).length;
    const total = rows.reduce((sum, row) => sum + row.calls, 0);
    text("usage-scope", snapshot.topics.get(selected)?.title || "Alle emner");
    text("kpi-calls", numbers.format(total));
    text("kpi-routes", numbers.format(rows.length));
    text("kpi-active", numbers.format(active));
    text("kpi-share", rows.length ? percent(active / rows.length) : "—");
    const details = byId("usage-details");
    if (details) details.href = statsLink("/stats/", selected);
    topicsHost.querySelectorAll("button").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.category === selected)));
    renderMethods(rows, total);
    renderRanks(rows);
    renderWeek(rows);
  }

  function changeFilter(selected) {
    filter.value = selected;
    const url = new URL(location.href);
    if (selected) url.searchParams.set("category", selected);
    else url.searchParams.delete("category");
    history.replaceState(history.state, "", url);
    renderSelection();
    status.textContent = (snapshot.topics.get(selected)?.title || "Alle emner") + ". Opdateret " + timestamp.format(snapshot.fetchedAt);
  }

  async function load() {
    if (fetching) return;
    fetching = true;
    refresh.disabled = true;
    status.textContent = "Henter statistik …";
    error.hidden = true;
    try {
      const response = await fetch("/Opgaver/Stats", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error("Statistik utilgængelig");
      const serverTime = Date.parse(response.headers.get("Date"));
      snapshot = readSnapshot(await response.json(), Number.isFinite(serverTime) ? serverTime : Date.now());
      updateScope();
    } catch {
      error.textContent = snapshot ? "Opdateringen mislykkedes. Diagrammerne viser de senest hentede tal."
        : "Statistikken kunne ikke hentes. Prøv at opdatere igen.";
      error.hidden = false;
    } finally {
      fetching = false;
      refresh.disabled = false;
      status.textContent = snapshot ? "Opdateret " + timestamp.format(snapshot.fetchedAt) : "";
    }
  }

  filter.disabled = true;
  includeHealth.addEventListener("change", updateScope);
  refresh.addEventListener("click", load);
  filter.addEventListener("change", () => changeFilter(filter.value));
  topicsHost.addEventListener("click", event => {
    const button = event.target.closest("button[data-category]");
    if (button) changeFilter(button.dataset.category === filter.value ? "" : button.dataset.category);
  });
  load();
})();
