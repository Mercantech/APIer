(() => {
  const request = document.querySelector(".console-request code").textContent;
  const output = document.getElementById("sampleResult");
  const status = document.getElementById("responseState");
  const run = document.getElementById("runSample");
  const copy = document.getElementById("copySample");
  const copyStatus = document.getElementById("copyStatus");

  // This console looks up one make. Keep property names and values as text nodes.
  function showJson(json) {
    const code = document.createElement("code");
    json.split("\n").forEach((line, i) => {
      const row = document.createElement("span");
      row.className = "json-line";
      const number = document.createElement("span");
      number.className = "json-line-number";
      number.setAttribute("aria-hidden", "true");
      number.textContent = String(i + 1);
      row.append(number);
      const property = /^(\s*)("[^"]+")(: )(.+?)(,?)$/.exec(line);
      if (property) {
        const key = document.createElement("span");
        const value = document.createElement("span");
        key.className = "json-key";
        value.className = "json-value";
        key.textContent = property[2];
        value.textContent = property[4];
        row.append(property[1], key, property[3], value, property[5]);
      } else {
        row.append(line);
      }
      code.append(row);
    });
    output.replaceChildren(code);
  }

  showJson(output.textContent);
  run.addEventListener("click", async () => {
    run.disabled = true;
    output.setAttribute("aria-busy", "true");
    status.dataset.state = "pending";
    status.textContent = "Henter svar…";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(request, {
        headers: { Accept: "application/json" }, signal: controller.signal, cache: "no-store"
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const json = await response.json();
      showJson(JSON.stringify(json, null, 2));
      status.dataset.state = "ok";
      status.textContent = "HTTP " + response.status + " · Live";
    } catch (error) {
      status.dataset.state = "error";
      status.textContent = /^HTTP \d{3}$/.test(error.message) ? error.message : "Intet svar";
      output.textContent = "Kunne ikke hente data. Prøv at køre kaldet igen.";
    } finally {
      clearTimeout(timeout);
      output.removeAttribute("aria-busy");
      run.disabled = false;
    }
  });

  let copyTimer;
  copy.addEventListener("click", async () => {
    const label = copy.querySelector("span:last-child");
    try {
      await navigator.clipboard.writeText(new URL(request, location.origin).href);
      label.textContent = "URL kopieret";
      copyStatus.textContent = "URL’en til kaldet er kopieret.";
    } catch {
      const url = new URL(request, location.origin).href;
      window.prompt("Markér og kopiér URL’en", url);
    }
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      label.textContent = "Kopiér URL";
      copyStatus.textContent = "";
    }, 2300);
  });
})();
