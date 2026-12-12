const cases = [
  {
    question: 'Du sender gyldig JSON til bog-API’et. Network viser Content-Type: text/plain og HTTP 415. Hvad retter du?',
    topic: 'formater', right: 1,
    choices: [
      ['Ret Accept.', 'Accept beskriver det svar, du vil modtage. Serveren afviser formatet på det indhold, du sender.'],
      ['Ret Content-Type.', 'Sæt Content-Type til application/json. Serveren bruger feltet til at vælge, hvordan den læser din body. Kontrollér også de faktiske bytes i Network.'],
      ['Skift titlen i JSON-objektet.', 'Titlen kan først valideres, når serveren har læst formatet. I bogsimulatoren giver en tom titel 422.']
    ]
  },
  {
    question: 'Din C#-klient får 201 Created efter POST. Svaret har en Location-header, men ingen body. Hvordan åbner du den nye bog?',
    topic: 'csharp', right: 2,
    choices: [
      ['Læs id med ReadFromJsonAsync<Bog>().', 'Der er ingen JSON at afkode. En vellykket oprettelse kan godt have en tom body.'],
      ['Hent den sidste bog i listen.', 'Rækkefølgen kan ændre sig. En anden bruger kan nå at oprette en bog inden dit næste kald.'],
      ['Læs response.Headers.Location og hent adressen med GET.', 'Location peger på den oprettede ressource. Opløs en relativ adresse ud fra requestens URL, og kontrollér målet, inden du sender loginoplysninger.']
    ]
  },
  {
    question: 'DELETE /api/boeger/1 giver først 204 og derefter 404. Hvad fortæller de to svar om idempotens?',
    topic: 'metoder', right: 0,
    choices: [
      ['Sluttilstanden er den samme efter begge kald.', 'Bogen er væk efter første kald og stadig væk efter andet. Idempotens handler om den tilsigtede effekt.'],
      ['Metoden mister idempotens, fordi statuskoden ændrer sig.', 'Det andet svar kan være anderledes, netop fordi første kald allerede har fjernet bogen.'],
      ['204 betyder, at sletningen stadig venter i en kø.', '204 betyder, at serveren har udført kaldet uden at sende indhold tilbage. 202 kan bruges ved accepteret arbejde, som endnu ikke er færdigt.']
    ]
  },
  {
    question: 'Bogsimulatoren accepterer dit login som læser. Når du ændrer en titel, får du 403. Hvad gør klienten?',
    topic: 'statuskoder', right: 1,
    choices: [
      ['Gentager ændringen med samme token.', 'Den kendte læser mangler skriverettigheder. Et nyt forsøg med uændret adgang giver samme afvisning.'],
      ['Bevarer kladden og forklarer, at redigering kræver skriverettigheder.', 'Her er brugeren genkendt, men mangler tilladelse. Serveren skal kontrollere adgangen, selv om brugerfladen skjuler redigering.'],
      ['Beder om ny adgangskode, fordi 403 betyder udløbet login.', 'I dette eksempel er login gyldigt. Ugyldig eller manglende autentifikation vil typisk give 401 og en WWW-Authenticate-header.']
    ]
  },
  {
    question: 'Din klient har gemt bogens JSON og ETag. Et GET med If-None-Match giver 304. Hvilke data viser du?',
    topic: 'cache', right: 2,
    choices: [
      ['Den nye JSON fra 304-svaret.', 'Et 304-svar indeholder ingen body. Et forsøg på at afkode det som JSON kan udløse en fejl.'],
      ['En tom visning, fordi bogen er slettet.', '304 fortæller, at den valgte version kan genbruges. En bog, der ikke findes, kan give 404.'],
      ['Den gemte JSON, der hører til denne forespørgsel og ETag.', 'Brug den validerede kopi og opdatér dens cacheoplysninger fra svaret. Mangler du kopien, må du hente indholdet uden betingelsen.']
    ]
  },
  {
    question: 'Alma gemmer en rettelse, mens Bo skriver. Bo sender PATCH med sin oprindelige If-Match og får 412. Hvordan bevarer du begge bidrag?',
    topic: 'cache', right: 0,
    choices: [
      ['Gem Bos kladde lokalt, hent den nye version og lad Bo sammenligne.', 'Bo kan flette rettelserne og sende den aftalte ændring med den nye versions stærke ETag i If-Match.'],
      ['Send straks det samme PATCH uden If-Match.', 'Så fjerner du versionskontrollen. Hvis begge rettede titlen, kan Alma miste sit arbejde.'],
      ['Erstat If-Match med If-None-Match og behold den gamle ETag.', 'Den gamle markør er forskellig fra den aktuelle. Den omvendte betingelse kan derfor tillade en ændring baseret på forældede data.']
    ]
  },
  {
    question: 'En browser sender OPTIONS til en anden origin før et POST med JSON. Network viser kun OPTIONS med 204. Console melder en CORS-fejl. Hvor starter du?',
    topic: 'netvaerk', right: 2,
    choices: [
      ['Markér bogen som oprettet, fordi 204 er succes.', 'Det var OPTIONS, der fik 204. Browseren har endnu ikke sendt dit POST.'],
      ['Undersøg, hvorfor POST-handleren afviste bogens titel.', 'Når POST aldrig blev sendt, nåede titlen heller ikke frem til valideringen. Start med det kald, du kan se.'],
      ['Kontrollér tilladt origin, metode og headers i svaret på OPTIONS.', 'Browseren kræver en tilladelse, der matcher det planlagte kald. En successtatus alene er utilstrækkelig.']
    ]
  },
  {
    question: 'Brugeren bestiller en bog. POST løber ud på tid, før klienten får svar. API’et understøtter opslag på ordrenummer. Hvad gør du først?',
    topic: 'drift', right: 1,
    choices: [
      ['Send straks en ny ordre med et nyt nummer.', 'Den første ordre kan være gemt. Et nyt ordrenummer kan få systemet til at oprette en ekstra ordre.'],
      ['Vis uafklaret status og slå den oprindelige ordre op.', 'En timeout fortæller, at klienten holdt op med at vente. Ved en aftalt genkørsel med idempotensnøgle skal samme logiske ordre beholde sin nøgle.'],
      ['Vis en fejl om, at serveren har annulleret bestillingen.', 'Du har intet svar, der bekræfter en annullering. Serveren kan stadig arbejde eller allerede have gemt ordren.']
    ]
  },
  {
    question: 'Et GET giver 429 med Retry-After: 30. Brugerfladen har kun fem sekunder tilbage af sin ventetid. Hvad gør du?',
    topic: 'drift', right: 0,
    choices: [
      ['Stop forsøget nu, og vis hvornår brugeren kan prøve igen.', 'Tallet er sekunder. Pausen på 30 sekunder passer ikke i de fem sekunder, du har tilbage. Ved en senere gentagelse bør antallet af forsøg stadig begrænses.'],
      ['Gentag efter 30 millisekunder.', 'Et heltal i Retry-After tæller sekunder. Et nyt kald efter 30 millisekunder kommer alt for tidligt.'],
      ['Gentag efter fem sekunder, når klientens tidsgrænse udløber.', 'Din tidsgrænse styrer, hvor længe du vil vente. Den ændrer ikke serverens angivne pause.']
    ]
  },
  {
    question: 'GET /api/boeger ender med HTTP 200, men JSON-læseren fejler på det første tegn, “<”. Hvilke spor undersøger du først?',
    topic: 'rigtige-kald', right: 1,
    choices: [
      ['Forøg timeouten på HttpClient.', 'Kaldet nåede at returnere indhold. Længere ventetid ændrer ikke den datatype, serveren har sendt.'],
      ['Se slutadresse, Content-Type og starten af svaret i Network.', 'Et redirect kan ende på en loginformular med text/html og 200. Kontrollér både status, format og forventede felter, før klienten bruger data.'],
      ['Omdøb DTO’ens egenskaber til små bogstaver.', 'En fejl på det første tegn opstår allerede ved læsning af JSON-syntaksen. Navnene på felterne bruges senere.']
    ]
  }
];

const topics = {
  formater: 'headers og formater', csharp: 'C#-klienten', metoder: 'metoder og idempotens',
  statuskoder: 'statuskoder', cache: 'ETag og versioner', netvaerk: 'CORS',
  drift: 'fejlhåndtering', 'rigtige-kald': 'Network og rigtige kald'
};

const count = document.getElementById('quiz-count');
const score = document.getElementById('quiz-score');
const question = document.getElementById('question');
const options = document.getElementById('options');
const reason = document.getElementById('reason');
const link = document.getElementById('quiz-link');
const next = document.getElementById('quiz-next');

let index = 0;
const missed = new Set();

function showTopic(topic) {
  link.href = '#' + topic;
  link.textContent = 'Læs om ' + topics[topic];
}

function updateScore(answered) {
  score.textContent = (answered - missed.size) + ' af ' + cases.length + ' rigtige i første forsøg';
}

function choose(button, choice, explanation) {
  if (button.hasAttribute('aria-disabled')) return;
  const correct = choice === cases[index].right;
  if (!correct) missed.add(index);
  updateScore(index + 1);
  button.dataset.result = correct ? 'right' : 'wrong';
  button.setAttribute('aria-disabled', 'true');
  reason.textContent = (correct ? 'Rigtigt. ' : 'Prøv igen. ') + explanation;
  // Retain focus on the answer while the live region announces the explanation.
  if (correct) {
    for (const option of options.children) option.setAttribute('aria-disabled', 'true');
    next.disabled = false;
  }
}

function showCase() {
  const item = cases[index];
  count.textContent = 'Situation ' + (index + 1) + ' af ' + cases.length;
  updateScore(index);
  question.textContent = item.question;
  showTopic(item.topic);
  reason.textContent = '';
  options.replaceChildren(...item.choices.map(([label, explanation], choice) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => choose(button, choice, explanation));
    return button;
  }));
  next.disabled = true;
  next.textContent = index === cases.length - 1 ? 'Se resultat' : 'Næste situation';
}

function showResult() {
  count.textContent = 'Alle situationer gennemført';
  question.textContent = missed.size ? 'Du fandt alle løsningerne' : 'Alle rigtige i første forsøg';
  options.replaceChildren();
  const review = [...new Set([...missed].map(i => cases[i].topic))];
  reason.textContent = review.length ? 'Genbesøg gerne ' +
    new Intl.ListFormat('da').format(review.map(topic => topics[topic])) + '.' :
    'Prøv nu at genskabe to af situationerne med simulatoren og forklar svarene til en makker.';
  if (review.length) showTopic(review[0]);
  else {
    link.href = '#simulator';
    link.textContent = 'Åbn HTTP-simulatoren';
  }
  next.textContent = 'Prøv igen';
}

next.addEventListener('click', () => {
  if (index === cases.length) {
    index = 0;
    missed.clear();
  } else index++;
  if (index === cases.length) showResult();
  else showCase();
  question.focus();
});

showCase();
