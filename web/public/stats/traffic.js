// The raw API includes probes. Both views share the same opt-in and URL.
export const includeHealth = document.getElementById("include-health");
includeHealth.checked = new URLSearchParams(location.search).get("health") === "1";
includeHealth.addEventListener("change", () => {
  const url = new URL(location.href);
  if (includeHealth.checked) url.searchParams.set("health", "1");
  else url.searchParams.delete("health");
  history.replaceState(history.state, "", url);
});

export function isHealthCheck({ method, path }) {
  return method === "GET" && path === "/go/health";
}

export function displayRows(rows) {
  const health = rows.find(isHealthCheck);
  includeHealth.closest("label").hidden = !health;
  if (health) document.getElementById("health-count").textContent = health.calls.toLocaleString("da-DK");
  return includeHealth.checked ? rows : rows.filter(row => !isHealthCheck(row));
}

export function statsLink(path, category) {
  const params = new URLSearchParams();
  if (category) params.set("category", category);
  if (includeHealth.checked) params.set("health", "1");
  return params.size ? path + "?" + params : path;
}
