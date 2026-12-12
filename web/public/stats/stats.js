import { displayRows, includeHealth, statsLink } from "./traffic.js";

(() => {
  const search = document.getElementById("stats-search");
  const category = document.getElementById("category");
  const sort = document.getElementById("sort");
  const refresh = document.getElementById("refresh");
  const updated = document.getElementById("updated");
  const table = document.getElementById("stats-table");
  const count = document.getElementById("result-count");
  const empty = document.getElementById("stats-empty");
  const error = document.getElementById("stats-error");
  const number = new Intl.NumberFormat("da-DK");
  const date = new Intl.DateTimeFormat("da-DK", { dateStyle: "medium", timeStyle: "medium" });
  const byName = new Intl.Collator("da-DK", { numeric: true, sensitivity: "base" });
  let allEndpoints;
  let endpoints;
  let fetchedAt;

  function cell(parent, className, value) {
    const td = parent.insertCell();
    td.className = className;
    if (value !== undefined) td.textContent = value;
    return td;
  }

  function endpointRow(endpoint) {
    const tr = document.createElement("tr");
    const route = document.createElement("span");
    route.className = "stats-endpoint";
    const method = document.createElement("span");
    method.className = "stats-method";
    method.dataset.method = endpoint.method;
    method.textContent = endpoint.method;
    const path = document.createElement("code");
    path.textContent = endpoint.path;
    route.append(method, path);
    cell(tr, "").append(route);
    cell(tr, "stats-topic", endpoint.categoryTitle);
    cell(tr, "calls", number.format(endpoint.calls));
    const last = cell(tr, "stats-last");
    if (endpoint.lastCalledAt) {
      const time = document.createElement("time");
      time.dateTime = endpoint.lastCalledAt;
      time.textContent = date.format(new Date(endpoint.lastCalledAt));
      last.append(time);
    } else {
      last.textContent = "Ingen kald endnu";
    }
    return tr;
  }

  function compare(a, b) {
    let order = 0;
    if (sort.value === "calls") order = b.calls - a.calls;
    if (sort.value === "least") order = a.calls - b.calls;
    if (sort.value === "recent") order = (Date.parse(b.lastCalledAt) || 0) - (Date.parse(a.lastCalledAt) || 0);
    return order || byName.compare(a.path, b.path) || byName.compare(a.method, b.method);
  }

  function render() {
    if (!endpoints) return;
    document.getElementById("usage-graphs").href = statsLink("/demo/stats/", category.value);
    const words = search.value.toLocaleLowerCase("da").trim().split(/\s+/).filter(Boolean);
    const visible = endpoints.filter(ep => {
      const label = [ep.method, ep.path, ep.categoryTitle].join(" ").toLocaleLowerCase("da");
      return (!category.value || ep.category === category.value) && words.every(word => label.includes(word));
    }).sort(compare);
    table.tBodies[0].replaceChildren(...visible.map(endpointRow));
    count.textContent = `Viser ${number.format(visible.length)} af ${number.format(endpoints.length)} endpoints`;
    table.hidden = visible.length === 0;
    empty.hidden = visible.length !== 0;
    empty.textContent = endpoints.length ? "Ingen endpoints matcher. Prøv et andet søgeord eller emne." : "Der er endnu ingen endpoints i statistikken.";
  }

  function updateScope() {
    if (!allEndpoints) return;
    const selected = category.value || new URLSearchParams(location.search).get("category");
    endpoints = displayRows(allEndpoints);
    const topics = new Map(endpoints.map(ep => [ep.category, ep.categoryTitle]));
    const options = [...topics].sort((a, b) => byName.compare(a[1], b[1])).map(([key, title]) => new Option(title, key));
    category.replaceChildren(new Option("Alle emner", ""), ...options);
    category.value = topics.has(selected) ? selected : "";
    document.getElementById("total-calls").textContent = number.format(endpoints.reduce((sum, ep) => sum + ep.calls, 0));
    document.getElementById("total-routes").textContent = number.format(endpoints.length);
    document.getElementById("active-routes").textContent = number.format(endpoints.filter(ep => ep.calls > 0).length);
    render();
  }

  async function load() {
    refresh.disabled = true;
    updated.textContent = "Henter statistik …";
    error.hidden = true;
    try {
      const res = await fetch("/Opgaver/Stats", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error("Statistik utilgængelig");
      const data = await res.json();
      if (!Array.isArray(data.endpoints)) throw new Error("Ugyldigt svar");
      allEndpoints = data.endpoints;
      updateScope();
      fetchedAt = date.format(new Date());
    } catch {
      error.textContent = "Kunne ikke hente nye kaldstal. Prøv at opdatere igen.";
      error.hidden = false;
    } finally {
      updated.textContent = fetchedAt ? "Opdateret " + fetchedAt : "";
      refresh.disabled = false;
    }
  }

  document.querySelector(".stats-filters").addEventListener("submit", event => event.preventDefault());
  search.addEventListener("input", render);
  category.addEventListener("change", () => {
    const url = new URL(location.href);
    if (category.value) url.searchParams.set("category", category.value);
    else url.searchParams.delete("category");
    history.replaceState(history.state, "", url);
    render();
  });
  sort.addEventListener("change", render);
  includeHealth.addEventListener("change", updateScope);
  refresh.addEventListener("click", load);
  load();
})();
