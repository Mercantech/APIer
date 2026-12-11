(() => {
  "use strict";

  const scale = document.getElementById("dmr-scale");
  const distribution = document.getElementById("dmr-distribution");
  const count = new Intl.NumberFormat("da-DK");
  const share = new Intl.NumberFormat("da-DK", { style: "percent", maximumFractionDigits: 1 });
  const date = new Intl.DateTimeFormat("da-DK", { dateStyle: "long", timeZone: "Europe/Copenhagen" });
  const figuresUrl = "/demo/motorregister/figures.json";

  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function showScale(data) {
    const stats = element("dl", "dmr-stats");
    const fields = [
      ["Registrerede køretøjer", data.registered],
      ["Mærker i kataloget", data.makes],
      ["Modeller i kataloget", data.models],
      ["Varianter i kataloget", data.variants]
    ];
    for (const [label, value] of fields) {
      const group = element("div", "dmr-stat");
      group.append(element("dt", "", label), element("dd", "", count.format(value)));
      stats.append(group);
    }
    const source = element("p", "dmr-figure-source");
    source.append(element("time", "", date.format(new Date(data.sourceTime))),
      document.createTextNode(" · " + count.format(data.sourceRecords) + " kildeposter fra Motorstyrelsen"));
    source.firstChild.dateTime = data.sourceTime;
    scale.replaceChildren(stats, source);
    return source;
  }

  function showDistribution(data) {
    const header = element("div", "dmr-chart-heading");
    const title = element("h2", "", "Hvad fylder i registret?");
    title.id = "dmr-chart-title";
    distribution.setAttribute("aria-labelledby", title.id);
    const tools = element("div", "dmr-chart-options");
    tools.setAttribute("role", "group");
    tools.setAttribute("aria-label", "Fordel registrerede køretøjer efter");
    header.append(title, tools);

    const plot = element("div", "dmr-chart-plot");
    const insight = element("div", "dmr-chart-insight");
    const leaderShare = element("strong", "dmr-leader-share");
    const leaderName = element("p", "dmr-leader-caption");
    const base = element("p", "dmr-chart-base", "Fordelingen bygger på " +
      count.format(data.classifiedPopulation) + " registrerede køretøjer med entydige oplysninger i udtrækket fra " +
      date.format(new Date(data.sourceTime)) + ".");
    insight.append(leaderShare, leaderName, base);
    const graph = element("div", "dmr-chart-graph");
    const heading = element("h3", "dmr-ranking-title");
    const list = element("ol", "dmr-ranking");
    const axis = element("div", "dmr-chart-axis");
    axis.setAttribute("aria-hidden", "true");
    graph.append(heading, list, axis);
    plot.append(insight, graph);
    const source = element("a", "dmr-chart-source", "Åbn diagrammets data som JSON");
    source.href = figuresUrl;
    const changed = element("span", "sr-only");
    changed.setAttribute("role", "status");
    distribution.replaceChildren(header, plot, source, changed);

    const choices = [
      { key: "topKinds", label: "Køretøjsarter", describe: "har køretøjsarten" },
      { key: "topMakes", label: "Mærker", describe: "har mærket" }
    ];

    function render(choice) {
      const series = data[choice.key];
      const highest = series[0].vehicles;
      const unit = 10 ** Math.floor(Math.log10(highest));
      const ceiling = Math.ceil(highest / unit) * unit;
      for (const button of tools.children) {
        button.setAttribute("aria-pressed", String(button.value === choice.key));
      }
      leaderShare.textContent = share.format(highest / data.classifiedPopulation);
      leaderName.textContent = choice.describe + " " + series[0].name + ".";
      heading.textContent = "De " + series.length + " største " + choice.label.toLocaleLowerCase("da");
      const rows = document.createDocumentFragment();
      for (const point of series) {
        const row = element("li", "dmr-rank");
        const track = element("span", "dmr-rank-track");
        track.setAttribute("aria-hidden", "true");
        const bar = element("span", "dmr-rank-bar");
        bar.style.width = (point.vehicles * 100 / ceiling) + "%";
        track.append(bar);
        row.append(element("span", "dmr-rank-name", point.name), track,
          element("span", "dmr-rank-value", count.format(point.vehicles)),
          element("span", "dmr-rank-share", share.format(point.vehicles / data.classifiedPopulation)));
        rows.append(row);
      }
      list.replaceChildren(rows);
      axis.replaceChildren(...[0, ceiling / 2, ceiling].map(x => element("span", "", count.format(x))));
      changed.textContent = heading.textContent + ". " + leaderShare.textContent + " " + leaderName.textContent;
    }

    for (const choice of choices) {
      const button = element("button", "", choice.label);
      button.type = "button";
      button.value = choice.key;
      button.addEventListener("click", () => render(choice));
      tools.append(button);
    }
    render(choices[0]);
  }

  async function load() {
    const response = await fetch(figuresUrl);
    if (!response.ok) throw new Error("Opgørelsen kunne ikke hentes.");
    const data = await response.json();
    const source = showScale(data);
    showDistribution(data);
    // The rankings belong to their dated extract, even after the live register advances.
    try {
      const current = await fetch("/api/v1/motorregister/dataset", { headers: { Accept: "application/json" } });
      if (!current.ok) return;
      const dataset = await current.json();
      if (dataset.ready && Date.parse(dataset.sourceTime) > Date.parse(data.sourceTime)) {
        source.append(document.createTextNode(". Liveopslag bruger udtrækket fra " +
          date.format(new Date(dataset.sourceTime)) + "."));
      }
    } catch { /* The published counts and source date are available independently. */ }
  }

  function showError() {
    scale.textContent = "Nøgletallene kunne ikke hentes.";
    const retry = element("button", "btn ghost sm", "Prøv igen");
    retry.type = "button";
    retry.addEventListener("click", () => {
      retry.disabled = true;
      load().catch(showError);
    });
    distribution.replaceChildren(retry);
  }
  if (scale && distribution) load().catch(showError);
})();
