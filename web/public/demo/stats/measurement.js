(() => {
  "use strict";

  const host = document.getElementById("live-meter");
  const intervalMs = 15000;
  const maxIntervals = 12;
  const format = new Intl.NumberFormat("da-DK");
  const clock = new Intl.DateTimeFormat("da-DK", {
    hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/Copenhagen"
  });
  host.innerHTML = `
    <p>Følg nye API-kald på hele platformen i op til 12 intervaller. Grafen viser forskellen mellem to aflæsninger cirka hvert 15. sekund. Kald til selve statistikken er udeladt.</p>
    <div class="meter-actions">
      <button type="button" class="btn primary" data-start>Start måling</button>
      <button type="button" class="btn ghost" data-example disabled>Send et Pokémon-kald</button>
      <span role="status" data-example-status></span>
    </div>
    <p role="status" class="meter-state" data-state>Målingen starter, når du trykker på knappen.</p>
    <figure class="meter-chart" hidden>
      <figcaption>Nye kald pr. måleinterval</figcaption>
      <ol aria-label="Målepunkter"></ol>
      <div class="meter-axis" aria-hidden="true"><span></span><span></span></div>
      <details><summary>Vis tider og antal</summary><ul></ul></details>
    </figure>`;

  const start = host.querySelector("[data-start]");
  const example = host.querySelector("[data-example]");
  const exampleStatus = host.querySelector("[data-example-status]");
  const status = host.querySelector("[data-state]");
  const chart = host.querySelector("figure");
  const bars = chart.querySelector("ol");
  const times = chart.querySelectorAll(".meter-axis span");
  const readings = chart.querySelector("ul");
  let session;

  async function snapshot(signal) {
    const response = await fetch("/Opgaver/Stats", { cache: "no-store", signal });
    if (!response.ok) throw new Error();
    const { endpoints } = await response.json();
    if (!Array.isArray(endpoints) || !endpoints.length) throw new Error();
    const counters = new Map();
    for (const { method, path, calls } of endpoints) {
      if (typeof path !== "string" || typeof method !== "string" || !Number.isSafeInteger(calls) || calls < 0) throw new Error();
      if (path.toLowerCase() !== "/opgaver/stats") counters.set(method + " " + path, calls);
    }
    return { time: Date.now(), counters };
  }

  function draw(points) {
    const ceiling = Math.max(1, ...points.map(p => p.calls));
    bars.replaceChildren();
    bars.style.setProperty("--intervals", points.length);
    readings.replaceChildren();
    for (const point of points) {
      const period = clock.format(point.from) + " – " + clock.format(point.to);
      const description = period + " · " + format.format(point.calls) + " kald";
      const bar = document.createElement("li");
      bar.title = description;
      bar.setAttribute("aria-label", description);
      const value = document.createElement("span");
      value.textContent = format.format(point.calls);
      const mark = document.createElement("i");
      bar.style.setProperty("--bar-height", (point.calls / ceiling * 100) + "%");
      bar.append(value, mark);
      bars.append(bar);
      const reading = document.createElement("li");
      reading.textContent = description;
      readings.append(reading);
    }
    times[0].textContent = clock.format(points[0].from);
    times[1].textContent = clock.format(points[points.length - 1].to);
    chart.hidden = false;
  }

  function stop(message) {
    if (session) {
      clearTimeout(session.timer);
      session.controller.abort();
      session = undefined;
    }
    start.textContent = "Start ny måling";
    example.disabled = true;
    exampleStatus.textContent = "";
    status.textContent = message;
  }

  async function sample(run) {
    try {
      const signal = AbortSignal.any([run.controller.signal, AbortSignal.timeout(10000)]);
      const next = await snapshot(signal);
      if (session !== run) return;
      if (run.last) {
        let calls = 0;
        if (next.counters.size !== run.last.counters.size) return stop("Rutelisten ændrede sig. Start en ny måling.");
        for (const [route, current] of next.counters) {
          const previous = run.last.counters.get(route);
          if (previous === undefined || current < previous) return stop("Tællerne ændrede grundlag. Start en ny måling.");
          calls += current - previous;
        }
        run.points.push({ from: run.last.time, to: next.time, calls });
        draw(run.points);
        status.textContent = "Seneste interval gav " + format.format(calls) + " nye kald.";
      } else {
        chart.hidden = true;
        status.textContent = "Målingen kører. Første interval vises om cirka 15 sekunder.";
        example.disabled = false;
      }
      run.last = next;
      if (run.points.length === maxIntervals) return stop("Målingen er færdig. Alle 12 intervaller vises nedenfor.");
      run.timer = setTimeout(() => sample(run), intervalMs);
    } catch {
      if (session === run) stop("Målingen blev afbrudt, fordi tallene ikke kunne hentes. Prøv igen.");
    }
  }

  start.addEventListener("click", () => {
    if (session) return stop("Målingen er stoppet.");
    session = { controller: new AbortController(), points: [] };
    start.textContent = "Stop måling";
    status.textContent = "Henter første aflæsning …";
    exampleStatus.textContent = "";
    sample(session);
  });

  example.addEventListener("click", async () => {
    const run = session;
    if (!run?.last) return;
    example.disabled = true;
    exampleStatus.textContent = "Henter Pikachu …";
    try {
      const signal = AbortSignal.any([run.controller.signal, AbortSignal.timeout(8000)]);
      const response = await fetch("/go/pokemon/25", { cache: "no-store", signal });
      if (!response.ok) throw new Error();
      if (session === run) exampleStatus.textContent = "GET /go/pokemon/25 svarede " + response.status + ".";
    } catch {
      if (session === run) exampleStatus.textContent = "Pokémon-kaldet kunne ikke gennemføres.";
    } finally {
      if (session === run) example.disabled = false;
    }
  });

  window.addEventListener("pagehide", () => {
    if (session) stop("Målingen er stoppet.");
  });
})();
