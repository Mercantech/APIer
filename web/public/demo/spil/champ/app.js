(() => {
  const { escapeHtml, shuffle, pick, pickN, scoreBar } = window.SpilCommon;

  const status = document.getElementById("status");
  const stage = document.getElementById("stage");
  const scoreEl = document.getElementById("score");

  let pool = [];
  let round = 0;
  let score = 0;
  let streak = 0;
  let locked = false;

  function champImg(alias) {
    return `/assets/lol/champions/${encodeURIComponent(alias)}.png`;
  }

  async function loadPortrait(alias) {
    const portrait = new Image(128, 128);
    portrait.src = champImg(alias);
    let timer;
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => {
        portrait.removeAttribute("src");
        resolve(null);
      }, 4000);
    });
    try {
      const loaded = portrait.decode().then(() => portrait, () => null);
      return await Promise.race([loaded, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function boot() {
    status.textContent = "Henter Data Dragon versions + champions…";
    const versions = await fetch("https://ddragon.leagueoflegends.com/api/versions.json").then((r) =>
      r.json()
    );
    const ver = versions[0];
    const data = await fetch(
      `https://ddragon.leagueoflegends.com/cdn/${ver}/data/en_US/champion.json`
    ).then((r) => r.json());

    pool = Object.values(data.data || {}).map((c) => ({
      id: c.id,
      name: c.name,
      title: c.title,
    }));

    if (pool.length < 8) throw new Error("For få champions");
    status.textContent = `${pool.length} champions · patch ${ver}`;
    await nextRound();
  }

  async function nextRound() {
    locked = false;
    round += 1;
    scoreBar(scoreEl, { round, score, streak });

    const correct = pick(pool);
    const options = shuffle([correct, ...pickN(pool, 3, [correct])]);

    stage.innerHTML = `
      <p class="spil-prompt">Henter ledetråd…</p>
      <div class="spil-media"></div>
      <div class="spil-choices" id="choices"></div>
      <p class="spil-feedback" id="feedback"></p>
      <div class="spil-actions">
        <button type="button" class="btn primary sm" id="btnNext" hidden>Næste</button>
      </div>`;

    const prompt = stage.querySelector(".spil-prompt");
    const portrait = await loadPortrait(correct.id);
    if (!prompt.isConnected) return;
    const media = stage.querySelector(".spil-media");
    if (portrait) {
      portrait.className = "champ silhuet";
      portrait.alt = "";
      media.append(portrait);
      prompt.textContent = "Hvem er denne champion?";
    } else {
      media.hidden = true;
      prompt.innerHTML = `Hvilken champion har titlen <strong>${escapeHtml(correct.title)}</strong>?`;
    }

    const choices = document.getElementById("choices");
    options.forEach((c) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "spil-choice";
      btn.textContent = c.name;
      btn.addEventListener("click", () => answer(btn, c, correct, options, portrait));
      choices.appendChild(btn);
    });

    document.getElementById("btnNext").addEventListener("click", nextRound);
  }

  function answer(btn, chosen, correct, options, portrait) {
    if (locked) return;
    locked = true;
    const ok = chosen.id === correct.id;
    const feedback = document.getElementById("feedback");
    portrait?.classList.replace("silhuet", "revealed");

    [...document.querySelectorAll(".spil-choice")].forEach((b, i) => {
      b.disabled = true;
      if (options[i].id === correct.id) b.classList.add("correct");
    });
    if (!ok) btn.classList.add("wrong");

    if (ok) {
      score += 1;
      streak += 1;
      feedback.textContent = `${correct.name} — ${correct.title}`;
      feedback.className = "spil-feedback ok";
    } else {
      streak = 0;
      feedback.textContent = `Det var ${correct.name}`;
      feedback.className = "spil-feedback bad";
    }
    scoreBar(scoreEl, { round, score, streak });
    document.getElementById("btnNext").hidden = false;
  }

  boot().catch((e) => {
    status.textContent = e.message || "Fejl";
    status.classList.add("error");
  });
})();
