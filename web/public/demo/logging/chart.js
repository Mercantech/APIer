const locale = "da-DK";
const zone = "Europe/Copenhagen";
const fmtNumber = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
const fmtCompact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
const fmtDate = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: zone });
const fmtClock = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone: zone });
const fmtDay = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: zone });
const fmtInterval = new Intl.DateTimeFormat(locale, {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: zone
});
export const date = value => value && Number.isFinite(Date.parse(value)) ? fmtDate.format(new Date(value)) : "–";
export const number = value => Number.isFinite(value) ? fmtNumber.format(value) : "–";
export const metrics = {
  calls: { label: "API-kald", title: "Antal API-kald", unit: "kald", description: "Hver søjle viser, hvor mange kald der blev afsluttet i intervallet." },
  errors: { label: "Serverfejl", title: "Svar med HTTP 5xx", unit: "fejl", description: "Hver søjle tæller svar med status 500–599 i intervallet." },
  p95Ms: { label: "Svartid p95", title: "Svartid for 95 % af kaldene", unit: "ms", description: "Omtrent 95 ud af 100 kald blev afsluttet inden for den viste tid." },
  jobs: { label: "Jobkørsler", title: "Afsluttede billedsynkroniseringer", unit: "kørsler", description: "Hver søjle tæller afsluttede kørsler af billedsynkroniseringen." }
};

const el = id => document.getElementById(id);
const isMeasured = value => Number.isFinite(value) && value >= 0;
const intervalLabel = point => fmtInterval.formatRange(point.start, point.end);

function valueLabel(value, metric) {
  if (!isMeasured(value)) return "Ingen måling";
  if (metric === "p95Ms" && value > 0 && value < 0.1) return "< 0,1 ms";
  const unit = metric === "jobs" && value === 1 ? "kørsel" : metrics[metric].unit;
  return number(value) + " " + unit;
}

function intervals(data, metric, from, to) {
  const step = data.stepSeconds * 1000;
  let previous = from;
  return (data.points ?? [])
    .map(point => ({ end: Date.parse(point.at), value: point[metric] }))
    .filter(point => point.end >= from && point.end <= to)
    .sort((a, b) => a.end - b.end)
    .map(point => {
      const start = step > 0 ? Math.max(previous, point.end - step) : previous;
      previous = point.end;
      return { ...point, start };
    });
}

function axis(maximum, metric) {
  const unit = metric === "p95Ms" && maximum >= 1000 ? "s" : metrics[metric].unit;
  const divisor = unit === "s" ? 1000 : 1;
  const target = Math.max(maximum / divisor, metric === "p95Ms" ? 0.1 : 1) / 4;
  const order = Math.pow(10, Math.floor(Math.log10(target)));
  const multiple = [1, 2, 5, 10].find(n => n * order >= target);
  const step = Math.max(metric === "p95Ms" ? 0 : 1, multiple * order);
  const count = Math.max(1, Math.ceil(maximum / divisor / step));
  const labels = Array.from({length: count + 1}, (_, index) => {
    const value = step * index;
    return value >= 10000 ? fmtCompact.format(value) : value.toLocaleString(locale, { maximumSignificantDigits: 3 });
  });
  return { max: count * step * divisor, labels, unit };
}

function timeTicks(from, to, width) {
  const hour = 3600000, day = hour * 24;
  const aim = (to - from) / Math.max(2, Math.floor(width / 82));
  const step = [1, 2, 3, 6, 12, 24, 48, 96, 168, 336, 720, 1440]
    .map(hours => hours * hour).find(interval => interval >= aim) ?? 60 * day;
  const startHour = Math.floor(from / hour) * hour;
  const localHour = Number(fmtClock.formatToParts(startHour).find(part => part.type === "hour").value);
  const midnight = startHour - localHour * hour;
  const first = midnight + Math.ceil((from - midnight) / step) * step;
  const labels = [];
  for (let t = first; t <= to; t += step) {
    labels.push({ t, label: step < day ? fmtClock.format(t) : fmtDay.format(t) });
  }
  if (labels.length >= 2) return labels;
  const fallback = to - from <= day * 1.1 ? fmtClock : fmtDay;
  return [from, to].map(t => ({t, label: fallback.format(t)}));
}

function button(label, glyph) {
  const item = document.createElement("button");
  item.type = "button";
  item.className = "chart-step";
  item.title = label;
  item.setAttribute("aria-label", label);
  item.textContent = glyph;
  return item;
}

export function createChart() {
  const canvas = el("chart"), ctx = canvas.getContext("2d");
  const sheet = canvas.closest(".chart-sheet");
  const tablePanel = sheet.querySelector(".chart-data");
  const output = el("chart-value");
  const reader = document.createElement("div");
  reader.className = "chart-reader";
  const prev = button("Forrige tidsinterval", "‹"), next = button("Næste tidsinterval", "›");
  const readValue = document.createElement("strong"), readTime = document.createElement("span");
  output.before(reader);
  reader.append(prev, output, next);
  canvas.setAttribute("aria-describedby", "chart-note");
  output.setAttribute("aria-live", "off");
  let points = [], metric = "calls", range = { from: 0, to: 0 };
  let selected = -1, hovered = -1, pinned = false, hasMeasurements = false, frame = 0, area = null;
  let tableNeedsUpdate = true;

  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }

  function move(index, announce = false) {
    if (!hasMeasurements) return;
    selected = Math.max(0, Math.min(points.length - 1, index));
    pinned = true;
    hovered = -1;
    updateReader(announce);
    schedule();
  }

  function updateReader(announce = false) {
    const current = hovered < 0 ? selected : hovered;
    const point = points[current];
    reader.hidden = !point || !hasMeasurements;
    if (reader.hidden) return;
    if (!output.contains(readValue)) output.replaceChildren(readValue, readTime);
    output.setAttribute("aria-live", announce ? "polite" : "off");
    readValue.textContent = valueLabel(point.value, metric);
    readTime.textContent = intervalLabel(point);
    prev.disabled = selected === 0;
    next.disabled = selected === points.length - 1;
    canvas.setAttribute("aria-valuenow", String(Math.max(0, selected) + 1));
    if (points[selected])
      canvas.setAttribute("aria-valuetext", intervalLabel(points[selected]) + ", " + valueLabel(points[selected].value, metric));
  }

  function draw() {
    if (!ctx || !points.length || !sheet.getClientRects().length) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (width < 2 || height < 2) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const styles = getComputedStyle(sheet);
    const color = key => styles.getPropertyValue(key).trim();
    const ink = color("--chart-ink"), rule = color("--chart-rule"), accent = color("--chart-series");
    const bar = color("--chart-bar");
    ctx.font = "12px " + styles.fontFamily;
    const max = points.reduce((top, point) => isMeasured(point.value) ? Math.max(top, point.value) : top, 0);
    const scale = axis(max, metric);
    const left = Math.ceil(Math.max(31, ...scale.labels.map(label => ctx.measureText(label).width + 10)));
    const right = width - 6, top = 23, bottom = height - 31, span = range.to - range.from;
    if (right <= left || bottom <= top || span <= 0) return;
    area = { left, right };
    const x = t => left + (t - range.from) / span * (right - left);
    const y = v => bottom - v / scale.max * (bottom - top);
    ctx.lineWidth = 1;
    ctx.fillStyle = ink;
    ctx.textAlign = "left"; ctx.textBaseline = "top"; ctx.fillText(scale.unit, 0, 1);
    ctx.textAlign = "right"; ctx.textBaseline = "middle";
    scale.labels.forEach((label, index) => {
      const pos = bottom - index / (scale.labels.length - 1) * (bottom - top);
      ctx.fillStyle = ink; ctx.fillText(label, left - 8, pos);
      ctx.strokeStyle = rule; ctx.setLineDash(index ? [3, 5] : []);
      ctx.beginPath(); ctx.moveTo(left, pos); ctx.lineTo(right, pos); ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.textBaseline = "top";
    ctx.textAlign = "center";
    timeTicks(range.from, range.to, right - left).forEach(({ t, label }) => {
      const px = x(t);
      ctx.strokeStyle = color("--log-grid-soft");
      ctx.beginPath();
      ctx.moveTo(px, top); ctx.lineTo(px, bottom); ctx.stroke();
      ctx.strokeStyle = rule; ctx.beginPath();
      ctx.moveTo(px, bottom); ctx.lineTo(px, bottom + 4); ctx.stroke();
      const half = ctx.measureText(label).width / 2;
      ctx.fillStyle = ink; ctx.fillText(label, Math.max(left + half, Math.min(right - half, px)), bottom + 8);
    });

    ctx.save();
    ctx.beginPath(); ctx.rect(left, top - 4, right - left + 1, bottom - top + 8); ctx.clip();
    function missing(from, to) {
      if (to <= from) return;
      const a = x(from), b = x(to);
      ctx.save(); ctx.beginPath(); ctx.rect(a, bottom - 6, b - a, 6); ctx.clip();
      ctx.strokeStyle = color("--chart-missing"); ctx.lineWidth = 1;
      ctx.beginPath();
      for (let j = a - 7; j < b + 7; j += 5) { ctx.moveTo(j, bottom); ctx.lineTo(j + 6, bottom - 6); }
      ctx.stroke(); ctx.restore();
    }

    const current = hovered >= 0 ? hovered : selected;
    const focus = points[current];
    if (focus) {
      ctx.fillStyle = color("--chart-selection");
      ctx.fillRect(x(focus.start), top, Math.max(2, x(focus.end) - x(focus.start)), bottom - top);
    }
    let previousEnd = range.from, previousValue;
    for (const point of points) {
      const a = x(point.start), b = x(point.end);
      if (point.start > previousEnd + 1) missing(previousEnd, point.start);
      if (!isMeasured(point.value)) {
        missing(point.start, point.end);
      } else {
        const pos = y(point.value), width = b - a;
        if (metric === "p95Ms") {
          ctx.strokeStyle = accent;
          ctx.lineWidth = 2.4; ctx.beginPath();
          if (isMeasured(previousValue) && Math.abs(point.start - previousEnd) <= 1) {
            ctx.moveTo(a, y(previousValue)); ctx.lineTo(a, pos);
          } else ctx.moveTo(a, pos);
          ctx.lineTo(Math.max(a + 1, b), pos); ctx.stroke();
        } else {
          ctx.fillStyle = point === focus ? accent : bar;
          const margin = Math.min(2, width * .16);
          ctx.fillRect(Math.min(right - 1, a + margin), point.value === 0 ? bottom - 1.5 : pos,
            Math.max(1, width - 2 * margin), point.value === 0 ? 1.5 : Math.max(1, bottom - pos));
        }
      }
      previousEnd = point.end; previousValue = point.value;
    }
    missing(previousEnd, range.to);
    if (focus) {
      const px = Math.min(right - 1, Math.max(left + 1, x((focus.start + focus.end) / 2)));
      ctx.strokeStyle = ink; ctx.lineWidth = 1; ctx.setLineDash([3,3]);
      ctx.beginPath(); ctx.moveTo(px, top); ctx.lineTo(px, bottom); ctx.stroke();
      ctx.setLineDash([]);
      if (isMeasured(focus.value)) {
        ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(px, y(focus.value), 4, 0, 2 * Math.PI); ctx.fill();
        ctx.strokeStyle = color("--chart-canvas"); ctx.lineWidth = 1.5; ctx.stroke();
      }
    }
    ctx.restore();
  }

  function atPointer(event) {
    if (!area || !hasMeasurements) return -1;
    const px = event.clientX - canvas.getBoundingClientRect().left;
    if (px < area.left || px > area.right) return -1;
    const t = range.from + (px - area.left) / (area.right - area.left) * (range.to - range.from);
    return points.findIndex(p => p.start <= t && p.end >= t);
  }
  canvas.addEventListener("pointermove", e => {
    if (e.pointerType === "touch") return;
    const i = atPointer(e);
    if (i !== hovered) { hovered = i; updateReader(); schedule(); }
  });
  canvas.addEventListener("pointerleave", () => { hovered = -1; updateReader(); schedule(); });
  canvas.addEventListener("click", e => { const i = atPointer(e); if (i >= 0) move(i); });
  canvas.addEventListener("keydown", e => {
    const keys = { ArrowLeft: selected - 1, ArrowDown: selected - 1, ArrowRight: selected + 1,
      ArrowUp: selected + 1, Home: 0, End: points.length - 1 };
    if (!Object.hasOwn(keys, e.key)) return;
    e.preventDefault(); move(keys[e.key]);
  });
  prev.addEventListener("click", () => move(selected - 1, true));
  next.addEventListener("click", () => move(selected + 1, true));
  new ResizeObserver(schedule).observe(canvas);
  document.fonts?.ready.then(schedule);

  function table() {
    if (!tablePanel.open || !tableNeedsUpdate) return;
    tableNeedsUpdate = false;
    const root = el("data-table");
    if (!points.length) { root.textContent = "Der er ingen tidsintervaller i perioden."; return; }
    const grid = document.createElement("table");
    const header = grid.createTHead().insertRow();
    for (const label of ["Tidsinterval i Danmark", metrics[metric].label]) {
      const th = document.createElement("th"); th.scope = "col"; th.textContent = label; header.append(th);
    }
    const body = grid.createTBody();
    for (let i = points.length - 1; i >= 0; i--) {
      const point = points[i];
      const row = body.insertRow();
      row.insertCell().textContent = intervalLabel(point);
      row.insertCell().textContent = valueLabel(point.value, metric);
    }
    root.replaceChildren(grid);
  }
  tablePanel.addEventListener("toggle", table);

  function show(data, selectedMetric) {
    const pinnedTime = pinned && points[selected] ? points[selected].end : null;
    range = { from: Date.parse(data.from), to: Date.parse(data.to) };
    metric = selectedMetric;
    points = intervals(data, metric, range.from, range.to);
    // Keep an inspected interval across refreshes even if the last, partial interval has moved.
    selected = pinnedTime === null ? -1 : points.findIndex(p => p.start < pinnedTime && p.end >= pinnedTime);
    pinned = selected >= 0;
    if (!pinned) {
      selected = points.findLastIndex(p => isMeasured(p.value));
      if (selected < 0) selected = points.length - 1;
    }
    hovered = -1;
    hasMeasurements = points.some(p => isMeasured(p.value));
    const hasGaps = points.some((p, i) => !isMeasured(p.value) || p.start > (i ? points[i-1].end : range.from) + 1)
      || (points.length > 0 && range.to - points.at(-1).end > 1);
    const def = metrics[metric];
    sheet.dataset.chartMetric = metric;
    el("chart-title").textContent = def.title;
    el("chart-note").textContent = def.description;
    el("chart-from").textContent = Number.isFinite(range.from) && Number.isFinite(range.to)
      ? fmtInterval.formatRange(range.from, range.to) + " (dansk tid)" : "";
    el("chart-to").textContent = "Ingen måling"; el("chart-to").hidden = !hasGaps || !hasMeasurements;
    el("chart-empty").hidden = hasMeasurements;
    el("chart-empty").textContent = "Ingen målinger i den valgte periode.";
    canvas.setAttribute("aria-label", def.title + ". Vælg tidsinterval med piletasterne.");
    canvas.setAttribute("role", hasMeasurements ? "slider" : "img");
    canvas.tabIndex = hasMeasurements ? 0 : -1;
    if (hasMeasurements) {
      canvas.setAttribute("aria-valuemin", "1"); canvas.setAttribute("aria-valuemax", String(points.length));
    } else {
      for (const attr of ["aria-valuemin","aria-valuemax","aria-valuenow","aria-valuetext"]) canvas.removeAttribute(attr);
    }
    updateReader();
    tableNeedsUpdate = true;
    table();
    if (points.length) schedule();
    else ctx?.clearRect(0, 0, canvas.width, canvas.height);
  }

  function clear() {
    points = []; range = { from: 0, to: 0 }; selected = hovered = -1;
    pinned = false; hasMeasurements = false; area = null; tableNeedsUpdate = false;
    cancelAnimationFrame(frame); frame = 0;
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    reader.hidden = true; readValue.textContent = ""; readTime.textContent = ""; output.replaceChildren();
    for (const id of ["data-table", "chart-from", "chart-to"]) el(id).replaceChildren();
    for (const attr of ["aria-valuemin","aria-valuemax","aria-valuenow","aria-valuetext"]) canvas.removeAttribute(attr);
    canvas.tabIndex = -1;
  }
  return { show, clear };
}
