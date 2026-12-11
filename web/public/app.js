(() => {
  const catalog = window.APIER_CATALOG;
  const auth = window.ApierAuth;
  if (!catalog || !auth) return;

  const backendsEl = document.getElementById("backends");
  const filtersEl = document.getElementById("filters");
  const listEl = document.getElementById("endpoints");
  const lookupHash = "#motorregister-opslag";
  const lookupEndpoint = catalog.endpoints.find(ep => ep.id === lookupHash.slice(1));

  const backendById = Object.fromEntries(catalog.backends.map((b) => [b.id, b]));

  const sourceLabel = {
    json: "JSON-fil",
    mongodb: "MongoDB",
    postgres: "PostgreSQL",
    prometheus: "Prometheus",
    loki: "Loki",
    memory: "Memory",
    runtime: "Runtime",
    docs: "Docs",
  };

  const statRoutes = catalog.endpoints.map(ep => ({
    ep,
    path: normalizePath(ep.statsPath || ep.path),
  }));
  const statEndpoints = new Map(statRoutes.map(({ ep, path }) => [statsKey(ep.method, path), ep]));
  const parameterRoutes = statRoutes.filter(({ path }) => path.includes("{")).map(({ ep, path }) => ({
    ep,
    segments: path.split("/"),
  }));
  let callStats = null;
  let statsUnavailable = false;
  let statsRequest = 0;
  let goStatsRefreshTimer;

  function statsKey(method, path) {
    return `${method.toUpperCase()} ${path}`;
  }

  function normalizePath(path) {
    let p = String(path || "").trim() || "/";
    if (!p.startsWith("/")) p = `/${p}`;
    if (p.length > 1) p = p.replace(/\/$/, "");
    return p.toLowerCase().replace(/\{[^/{}]+\}/g, "{}");
  }

  function endpointForStat(method, path) {
    const exact = statEndpoints.get(statsKey(method, path));
    if (exact) return exact;

    // .NET records route templates. Go also records concrete names and slugs.
    const segments = path.split("/");
    return parameterRoutes.find(({ ep, segments: route }) =>
      ep.method === method && route.length === segments.length &&
      route.every((part, i) => part.startsWith("{")
        ? Boolean(segments[i]) && (ep.backend === "go" || segments[i].startsWith("{"))
        : part === segments[i]))?.ep;
  }

  function formatLastCalled(iso) {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      return d.toLocaleString("da-DK", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return "";
    }
  }

  async function loadCallStats() {
    const request = ++statsRequest;
    try {
      const res = await fetch("/Opgaver/Stats", { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (request !== statsRequest) return;
      if (!Array.isArray(data.endpoints)) throw new Error("Statistik mangler endpoints");
      const totals = new Map();
      for (const row of data.endpoints) {
        const ep = endpointForStat(row.method.toUpperCase(), normalizePath(row.path));
        if (!ep) continue;
        const entry = totals.get(ep) || { calls: 0, lastCalledAt: "" };
        entry.calls += Number(row.calls) || 0;
        if (row.lastCalledAt > entry.lastCalledAt) entry.lastCalledAt = row.lastCalledAt;
        totals.set(ep, entry);
      }
      callStats = totals;
      statsUnavailable = false;
    } catch {
      if (request !== statsRequest) return;
      statsUnavailable = true;
    }
    refreshStatsView();
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function apiBase() {
    return (catalog.host || window.location.origin).replace(/\/$/, "");
  }

  function fullUrl(path) {
    return `${apiBase()}${path.startsWith("/") ? path : `/${path}`}`;
  }

  /* ——— Auth bar ——— */
  const btnLogin = document.getElementById("btnLogin");
  const accountMenu = document.getElementById("accountMenu");
  const btnAccount = document.getElementById("btnAccount");
  const accountDropdown = document.getElementById("accountDropdown");
  const accountName = document.getElementById("accountName");

  function closeAccountMenu() {
    accountDropdown.hidden = true;
    btnAccount.setAttribute("aria-expanded", "false");
  }

  function toggleAccountMenu() {
    const open = accountDropdown.hidden;
    accountDropdown.hidden = !open;
    btnAccount.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function renderAuthBar() {
    const loggedIn = auth.isLoggedIn();
    const profile = auth.getProfile();

    btnLogin.hidden = loggedIn;
    accountMenu.hidden = !loggedIn;
    closeAccountMenu();
    if (loggedIn) {
      accountName.textContent = profile?.name || profile?.email || "Bruger";
    }
  }

  const endpointReturnTo = () => requestState?.ep.id ? "/#" + requestState.ep.id : undefined;
  btnLogin.addEventListener("click", () => auth.beginLogin(endpointReturnTo()));
  window.addEventListener("apier:logout", () => {
    renderAuthBar();
    refreshEndpointAuth(true);
  });
  window.addEventListener("pagehide", () => refreshEndpointAuth(true));
  window.addEventListener("pageshow", event => {
    if (event.persisted) {
      renderAuthBar();
      refreshEndpointAuth();
      loadCallStats();
    }
  });
  btnAccount.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleAccountMenu();
  });
  document.getElementById("btnLogout").addEventListener("click", () => {
    auth.logoutLocal();
    auth.setStoredApiKey(null);
    document.getElementById("keyOnce").hidden = true;
    document.getElementById("keyOnceValue").textContent = "";
    btnLogin.focus();
  });
  document.addEventListener("click", (e) => {
    if (!accountMenu.contains(e.target)) closeAccountMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAccountMenu();
  });

  /* ——— Keys drawer ——— */
  const keysDrawer = document.getElementById("keysDrawer");
  const keysBackdrop = document.getElementById("keysBackdrop");

  function openKeys() {
    keysDrawer.classList.add("open");
    keysDrawer.setAttribute("aria-hidden", "false");
    keysBackdrop.hidden = false;
    keysDrawer.inert = false;
    document.getElementById("keysClose").focus();
    loadKeys();
  }

  function closeKeys() {
    keysDrawer.classList.remove("open");
    keysDrawer.setAttribute("aria-hidden", "true");
    keysBackdrop.hidden = true;
    keysDrawer.inert = true;
    refreshEndpointAuth();
    btnAccount.focus();
  }

  keysDrawer.inert = true;
  keysDrawer.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeKeys();
      return;
    }
    if (event.key !== "Tab") return;
    const controls = [...keysDrawer.querySelectorAll("button:not(:disabled), input:not(:disabled), a[href]")].filter(el => el.getClientRects().length);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first || !event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  });

  document.getElementById("btnKeys").addEventListener("click", () => {
    closeAccountMenu();
    openKeys();
  });
  document.getElementById("keysClose").addEventListener("click", closeKeys);
  keysBackdrop.addEventListener("click", closeKeys);

  async function loadKeys() {
    const list = document.getElementById("keyList");
    list.innerHTML = "<li>Henter…</li>";
    try {
      const res = await auth.apiFetch("/api/ApiKeys");
      if (!res.ok) throw new Error(await res.text());
      const keys = await res.json();
      if (!keys.length) {
        list.innerHTML = "<li class='muted'>Ingen aktive nøgler endnu.</li>";
        return;
      }
      list.innerHTML = keys
        .map(
          (k) => `
        <li>
          <div>
            <strong>${escapeHtml(k.name)}</strong>
            <code>${escapeHtml(k.keyPrefix)}…</code>
            <span class="muted">${new Date(k.createdAt).toLocaleString("da-DK")}</span>
          </div>
          <button type="button" class="btn ghost sm" data-revoke="${escapeHtml(k.id)}">Tilbagekald</button>
        </li>`
        )
        .join("");
      list.querySelectorAll("[data-revoke]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const entry = keys.find(key => String(key.id) === btn.dataset.revoke);
          btn.disabled = true;
          try {
            const response = await auth.apiFetch(`/api/ApiKeys/${btn.dataset.revoke}`, { method: "DELETE" });
            if (!response.ok) throw new Error(`Kunne ikke tilbagekalde nøglen (HTTP ${response.status}).`);
            if (entry?.keyPrefix && auth.getStoredApiKey()?.startsWith(entry.keyPrefix)) {
              auth.setStoredApiKey(null);
              document.getElementById("keyOnce").hidden = true;
              document.getElementById("keyOnceValue").textContent = "";
              refreshEndpointAuth(true);
            }
            loadKeys();
          } catch (error) {
            btn.disabled = false;
            btn.closest("li").append(document.createTextNode(error.message));
          }
        });
      });
    } catch (e) {
      list.innerHTML = `<li class="error">${escapeHtml(e.message)}</li>`;
    }
  }

  document.getElementById("btnCreateKey").addEventListener("click", async event => {
    const button = event.currentTarget;
    const owner = auth.getProfile()?.sub;
    const name = document.getElementById("keyName").value.trim();
    button.disabled = true;
    try {
      const res = await auth.apiFetch("/api/ApiKeys", {
        method: "POST",
        body: JSON.stringify({ name: name || null }),
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      if (!auth.isLoggedIn() || auth.getProfile()?.sub !== owner) return;
      const once = document.getElementById("keyOnce");
      const onceVal = document.getElementById("keyOnceValue");
      once.hidden = false;
      onceVal.textContent = data.key;
      auth.setStoredApiKey(data.key);
      refreshEndpointAuth(true);
      loadKeys();
    } catch (e) {
      if (auth.isLoggedIn()) alert(e.message || "Kunne ikke oprette nøgle");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("btnCopyKey").addEventListener("click", async () => {
    const val = document.getElementById("keyOnceValue").textContent;
    try {
      await navigator.clipboard.writeText(val);
      auth.setStoredApiKey(val);
      alert("Kopieret. Nøglen bruges automatisk i live-kald i denne session.");
    } catch {
      auth.setStoredApiKey(val);
      alert("Nøglen er gemt til live-kald i denne session.");
    }
  });

  /* ——— Inline endpoint demo ——— */
  let demoBody = null;
  let openEndpointEl = null;

  const CODE_LANGS = [
    { id: "curl", label: "cURL" },
    { id: "csharp", label: "C#" },
    { id: "js", label: "JavaScript" },
    { id: "python", label: "Python" },
    { id: "go", label: "Go" },
  ];

  function authKind(ep) {
    if (ep.auth === "apiKey") return "apiKey";
    if (ep.auth === "Mercantec-login") return "jwt";
    if (ep.auth && String(ep.auth).toLowerCase().includes("jwt")) return "jwt";
    return null;
  }

  function authHeaders(ep, style) {
    const kind = authKind(ep);
    if (kind === "apiKey") {
      if (style === "curl") return [`  -H "X-Api-Key: $API_KEY"`];
      if (style === "obj") return { "X-Api-Key": "YOUR_API_KEY" };
      if (style === "csharp") return `client.DefaultRequestHeaders.Add("X-Api-Key", apiKey);`;
      if (style === "python") return `headers={"X-Api-Key": api_key}`;
      if (style === "go") return `req.Header.Set("X-Api-Key", apiKey)`;
      if (style === "js") return `headers: { "X-Api-Key": apiKey }`;
    }
    if (kind === "jwt") {
      if (style === "curl") return [`  -H "Authorization: Bearer $ACCESS_TOKEN"`];
      if (style === "obj") return { Authorization: "Bearer YOUR_ACCESS_TOKEN" };
      if (style === "csharp")
        return `client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);`;
      if (style === "python") return `headers={"Authorization": f"Bearer {access_token}"}`;
      if (style === "go") return `req.Header.Set("Authorization", "Bearer "+accessToken)`;
      if (style === "js") return `headers: { Authorization: \`Bearer \${accessToken}\` }`;
    }
    return style === "curl" ? [] : style === "obj" ? {} : "";
  }

  function buildSnippets(ep, path, example) {
    const url = fullUrl(path);
    const method = (ep.method || "GET").toUpperCase();
    const kind = authKind(ep);
    const hasBody = method !== "GET" && method !== "HEAD";
    const body = JSON.stringify(example ?? {});

    const curlLines = [`curl -sS -X ${method} "${url}"`, ...authHeaders(ep, "curl")];
    if (hasBody) curlLines.push(`  -H "Content-Type: application/json"`, `  -d '${body}'`);

    const csharpAuth = authHeaders(ep, "csharp");
    const csharpVars =
      kind === "apiKey"
        ? `var apiKey = Environment.GetEnvironmentVariable("API_KEY")!;`
        : kind === "jwt"
          ? `var accessToken = Environment.GetEnvironmentVariable("ACCESS_TOKEN")!;`
          : "";
    const csharpCall = example
      ? `var res = await client.PostAsJsonAsync(url, new { kind = "${example.kind}", value = "${example.value}" });`
      : method === "GET"
        ? "var res = await client.GetAsync(url);"
        : `var res = await client.SendAsync(new HttpRequestMessage(HttpMethod.${method[0] + method.slice(1).toLowerCase()}, url));`;

    const jsHeaders = [];
    if (kind === "apiKey") jsHeaders.push(`    "X-Api-Key": apiKey`);
    if (kind === "jwt") jsHeaders.push(`    Authorization: \`Bearer \${accessToken}\``);
    if (hasBody) jsHeaders.push(`    "Content-Type": "application/json"`);
    const jsHeaderBlock = jsHeaders.length
      ? `,\n  headers: {\n${jsHeaders.join(",\n")}\n  }`
      : "";
    const jsBody = hasBody ? `,\n  body: JSON.stringify(${body})` : "";
    const jsEnv =
      kind === "apiKey"
        ? `const apiKey = process.env.API_KEY;\n`
        : kind === "jwt"
          ? `const accessToken = process.env.ACCESS_TOKEN;\n`
          : "";

    const pyEnv =
      kind === "apiKey"
        ? `api_key = os.environ["API_KEY"]\n`
        : kind === "jwt"
          ? `access_token = os.environ["ACCESS_TOKEN"]\n`
          : "";
    const pyHeaders = [];
    if (kind === "apiKey") pyHeaders.push(`    "X-Api-Key": api_key`);
    if (kind === "jwt") pyHeaders.push(`    "Authorization": f"Bearer {access_token}"`);
    if (hasBody) pyHeaders.push(`    "Content-Type": "application/json"`);
    const pyHeaderArg = pyHeaders.length ? `,\n    headers={\n${pyHeaders.join(",\n")}\n    }` : "";
    const pyData = hasBody ? `,\n    json=${body}` : "";

    const goEnv =
      kind === "apiKey"
        ? `\tapiKey := os.Getenv("API_KEY")\n`
        : kind === "jwt"
          ? `\taccessToken := os.Getenv("ACCESS_TOKEN")\n`
          : "";
    const goAuth = authHeaders(ep, "go");
    const goBody = hasBody ? `strings.NewReader(\`${body}\`)` : "nil";

    return {
      curl: curlLines.join(" \\\n"),
      csharp: `${example ? "using System.Net.Http.Json;\n" : ""}${kind === "jwt" ? "using System.Net.Http.Headers;\n\n" : ""}var url = "${url}";
${csharpVars ? csharpVars + "\n" : ""}using var client = new HttpClient();
${csharpAuth ? csharpAuth + "\n" : ""}${csharpCall}
res.EnsureSuccessStatusCode();
var json = await res.Content.ReadAsStringAsync();
Console.WriteLine(json);`,
      js: `${jsEnv}const res = await fetch("${url}", {
  method: "${method}"${jsHeaderBlock}${jsBody}
});
const data = await res.json();
console.log(data);`,
      python: `${kind ? "import os\n" : ""}import requests

url = "${url}"
${pyEnv}res = requests.request(
    "${method}",
    url${pyHeaderArg}${pyData}
)
res.raise_for_status()
print(res.json())`,
      go: `package main

import (
\t"fmt"
\t"io"
\t"net/http"${kind ? `\n\t"os"` : ""}${hasBody ? `\n\t"strings"` : ""}
)

func main() {
${goEnv}\treq, _ := http.NewRequest("${method}", "${url}", ${goBody})${hasBody ? `\n\treq.Header.Set("Content-Type", "application/json")` : ""}
${goAuth ? `\t` + goAuth + `\n` : ""}\tres, err := http.DefaultClient.Do(req)
\tif err != nil {
\t\tpanic(err)
\t}
\tdefer res.Body.Close()
\tbody, _ := io.ReadAll(res.Body)
\tfmt.Println(string(body))
}`,
    };
  }

  function authBannerHtml(ep) {
    const kind = authKind(ep);
    if (!kind) return "";
    if (kind === "apiKey" && auth.getStoredApiKey()) return '<p class="catalog-auth">Din API-nøgle er klar til dette kald.</p>';
    if (ep.auth === "Mercantec-login") {
      if (auth.isLoggedIn()) return '<p class="catalog-auth">Du bruger din Mercantec-konto til dette kald.</p>';
      return '<div class="catalog-auth"><span>Log ind med Mercantec for at prøve dette endpoint.</span><button type="button" class="cat-text-button" id="demoAuth">Log ind</button></div>';
    }
    if (kind === "jwt" && auth.isLoggedIn()) return '<p class="catalog-auth">Din konto bruges til dette kald. Kræver rollen Mags.</p>';
    const needsKey = kind === "apiKey" && auth.isLoggedIn();
    const message = needsKey ? "Opret en API-nøgle til dit kald." : kind === "apiKey" ? "Log ind og opret en API-nøgle for at prøve dette endpoint." : "Log ind med rollen Mags for at prøve dette endpoint.";
    return `<div class="catalog-auth"><span>${message}</span>
      <button type="button" class="cat-text-button" id="demoAuth">${needsKey ? "Åbn API-nøgler" : "Log ind"}</button></div>`;
  }

  let selectedLanguage = "curl";

  function refreshEndpointAuth(clearResponse = false) {
    const banner = demoBody?.querySelector("#demoAccess");
    if (!banner) return;
    if (clearResponse) clearLive();
    banner.innerHTML = authBannerHtml(requestState.ep);
    banner.querySelector("#demoAuth")?.addEventListener("click", () => auth.isLoggedIn() ? openKeys() : auth.beginLogin(endpointReturnTo()));
  }
  let requestState = null;
  let liveRequest = null;
  const requestDrafts = new Map();
  const paramDefaults = { region: "Europe", name: "Ahri", className: "Mage", gameName: "demo", id: "1" };

  function updateRequestPath() {
    const { ep } = requestState;
    const values = new Map([...demoBody.querySelectorAll("[data-path-param]")].map(input => [input.dataset.pathParam, input.value.trim()]));
    const path = ep.path.replace(/\{([^}]+)\}/g, (template, name) => {
      const value = values.get(name);
      return value ? encodeURIComponent(value) : template;
    });
    const query = demoBody.querySelector("#demoQuery").value.trim().replace(/^\?/, "");
    const encoded = new URLSearchParams(query).toString();
    requestState.path = encoded ? `${path}?${encoded}` : path;
    requestState.valid = [...values.values()].every(value => value && value !== "." && value !== "..");
  }

  function paintCode() {
    const { ep, path, example } = requestState;
    const code = buildSnippets(ep, path, example)[selectedLanguage];
    const language = { curl: "bash", js: "javascript" }[selectedLanguage] || selectedLanguage;
    window.ApierCode.render(demoBody.querySelector("#demoCode"), code, language);
  }

  function clearLive() {
    liveRequest?.abort();
    liveRequest = null;
    requestState.response = "";
    demoBody.querySelector("#demoResult").hidden = true;
    demoBody.querySelector("#demoJson").textContent = "";
    demoBody.querySelector("#demoStatus").textContent = "";
    demoBody.querySelector("#demoFetch").disabled = false;
  }

  function updateRequest() {
    updateRequestPath();
    clearLive();
    window.ApierCode.render(demoBody.querySelector("#demoUrl"), requestState.path, "url");
    demoBody.querySelector("#demoCopyPath").disabled = !requestState.valid;
    demoBody.querySelector("#demoCopyCode").disabled = !requestState.valid;
    const newTab = demoBody.querySelector("#demoNewTab");
    if (newTab && requestState.valid) newTab.href = requestState.path;
    if (newTab) newTab.hidden = !requestState.valid;
    paintCode();
  }

  async function copyFromButton(button, value) {
    const original = button.dataset.label || button.textContent;
    button.dataset.label = original;
    try {
      await navigator.clipboard.writeText(value);
      button.textContent = "Kopieret";
    } catch {
      button.textContent = "Kunne ikke kopiere";
    }
    setTimeout(() => { button.textContent = original; }, 1600);
  }

  function statsText(ep, includeLastCalled = false) {
    if (!callStats) return statsUnavailable ? "Ingen kaldstal" : "Henter kaldstal…";
    const entry = callStats.get(ep);
    const last = includeLastCalled ? formatLastCalled(entry?.lastCalledAt) : "";
    return `${(entry?.calls ?? 0).toLocaleString("da-DK")} kald${last ? ` · senest ${last}` : ""}`;
  }

  function refreshStatsView() {
    listEl.querySelectorAll(".endpoint-summary").forEach(button => {
      const ep = catalog.endpoints[Number(button.dataset.index)];
      button.querySelector(".cat-call-count").textContent = statsText(ep);
    });
    if (demoBody) {
      demoBody.querySelector("[data-demo-calls]").textContent = statsText(requestState.ep, true);
    }
  }

  function openDemo(ep, card) {
    const same = openEndpointEl === card;
    closeDemo();
    if (same) return;
    openEndpointEl = card;
    demoBody = card.querySelector(".endpoint-detail");
    requestState = { ep, path: "", valid: false, response: "" };
    card.classList.add("open");
    card.querySelector(".endpoint-summary").setAttribute("aria-expanded", "true");
    demoBody.hidden = false;
    const names = [...ep.path.matchAll(/\{([^}]+)\}/g)].map(match => match[1]);
    const needsAuth = authKind(ep);
    const isLookup = ep === lookupEndpoint;
    const examples = ep.examples || [];
    const draft = requestDrafts.get(ep);
    demoBody.innerHTML = `
      <p class="cat-description">${escapeHtml(ep.summary)}</p>
      <p class="cat-storage">${escapeHtml(backendById[ep.backend]?.language || ep.backend)} · ${escapeHtml(sourceLabel[ep.source.type] || ep.source.type)} · ${escapeHtml(ep.source.detail)}
        <span data-demo-calls>${statsText(ep, true)}</span></p>
      ${isLookup ? `
        <div id="demoLookup"></div>
        <div class="cat-actions">
          <button type="button" class="cat-secondary" id="demoCopyPath">Kopiér URL</button>
          <a class="cat-text-link" href="/docs/#post-api-v1-motorregister-lookup">Se opslaget i API-docs</a>
        </div>` : `
      ${needsAuth ? '<div id="demoAccess"></div>' : ""}
      <form class="cat-request">
        ${examples.length ? `<fieldset class="cat-examples">
          <legend>Prøv et eksempel</legend>
          <div>${examples.map((example, i) => `<button type="button" class="cat-example" data-example="${i}" aria-pressed="false">
            <span>${escapeHtml(example.label)}</span><code data-code-language="url">?${escapeHtml(new URLSearchParams(example.query).toString())}</code>
          </button>`).join("")}</div>
          <button type="button" id="demoRestore" class="cat-text-button" hidden>Tilbage til eget kald</button>
        </fieldset>` : ""}
        ${names.length ? `<div class="cat-params">${names.map(name => `
          <label><span>${escapeHtml(name)}</span>
            <input data-path-param="${escapeHtml(name)}" required pattern="(?![.]{1,2}$).+" value="${escapeHtml(draft?.params[name] ?? ep.paramDefaults?.[name] ?? paramDefaults[name] ?? "")}" autocomplete="off" placeholder="Indtast ${escapeHtml(name)}" />
          </label>`).join("")}</div>` : ""}
        <details class="cat-query"${draft?.query ? " open" : ""}><summary>Redigér query-parametre</summary>
          <label>Parametre i URL’en <input id="demoQuery" type="text" spellcheck="false" value="${escapeHtml(draft?.query || "")}" /></label>
        </details>
        <div class="cat-request-url"><span class="cat-method">${escapeHtml(ep.method)}</span><code id="demoUrl"></code></div>
        <div class="cat-actions">
          <button type="submit" class="cat-run" id="demoFetch">Send kald <span aria-hidden="true">→</span></button>
          <button type="button" class="cat-secondary" id="demoCopyPath">Kopiér URL</button>
          ${!needsAuth ? '<a class="cat-text-link" id="demoNewTab" target="_blank" rel="noopener noreferrer">Åbn i ny fane ↗</a>' : ""}
        </div>
      </form>
      <p role="status" class="cat-live-status" id="demoStatus"></p>
      <div class="cat-code-frame" id="demoResult" hidden>
        <div class="cat-code-head"><span>Svar</span><button type="button" id="demoCopyJson">Kopiér hele svaret</button></div>
        <pre tabindex="0" aria-label="Svar fra API"><code id="demoJson"></code></pre>
      </div>`}
      <details class="cat-code-details"${isLookup ? " open" : ""}>
        <summary>Kodeeksempler</summary>
        ${isLookup ? '<p class="cat-code-note">Koden bruger altid bussens nummer. Hvis du kører den i dit eget projekt, skal du sætte miljøvariablen <code>ACCESS_TOKEN</code> til dit Mercantec-access-token.</p>' : ""}
        <div class="cat-language-list" role="group" aria-label="Kodesprog">${CODE_LANGS.map(lang =>
          `<button type="button" data-lang="${lang.id}" aria-pressed="${selectedLanguage === lang.id}">${lang.label}</button>`).join("")}</div>
        <div class="cat-code-frame">
          <div class="cat-code-head"><span id="demoLanguage">${CODE_LANGS.find(lang => lang.id === selectedLanguage).label}</span><button type="button" id="demoCopyCode">Kopiér kode</button></div>
          <pre tabindex="0" aria-label="Kodeeksempel"><code id="demoCode"></code></pre>
        </div>
      </details>`;
    demoBody.querySelector("#demoCopyPath").onclick = event => copyFromButton(event.currentTarget, fullUrl(requestState.path));
    demoBody.querySelector("#demoCopyCode").onclick = event => copyFromButton(event.currentTarget, demoBody.querySelector("#demoCode").textContent);
    demoBody.querySelectorAll("[data-lang]").forEach(button => button.addEventListener("click", () => {
      selectedLanguage = button.dataset.lang;
      demoBody.querySelectorAll("[data-lang]").forEach(choice => choice.setAttribute("aria-pressed", String(choice === button)));
      demoBody.querySelector("#demoLanguage").textContent = button.textContent;
      paintCode();
    }));
    if (isLookup) {
      requestState.path = ep.path;
      requestState.lookup = window.ApierVehicleLookup.mount(demoBody.querySelector("#demoLookup"), {
        returnTo: "/" + lookupHash,
        onKindChange(kind) {
          // Keep entered vehicle identifiers out of snippets, URLs and saved query drafts.
          requestState.example = window.ApierVehicleLookup.examples.find(item => item.kind === kind);
          paintCode();
        },
      });
      return;
    }
    const form = demoBody.querySelector("form");
    window.ApierCode.enhance(form);
    const params = [...form.querySelectorAll("[data-path-param]")];
    const query = form.querySelector("#demoQuery");
    const exampleButtons = [...form.querySelectorAll("[data-example]")];
    const restore = form.querySelector("#demoRestore");
    function selectExample(selected) {
      exampleButtons.forEach(button => button.setAttribute("aria-pressed", String(button === selected)));
      if (restore) restore.hidden = !selected;
    }
    form.addEventListener("input", () => {
      requestDrafts.set(ep, {
        params: Object.fromEntries(params.map(input => [input.dataset.pathParam, input.value])),
        query: query.value,
      });
      selectExample(null);
      updateRequest();
    });
    for (const button of exampleButtons) {
      button.onclick = () => {
        const example = examples[Number(button.dataset.example)];
        for (const input of params) {
          if (Object.hasOwn(example.params || {}, input.dataset.pathParam))
            input.value = example.params[input.dataset.pathParam];
        }
        query.value = new URLSearchParams(example.query).toString();
        form.querySelector(".cat-query").open = true;
        selectExample(button);
        updateRequest();
      };
    }
    if (restore) restore.onclick = () => {
      const saved = requestDrafts.get(ep);
      for (const input of params) {
        const name = input.dataset.pathParam;
        input.value = saved?.params[name] ?? ep.paramDefaults?.[name] ?? paramDefaults[name] ?? "";
      }
      query.value = saved?.query || "";
      form.querySelector(".cat-query").open = true;
      selectExample(null);
      updateRequest();
      query.focus();
    };
    demoBody.querySelector("form").addEventListener("submit", event => {
      event.preventDefault();
      if (requestState.valid && ep.method === "GET") runLiveCall();
    });
    demoBody.querySelector("#demoCopyJson").onclick = event => copyFromButton(event.currentTarget, requestState.response);
    refreshEndpointAuth();
    updateRequest();
  }

  function closeDemo() {
    liveRequest?.abort();
    liveRequest = null;
    if (!openEndpointEl) return;
    requestState.lookup?.destroy();
    openEndpointEl.classList.remove("open");
    openEndpointEl.querySelector(".endpoint-summary").setAttribute("aria-expanded", "false");
    demoBody.hidden = true;
    demoBody.replaceChildren();
    demoBody = null;
    openEndpointEl = null;
    requestState = null;
  }

  async function runLiveCall() {
    const { ep, path } = requestState;
    const status = demoBody.querySelector("#demoStatus");
    const submit = demoBody.querySelector("#demoFetch");
    clearLive();
    const kind = authKind(ep);
    const key = kind === "apiKey" ? auth.getStoredApiKey() : null;
    if ((kind === "apiKey" && !key) || (kind === "jwt" && !auth.isLoggedIn())) {
      status.textContent = ep.auth === "Mercantec-login" ? "Log ind med Mercantec for at sende kaldet."
        : kind === "jwt" ? "Log ind med rollen Mags for at sende kaldet." : "Du skal bruge en API-nøgle til dette kald.";
      demoBody.querySelector("#demoAuth")?.focus();
      return;
    }
    const controller = new AbortController();
    liveRequest = controller;
    const signal = controller.signal;
    submit.disabled = true;
    status.textContent = "Henter svar …";
    status.classList.remove("cat-error");
    const start = performance.now();
    try {
      const options = { signal, headers: key ? { "X-Api-Key": key } : {} };
      const response = kind === "jwt" ? await auth.apiFetch(path, options) : await fetch(path, options);
      const raw = await response.text();
      if (signal.aborted) return;
      requestState.response = raw;
      const duration = Math.round(performance.now() - start).toLocaleString("da-DK");
      const contentType = (response.headers.get("content-type") || "text/plain").split(";")[0];
      let preview = raw;
      const isJson = contentType.includes("json");
      if (isJson) preview = window.ApierCode.formatJson(raw);
      const limit = 6000;
      const truncated = preview.length > limit;
      preview = preview.slice(0, limit);
      const output = demoBody.querySelector("#demoJson");
      window.ApierCode.render(output, preview, isJson ? (truncated ? "json-fragment" : "json") : "text");
      status.classList.toggle("cat-error", !response.ok);
      status.textContent = `HTTP ${response.status} · ${duration} ms · ${contentType}${truncated ? " · Viser et uddrag" : ""}`;
      demoBody.querySelector("#demoResult").hidden = false;
      if (ep.backend === "go") {
        // Go flushes new calls to Postgres at five-second intervals.
        clearTimeout(goStatsRefreshTimer);
        goStatsRefreshTimer = setTimeout(loadCallStats, 6000);
      } else {
        loadCallStats();
      }
    } catch (error) {
      if (signal.aborted) return;
      status.classList.add("cat-error");
      status.textContent = `Kaldet mislykkedes. ${error.message || "Prøv igen."}`;
    } finally {
      if (!signal.aborted) submit.disabled = false;
    }
  }

  function renderBackends() {
    backendsEl.innerHTML = catalog.backends
      .map(
        (b, i) => `
      <article class="backend-card" style="animation-delay:${i * 60}ms">
        <h3>${escapeHtml(b.name)}</h3>
        <div class="backend-meta">
          <span class="chip lang">${escapeHtml(b.language)}</span>
          <span class="chip service">${escapeHtml(b.service)}</span>
        </div>
        <p>${escapeHtml(b.description)}</p>
      </article>`
      )
      .join("");
  }


  const categories = catalog.categories || [];
  const categoryById = Object.fromEntries(categories.map(category => [category.id, category]));
  const sources = [...new Set(catalog.endpoints.map(ep => ep.source.type))];
  const count = endpoints => `${endpoints} endpoint${endpoints === 1 ? "" : "s"}`;
  const categoryFromHash = () => {
    const id = location.hash.startsWith("#cat-") ? location.hash.slice(5) : "";
    return categoryById[id] ? id : "";
  };
  const filter = { category: categoryFromHash(), backend: "", source: "", search: "" };
  const normalize = value => String(value).toLocaleLowerCase("da").normalize("NFD").replace(/\p{M}/gu, "");
  const searchText = catalog.endpoints.map(ep => normalize([
    ep.method, ep.path, ep.title, ep.summary, categoryById[ep.category]?.title, backendById[ep.backend]?.language, ep.source.detail, sourceLabel[ep.source.type], ep.auth === "apiKey" ? "API-nøgle" : ep.auth,
  ].join(" ")));

  function renderCatalogShell() {
    const topics = [{ id: "", title: "Alle emner" }, ...categories];
    const topicCount = id => id ? catalog.endpoints.filter(ep => ep.category === id).length : catalog.endpoints.length;
    filtersEl.innerHTML = `<nav class="cat-topics" aria-label="Katalogets emner">
      <h3>Emner</h3>
      <div class="cat-topic-list">${topics.map(topic => `<a href="#${topic.id ? "cat-" + topic.id : "katalog"}" data-topic="${topic.id}"><span>${escapeHtml(topic.title)}</span><span class="cat-topic-count">${topicCount(topic.id)}</span></a>`).join("")}</div>
      <label class="cat-mobile-topic">Vælg emne<select id="catTopicSelect">${topics.map(topic => `<option value="${topic.id}">${escapeHtml(topic.title)} (${topicCount(topic.id)})</option>`).join("")}</select></label>
    </nav>`;
    listEl.innerHTML = `<div class="cat-search-bar" role="search" aria-label="Søg i API-katalog">
      <label class="cat-search-box"><span class="cat-search-icon" aria-hidden="true"></span>
        <input type="search" id="catalogSearch" placeholder="Søg efter navn, emne eller sti …" aria-label="Søg efter navn, emne eller sti" autocomplete="off" />
      </label>
      <button type="button" class="cat-filter-button" id="catalogFilters" aria-controls="catalogFilterFields" aria-expanded="false">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3 7h8m4 0h6M3 17h3m4 0h11"/><circle cx="13" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg>Filtre<span id="catFilterCount"></span>
      </button>
    </div>
    <div class="cat-filter-fields" id="catalogFilterFields" hidden>
      <label>Backend<select id="catBackend"><option value="">Alle backends</option>${catalog.backends.map(b => `<option value="${b.id}">${escapeHtml(b.language)}</option>`).join("")}</select></label>
      <label>Datakilde<select id="catSource"><option value="">Alle datakilder</option>${sources.map(s => `<option value="${s}">${escapeHtml(sourceLabel[s] || s)}</option>`).join("")}</select></label>
    </div>
    <div class="cat-result-meta"><p id="catalogCount" role="status"></p><button id="catReset" type="button" class="cat-text-button" hidden>Nulstil</button></div>
    <div id="catalogGroups"></div>`;
    listEl.querySelector("#catalogSearch").addEventListener("input", event => {
      filter.search = event.target.value;
      renderGroups();
    });
    for (const [id, key] of [["catBackend", "backend"], ["catSource", "source"]]) {
      listEl.querySelector("#" + id).addEventListener("change", event => {
        filter[key] = event.target.value;
        renderGroups();
      });
    }
    const fields = listEl.querySelector("#catalogFilterFields");
    const toggle = listEl.querySelector("#catalogFilters");
    toggle.onclick = () => {
      fields.hidden = !fields.hidden;
      toggle.setAttribute("aria-expanded", String(!fields.hidden));
    };
    filtersEl.querySelector(".cat-topic-list").addEventListener("click", event => {
      const link = event.target.closest("[data-topic]");
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      selectCategory(link.dataset.topic);
    });
    filtersEl.querySelector("#catTopicSelect").onchange = event => selectCategory(event.target.value);
    listEl.querySelector("#catReset").onclick = () => {
      clearFilters();
      selectCategory("");
      listEl.querySelector("#catalogSearch").focus();
    };
    listEl.querySelector("#catalogGroups").addEventListener("click", event => {
      const button = event.target.closest(".endpoint-summary");
      if (button) openDemo(catalog.endpoints[Number(button.dataset.index)], button.closest(".endpoint"));
    });
  }

  function clearFilters() {
    filter.search = filter.backend = filter.source = "";
    listEl.querySelector("#catalogSearch").value = "";
    listEl.querySelector("#catBackend").value = "";
    listEl.querySelector("#catSource").value = "";
  }

  function selectCategory(id) {
    const hash = id ? `#cat-${id}` : "#katalog";
    if (location.hash !== hash) history.pushState(null, "", hash);
    filter.category = id;
    renderGroups();
    const workspace = filtersEl.parentElement;
    if (workspace.getBoundingClientRect().top < 0) workspace.scrollIntoView({ block: "start" });
  }

  function showLinkedEndpoint() {
    const ep = catalog.endpoints.find(item => item.id && location.hash === "#" + item.id);
    if (!ep) return false;
    filter.category = ep.category;
    clearFilters();
    renderGroups();
    const card = document.getElementById(ep.id);
    openDemo(ep, card);
    card.scrollIntoView({ block: "start" });
    return true;
  }

  window.addEventListener("hashchange", () => {
    if (showLinkedEndpoint()) return;
    const category = categoryFromHash();
    if (filter.category === category) return;
    filter.category = category;
    renderGroups();
    if (category) filtersEl.parentElement.scrollIntoView({ block: "start" });
  });

  function endpointRow(ep, index) {
    return `<article class="endpoint"${ep.id ? ` id="${escapeHtml(ep.id)}"` : ""} data-ep-path="${escapeHtml(ep.path)}" data-ep-method="${escapeHtml(ep.method)}">
      <button type="button" class="endpoint-summary" data-index="${index}" aria-controls="endpoint-detail-${index}" aria-expanded="false">
        <span class="cat-method">${escapeHtml(ep.method)}</span>
        <span class="cat-endpoint-name"><strong>${escapeHtml(ep.title)}</strong><code>${escapeHtml(ep.path)}</code></span>
        <span class="cat-endpoint-meta">
          ${ep.auth ? `<span class="cat-access">${ep.auth === "apiKey" ? "API-nøgle" : "Login"}</span>` : ""}
          <span class="cat-call-count">${statsText(ep)}</span>
        </span>
        <span class="cat-expand" aria-hidden="true"></span>
      </button>
      <div class="endpoint-detail" id="endpoint-detail-${index}" hidden></div></article>`;
  }

  function renderGroups() {
    closeDemo();
    const terms = normalize(filter.search).trim().split(/\s+/).filter(Boolean);
    const groups = new Map();
    let resultCount = 0;
    catalog.endpoints.forEach((ep, index) => {
      if (filter.backend && ep.backend !== filter.backend || filter.source && ep.source.type !== filter.source
        || filter.category && ep.category !== filter.category || !terms.every(term => searchText[index].includes(term))) return;
      if (!groups.has(ep.category)) groups.set(ep.category, []);
      groups.get(ep.category).push(endpointRow(ep, index));
      resultCount++;
    });
    filtersEl.querySelectorAll("[data-topic]").forEach(link => {
      if (link.dataset.topic === filter.category) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    });
    filtersEl.querySelector("#catTopicSelect").value = filter.category;
    const activeAdvanced = Number(!!filter.backend) + Number(!!filter.source);
    listEl.querySelector("#catFilterCount").textContent = activeAdvanced ? ` (${activeAdvanced})` : "";
    listEl.querySelector("#catReset").hidden = !activeAdvanced && !terms.length && !filter.category;
    listEl.querySelector("#catalogCount").textContent = `${count(resultCount)}${filter.category ? " i " + categoryById[filter.category].title : ` fordelt på ${groups.size} ${groups.size === 1 ? "emne" : "emner"}`}`;
    listEl.querySelector("#catalogGroups").innerHTML = categories.filter(cat => groups.has(cat.id)).map(cat =>
      `<section class="cat-group" id="cat-${cat.id}" aria-labelledby="heading-${cat.id}">
        <header><div class="cat-group-title"><h3 id="heading-${cat.id}">${escapeHtml(cat.title)}</h3>${cat.demo ? `<a href="${escapeHtml(cat.demo)}">Åbn demo <span aria-hidden="true">↗</span></a>` : ""}</div>
        <p>${escapeHtml(cat.description)}</p></header>
        <div class="cat-rows">${groups.get(cat.id).join("")}</div></section>`
    ).join("") || '<div class="cat-empty"><h3>Ingen endpoints fundet</h3><p>Prøv et andet søgeord, eller nulstil dine filtre.</p></div>';
  }

  renderAuthBar();
  if (backendsEl) renderBackends();
  renderCatalogShell();
  document.getElementById("findEndpoint")?.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    requestAnimationFrame(() => listEl.querySelector("#catalogSearch").focus());
  });
  if (!showLinkedEndpoint()) renderGroups();
  window.addEventListener("apier:vehicle-lookup", loadCallStats);
  loadCallStats();
})();
