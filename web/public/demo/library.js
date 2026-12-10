(() => {
  const toolbar = document.querySelector(".library-tools");
  const search = document.getElementById("library-query");
  const subject = document.getElementById("library-subject");
  const clear = document.getElementById("library-clear");
  const result = document.getElementById("library-result");
  const isGames = Boolean(document.querySelector(".games-library"));

  function normalize(value) {
    return value.toLocaleLowerCase("da").normalize("NFD").replace(/\p{M}/gu, "");
  }

  const groups = [...document.querySelectorAll(".library-group")].map(section => {
    const title = section.querySelector("h2").textContent;
    const topic = section.dataset.topic;
    subject.add(new Option(title, topic));
    const cards = [...section.querySelectorAll(".library-card")].map(link => ({
      link,
      text: normalize([title, link.innerText, link.dataset.keywords || "", link.pathname].join(" "))
    }));
    return { section, topic, cards };
  });

  function render() {
    const words = normalize(search.value).trim().split(/\s+/).filter(Boolean);
    let matches = 0;
    for (const { section, topic, cards } of groups) {
      let visible = 0;
      for (const { link, text } of cards) {
        link.hidden = Boolean(subject.value && topic !== subject.value) || !words.every(word => text.includes(word));
        if (!link.hidden) visible++;
      }
      section.hidden = !visible;
      matches += visible;
    }
    const noun = isGames ? "spil" : matches === 1 ? "demo" : "demoer";
    clear.hidden = !search.value && !subject.value;
    result.textContent = matches ? `${matches} ${noun}` : "Ingen resultater. Prøv et andet søgeord, eller ryd filtrene.";
  }

  function update() {
    render();
    const url = new URL(location.href);
    for (const [param, value] of [["q", search.value.trim()], ["emne", subject.value]]) {
      if (value) url.searchParams.set(param, value);
      else url.searchParams.delete(param);
    }
    history.replaceState(history.state, "", url);
  }

  function restore() {
    const params = new URLSearchParams(location.search);
    search.value = params.get("q") || "";
    subject.value = params.get("emne") || "";
    if (subject.selectedIndex < 0) subject.selectedIndex = 0;
    render();
  }

  search.addEventListener("input", update);
  subject.addEventListener("change", update);
  clear.addEventListener("click", () => {
    search.value = "";
    subject.value = "";
    update();
    search.focus();
  });
  window.addEventListener("pageshow", restore);
  restore();
  toolbar.hidden = false;
})();
