(() => {
  const KEY = "apier-teori-progress-v1";
  const lessons = [
    "/teori/intro-hosting/",
    "/teori/projekt-opsaetning/",
    "/teori/razor-html-css/",
    "/teori/forms-editform/",
    "/teori/komponenter-events/",
    "/teori/di-services/",
    "/teori/livscyklus-state/",
    "/teori/httpclient-api/",
    "/teori/routing-spa/",
    "/teori/layout-ui/",
    "/teori/auth-api-noegler/",
    "/teori/sikkerhed-performance/",
    "/teori/debug-test/",
  ];

  function load() {
    try {
      const data = JSON.parse(sessionStorage.getItem(KEY) || "{}");
      return data && typeof data === "object" ? data : {};
    } catch {
      return {};
    }
  }

  function save(data) {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(data));
    } catch {
      // The course also works when session storage is disabled.
    }
  }

  function norm(path) {
    let p = path || "/";
    if (!p.endsWith("/")) p += "/";
    return p;
  }

  function markCurrent() {
    const path = norm(location.pathname);
    if (!lessons.includes(path)) return;
    const data = load();
    if (!data[path]) {
      data[path] = { at: Date.now() };
      save(data);
    }
  }

  function paintHub() {
    const root = document.querySelector("[data-teori-progress]");
    if (!root) return;
    const data = load();
    const done = lessons.filter((l) => data[l]).length;
    const pct = Math.round((done / lessons.length) * 100);
    const bar = root.querySelector("[data-progress-bar]");
    const label = root.querySelector("[data-progress-label]");
    if (bar) bar.style.width = `${pct}%`;
    if (label) label.textContent = `${done} af ${lessons.length} lektioner besøgt`;

    const rows = [...document.querySelectorAll(".teori-path-list a")];
    rows.forEach((row) => {
      const visited = Boolean(data[norm(row.pathname)]);
      row.classList.toggle("is-done", visited);
      const arrow = row.querySelector(".arrow");
      arrow.textContent = visited ? "Besøgt" : "→";
      if (visited) arrow.removeAttribute("aria-hidden");
      else arrow.setAttribute("aria-hidden", "true");
    });

    const action = root.querySelector("[data-next-lesson]");
    if (!action || done === 0) return;
    const next = rows.find((row) => !row.classList.contains("is-done"));
    action.setAttribute("href", next ? next.getAttribute("href") : "#path-title");
    action.firstChild.textContent = next
      ? `Fortsæt med ${next.querySelector("strong").textContent} `
      : "Gå til lektionerne ";
  }

  function paintLessonBar() {
    const bar = document.querySelector("[data-lesson-progress] [data-progress-bar]");
    if (!bar) return;
    const article = document.querySelector(".teori-lesson");
    if (!article) return;

    const onScroll = () => {
      const rect = article.getBoundingClientRect();
      const total = article.scrollHeight - window.innerHeight;
      const scrolled = Math.min(Math.max(-rect.top, 0), total);
      const pct = total > 0 ? (scrolled / total) * 100 : 0;
      bar.style.width = `${pct}%`;
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  window.addEventListener("pageshow", paintHub);
  markCurrent();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      paintHub();
      paintLessonBar();
    });
  } else {
    paintHub();
    paintLessonBar();
  }
})();
