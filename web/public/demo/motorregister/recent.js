(() => {
  "use strict";
  const auth = window.ApierAuth;
  const status = document.getElementById("recent-status");
  const action = document.getElementById("recent-action");
  const list = document.getElementById("recent-list");
  const date = new Intl.DateTimeFormat("da-DK", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Copenhagen" });
  let active;

  function reset() {
    active?.abort();
    active = null;
    list.replaceChildren();
    list.hidden = true;
    action.hidden = false;
    action.disabled = false;
    action.textContent = auth.isLoggedIn() ? "Opdatér" : "Log ind";
    status.textContent = auth.isLoggedIn() ? "" : "Log ind med Mercantec for at se de fælles opslag.";
  }

  function makeRow(item) {
    const row = document.createElement("li");
    const vehicle = document.createElement("strong");
    vehicle.textContent = [item.make, item.model].filter(Boolean).join(" ") || "Ukendt køretøj";
    const kind = document.createElement("span");
    kind.className = "recent-kind";
    kind.textContent = item.kind === "vin" ? "Stelnummer" : "Nummerplade";
    const stamp = document.createElement("time");
    stamp.dateTime = item.lookedUpAt;
    stamp.textContent = date.format(new Date(item.lookedUpAt));
    row.append(vehicle, kind, stamp);
    return row;
  }

  async function load() {
    reset();
    if (!auth.isLoggedIn()) return;
    const request = active = new AbortController();
    const owner = auth.getProfile()?.sub;
    const current = () => active === request && auth.isLoggedIn() && auth.getProfile()?.sub === owner;
    status.textContent = "Henter seneste opslag …";
    action.disabled = true;
    try {
      const response = await auth.apiFetch("/api/v1/motorregister/recent", {
        signal: request.signal, cache: "no-store"
      });
      if (!current()) return;
      if (response.status === 401) { auth.logoutLocal(); return; }
      if (response.status === 403) { status.textContent = "Din konto har ikke adgang til listen."; return; }
      if (!response.ok) throw new Error();
      const items = await response.json();
      if (!current()) return;
      const rows = items.map(makeRow);
      list.replaceChildren(...rows);
      list.hidden = !rows.length;
      status.textContent = rows.length ? "Nyeste først · dansk tid" : "Der er endnu ingen opslag fra siden. Prøv et køretøjsopslag ovenfor.";
    } catch {
      if (current()) status.textContent = "Listen kunne ikke hentes. Prøv at opdatere igen.";
    } finally {
      if (active === request) {
        active = null;
        action.disabled = false;
      }
    }
  }

  action.addEventListener("click", async () => {
    if (auth.isLoggedIn()) { await load(); return; }
    try { await auth.beginLogin("/demo/motorregister/#seneste-opslag"); }
    catch { status.textContent = "Login kunne ikke startes. Prøv igen."; }
  });
  window.addEventListener("apier:vehicle-lookup", load);
  window.addEventListener("apier:logout", reset);
  window.addEventListener("pagehide", reset);
  window.addEventListener("pageshow", event => { if (event.persisted) load(); });
  load();
})();
