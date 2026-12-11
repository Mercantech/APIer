(() => {
  "use strict";

  // Both identifiers are published for the same scheduled bus by Busbasen.
  const examples = [
    { kind: "plate", value: "ED41717" },
    { kind: "vin", value: "LZYTDGCW9R1015814" }
  ];
  const endpoint = "/api/v1/motorregister/lookup";
  const errors = {
    400: "Kontrollér nummeret, og prøv igen.",
    401: "Din session er udløbet. Log ind med Mercantec igen.",
    403: "Din konto har ikke adgang til opslaget.",
    404: "Ingen registrerede køretøjer matcher i det seneste udtræk.",
    409: "Flere køretøjsoplysninger matcher. Prøv den anden opslagstype.",
    429: "For mange opslag. Vent et minut, og prøv igen.",
    503: "Motorregistret er midlertidigt utilgængeligt."
  };

  function mount(container, { returnTo, onKindChange, renderProfile }) {
    const auth = window.ApierAuth;
    const choiceKey = "apier_lookup_kind:" + returnTo;
    const form = document.createElement("form");
    form.className = "vehicle-lookup";
    form.autocomplete = "off";
    form.setAttribute("aria-label", "Prøv et køretøjsopslag");
    form.innerHTML = `
      <fieldset class="vl-types">
        <legend class="sr-only">Søg med</legend>
        <label><input class="sr-only" type="radio" name="kind" value="plate" checked><span>Nummerplade</span></label>
        <label><input class="sr-only" type="radio" name="kind" value="vin"><span>Stelnummer</span></label>
      </fieldset>
      <div class="vl-example">
        <span>Eksempel fra <a href="https://myldretid.dk/busbasen/historik.php?BusID=6067&amp;myl=3z1er8yt1w2"
          target="_blank" rel="noopener noreferrer">Umove-bus 7571</a></span>
        <button type="button" class="vl-restore" hidden>Brug eksemplet</button>
      </div>
      <div class="vl-controls">
        <input type="text" class="vl-value" maxlength="64" required autocomplete="off" autocapitalize="characters" spellcheck="false">
        <button class="vl-submit" type="submit">Log ind med Mercantec</button>
      </div>
      <small>Ved et fund kan andre med Mercantec-login se mærke, model, opslagstype og tidspunkt under <a href="/demo/motorregister/#seneste-opslag">seneste opslag</a>.</small>
      <div class="vl-status" role="status"></div>
      <div class="vl-result" hidden>
        <div class="vl-result-bar"><strong></strong><button type="button" class="vl-copy">Kopiér JSON</button></div>
        <pre tabindex="0" aria-label="Hele svaret fra Motorregistret"></pre>
      </div>
      <a class="vl-timelines" href="/demo/logging/?view=timelines&amp;kind=vehicle" hidden>Se nylige køretøjsopslag i C#</a>`;
    container.replaceChildren(form);

    const types = form.elements.kind;
    const field = form.querySelector(".vl-value");
    const restore = form.querySelector(".vl-restore");
    const submit = form.querySelector(".vl-submit");
    const status = form.querySelector(".vl-status");
    const result = form.querySelector(".vl-result");
    const timelines = form.querySelector(".vl-timelines");
    const output = result.querySelector("pre");
    const copy = form.querySelector(".vl-copy");
    const resultHeading = result.querySelector(".vl-result-bar strong");
    let profile;
    let rawView;
    if (renderProfile) {
      profile = document.createElement("section");
      rawView = document.createElement("details");
      rawView.className = "vl-raw-view";
      const summary = document.createElement("summary");
      summary.textContent = "Vis hele JSON-svaret";
      rawView.append(summary, ...result.childNodes);
      result.append(profile, rawView);
    }
    let active;
    let copyTimer;
    let example;

    function showAccess() {
      field.readOnly = !auth.isLoggedIn();
      submit.textContent = field.readOnly ? "Log ind med Mercantec" : "Slå op";
      submit.disabled = false;
      form.removeAttribute("aria-busy");
    }

    function announce(message, error = false) {
      status.textContent = message;
      status.classList.toggle("vl-error", error);
    }

    function clearResult() {
      active?.abort();
      active = null;
      clearTimeout(copyTimer);
      copy.textContent = "Kopiér JSON";
      output.replaceChildren();
      resultHeading.textContent = "";
      profile?.replaceChildren();
      if (rawView) rawView.open = false;
      result.hidden = true;
      timelines.hidden = true;
      announce("");
      showAccess();
    }

    function reset() {
      clearResult();
      field.value = example.value;
      restore.hidden = true;
    }

    function selectKind() {
      example = examples.find(item => item.kind === types.value);
      field.setAttribute("aria-label", example.kind === "plate" ? "Nummerplade" : "Stelnummer (VIN)");
      reset();
      onKindChange?.(example.kind);
    }

    types.value = sessionStorage.getItem(choiceKey) === "vin" ? "vin" : "plate";
    sessionStorage.removeItem(choiceKey);
    selectKind();
    form.querySelector(".vl-types").addEventListener("change", () => {
      selectKind();
      // Remember only the switch position through PKCE, never a user's identifier.
      if (!auth.isLoggedIn()) sessionStorage.setItem(choiceKey, example.kind);
    });
    field.addEventListener("input", () => {
      clearResult();
      restore.hidden = field.value === example.value;
    });
    field.addEventListener("focus", () => {
      if (field.value === example.value) field.select();
    });
    restore.addEventListener("click", () => {
      reset();
      field.focus();
    });
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(output.textContent);
        copy.textContent = "Kopieret";
      } catch {
        copy.textContent = "Kunne ikke kopiere";
      }
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { copy.textContent = "Kopiér JSON"; }, 1800);
    });

    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (submit.disabled) return;
      clearResult();
      if (!auth.isLoggedIn()) {
        sessionStorage.setItem(choiceKey, example.kind);
        try { await auth.beginLogin(returnTo); }
        catch { announce("Login kunne ikke startes. Prøv igen.", true); }
        return;
      }

      const value = field.value.trim();
      if (!value || (example.kind === "plate" && !value.replace(/[\s-]/g, ""))) {
        announce("Indtast et nummer, eller brug eksemplet.", true);
        field.focus();
        return;
      }
      const owner = auth.getProfile()?.sub;
      const request = active = new AbortController();
      const start = performance.now();
      submit.disabled = true;
      form.setAttribute("aria-busy", "true");
      announce("Søger i Motorregistret …");
      try {
        const response = await auth.apiFetch(endpoint, {
          method: "POST",
          headers: { "X-Mercantec-Demo": "1" },
          body: JSON.stringify({ kind: example.kind, value }),
          cache: "no-store",
          signal: request.signal
        });
        const raw = await response.text();
        if (request.signal.aborted || !auth.isLoggedIn() || auth.getProfile()?.sub !== owner) return;
        if (response.status === 401) {
          auth.logoutLocal();
          announce(errors[401], true);
          return;
        }
        const elapsed = Math.round(performance.now() - start);
        timelines.hidden = false;
        const message = response.ok ? "Køretøj fundet" : errors[response.status] || "Opslaget mislykkedes.";
        announce(`HTTP ${response.status} · ${elapsed} ms · ${message}`, !response.ok);
        if (!raw || !response.headers.get("content-type")?.includes("json")) return;
        const data = JSON.parse(raw);
        if (response.ok) window.dispatchEvent(new Event("apier:vehicle-lookup"));
        const vehicleTitle = [data.make, data.model, data.variant].filter(Boolean).join(" ") || "Svar";
        resultHeading.textContent = response.ok ? vehicleTitle : "Fejlsvar";
        if (profile) {
          if (response.ok) profile.replaceChildren(renderProfile(data));
          rawView.open = !response.ok;
          resultHeading.textContent = response.ok ? "JSON" : "Fejlsvar";
        }
        // Full responses contain hundreds of nested technical fields. Keep the
        // complete reply copyable even above the syntax-highlighting limit.
        window.ApierCode.render(output, raw, "json", 12000);
        output.scrollTop = 0;
        result.hidden = false;
      } catch {
        if (!auth.isLoggedIn()) announce(errors[401], true);
        else if (!request.signal.aborted) announce("Opslaget kunne ikke gennemføres. Prøv igen.", true);
      } finally {
        if (request === active) {
          active = null;
          showAccess();
        }
      }
    });

    window.addEventListener("apier:logout", reset);
    window.addEventListener("pagehide", reset);
    window.addEventListener("pageshow", showAccess);
    return {
      reset,
      destroy() {
        window.removeEventListener("apier:logout", reset);
        window.removeEventListener("pagehide", reset);
        window.removeEventListener("pageshow", showAccess);
        clearResult();
        form.remove();
      }
    };
  }

  window.ApierVehicleLookup = { mount, examples };
})();
