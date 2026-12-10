function sameOriginImage(source) {
  if (typeof source !== "string" || !source.trim()) return "";
  try {
    const url = new URL(source, location.origin);
    if (url.protocol === location.protocol && url.origin === location.origin) return url.pathname + url.search;
  } catch {
    // Ignorér ugyldige billedadresser.
  }
  return "";
}

function imageSources(media) {
  return [media?.png ?? media?.Png, media?.svg ?? media?.Svg];
}

export function countryFlag(country) {
  const flag = country?.flags ?? country?.Flags;
  const sources = imageSources(flag);
  const local = sources.map(sameOriginImage);
  const original = local.find(source => source && !source.startsWith("/ui/flags/"));
  if (original) return original;
  const source = sources.find(value => typeof value === "string" && value);
  const code = country?.cca2 || country?.Cca2 || source?.match(/\/([a-z]{2})\.(?:png|svg)$/i)?.[1];
  return /^[a-z]{2}$/i.test(code ?? "") ? `/ui/flags/${code.toLowerCase()}.png` : "";
}

export function countryCoat(country) {
  return imageSources(country?.coatOfArms ?? country?.CoatOfArms).map(sameOriginImage).find(Boolean) || "";
}
