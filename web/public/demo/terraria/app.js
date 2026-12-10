(() => {
  const grid = document.getElementById("grid");
  const status = document.getElementById("status");
  const detail = document.getElementById("detail");
  const search = document.getElementById("search");
  const summaryLine = document.getElementById("summaryLine");
  const tabs = document.getElementById("tabs");
  const limit = 120;
  const number = new Intl.NumberFormat("da-DK");
  const routes = {
    items: "items",
    weapons: "items/weapons",
    armor: "items/armor",
    recipes: "recipes",
    bosses: "bosses",
  };
  const categoryLabels = {
    tool: "Værktøj",
    weapon: "Våben",
    armor: "Rustning",
    accessory: "Tilbehør",
    vanity: "Udsmykning",
    material: "Materiale",
    other: "Genstand",
  };
  let tab = "items";
  let results = [];
  let listRequest;
  let searchTimer;

  const esc = (v) =>
    String(v ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");

  async function fetchJson(url, signal) {
    const timeout = AbortSignal.timeout(10000);
    const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  async function loadSummary() {
    const summary = await fetchJson("/api/Terraria");
    summaryLine.textContent = `${number.format(summary.items)} genstande · ${number.format(summary.recipes)} opskrifter · ${number.format(summary.bosses)} bosser`;
    summaryLine.hidden = false;
  }

  function artKind(category) {
    return ["tool", "weapon", "armor"].includes(category) ? category : "item";
  }

  function art(kind) {
    return `<span class="terraria-art" data-art="${kind}" aria-hidden="true"></span>`;
  }

  function itemCategory(item) {
    return categoryLabels[item.category] || item.category;
  }

  function card(entry, i) {
    let name = entry.name;
    let kind = artKind(entry.category);
    let caption = [`#${entry.itemId}`, itemCategory(entry)];
    let info = [
      entry.damage != null ? `${entry.damage} skade` : "",
      entry.defense != null ? `${entry.defense} forsvar` : "",
    ];
    if (tab === "recipes") {
      name = entry.resultName;
      kind = "recipe";
      caption = [`×${entry.resultAmount}`, entry.station];
      info = (entry.ingredients || []).slice(0, 3);
    } else if (tab === "bosses") {
      kind = "boss";
      caption = [entry.stage];
      info = [entry.life && `HP ${entry.life}`, entry.defense && `Forsvar ${entry.defense}`];
    }

    return `<button type="button" class="terraria-card" aria-haspopup="dialog" data-id="${esc(entry.id)}" data-index="${i}">
      ${art(kind)}
      <span class="terraria-card-text">
        <strong>${esc(name)}</strong>
        <span class="terraria-card-meta">${esc(caption.filter(Boolean).join(" · "))}</span>
        ${info.some(Boolean) ? `<span class="terraria-card-meta">${esc(info.filter(Boolean).join(" · "))}</span>` : ""}
      </span>
    </button>`;
  }

  async function loadList() {
    clearTimeout(searchTimer);
    listRequest?.abort();
    listRequest = new AbortController();
    const { signal } = listRequest;
    const params = new URLSearchParams();
    if (tab !== "bosses") params.set("limit", limit);
    const query = search.value.trim();
    if (query) params.set("q", query);
    const path = `/api/Terraria/${routes[tab]}`;
    const url = params.size ? `${path}?${params}` : path;

    grid.replaceChildren();
    grid.setAttribute("aria-busy", "true");
    status.classList.remove("error");
    status.textContent = "Henter resultater…";
    try {
      const entries = await fetchJson(url, signal);
      if (signal.aborted) return;
      results = entries;
      grid.innerHTML = results.map(card).join("");
      if (results.length === 0) {
        status.textContent = query ? `Ingen resultater for “${query}”.` : "Der er ingen resultater i denne kategori.";
      } else {
        const label = results.length === 1 ? "resultat" : "resultater";
        const more = tab !== "bosses" && results.length === limit ? " · Brug søgning til at finde flere" : "";
        status.textContent = `${number.format(results.length)} ${label}${more}`;
      }
    } catch {
      if (signal.aborted) return;
      status.classList.add("error");
      status.textContent = "Terraria-data kunne ikke hentes. Vælg Hent for at prøve igen.";
    } finally {
      if (!signal.aborted) grid.removeAttribute("aria-busy");
    }
  }

  function wikiLink(url) {
    if (!url?.startsWith("https://terraria.wiki.gg/")) return "";
    return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Se på Terraria Wiki ↗</a>`;
  }

  function recipeIngredients(recipe) {
    const ingredients = recipe.ingredients || [];
    return ingredients.length
      ? `<ul class="terraria-ingredients">${ingredients.map(i => `<li>${esc(i)}</li>`).join("")}</ul>`
      : "";
  }

  function showDetails(entry) {
    const boss = tab === "bosses";
    const recipe = tab === "recipes" ? entry : null;
    const route = boss ? `bosses/${entry.npcId}` : `items/${recipe ? recipe.resultItemId : entry.itemId}`;
    const path = `/api/Terraria/${route}`;
    window.openDemoDetail(async signal => {
      detail.innerHTML = '<p class="demo-status">Henter detaljer…</p>';
      const data = await fetchJson(path, signal);
      if (signal.aborted) return;
      const item = boss ? data : data.item;
      const kind = boss ? "boss" : recipe ? "recipe" : artKind(item.category);
      const caption = boss
        ? [`#${item.npcId}`, item.stage]
        : [`#${item.itemId}`, itemCategory(item), item.type !== item.category ? item.type : ""];
      const stats = [
        item.life && `<li><strong>HP</strong> ${esc(item.life)}</li>`,
        item.damage != null && `<li><strong>Skade</strong> ${esc(item.damage)} ${esc(item.damageType)}</li>`,
        item.defense != null && `<li><strong>Forsvar</strong> ${esc(item.defense)}</li>`,
        item.rarity != null && `<li><strong>Sjældenhed</strong> ${esc(item.rarity)}</li>`,
        item.sellValue && `<li><strong>Salgspris</strong> ${esc(item.sellValue)}</li>`,
      ].filter(Boolean);
      const otherRecipes = (data.recipes || []).filter(r => r.id !== recipe?.id);
      detail.innerHTML = `
        <div class="detail-head">
          ${art(kind)}
          <div>
            <h2>${esc(item.name)}</h2>
            <p class="demo-meta-line">${esc(caption.filter(Boolean).join(" · "))}</p>
            ${item.tooltip ? `<p class="flavor">${esc(item.tooltip)}</p>` : ""}
            ${stats.length ? `<ul class="meta-list">${stats.join("")}</ul>` : ""}
            ${wikiLink(item.wikiUrl)}
          </div>
        </div>
        ${recipe ? `<h3 class="detail-sub">Ingredienser</h3>
          <p>${esc(recipe.station || "Ingen bestemt station")} · Udbytte ×${esc(recipe.resultAmount)}</p>${recipeIngredients(recipe)}` : ""}
        ${otherRecipes.length ? `<h3 class="detail-sub">${recipe ? "Andre opskrifter" : "Opskrifter"}</h3>
          <ul class="meta-list">${otherRecipes.map(r => `<li><strong>${esc(r.station || "Ingen bestemt station")}</strong> · Udbytte ×${esc(r.resultAmount)}${recipeIngredients(r)}</li>`).join("")}</ul>` : ""}
        <div class="call-box"><code data-code-language="http">GET ${esc(path)}</code></div>`;
    });
  }

  grid.addEventListener("click", event => {
    const button = event.target.closest(".terraria-card");
    if (button) showDetails(results[Number(button.dataset.index)]);
  });
  tabs.addEventListener("click", event => {
    const button = event.target.closest("[data-tab]");
    if (!button || tab === button.dataset.tab) return;
    tab = button.dataset.tab;
    tabs.querySelectorAll("[data-tab]").forEach(b => {
      b.classList.toggle("active", b === button);
      b.setAttribute("aria-pressed", String(b === button));
    });
    loadList();
  });
  document.getElementById("btnLoad").addEventListener("click", loadList);
  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadList, 280);
  });
  loadSummary().catch(() => { /* Kategorierne kan hentes uafhængigt af oversigten. */ });
  loadList();
})();
