(() => {
  const request = document.querySelector(".console-request code").textContent;
  const output = document.getElementById("sampleResult");
  const status = document.getElementById("responseState");
  const run = document.getElementById("runSample");
  const copy = document.getElementById("copySample");
  const copyStatus = document.getElementById("copyStatus");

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
      window.ApierCode.render(output, await response.text(), "json");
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
