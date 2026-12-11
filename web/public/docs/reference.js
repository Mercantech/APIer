(() => {
  "use strict";

  const nav = document.getElementById("docs-nav");
  const content = document.getElementById("docs-resources");
  const search = document.getElementById("docs-search");
  const searchStatus = document.getElementById("docs-search-status");
  const menu = document.getElementById("docs-mobile-nav");
  const mobile = window.matchMedia("(max-width: 900px)");
  const methods = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);
  const groups = [];
  const guideLinks = [...nav.querySelectorAll('a[href^="#"]')];
  const guideGroup = nav.querySelector("[data-guide-nav]");
  const tracked = new Map(guideLinks.map(link => [link.hash.slice(1), link]));
  const requiredLabels = { path: "sti", query: "query", header: "header", cookie: "cookie" };
  let preSearchOpen = null;
  let scrollTargets = [];
  let pendingFragment = location.hash;

  function el(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function plain(value) {
    return String(value || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  }

  function slug(value) {
    return plain(value).replaceAll("æ", "ae").replaceAll("ø", "oe").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  }

  function resolve(spec, object) {
    let value = object;
    const visited = new Set();
    while (value && typeof value.$ref === "string" && value.$ref.startsWith("#/") && !visited.has(value.$ref)) {
      visited.add(value.$ref);
      value = value.$ref.slice(2).split("/").reduce((parent, key) => {
        const name = key.replaceAll("~1", "/").replaceAll("~0", "~");
        return parent && Object.hasOwn(parent, name) ? parent[name] : undefined;
      }, spec);
    }
    return value || {};
  }

  function schemaType(spec, model) {
    if (!model) return "";
    const schema = resolve(spec, model);
    if (schema.type === "array") return "array" + (schema.items ? " · " + (schema.items.$ref?.split("/").pop() || resolve(spec, schema.items).type || "object") : "");
    const type = Array.isArray(schema.type) ? schema.type.join(" | ") : schema.type;
    return [type || (schema.properties || schema.allOf ? "object" : ""), schema.format, schema.nullable ? "null tilladt" : ""].filter(Boolean).join(" · ");
  }

  function constraints(schema) {
    const parts = [];
    if (schema.default !== undefined) parts.push("Standard " + JSON.stringify(schema.default));
    if (schema.minimum !== undefined) parts.push("Min. " + schema.minimum);
    if (schema.maximum !== undefined) parts.push("Maks. " + schema.maximum);
    if (schema.enum?.length) parts.push("Værdier " + schema.enum.map(String).join(", "));
    return parts.join(" · ");
  }

  function mediaOf(contentTypes) {
    if (!contentTypes) return null;
    const name = ["application/json", "text/json", "text/plain"].find(key => contentTypes[key]) || Object.keys(contentTypes)[0];
    return name ? { name, ...contentTypes[name] } : null;
  }

  function providedExample(spec, source) {
    if (!source) return undefined;
    if (source.example !== undefined) return source.example;
    const first = Object.values(source.examples || {})[0];
    if (first) return resolve(spec, first).value;
    return resolve(spec, source.schema).example;
  }

  // A generated value is labelled as a template. Published examples take precedence.
  function sample(spec, model, trail = new Set()) {
    const schema = resolve(spec, model);
    if (trail.has(schema) || trail.size > 7) return null;
    for (const value of [schema.example, schema.default, schema.enum?.[0]]) {
      if (value !== undefined) return value;
    }
    const next = new Set(trail).add(schema);
    if (schema.oneOf || schema.anyOf) return sample(spec, (schema.oneOf || schema.anyOf)[0], next);
    if (schema.allOf) return Object.assign({}, ...schema.allOf.map(item => sample(spec, item, next)));
    if (schema.type === "array") return [sample(spec, schema.items, next)];
    if (schema.type === "object" || schema.properties) {
      return Object.fromEntries(Object.entries(schema.properties || {}).filter(([, field]) => !resolve(spec, field).readOnly)
        .map(([key, field]) => [key, sample(spec, field, next)]));
    }
    if (schema.type === "integer" || schema.type === "number") return schema.minimum ?? 1;
    if (schema.type === "boolean") return true;
    if (schema.format === "uuid") return "00000000-0000-4000-8000-000000000001";
    if (schema.format === "date" || schema.format === "date-time") return schema.format === "date" ? "2025-01-01" : "2025-01-01T00:00:00Z";
    return schema.type === "string" ? "eksempel" : null;
  }

  function textValue(value) {
    return typeof value === "string" ? value : JSON.stringify(value, null, 2);
  }

  function codeBox(title, text, id, language = "text", exampleUrl) {
    const box = el("div", "ref-example");
    const header = el("div", "ref-code-head");
    const copy = el("button", "ref-copy", "Kopiér");
    copy.type = "button";
    copy.dataset.copyTarget = id;
    copy.setAttribute("aria-label", "Kopiér " + title.toLowerCase());
    const actions = el("div", "ref-code-actions");
    if (exampleUrl) {
      const link = el("a", "", "Åbn JSON");
      link.href = exampleUrl;
      link.target = "_blank";
      link.rel = "noopener";
      link.setAttribute("aria-label", "Åbn eksemplets fulde JSON-svar i en ny fane");
      actions.append(link);
    }
    actions.append(copy);
    header.append(el("span", "", title), actions);
    const pre = el("pre");
    pre.tabIndex = 0;
    const code = el("code");
    code.id = id;
    pre.append(code);
    if (window.ApierCode) window.ApierCode.render(code, text, language);
    else code.textContent = text;
    box.append(header, pre);
    return box;
  }

  function securityFor(spec, op) {
    return (op.security ?? spec.security ?? []).map(requirement => Object.keys(requirement).map(id => ({
      ...resolve(spec, spec.components?.securitySchemes?.[id]), id
    })));
  }

  function authLabel(scheme) {
    if (scheme.id === "Mercantec") return "Mercantec-login · Bearer-token";
    return scheme.title || scheme.name || (scheme.type === "http" ? scheme.scheme : scheme.id);
  }

  function shellQuote(value) {
    return "'" + String(value).replaceAll("'", "'\\''") + "'";
  }

  function curlFor(spec, method, path, op, params, media, security) {
    const pathWithParams = path.replace(/\{([^}]+)\}/g, (original, key) => {
      const field = params.find(item => item.in === "path" && item.name === key);
      if (!field) return original;
      const example = providedExample(spec, field) ?? resolve(spec, field.schema).default;
      if (example === undefined && resolve(spec, field.schema).type === "string") return original;
      return encodeURIComponent(String(example ?? sample(spec, field.schema) ?? key));
    });
    const target = new URL(op["x-example-path"] || pathWithParams, location.origin);
    for (const param of params.filter(item => item.in === "query" && item.required && !target.searchParams.has(item.name))) {
      target.searchParams.set(param.name, providedExample(spec, param) ?? sample(spec, param.schema) ?? param.name);
    }
    const lines = ["curl " + (method === "GET" ? "" : "-X " + method + " ") + shellQuote(target.href.replaceAll("%7B", "{").replaceAll("%7D", "}"))];
    const schemes = security[0] || [];
    for (const scheme of schemes) {
      const header = scheme.name || (scheme.type === "http" ? "Authorization" : "");
      if (scheme.in === "header" || scheme.type === "http") {
        const env = header.toLowerCase() === "authorization" ? "Bearer $ACCESS_TOKEN" : "$" + header.replace(/^X-/i, "").toUpperCase().replaceAll("-", "_");
        lines.push('  -H "' + header + ": " + env + '"');
      }
    }
    for (const param of params.filter(item => item.in === "header" && item.required && !schemes.some(scheme => scheme.name?.toLowerCase() === item.name.toLowerCase()))) {
      lines.push("  -H " + shellQuote(param.name + ": " + (providedExample(spec, param) ?? "DIN_VÆRDI")));
    }
    if (media) {
      const value = providedExample(spec, media) ?? sample(spec, media.schema);
      lines.push("  -H " + shellQuote("Content-Type: " + media.name));
      if (value !== null && value !== undefined) {
        const data = media.name.includes("json") ? JSON.stringify(value, null, 2) : textValue(value);
        lines.push("  --data " + shellQuote(data));
      }
    }
    return lines.join(" \\\n");
  }

  function fieldList(spec, entries, ancestors) {
    const list = el("dl", "ref-params");
    for (const field of entries) {
      const schema = resolve(spec, field.schema);
      const term = el("dt");
      const meta = [schemaType(spec, field.schema), requiredLabels[field.in], field.required ? "påkrævet" : ""].filter(Boolean);
      term.append(el("code", "", field.name), document.createTextNode(" "), el("small", "", meta.join(" · ")));
      const item = el("div");
      item.append(term);
      const text = [field.description || schema.description, constraints(schema)].filter(Boolean).join(" · ");
      const description = el("dd", "", text);
      if (ancestors) addSchema(description, spec, "Vis felter i " + field.name, field.schema, ancestors);
      if (description.hasChildNodes()) item.append(description);
      list.append(item);
    }
    return list;
  }

  function addSchema(parent, spec, title, model, ancestors = new Set()) {
    if (!model) return;
    const properties = new Map();
    const required = new Set();
    const seen = new Set(ancestors);
    function collect(part) {
      const schema = resolve(spec, part);
      if (seen.has(schema)) return;
      seen.add(schema);
      if (schema.type === "array" && schema.items) collect(schema.items);
      for (const base of schema.allOf || []) collect(base);
      for (const name of schema.required || []) required.add(name);
      for (const [name, field] of Object.entries(schema.properties || {})) properties.set(name, field);
    }
    collect(model);
    if (!properties.size) return;
    const details = el("details", "ref-schema");
    details.append(el("summary", "", title));
    details.addEventListener("toggle", () => {
      const fields = [...properties].map(([name, field]) => ({ name, schema: field, required: required.has(name) }));
      details.append(fieldList(spec, fields, seen));
    }, { once: true });
    parent.append(details);
  }

  function routeTitle(op, path) {
    const summary = String(op.summary || "").trim();
    if (!summary) return op.operationId || path;
    return summary.split(/\.\s+(?=[A-ZÆØÅ])|\r?\n/)[0].replace(/[.]$/, "");
  }

  function methodBadge(method) {
    const node = el("span", "ref-method", method);
    node.dataset.method = method;
    return node;
  }

  function operation(spec, path, method, op, shared) {
    const verb = method.toUpperCase();
    const id = slug(method + "-" + path);
    const paramsByName = new Map();
    for (const p of [...shared, ...(op.parameters || [])]) {
      const param = resolve(spec, p);
      if (param.name) paramsByName.set(param.in + "/" + param.name, param);
    }
    const params = [...paramsByName.values()];
    const article = el("article", "ref-operation ref-row");
    article.id = id;
    const body = el("div", "ref-body");
    const examples = el("div", "ref-examples");
    const title = routeTitle(op, path);
    const h3 = el("h3", "", title);
    const permalink = el("a", "ref-permalink", "#");
    permalink.href = "#" + id;
    permalink.setAttribute("aria-label", "Direkte link til " + verb + " " + path);
    h3.append(document.createTextNode(" "), permalink);
    const route = el("p", "ref-path");
    route.append(methodBadge(verb), el("code", "", path));
    body.append(h3, route);
    if (op.summary && op.summary.replace(/[.]$/, "") !== title) body.append(el("p", "", op.summary));
    if (op.description && op.description !== op.summary) body.append(el("p", "", op.description));
    const security = securityFor(spec, op);
    const access = el("p", "ref-access");
    access.append(el("strong", "", "Adgang"), document.createTextNode(" · " + (security.length ? security
      .map(schemes => schemes.map(authLabel).join(" og ") || "offentlig").join(" eller ") : "Offentlig")));
    const roles = op["x-required-roles"];
    if (roles?.length) access.append(document.createTextNode(" · Rolle " + roles.join(", ")));
    body.append(access);
    if (verb === "GET" && path === "/api/v1/motorregister/recent") {
      const link = el("a", "", "Prøv med Mercantec-login i kataloget");
      link.href = "/#motorregister-seneste-opslag";
      body.append(link);
    }
    if (verb === "GET" && path === "/Opgaver/Stats") {
      const link = el("a", "", "Åbn statistik for alle endpoints");
      link.href = "/stats/";
      body.append(link);
    }
    if (verb === "POST" && path === "/api/v1/motorregister/lookup") {
      const tester = el("div", "ref-vehicle-lookup");
      body.append(tester);
      try {
        window.ApierVehicleLookup.mount(tester, { returnTo: "/docs/#" + id });
      } catch (error) {
        // The reference and cURL examples still work if the browser blocks session storage.
        tester.replaceChildren(el("p", "", error.name === "SecurityError"
          ? "Tillad sessionslagring i browseren, og genindlæs siden for at logge ind."
          : "Kunne ikke indlæse opslagsformularen. Genindlæs siden, og prøv igen."));
      }
    }
    if (params.length) body.append(el("h4", "", "Parametre"), fieldList(spec, params));
    const requestBody = resolve(spec, op.requestBody);
    const requestMedia = mediaOf(requestBody.content);
    if (requestMedia) {
      body.append(el("h4", "", "Request body"), el("p", "", [requestMedia.name, schemaType(spec, requestMedia.schema), requestBody.required ? "påkrævet" : "", requestBody.description].filter(Boolean).join(" · ")));
      addSchema(body, spec, "Vis felter i request body", requestMedia.schema);
    }
    const curlTitle = requestMedia && providedExample(spec, requestMedia) === undefined ? "cURL · skabelon" : "cURL";
    const filteredPath = op["x-example-path"];
    const publicExample = verb === "GET" && !security.length && filteredPath?.includes("?")
      && filteredPath.startsWith("/") && new URL(filteredPath, location.origin).origin === location.origin;
    const variants = Object.values(requestMedia?.examples || {}).map(example => resolve(spec, example));
    if (variants.length > 1) {
      variants.forEach(({ summary, value }, i) => {
        const curl = curlFor(spec, verb, path, op, params, { ...requestMedia, example: value }, security);
        examples.append(codeBox("cURL · " + (summary || "Eksempel " + (i + 1)), curl, id + "-request-" + i, "bash"));
      });
    } else {
      examples.append(codeBox(curlTitle, curlFor(spec, verb, path, op, params, requestMedia, security),
        id + "-request", "bash", publicExample && filteredPath));
    }

    const responses = Object.entries(op.responses || {}).map(([status, value]) => [status, resolve(spec, value)]);
    if (responses.length) {
      body.append(el("h4", "", "Svar"));
      const list = el("dl", "ref-params ref-status");
      for (const [status, value] of responses) {
        const item = el("div");
        const media = mediaOf(value.content);
        const description = [value.description === "Success" ? "OK" : value.description, media?.name, schemaType(spec, media?.schema)].filter(Boolean).join(" · ");
        const definition = el("dd", "", description);
        const headers = Object.entries(value.headers || {}).map(([name, value]) => ({ ...resolve(spec, value), name }));
        if (headers.length) {
          const details = el("details", "ref-schema");
          details.append(el("summary", "", "Vis svarheadere"), fieldList(spec, headers));
          definition.append(details);
        }
        addSchema(definition, spec, "Vis svarfelter", media?.schema);
        item.append(el("dt", "", status), definition);
        list.append(item);
      }
      body.append(list);
      const [status, response] = responses.find(([key]) => key.startsWith("2")) || responses[0];
      const media = mediaOf(response.content);
      const example = providedExample(spec, media);
      if (example !== undefined) {
        const text = media.name.includes("json") ? JSON.stringify(example, null, 2) : textValue(example);
        const title = media["x-example-excerpt"] ? "Svarudsnit · " : "Eksempelsvar · ";
        examples.append(codeBox(title + status, text, id + "-response", media.name.includes("json") ? "json" : "text"));
      } else if (media?.schema) {
        const schema = resolve(spec, media.schema);
        const compact = { ...(schema.type ? { type: schema.type } : {}), ...(schema.items ? { items: schema.items } : {}), ...(schema.properties ? { properties: schema.properties } : {}) };
        examples.append(codeBox("Svarskema · " + status, JSON.stringify(Object.keys(compact).length ? compact : schema, null, 2), id + "-response", "json"));
      }
    }
    article.append(body, examples);
    return { article, id, label: title, path, method: verb, keywords: [verb, path, title, op.summary, op.description, ...params.map(p => p.name)].join(" ") };
  }

  const navTitle = el("p", "ref-nav-title", "Ressourcer");
  nav.append(navTitle);
  const sources = [
    { id: "dotnet", name: ".NET", load: () => window.ApiDocsDotnet.load() },
    { id: "go", name: "Go", load: async () => {
      const response = await fetch("/docs/go-openapi.json", { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    } }
  ];

  function renderSource(source, spec) {
    if (!spec.paths || !spec.openapi) throw new Error("Ugyldig OpenAPI-beskrivelse");
    const grouped = new Map();
    for (const [path, entry] of Object.entries(spec.paths)) {
      for (const [method, op] of Object.entries(entry)) {
        if (!methods.has(method)) continue;
        const tag = op.tags?.[0] || source.name;
        if (!grouped.has(tag)) grouped.set(tag, []);
        grouped.get(tag).push(operation(spec, path, method, op, entry.parameters || []));
      }
    }
    const docFragment = document.createDocumentFragment();
    const navFragment = document.createDocumentFragment();
    const newGroups = [];
    const sorted = [...grouped].sort(([a], [b]) => Number(b.startsWith("Motorregist")) - Number(a.startsWith("Motorregist")) || a.localeCompare(b, "da"));
    for (const [tag, operations] of sorted) {
      const section = el("section", "ref-group");
      const header = el("header", "ref-group-head");
      section.id = "resource-" + source.id + "-" + slug(tag);
      header.append(el("h2", "", tag));
      const tagDoc = (spec.tags || []).find(item => item.name === tag);
      if (tagDoc?.description) header.append(el("p", "", tagDoc.description));
      section.append(header);
      const details = el("details", "ref-nav-group");
      details.append(el("summary", "", tag));
      const items = el("ul");
      const links = [];
      for (const record of operations) {
        section.append(record.article);
        const item = el("li");
        const link = el("a");
        link.href = "#" + record.id;
        link.title = record.method + " " + record.path;
        link.append(methodBadge(record.method), el("span", "", record.label));
        tracked.set(record.id, link);
        item.append(link);
        items.append(item);
        links.push({ item, text: plain(tag + " " + record.keywords) });
      }
      details.append(items);
      navFragment.append(details);
      docFragment.append(section);
      newGroups.push({ details, links });
    }
    source.doc.replaceChildren(docFragment);
    source.nav.replaceChildren(navFragment);
    groups.push(...newGroups);
    applySearch();
  }

  async function loadSource(source) {
    source.doc.replaceChildren(el("p", "ref-loading", "Henter " + source.name + "-ressourcer …"));
    try {
      renderSource(source, await source.load());
      scrollTargets = [...document.querySelectorAll("main section[id], main article[id]")].filter(node => tracked.has(node.id));
      if (location.hash && pendingFragment === location.hash) revealFragment();
      queueScrollSpy();
    } catch {
      const error = el("div", "ref-source-error");
      const retry = el("button", "btn ghost sm", "Prøv igen");
      retry.type = "button";
      retry.addEventListener("click", () => loadSource(source), { once: true });
      error.setAttribute("role", "status");
      error.append(el("p", "", "Dokumentationen for " + source.name + " kunne ikke hentes."), retry);
      source.doc.replaceChildren(error);
    }
  }

  function applySearch() {
    const query = plain(search.value).trim();
    const terms = query.split(/\s+/).filter(Boolean);
    let guideCount = 0;
    let resourceCount = 0;
    for (const link of guideLinks) {
      const text = plain(link.textContent + " " + link.hash);
      const hit = terms.every(term => text.includes(term));
      const row = link.closest("li") || link;
      row.hidden = !hit;
      if (hit) guideCount++;
    }
    if (guideGroup) guideGroup.hidden = !guideCount;
    if (query && !preSearchOpen) preSearchOpen = new Set(groups.filter(g => g.details.open).map(g => g.details));
    for (const group of groups) {
      let count = 0;
      for (const row of group.links) {
        const hit = terms.every(term => row.text.includes(term));
        row.item.hidden = !hit;
        if (hit) count++;
      }
      group.details.hidden = count === 0;
      if (query) group.details.open = count > 0;
      else if (preSearchOpen) group.details.open = preSearchOpen.has(group.details);
      resourceCount += count;
    }
    navTitle.hidden = !resourceCount;
    const matches = guideCount + resourceCount;
    if (!query) preSearchOpen = null;
    if (searchStatus) searchStatus.textContent = query ? (matches ? matches + " afsnit fundet" : "Ingen afsnit fundet.") : "";
  }

  function setMenu() {
    if (menu) menu.open = !mobile.matches;
  }

  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"])
    window.addEventListener(type, () => { pendingFragment = ""; }, { passive: true });
  let active;
  function setActive(id) {
    const link = tracked.get(id);
    if (!link || link === active) return;
    active?.removeAttribute("aria-current");
    active?.closest(".ref-nav-group")?.classList.remove("is-current");
    active = link;
    link.setAttribute("aria-current", "location");
    link.closest(".ref-nav-group")?.classList.add("is-current");
  }

  function revealFragment() {
    const id = location.hash.slice(1);
    const node = document.getElementById(id);
    if (!node) return;
    const group = tracked.get(id)?.closest(".ref-nav-group");
    if (group) group.open = true;
    node.scrollIntoView();
    setActive(id);
  }

  let frame;
  function queueScrollSpy() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      const marker = Math.max(130, Math.min(230, window.innerHeight * .25));
      let left = 0;
      let right = scrollTargets.length;
      while (left < right) {
        const mid = Math.floor((left + right) / 2);
        if (scrollTargets[mid].getBoundingClientRect().top <= marker) left = mid + 1;
        else right = mid;
      }
      const current = scrollTargets[Math.max(0, left - 1)];
      if (current) setActive(current.id);
    });
  }

  let copyAnnouncement = document.getElementById("docs-copy-status");
  if (!copyAnnouncement) {
    copyAnnouncement = el("span", "sr-only");
    copyAnnouncement.setAttribute("role", "status");
    document.body.append(copyAnnouncement);
  }
  document.addEventListener("click", async event => {
    const button = event.target.closest("button[data-copy-target]");
    if (!button) return;
    const target = document.getElementById(button.dataset.copyTarget.replace(/^#/, ""));
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target.textContent);
      button.textContent = "Kopieret";
      copyAnnouncement.textContent = "Kopieret til udklipsholderen.";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(target);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = "Markér og kopiér";
      copyAnnouncement.textContent = "Koden er markeret og kan kopieres manuelt.";
    }
    window.setTimeout(() => { button.textContent = "Kopiér"; }, 1700);
  });

  nav.addEventListener("click", event => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (mobile.matches && menu) menu.open = false;
    const group = link.closest(".ref-nav-group");
    if (group) group.open = true;
    if (mobile.matches) {
      const destination = document.getElementById(link.hash.slice(1));
      if (destination) {
        destination.tabIndex = -1;
        destination.focus({ preventScroll: true });
      }
    }
  });
  search.addEventListener("input", applySearch);
  mobile.addEventListener("change", setMenu);
  setMenu();
  window.addEventListener("hashchange", () => {
    pendingFragment = location.hash;
    revealFragment();
  });
  window.addEventListener("scroll", queueScrollSpy, { passive: true });

  for (const source of sources) {
    source.nav = el("div", "ref-source-nav");
    source.doc = el("div", "ref-source");
    nav.append(source.nav);
    content.append(source.doc);
    loadSource(source);
  }
})();
