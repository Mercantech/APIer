(() => {
  "use strict";

  const host = document.getElementById("lookup-workbench");
  if (!host) return;
  const number = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 3 });
  const calendar = new Intl.DateTimeFormat("da-DK", { dateStyle: "long", timeZone: "UTC" });
  const blocks = new Map([
    ["KoeretoejBetegnelseStruktur", "Mærke og model"],
    ["KoeretoejNormStruktur", "Miljø og emissioner"],
    ["KoeretoejMiljoeOplysningStruktur", "Miljø og emissioner"],
    ["KoeretoejMotorStruktur", "Motor og drivmidler"],
    ["KoeretoejDrivmiddelSamlingStruktur", "Motor og drivmidler"],
    ["KoeretoejUdstyrSamlingStruktur", "Udstyr"],
    ["SynResultatStruktur", "Syn"],
    ["KoeretoejSupplerendeKarrosseriSamlingStruktur", "Karrosseri"]
  ]);
  const labels = {
    KoeretoejIdent: "Køretøjs-ID",
    RegistreringNummerNummer: "Nummerplade",
    KoeretoejOplysningStelNummer: "Stelnummer",
    KoeretoejOplysningFoersteRegistreringDato: "Første registrering",
    KoeretoejMotorStoersteEffekt: "Største motoreffekt",
    KoeretoejOplysningAkselAfstand: "Akselafstand",
    KoeretoejOplysningTotalVaegt: "Totalvægt",
    KoeretoejOplysningEgenVaegt: "Egenvægt",
    DrivkraftTypeNavn: "Drivmiddel",
    KoeretoejOplysningModelAar: "Modelår",
    KoeretoejOplysningSiddepladserMinimum: "Siddepladser, minimum",
    KoeretoejOplysningStaapladserMinimum: "Ståpladser, minimum",
    KoeretoejUdstyrStruktur: "Udstyrspost",
    KoeretoejMotorStruktur: "Motor",
    DrivmiddelStruktur: "Drivmiddel"
  };

  function readable(key) {
    if (labels[key]) return labels[key];
    const label = key.replace(/^Koeretoej(Oplysning)?/, "")
      .replace(/Struktur$/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/oe/g, "ø").replace(/ae/g, "æ").replace(/aa/g, "å")
      .replace(/Oe/g, "Ø").replace(/Ae/g, "Æ").replace(/Aa/g, "Å");
    return label.charAt(0).toUpperCase() + label.slice(1).toLowerCase();
  }

  function node(tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined) element.textContent = value;
    return element;
  }

  function groupOf(key, enclosing) {
    if (blocks.has(key)) return blocks.get(key);
    if (enclosing) return enclosing;
    if (/Vaegt|Aksel|Sporvidde|Siddepladser|Staapladser|Daek/.test(key)) return "Mål, vægt og pladser";
    if (/Registrering|Anvendelse|StelNummer|KoeretoejIdent|KoeretoejArt/.test(key)) return "Identifikation og registrering";
    return "";
  }

  function collect(root) {
    const groups = new Map();
    const values = new Map();

    function visit(field, enclosing, context) {
      const key = field.name;
      const group = groupOf(key, enclosing);
      const children = field.fields || [];
      const attributes = Object.entries(field.attributes || {});
      if (field.value != null || attributes.length || !children.length) {
        const name = group || "Andre tekniske oplysninger";
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push({ key, value: field.value, attributes, context });
      }
      if (field.value != null && field.value !== "") {
        if (!values.has(key)) values.set(key, new Set());
        values.get(key).add(field.value);
      }
      const totals = new Map();
      for (const child of children) totals.set(child.name, (totals.get(child.name) || 0) + 1);
      const seen = new Map();
      for (const child of children) {
        let nested = context;
        if (totals.get(child.name) > 1) {
          const index = (seen.get(child.name) || 0) + 1;
          seen.set(child.name, index);
          nested = [...context, readable(child.name) + " " + index];
        }
        visit(child, group, nested);
      }
    }

    if (root) visit(root, "", []);
    return { groups, values };
  }

  function dateValue(source) {
    // xs:date can include an offset ("2024-11-11+01:00"). Keep its calendar day.
    const match = /^(\d{4}-\d{2}-\d{2})(?:T|Z|[+-]|$)/.exec(source);
    if (!match) return source;
    const instant = new Date(match[1] + "T12:00:00Z");
    return Number.isNaN(instant.getTime()) ? source : calendar.format(instant);
  }

  function measured(value, unit) {
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(value)) return value;
    return number.format(Number(value)) + " " + unit;
  }

  function buildFacts(values) {
    const facts = node("dl", "dmr-profile-facts");
    const specs = [
      ["KoeretoejMotorStoersteEffekt", "Største motoreffekt", value => measured(value, "kW")],
      ["DrivkraftTypeNavn", "Drivmiddel", value => value],
      ["KoeretoejOplysningTotalVaegt", "Totalvægt", value => measured(value, "kg")],
      ["KoeretoejOplysningFoersteRegistreringDato", "Første registrering", dateValue]
    ];
    for (const [key, label, format] of specs) {
      const entries = [...(values.get(key) || [])];
      if (!entries.length) continue;
      const fact = node("div");
      fact.append(node("dt", "", label), node("dd", "", entries.map(format).join(" / ")));
      facts.append(fact);
    }
    return facts;
  }

  function fieldsList(rows) {
    const list = node("dl", "dmr-profile-rows");
    for (const { key, value, attributes, context } of rows) {
      const row = node("div");
      const term = node("dt");
      if (context.length) term.append(node("small", "", context.join(" / ")));
      term.append(readable(key));
      term.title = key;
      const definition = node("dd", "", value == null || value === "" ? "—" : value);
      for (const [attribute, text] of attributes) {
        definition.append(node("small", "", attribute + " = " + text));
      }
      row.append(term, definition);
      list.append(row);
    }
    return list;
  }

  function renderProfile(data) {
    const profile = node("div", "dmr-profile");
    const { groups, values } = collect(data.technicalData);
    const heading = node("header", "dmr-profile-heading");
    const headline = [data.make, data.model].filter(Boolean).join(" ") || "Køretøjets profil";
    const title = node("h3", "", headline);
    heading.append(title);
    if (data.variant) heading.append(node("p", "", data.variant));
    if (data.sourceTime) heading.append(node("small", "", "Udtræk fra " + dateValue(data.sourceTime)));
    profile.append(heading);
    const facts = buildFacts(values);
    if (facts.childElementCount) profile.append(facts);
    if (!groups.size) return profile;
    const groupHeading = node("h4", "", "Tekniske felter");
    const groupList = node("div", "dmr-profile-groups");
    for (const [name, rows] of groups) {
      const details = node("details");
      const summary = node("summary");
      summary.append(node("span", "", name), node("small", "", number.format(rows.length) + (rows.length === 1 ? " felt" : " felter")));
      details.append(summary);
      details.addEventListener("toggle", () => {
        if (details.open && details.childElementCount === 1) details.append(fieldsList(rows));
      });
      groupList.append(details);
    }
    profile.append(groupHeading, groupList);
    return profile;
  }

  try {
    window.ApierVehicleLookup.mount(host, {
      returnTo: "/demo/motorregister/#opslag",
      renderProfile
    });
  } catch {
    host.textContent = "Formularen kunne ikke indlæses. Tillad sessionslagring i browseren, og genindlæs siden.";
  }
})();
