import { countryFlag } from "/ui/country-flags.js?v=2";

(() => {
  const REGIONS = ["Europe", "Asia", "Africa", "Americas", "Oceania", "Antarctic"];

  const grid = document.getElementById("grid");
  const status = document.getElementById("status");
  const regionsEl = document.getElementById("regions");
  const detail = document.getElementById("detail");
  const search = document.getElementById("search");

  let all = [];
  let listRequest = 0;
  let activeRegion = "all";

  function escapeHtml(v) {
    return String(v ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function commonName(c) {
    return c?.name?.common || c?.Name?.Common || "";
  }

  function cca3(c) {
    return c?.cca3 || c?.Cca3 || "";
  }

  function normalizeList(items) {
    return (items || [])
      .map((c) => ({
        name: commonName(c),
        flag: countryFlag(c),
        cca3: cca3(c),
        region: c.region || c.Region || "",
        raw: c,
      }))
      .filter((c) => c.name)
      .sort((a, b) => a.name.localeCompare(b.name, "da"));
  }

  function renderRegionChips() {
    regionsEl.innerHTML = [
      `<button type="button" class="type-chip active" aria-pressed="true" data-region="all">Alle</button>`,
      ...REGIONS.map(
        (r) =>
          `<button type="button" class="type-chip" aria-pressed="false" data-region="${escapeHtml(r)}">${escapeHtml(r)}</button>`
      ),
    ].join("");
    regionsEl.querySelectorAll(".type-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeRegion = btn.dataset.region;
        regionsEl.querySelectorAll(".type-chip").forEach((b) => {
          b.classList.toggle("active", b === btn);
          b.setAttribute("aria-pressed", String(b === btn));
        });
        loadList().catch(showError);
      });
    });
  }

  async function loadList() {
    const request = ++listRequest;
    status.classList.remove("error");
    const url = activeRegion === "all"
      ? "/api/Countries/simplified"
      : `/api/Countries/region/${encodeURIComponent(activeRegion)}`;
    status.textContent = `Henter ${url} …`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const items = await res.json();
    if (request !== listRequest) return;
    all = normalizeList(items);
    renderGrid();
  }

  function filtered() {
    const q = search.value.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.cca3.toLowerCase().includes(q) ||
        (c.raw?.altSpellings || []).some((s) => String(s).toLowerCase().includes(q))
    );
  }

  function renderGrid() {
    const items = filtered();
    status.textContent = `${items.length} resultater · klik for detaljer`;
    grid.innerHTML = items
      .map(
        (c, i) => `
      <article class="country-card" aria-haspopup="dialog" tabindex="0" role="button" data-name="${escapeHtml(c.name)}" style="animation-delay:${Math.min(i, 24) * 18}ms">
        ${
          c.flag
            ? `<img src="${escapeHtml(c.flag)}" alt="" loading="lazy" width="72" height="48" onerror="this.style.visibility='hidden'" />`
            : `<div class="country-flag-placeholder" aria-hidden="true"></div>`
        }
        <h3>${escapeHtml(c.name)}</h3>
        <p class="sub">${escapeHtml(c.cca3 || "—")}</p>
      </article>`
      )
      .join("");

    grid.querySelectorAll(".country-card").forEach((el) => {
      const open = () => showDetail(el.dataset.name);
      el.addEventListener("click", open);
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      });
    });
  }

  function formatPop(n) {
    if (n == null) return "—";
    return Number(n).toLocaleString("da-DK");
  }

  function showDetail(name) {
    return window.openDemoDetail(signal => loadDetail(name, signal));
  }

  async function loadDetail(name, signal) {
    detail.innerHTML = `<p class="demo-status">Henter ${escapeHtml(name)} …</p>`;
    const [countryRes, bordersRes] = await Promise.all([
      fetch(`/api/Countries/name/${encodeURIComponent(name)}`, { signal }),
      fetch(`/api/Countries/borders/${encodeURIComponent(name)}`, { signal }),
    ]);
    if (!countryRes.ok) {
      detail.innerHTML = `<p class="demo-status error">Land ikke fundet</p>`;
      return;
    }
    const c = await countryRes.json();
    const borders = bordersRes.ok ? await bordersRes.json() : [];
    const langs = c.languages ? Object.values(c.languages).join(", ") : "—";
    const capital = (c.capital || []).join(", ") || "—";
    const flag = countryFlag(c);

    detail.innerHTML = `
      <div class="detail-head">
        ${
          flag
            ? `<img class="country" src="${escapeHtml(flag)}" alt="" width="120" height="80" />`
            : ""
        }
        <div>
          <h2>${escapeHtml(commonName(c))}</h2>
          <p class="demo-meta-line">${escapeHtml(c.name?.official || "")}</p>
          <p class="demo-meta-line" style="margin-top:0.65rem">
            ${escapeHtml(c.region || "—")}${c.subregion ? ` · ${escapeHtml(c.subregion)}` : ""}
            · ${escapeHtml(cca3(c) || "—")}
          </p>
          <p class="demo-meta-line">
            Hovedstad ${escapeHtml(capital)} · Pop. ${formatPop(c.population)} · Areal ${formatPop(c.area)} km²
          </p>
          <p class="demo-meta-line">Sprog: ${escapeHtml(langs)}</p>
        </div>
      </div>
      <div class="call-box">
        <div>API-kald</div>
        <code data-code-language="http">GET /api/Countries/name/${encodeURIComponent(commonName(c))}</code><br />
        <code data-code-language="http">GET /api/Countries/borders/${encodeURIComponent(commonName(c))}</code>
        <p><a href="/demo/logging/?view=timelines&amp;kind=country">Se nylige landeopslag i C#</a> <small>Mercantec-login</small></p>
      </div>
      <h3 style="margin:1.25rem 0 0.35rem;font-size:1rem">Nabolande</h3>
      <div class="border-row">
        ${(borders || [])
          .map(
            (b) => {
              const flag = countryFlag(b);
              return `
          <button type="button" class="border-chip" data-name="${escapeHtml(commonName(b))}">
            ${flag ? `<img src="${escapeHtml(flag)}" alt="" width="28" height="18" />` : ""}
            <span>${escapeHtml(commonName(b))}</span>
          </button>`;
            }
          )
          .join("") || "<p class='demo-meta-line'>Ingen naboer i datasættet</p>"}
      </div>`;

    detail.querySelectorAll(".border-chip").forEach((btn) => {
      btn.addEventListener("click", () => showDetail(btn.dataset.name));
    });
  }

  function showError(e) {
    status.textContent = e.message || "Fejl";
    status.classList.add("error");
  }

  document.getElementById("btnLoad").addEventListener("click", () => {
    loadList().catch(showError);
  });
  search.addEventListener("input", () => {
    if (all.length) renderGrid();
  });

  renderRegionChips();
  loadList().catch(showError);
})();
