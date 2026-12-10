(() => {
  const auth = window.ApierAuth;
  const login = document.getElementById("lookup-sign-in");
  const loginText = document.getElementById("lookup-sign-in-text");
  const form = document.getElementById("lookup-form");
  const kind = form.elements.kind;
  const value = form.elements.value;
  const submit = document.getElementById("lookup-submit");
  const label = document.getElementById("lookup-key-label");
  const status = document.getElementById("lookup-status");
  const result = document.getElementById("lookup-result");
  const title = document.getElementById("lookup-result-title");
  const source = document.getElementById("lookup-source");
  const technical = document.getElementById("lookup-technical");
  const date = new Intl.DateTimeFormat("da-DK", { dateStyle: "long", timeZone: "Europe/Copenhagen" });
  const labels = {
    KoeretoejOplysningGrundStruktur: "Køretøjets tekniske oplysninger",
    KoeretoejBetegnelseStruktur: "Mærke, model og variant",
    KoeretoejMotorStruktur: "Motor",
    KoeretoejDrivmiddelSamlingStruktur: "Drivmidler",
    KoeretoejUdstyrSamlingStruktur: "Udstyr",
    KoeretoejOplysningStelNummer: "Stelnummer",
    RegistreringNummerNummer: "Nummerplade",
    KoeretoejRegistreringStatus: "Registreringsstatus"
  };

  function displayName(name) {
    return labels[name] || name
      .replace(/([a-zæøå0-9])([A-ZÆØÅ])/g, "$1 $2")
      .replace(/Koeretoej/g, "Køretøj").replace(/Maerke/g, "Mærke");
  }

  function announce(message, isError = false) {
    status.hidden = !message;
    status.textContent = message;
    status.classList.toggle("error", isError);
  }

  function showSession() {
    const signedIn = auth.isLoggedIn();
    login.hidden = signedIn;
    loginText.hidden = signedIn;
    form.hidden = !signedIn;
  }

  function renderFields(fields) {
    const list = document.createElement("dl");
    for (const field of fields) {
      const name = document.createElement("dt");
      const entry = document.createElement("dd");
      name.textContent = displayName(field.name);
      if (field.fields?.length) {
        if (field.value) entry.textContent = field.value;
        entry.append(renderFields(field.fields));
      } else entry.textContent = field.value || "—";
      if (field.attributes) {
        const attributes = document.createElement("small");
        attributes.textContent = Object.entries(field.attributes).map(([key, text]) => `${key} = ${text}`).join(", ");
        entry.prepend(attributes);
      }
      list.append(name, entry);
    }
    return list;
  }

  function render(data) {
    title.textContent = [data.make, data.model, data.variant].filter(Boolean).join(" ") || "Køretøjsoplysninger";
    source.textContent = `Kildedato ${date.format(new Date(data.sourceTime))}`;
    technical.replaceChildren(renderFields(data.technicalData.fields || []));
    result.hidden = false;
  }

  kind.addEventListener("change", () => {
    label.textContent = kind.value === "plate" ? "Nummerplade" : "Stelnummer";
    value.value = "";
    result.hidden = true;
    technical.replaceChildren();
    announce("");
    value.focus();
  });

  login.addEventListener("click", async () => {
    try { await auth.beginLogin(location.pathname); }
    catch { announce("Login kunne ikke startes. Prøv igen.", true); }
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const body = JSON.stringify({ kind: kind.value, value: value.value.trim() });
    result.hidden = true;
    technical.replaceChildren();
    submit.disabled = true;
    kind.disabled = true;
    form.setAttribute("aria-busy", "true");
    announce("Søger i Motorregistret …");
    try {
      const response = await auth.apiFetch("/api/v1/motorregister/lookup", { method: "POST", body });
      if (response.status === 401) {
        auth.logoutLocal();
        announce("Din session er udløbet. Log ind igen.", true);
      } else if (response.status === 429) {
        announce("For mange opslag. Vent et øjeblik, og prøv igen.", true);
      } else if (response.ok) {
        render(await response.json());
        announce("Køretøj fundet.");
      } else {
        const error = await response.json().catch(() => ({}));
        announce(error.message || "Opslaget kunne ikke gennemføres.", true);
      }
    } catch {
      announce(auth.isLoggedIn() ? "Opslaget kunne ikke gennemføres. Prøv igen." : "Log ind igen for at søge.", true);
    } finally {
      submit.disabled = false;
      kind.disabled = false;
      form.removeAttribute("aria-busy");
      showSession();
    }
  });

  showSession();
})();
