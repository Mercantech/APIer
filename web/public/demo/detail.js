(() => {
  const dialog = document.getElementById("detail-dialog");
  const content = document.getElementById("detail");
  const grid = document.getElementById("grid");
  let request;
  let trigger;

  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    request?.abort();
    if (trigger?.isConnected || !trigger) return;
    // A pending search can replace the result card while its dialog is open.
    const key = trigger.dataset.id ? "id" : "name";
    const replacement = [...grid.children].find(card => card.dataset[key] === trigger.dataset[key]);
    (replacement || document.getElementById("search")).focus();
  });

  window.openDemoDetail = async function (load) {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    if (!dialog.open) {
      trigger = document.activeElement.closest('[aria-haspopup="dialog"]');
      dialog.showModal();
    }
    dialog.scrollTop = 0;
    try {
      await load(signal);
      if (!signal.aborted) window.ApierCode.enhance(content);
    } catch {
      if (signal.aborted) return;
      const message = document.createElement("p");
      message.className = "demo-status error";
      message.textContent = "Detaljerne kunne ikke hentes. Luk vinduet, og prøv igen.";
      content.replaceChildren(message);
    }
  };
})();
