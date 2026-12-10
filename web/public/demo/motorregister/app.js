(() => {
  const base = "/api/v1/motorregister";
  const kind = document.getElementById("kind");
  const make = document.getElementById("make");
  const model = document.getElementById("model");
  const status = document.getElementById("status");
  const retry = document.getElementById("retry");
  const variants = document.getElementById("variants");
  const rows = document.getElementById("rows");
  const more = document.getElementById("more");
  const apiCall = document.getElementById("api-call");
  const formatCount = new Intl.NumberFormat("da-DK");
  const formatDate = new Intl.DateTimeFormat("da-DK", { dateStyle: "long", timeZone: "Europe/Copenhagen" });
  let active;

  function run(action) {
    active?.abort();
    active = new AbortController();
    const signal = active.signal;
    retry.hidden = true;
    status.classList.remove("error");
    action(signal).catch(error => {
      if (signal.aborted) return;
      status.textContent = error.message || "Kataloget kunne ikke hentes.";
      status.classList.add("error");
      retry.hidden = false;
      retry.onclick = () => run(action);
    });
  }

  async function get(path, signal) {
    const url = base + path;
    apiCall.href = url;
    window.ApierCode.render(apiCall.firstElementChild, "GET " + url, "http");
    const response = await fetch(url, { signal, headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`API-kaldet mislykkedes (HTTP ${response.status}).`);
    return response.json();
  }

  function reset(select) {
    select.replaceChildren(select.options[0]);
    select.selectedIndex = 0;
    select.disabled = true;
  }

  function clearVariants() {
    rows.replaceChildren();
    variants.hidden = true;
    more.hidden = true;
  }

  function pagePath(path, limit, offset) {
    const url = new URL(path, location.origin);
    url.searchParams.set("limit", limit);
    url.searchParams.set("offset", offset);
    return url.pathname + url.search;
  }

  async function fillSelect(select, path, signal, noun) {
    reset(select);
    status.textContent = `Henter ${noun} …`;
    const options = document.createDocumentFragment();
    let count = 0;
    const limit = 1000;
    while (true) {
      const items = await get(pagePath(path, limit, count), signal);
      signal.throwIfAborted();
      for (const item of items) {
        options.append(new Option(`${item.name} (${item.id})`, item.id));
      }
      count += items.length;
      if (items.length < limit) break;
    }
    select.append(options);
    select.disabled = count === 0;
    status.textContent = count ? `${formatCount.format(count)} ${noun} i udtrækket.` : `Ingen ${noun} for dette valg.`;
  }

  function modelsPath() {
    return "/makes/" + encodeURIComponent(make.value) + "/models";
  }

  async function showVariants(signal) {
    more.hidden = true;
    status.textContent = "Henter varianter …";
    const path = modelsPath() + "/" + encodeURIComponent(model.value) + "/variants?kindId=" + encodeURIComponent(kind.value);
    const size = 100;
    const items = await get(pagePath(path, size + 1, rows.children.length), signal);
    signal.throwIfAborted();
    for (const item of items.slice(0, size)) {
      const row = rows.insertRow();
      row.insertCell().textContent = item.name;
      row.insertCell().textContent = item.id;
    }
    const shown = rows.children.length;
    variants.hidden = shown === 0;
    more.hidden = items.length <= size;
    status.textContent = shown ? `Viser ${formatCount.format(shown)} ${shown === 1 ? "variant" : "varianter"}.` : "Der er ingen registrerede varianter for denne model i udtrækket.";
  }

  kind.addEventListener("change", () => run(async signal => {
    reset(make);
    reset(model);
    clearVariants();
    if (!kind.value) { status.textContent = "Vælg en køretøjsart."; return; }
    await fillSelect(make, "/makes?kindId=" + encodeURIComponent(kind.value), signal, "mærker");
  }));
  make.addEventListener("change", () => run(async signal => {
    reset(model);
    clearVariants();
    if (!make.value) { status.textContent = "Vælg et mærke."; return; }
    await fillSelect(model, modelsPath() + "?kindId=" + encodeURIComponent(kind.value), signal, "modeller");
  }));
  model.addEventListener("change", () => run(async signal => {
    clearVariants();
    if (!model.value) { status.textContent = "Vælg en model."; return; }
    await showVariants(signal);
  }));
  more.addEventListener("click", () => run(showVariants));

  run(async signal => {
    const data = await get("/dataset", signal);
    if (!data.ready) throw new Error("Kataloget er klar til brug, når den første import er gennemført.");
    const scope = data.scope === "full" ? "Fuldt udtræk" : "Stikprøve";
    const date = formatDate.format(new Date(data.sourceTime));
    document.getElementById("dataset").textContent = `${scope} fra ${date} · ${formatCount.format(data.recordCount)} kildeposter`;
    await fillSelect(kind, "/kinds", signal, "køretøjsarter");
  });
})();
