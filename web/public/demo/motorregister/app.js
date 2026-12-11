(() => {
  const section = document.getElementById("katalog");
  const kind = section.querySelector("#kind");
  const make = section.querySelector("#make");
  const model = section.querySelector("#model");
  const status = section.querySelector("#status");
  const retry = section.querySelector("#retry");
  const variants = section.querySelector("#variants");
  const rows = section.querySelector("#rows");
  const more = section.querySelector("#more");
  const apiCall = section.querySelector("#api-call");
  const title = section.querySelector("#variant-title");
  const modelCode = section.querySelector("#model-code");
  const shortcuts = section.querySelectorAll("[data-preset]");
  const presets = {
    volvo: { kind: "1", make: "10280", model: "70019859" },
    honda: { kind: "7", make: "10106", model: "40057007" }
  };
  const pageSize = 8;
  const countFormat = new Intl.NumberFormat("da-DK");
  let active;
  let retryAction;

  function run(action) {
    active?.abort();
    active = new AbortController();
    const signal = active.signal;
    retry.hidden = true;
    retryAction = null;
    status.classList.remove("mx-error");
    action(signal).catch(error => {
      if (signal.aborted) return;
      status.textContent = error instanceof TypeError ? "Forbindelsen til kataloget blev afbrudt. Prøv igen." : error.message || "Kataloget kunne ikke hentes.";
      status.classList.add("mx-error");
      retryAction = action;
      retry.hidden = false;
    });
  }

  async function get(path, offset, limit, signal) {
    const url = new URL("/api/v1/motorregister" + path, location.origin);
    url.searchParams.set("limit", limit);
    if (offset > 0) url.searchParams.set("offset", offset);
    const target = url.pathname + url.search;
    apiCall.href = target;
    window.ApierCode.render(apiCall.querySelector("code"), "GET " + target, "http");
    const response = await fetch(url, { signal, headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`Kataloget kunne ikke hentes (HTTP ${response.status}).`);
    const data = await response.json();
    signal.throwIfAborted();
    return data;
  }

  function reset(select) {
    select.replaceChildren(select.options[0]);
    select.selectedIndex = 0;
    select.disabled = true;
  }

  async function fillSelect(select, path, noun, signal) {
    reset(select);
    status.textContent = `Henter ${noun} …`;
    const items = [];
    let page;
    do {
      page = await get(path, items.length, 1000, signal);
      items.push(...page);
    } while (page.length === 1000);

    const counts = new Map();
    for (const { name } of items) counts.set(name, (counts.get(name) || 0) + 1);
    const options = document.createDocumentFragment();
    for (const { name, id } of items) {
      const option = new Option(counts.get(name) > 1 ? `${name} (${id})` : name, id);
      option.dataset.name = name;
      options.append(option);
    }
    select.append(options);
    select.disabled = items.length === 0;
    status.textContent = items.length
      ? `${countFormat.format(items.length)} ${noun} at vælge mellem.`
      : `Ingen ${noun} i denne del af udtrækket.`;
  }

  function updateTitle() {
    const preset = Object.keys(presets).find(key => {
      const item = presets[key];
      return item.kind === kind.value && item.make === make.value && item.model === model.value;
    });
    let display = "";
    for (const button of shortcuts) {
      const picked = button.dataset.preset === preset;
      button.setAttribute("aria-pressed", String(picked));
      if (picked) display = button.textContent;
    }
    title.textContent = display || [make, model].map(select => select.selectedOptions[0]?.dataset.name).filter(Boolean).join(" ") || "Vælg en model";
    modelCode.textContent = model.value ? "Modelkode " + model.value : "";
    modelCode.hidden = !model.value;
  }

  function clearVariants() {
    rows.replaceChildren();
    variants.hidden = true;
    more.hidden = true;
    updateTitle();
  }

  async function chooseKind(signal) {
    reset(make);
    reset(model);
    clearVariants();
    if (!kind.value) {
      status.textContent = "Vælg en køretøjsart for at vise mærker.";
      return;
    }
    await fillSelect(make, "/makes?kindId=" + encodeURIComponent(kind.value), "mærker", signal);
  }

  function modelsPath() {
    return "/makes/" + encodeURIComponent(make.value) + "/models";
  }

  async function chooseMake(signal) {
    reset(model);
    clearVariants();
    if (!make.value) {
      status.textContent = "Vælg et mærke for at vise modeller.";
      return;
    }
    await fillSelect(model, modelsPath() + "?kindId=" + encodeURIComponent(kind.value), "modeller", signal);
  }

  async function showVariants(signal) {
    if (!model.value) {
      status.textContent = "Vælg en model for at vise dens varianter.";
      return;
    }
    more.disabled = true;
    status.textContent = "Henter varianter …";
    const path = modelsPath() + "/" + encodeURIComponent(model.value) + "/variants?kindId=" + encodeURIComponent(kind.value);
    const items = await get(path, rows.children.length, pageSize + 1, signal);
    const added = document.createDocumentFragment();
    for (const { name, id } of items.slice(0, pageSize)) {
      const row = document.createElement("tr");
      row.insertCell().textContent = name === "-" ? "Uden variantnavn" : name;
      row.insertCell().textContent = id;
      added.append(row);
    }
    rows.append(added);
    const shown = rows.children.length;
    const hasMore = items.length > pageSize;
    variants.hidden = shown === 0;
    more.hidden = !hasMore;
    more.disabled = false;
    if (!shown) status.textContent = "Der er ingen varianter for denne model i udtrækket.";
    else if (hasMore) status.textContent = `Viser de første ${countFormat.format(shown)} varianter.`;
    else status.textContent = `${countFormat.format(shown)} ${shown === 1 ? "variant" : "varianter"} i udtrækket.`;
  }

  function selectExample(select, value) {
    select.value = value;
    if (!select.value) {
      select.selectedIndex = 0;
      status.textContent = "Eksemplet findes ikke i dette udtræk. Vælg en anden model.";
      return false;
    }
    return true;
  }

  async function loadPreset(id, signal) {
    const preset = presets[id];
    reset(make);
    reset(model);
    clearVariants();
    if (!selectExample(kind, preset.kind)) return;
    await chooseKind(signal);
    if (!selectExample(make, preset.make)) return;
    await chooseMake(signal);
    if (!selectExample(model, preset.model)) return;
    updateTitle();
    await showVariants(signal);
  }

  kind.addEventListener("change", () => run(chooseKind));
  make.addEventListener("change", () => run(chooseMake));
  model.addEventListener("change", () => {
    clearVariants();
    run(showVariants);
  });
  more.addEventListener("click", () => run(showVariants));
  retry.addEventListener("click", () => { if (retryAction) run(retryAction); });
  for (const button of shortcuts) {
    button.addEventListener("click", () => run(signal => loadPreset(button.dataset.preset, signal)));
  }

  async function initialize(signal) {
    await fillSelect(kind, "/kinds", "køretøjsarter", signal);
    if (kind.disabled) return;
    for (const button of shortcuts) button.disabled = false;
    await loadPreset("volvo", signal);
  }

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      run(initialize);
    }, { rootMargin: "480px" });
    observer.observe(section);
  } else {
    run(initialize);
  }
})();
