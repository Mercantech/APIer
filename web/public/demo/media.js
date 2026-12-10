(() => {
  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function localSource(source) {
    if (typeof source !== "string" || !source.trim()) return "";
    try {
      const url = new URL(source, location.origin);
      if (url.protocol === location.protocol && url.origin === location.origin) {
        return url.href;
      }
    } catch {
      // Ugyldige URL'er bruger også det lokale reservebillede.
    }
    return "";
  }

  function image(source, fallback, { className = "", alt = "", width = 96, height = width, lazy = true } = {}) {
    const reserve = localSource(fallback);
    const src = localSource(source) || reserve;
    if (!src) return "";
    return `<img class="${escapeHtml(className)}" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"
      width="${Number(width)}" height="${Number(height)}" ${lazy ? 'loading="lazy"' : ""}
      decoding="async" data-demo-fallback="${escapeHtml(reserve)}" />`;
  }

  document.addEventListener("error", event => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement)) return;
    const fallback = image.dataset.demoFallback;
    if (fallback && image.getAttribute("src") !== fallback) {
      image.setAttribute("src", fallback);
    }
  }, true);

  window.demoMedia = { image };
})();
