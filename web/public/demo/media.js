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
    const [src, ...alternatives] = new Set([source].flat().concat(fallback).map(localSource).filter(Boolean));
    if (!src) return "";
    return `<img class="${escapeHtml(className)}" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"
      width="${Number(width)}" height="${Number(height)}" ${lazy ? 'loading="lazy"' : ""}
      decoding="async" data-demo-fallback="${escapeHtml(alternatives.join(" "))}" />`;
  }

  document.addEventListener("error", event => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || image.dataset.demoFallback == null) return;
    const [fallback, ...alternatives] = image.dataset.demoFallback.split(" ");
    if (!fallback) {
      image.dispatchEvent(new Event("demoimageunavailable"));
      return;
    }
    image.dataset.demoFallback = alternatives.join(" ");
    image.src = fallback;
  }, true);

  window.demoMedia = { image };
})();
