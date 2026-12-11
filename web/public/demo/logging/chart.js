const formatNumber = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat("da-DK", { notation: "compact", maximumFractionDigits: 1 });
const fmtDate = new Intl.DateTimeFormat("da-DK", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Copenhagen" });
export const date = value => value && Number.isFinite(Date.parse(value)) ? fmtDate.format(new Date(value)) : "–";
export const number = value => Number.isFinite(value) ? formatNumber.format(value) : "–";
export const metrics = {
  calls: { label: "API-kald", title: "Antal API-kald", unit: "kald", description: "Estimeret antal kald i hvert interval." },
  errors: { label: "Serverfejl", title: "Svar med HTTP 5xx", unit: "fejl", description: "Estimeret antal serversvar med status 500–599 pr. interval." },
  p95Ms: { label: "Svartid p95", title: "95-percentil for svartid", unit: "ms", description: "Omtrent 95 % af kaldene ligger på eller under den viste svartid." },
  jobs: { label: "Jobkørsler", title: "Billedsynkronisering over tid", unit: "kørsler", description: "Estimeret antal afsluttede kørsler pr. interval." }
};
const el = id => document.getElementById(id);
export function createChart() {
  const canvas = el("chart");
  const ctx = canvas.getContext("2d");
  let samples = [], metric = "calls", range = {}, current = -1;
  const styles = getComputedStyle(document.documentElement);
  const color = key => styles.getPropertyValue(key).trim();
  const finiteValues = () => samples.filter(point => Number.isFinite(point[metric]));
  function plotArea() {
    const { width, height } = canvas.getBoundingClientRect();
    return { width, height, left: 44, right: Math.max(45, width - 6), top: 10, bottom: Math.max(11, height - 8) };
  }
  function draw() {
    if (!ctx || !canvas.isConnected || canvas.offsetWidth === 0) return;
    const { width, height, left, right, top, bottom } = plotArea();
    const dpr = devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const valid = finiteValues(), max = Math.max(1, ...valid.map(point => point[metric]));
    const minTime = Date.parse(range.from), maxTime = Date.parse(range.to);
    const x = point => left + Math.max(0, Math.min(1, (Date.parse(point.at) - minTime) / Math.max(1, maxTime - minTime))) * (right - left);
    const y = value => bottom - (bottom - top) * value / max;
    ctx.font = "12px " + color("--font"); ctx.textAlign = "right"; ctx.textBaseline = "middle";
    for (let i = 0; i <= 2; i++) {
      const value = max * i / 2;
      ctx.fillStyle = color("--log-paper-note"); ctx.fillText(compact.format(value), left - 7, y(value));
      ctx.strokeStyle = color("--log-paper-rule"); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(left, y(value)); ctx.lineTo(right, y(value)); ctx.stroke();
    }
    const step = Number(range.stepSeconds) * 1000;
    ctx.fillStyle = ctx.strokeStyle = color("--log-plot");
    if (metric === "p95Ms") {
      let previous;
      ctx.lineWidth = 2;
      for (const point of samples) {
        if (!Number.isFinite(point[metric])) { previous = undefined; continue; }
        if (previous && Date.parse(point.at) - Date.parse(previous.at) <= step * 1.5) {
          ctx.beginPath(); ctx.moveTo(x(previous), y(previous[metric])); ctx.lineTo(x(point), y(point[metric])); ctx.stroke();
        }
        ctx.fillRect(x(point) - 1.25, y(point[metric]) - 1.25, 2.5, 2.5);
        previous = point;
      }
    } else {
      const bar = Math.max(1, Math.min(16, (right-left) * step / Math.max(1,maxTime-minTime) * .78));
      for (const point of valid) {
        const height = Math.max(1,bottom-y(point[metric]));
        ctx.fillRect(Math.max(left, x(point)-bar), bottom-height, bar, height);
      }
    }
    if (current >= 0 && current < samples.length) {
      const point = samples[current];
      ctx.strokeStyle = color("--log-paper-ink"); ctx.setLineDash([3,3]); ctx.beginPath();
      ctx.moveTo(x(point),top); ctx.lineTo(x(point), bottom); ctx.stroke(); ctx.setLineDash([]);
      el("chart-value").textContent = date(point.at) + " · " + (Number.isFinite(point[metric]) ? number(point[metric]) + " " + metrics[metric].unit : "Ingen måling");
    } else { el("chart-value").textContent = ""; }
  }
  function nearest(clientX) {
    if (!samples.length) return -1;
    const { left, right } = plotArea(), relative = clientX - canvas.getBoundingClientRect().left;
    const t = Date.parse(range.from) + ((relative-left)/(right-left))*(Date.parse(range.to)-Date.parse(range.from));
    let nearestIndex = 0;
    for (let i=1;i<samples.length;i++) if (Math.abs(Date.parse(samples[i].at)-t)<Math.abs(Date.parse(samples[nearestIndex].at)-t)) nearestIndex = i;
    return nearestIndex;
  }
  function pick(index) { if (index !== current) { current = index; draw(); } }
  canvas.addEventListener("pointermove", e => pick(nearest(e.clientX)));
  canvas.addEventListener("pointerleave", () => { if (document.activeElement !== canvas) pick(-1); });
  canvas.addEventListener("focus", () => { if (samples.length && current < 0) pick(samples.length-1); });
  canvas.addEventListener("blur", () => pick(-1));
  canvas.addEventListener("keydown", e => {
    if (!samples.length || !["Home","End","ArrowLeft","ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    let index = current + (e.key === "ArrowLeft" ? -1 : 1);
    if (e.key === "Home") index = 0;
    if (e.key === "End") index = samples.length-1;
    pick(Math.max(0, Math.min(samples.length-1, index)));
  });
  new ResizeObserver(draw).observe(canvas);
  function show(data, selectedMetric) {
    range = data;
    samples = (data.points ?? []).filter(p => Number.isFinite(Date.parse(p.at))).sort((a,b) => Date.parse(a.at)-Date.parse(b.at));
    metric = selectedMetric; current = -1;
    const m = metrics[metric];
    el("chart-title").textContent = m.title;
    el("chart-note").textContent = m.description;
    el("chart-from").textContent = date(data.from); el("chart-to").textContent = date(data.to);
    el("chart-empty").hidden = finiteValues().length > 0;
    canvas.setAttribute("aria-label", m.title + ". Vælg et tidspunkt med piletaster, eller åbn tabellen nedenfor.");
    canvas.tabIndex = samples.length ? 0 : -1;
    const table = document.createElement("table");
    const header = table.createTHead().insertRow();
    for (const label of ["Tidspunkt (dansk tid)", m.label]) {
      const th = document.createElement("th"); th.scope = "col"; th.textContent = label; header.append(th);
    }
    const body = table.createTBody();
    for (const p of samples) {
      const row = body.insertRow();
      row.insertCell().textContent = date(p.at);
      row.insertCell().textContent = Number.isFinite(p[metric]) ? number(p[metric]) + " " + m.unit : "Ingen måling";
    }
    el("data-table").replaceChildren(...(samples.length ? [table] : ["Der er endnu ingen målinger."]));
    draw();
  }
  return { show, clear() { samples=[]; range={}; current=-1; ctx?.clearRect(0,0,canvas.width,canvas.height); } };
}
