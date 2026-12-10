export function countryFlag(country) {
  const flag = country?.flags ?? country?.Flags;
  const source = flag?.png || flag?.Png || flag?.svg || flag?.Svg || "";
  const code = country?.cca2 || country?.Cca2 || source.match(/\/([a-z]{2})\.(?:png|svg)$/i)?.[1];
  return /^[a-z]{2}$/i.test(code ?? "") ? `/ui/flags/${code.toLowerCase()}.png` : "";
}
