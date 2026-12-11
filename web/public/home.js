(() => {
  const path = document.querySelector(".console-request code");
  const output = document.getElementById("sampleResult");
  const status = document.getElementById("responseState");
  const run = document.getElementById("runSample");
  const copy = document.getElementById("copySample");
  const copyStatus = document.getElementById("copyStatus");
  const copyLabel = copy.querySelector("span:last-child");
  const choices = document.getElementById("sampleChoices");
  const demo = document.getElementById("sampleDemo");
  const timelines = document.getElementById("sampleTimelines");
  const samples = {
    makes: { path: path.textContent, demo: demo.pathname },
    country: { path: "/api/Countries/name/Denmark", demo: "/demo/countries/" },
    pokemon: { path: "/go/pokemon/25", demo: "/demo/pokemon/" }
  };
  const example = output.textContent;
  const responses = new Map();
  let selected = "makes";
  let pending;
  let copyTimer;

  function showResult() {
    const saved = responses.get(selected);
    output.scrollTop = 0;
    if (saved) {
      status.dataset.state = "ok";
      status.textContent = `HTTP ${saved.status} · ${saved.ms} ms`;
      window.ApierCode.render(output, saved.body, "json");
    } else {
      delete status.dataset.state;
      status.textContent = selected === "makes" ? "Eksempelsvar" : "Klar til kald";
      if (selected === "makes") window.ApierCode.render(output, example, "json");
      else output.textContent = "Kør kaldet for at se JSON-svaret.";
    }
    timelines.hidden = selected !== "country" || !saved;
  }

  function selectSample(key) {
    pending?.abort();
    pending = null;
    selected = key;
    output.removeAttribute("aria-busy");
    run.disabled = false;
    demo.href = samples[key].demo;
    window.ApierCode.render(path, samples[key].path, "url");
    clearTimeout(copyTimer);
    copyLabel.textContent = "Kopiér URL";
    copyStatus.textContent = "";
    showResult();
  }

  choices.addEventListener("change", event => {
    if (Object.hasOwn(samples, event.target.value)) selectSample(event.target.value);
  });
  selectSample(choices.querySelector(":checked").value);
  choices.hidden = false;

  run.addEventListener("click", async () => {
    run.disabled = true;
    output.setAttribute("aria-busy", "true");
    status.dataset.state = "pending";
    status.textContent = "Henter svar…";
    const controller = new AbortController();
    pending = controller;
    const key = selected;
    const started = performance.now();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(samples[key].path, {
        headers: { Accept: "application/json" }, signal: controller.signal, cache: "no-store"
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const body = await response.text();
      if (pending !== controller) return;
      responses.set(key, { body, status: response.status, ms: Math.round(performance.now() - started) });
      showResult();
    } catch (error) {
      if (pending !== controller) return;
      status.dataset.state = "error";
      status.textContent = /^HTTP \d{3}$/.test(error.message) ? error.message : "Intet svar";
      output.textContent = "Kunne ikke hente data. Prøv at køre kaldet igen.";
    } finally {
      clearTimeout(timeout);
      if (pending === controller) {
        pending = null;
        output.removeAttribute("aria-busy");
        run.disabled = false;
      }
    }
  });

  copy.addEventListener("click", async () => {
    const key = selected;
    const url = new URL(samples[key].path, location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      if (key !== selected) return;
      copyLabel.textContent = "URL kopieret";
      copyStatus.textContent = "URL’en til kaldet er kopieret.";
    } catch {
      if (key !== selected) return;
      window.prompt("Markér og kopiér URL’en", url);
    }
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copyLabel.textContent = "Kopiér URL";
      copyStatus.textContent = "";
    }, 2300);
  });
})();
