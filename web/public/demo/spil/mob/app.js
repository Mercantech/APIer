(() => {
  const { escapeHtml, shuffle, pick, pickN, runChoiceQuiz } = window.SpilCommon;
  const stage = document.getElementById("stage");
  stage.addEventListener("error", event => {
    if (event.target.id !== "portrait") return;
    event.target.hidden = true;
    stage.querySelectorAll(".spil-choice").forEach(button => { button.disabled = true; });
    document.getElementById("feedback").textContent = "Billedet kunne ikke hentes. Gå til næste runde.";
    document.getElementById("btnNext").hidden = false;
  }, true);

  runChoiceQuiz({
    statusEl: document.getElementById("status"),
    stageEl: stage,
    scoreEl: document.getElementById("score"),
    boot: async () => {
      const res = await fetch("/go/minecraft/mobs?limit=300");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const pool = (await res.json())
        .filter(m => m.name && m.displayName && m.type === "mob")
        .map(m => ({ ...m, image: window.minecraftMedia.mobTexture(m.name) }))
        .filter(m => m.image);
      if (pool.length < 4) throw new Error("Der er for få mobs med et kendt billede.");
      return { pool, status: `${pool.length} mobs` };
    },
    getRound: (ctx) => {
      const correct = pick(ctx.pool);
      const options = shuffle([correct, ...pickN(ctx.pool, 3, [correct])]);
      return {
        prompt: "Hvilken mob er dette?",
        mediaHtml: `<img class="champ silhuet" id="portrait" src="${escapeHtml(correct.image)}" alt="" width="128" height="128" />`,
        options: options.map((m) => ({ id: m.name, label: escapeHtml(m.displayName) })),
        correctId: correct.name,
        revealOk: correct.displayName,
        revealBad: `Det var ${correct.displayName}`,
        onReveal: () => {
          const img = document.getElementById("portrait");
          if (img) {
            img.classList.remove("silhuet");
            img.classList.add("revealed");
          }
        },
      };
    },
  });
})();
