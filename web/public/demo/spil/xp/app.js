(() => {
  document.getElementById("gameTitle").textContent = "Mest XP";
  const { escapeHtml, shuffle, pickN, runChoiceQuiz } = window.SpilCommon;
  runChoiceQuiz({
    statusEl: document.getElementById("status"),
    stageEl: document.getElementById("stage"),
    scoreEl: document.getElementById("score"),
    boot: async () => {
      const pool = (await fetch("/go/pokemon?limit=151").then((r) => r.json())).filter(
        (p) => p.baseExperience > 0
      );
      return { pool, status: `${pool.length} Pokémon med base XP` };
    },
    getRound: (ctx) => {
      const four = pickN(ctx.pool, 4);
      const correct = four.reduce((a, b) => (a.baseExperience >= b.baseExperience ? a : b));
      return {
        prompt: "Hvilken Pokémon giver mest <strong>base experience</strong>?",
        options: shuffle(four).map((p) => ({
          id: String(p.id),
          label: `${window.demoMedia.image([p.spriteUrl, p.artworkUrl], "/ui/demo-images/pokemon.webp", { className: "spil-choice-image", width: 40 })}${escapeHtml(p.name)}`,
        })),
        correctId: String(correct.id),
        revealOk: `${correct.name}: ${correct.baseExperience} XP`,
        revealBad: `Mest XP: ${correct.name} (${correct.baseExperience})`,
      };
    },
  });
})();
