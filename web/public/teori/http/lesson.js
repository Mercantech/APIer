const $ = id => document.getElementById(id);
const journey = [
  [0, 'GET /api/boeger/1', 'Klienten beder om bog 1 og angiver med Accept, at den ønsker JSON.'],
  [1, 'GET /api/boeger/{id}', 'Serveren finder den rigtige rute. API’et kontrollerer input og adgang, før det leder efter bogen.'],
  [2, 'id = 1', 'API’et slår bog 1 op med en parameter. Databasen returnerer en række til API’et. Klienten taler aldrig direkte med databasen.'],
  [1, '200 OK', 'API’et vælger bogens offentlige felter, omdanner dem til JSON og sender status, headers og indhold.'],
  [0, 'Content-Type: application/json', 'Klienten tjekker status og format, læser JSON og viser titlen “Den lille prins”.']
];
let step = 0;
let tick;
function pause() {
  clearInterval(tick);
  tick = null;
  $('trip-play').textContent = step === journey.length - 1 ? 'Afspil igen' : 'Afspil';
}
function move(next) {
  step = next;
  const [index, wire, text] = journey[step];
  document.querySelectorAll('.station').forEach((el, i) => el.classList.toggle('active', index === i));
  document.querySelector('.rail').style.setProperty('--pos', index);
  $('trip-wire').textContent = wire;
  $('trip-counter').textContent = (step + 1) + ' af ' + journey.length;
  $('trip-text').textContent = text;
  $('trip-back').disabled = !step;
  $('trip-next').disabled = step === journey.length - 1;
  if ($('trip-next').disabled || !tick) pause();
}
$('trip-next').onclick = () => { pause(); move(step + 1); };
$('trip-back').onclick = () => { pause(); move(step - 1); };
$('trip-play').onclick = () => {
  if (tick) return pause();
  if (step === journey.length - 1) move(0);
  $('trip-play').textContent = 'Pause';
  tick = setInterval(() => move(step + 1), 3900);
};
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

const parts = [
  $('part-info').textContent,
  'Værtsnavnet fortæller, hvilken server du vil kontakte. DNS kan oversætte navnet til en IP-adresse. HTTP/1.1 bruger Host til at angive værten.',
  'Stien vælger ressourcen på serveren. Her er det hele bogsamlingen. Stien /api/boeger/1 vælger én bog.',
  'Query-delen starter efter spørgsmålstegnet. Her er søgeordet hav og sidetallet 2. Serveren bestemmer, hvad parametrene betyder.',
  'Fragmentet bruges lokalt af browseren, fx til at rulle til et afsnit. Tegnet # og det efterfølgende sendes ikke til serveren i HTTP-kaldet.'
];
const urlParts = document.querySelectorAll('.url-parts button');
urlParts.forEach((button, index) => {
  button.onclick = () => {
    urlParts.forEach(b => b.setAttribute('aria-pressed', b === button));
    $('part-info').textContent = parts[index];
  };
});

// Keep the selected chapter visible without changing keyboard focus or browser history.
const links = [...document.querySelectorAll('.contents a')];
const chapters = links.map(a => $(a.hash.slice(1)));
$('chapter').replaceChildren(...links.map(a => new Option(a.textContent, a.hash)));
$('chapter').onchange = () => { location.hash = $('chapter').value; };
$('jump').hidden = false;
let active;
function chapter() {
  let index = 0;
  chapters.forEach((section, i) => { if (section.getBoundingClientRect().top <= 165) index = i; });
  if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) index = chapters.length - 1;
  if (active === index) return;
  links[active]?.removeAttribute('aria-current');
  links[index].setAttribute('aria-current', 'location');
  $('chapter').selectedIndex = index;
  active = index;
}
window.addEventListener('scroll', chapter, {passive:true});
window.addEventListener('resize', chapter);
chapter();

const formats = {
  json:['application/json', '{"id":1,"titel":"Den lille prins"}', 'Læs JSON som et objekt med tallet id og teksten titel. En liste starter typisk med [ og kræver en anden type i klienten.'],
  xml:['application/xml', '<bog id="1">\n  <titel>Den lille prins</titel>\n</bog>', 'Brug en XML-parser til elementer og attributter. Validér strukturen, og undgå at indlæse eksterne entiteter fra fremmede dokumenter.'],
  html:['text/html; charset=utf-8', '<article>\n  <h1>Den lille prins</h1>\n</article>', 'HTML er et dokument. Et API kan ved en fejl returnere en login-side som HTML. Vis ukendt indhold som tekst frem for at indsætte det som aktiv HTML.'],
  text:['text/plain; charset=utf-8', 'Den lille prins', 'Læs som tekst med det angivne tegnsæt. En rå titel uden anførselstegn er ikke en JSON-streng.'],
  binary:['application/pdf', '25 50 44 46 2D 31 2E 37 …', 'Her ser du de første bytes af en tænkt PDF i hexadecimal form. Læs en fil som bytes eller en strøm. Filtypen kan fx være application/octet-stream, hvis formatet er ukendt.'],
  empty:['', '', 'HTTP 204 slutter efter headerne. Der er intet at parse. En JSON-værdi som null eller en tom liste ville derimod kræve en body.']
};
$('format').onchange = () => {
  const format = $('format').value;
  const [type, body, note] = formats[format];
  const heading = type ? 'HTTP/1.1 200 OK\nContent-Type: ' + type + '\n' : 'HTTP/1.1 204 No Content\n';
  const example = document.createElement('code');
  if (format === 'html' || format === 'xml') {
    example.className = 'language-markup';
    example.textContent = body;
    Prism.highlightElement(example);
  } else ApierCode.render(example, body, format === 'json' ? 'json' : 'text');
  $('format-data').className = 'teori-code';
  $('format-data').replaceChildren(heading + '\n', example);
  $('format-note').textContent = note;
};
$('format').onchange();

function cors() {
  const cross = $('cross').checked;
  const json = $('post-json').checked;
  const auth = $('bearer').checked;
  const permit = $('permit').checked;
  const method = json ? 'POST' : 'GET';
  const fields = [auth && 'authorization', json && 'content-type'].filter(Boolean).join(', ');
  const origin = 'https://skole.example';
  const url = (cross ? 'https://api.example' : origin) + '/api/boeger';
  const preflight = cross && fields;
  const lines = [];
  if (preflight) {
    lines.push('OPTIONS ' + url, 'Origin: ' + origin, 'Access-Control-Request-Method: ' + method,
      'Access-Control-Request-Headers: ' + fields, '', 'HTTP/1.1 204 No Content');
    if (permit) lines.push('Access-Control-Allow-Origin: ' + origin,
      'Access-Control-Allow-Methods: ' + method, 'Access-Control-Allow-Headers: ' + fields);
    lines.push('');
  }
  if (!preflight || permit) {
    lines.push(method + ' ' + url);
    if (cross || json) lines.push('Origin: ' + origin);
    if (json) lines.push('Content-Type: application/json');
    if (auth) lines.push('Authorization: Bearer <demoværdi>');
    if (json) lines.push('', '{"titel":"Hav"}');
    lines.push('', json ? 'HTTP/1.1 201 Created' : 'HTTP/1.1 200 OK');
    if (cross && permit) lines.push('Access-Control-Allow-Origin: ' + origin);
  }
  $('permit').disabled = !cross;
  ApierCode.render($('cors-wire'), lines.join('\n'), 'http');
  $('cors-result').textContent = !cross ? 'Samme origin. Browseren kan sende kaldet uden en CORS-kontrol.'
    : preflight && !permit ? 'Selv med 204 mangler de nødvendige tilladelser i svaret på OPTIONS. Browseren stopper før ' + method + '.'
    : preflight ? 'Browseren får først tilladelse via OPTIONS. Hovedkaldet sendes, og JavaScript må læse svaret.'
    : permit ? 'GET sendes uden preflight. Den tilladte origin i svaret giver JavaScript adgang til det.'
    : 'GET nåede serveren, men JavaScript får ikke svaret udleveret. CORS-tilladelsen mangler.';
}
document.querySelector('.cors').onchange = cors;
cors();

const live = [
  ['/api/v1/motorregister/makes?kindId=1&q=volvo&limit=1','/api/v1/motorregister/makes'],
  ['/api/Countries/name/Denmark','/api/Countries/name/{commonName}'],
  ['/go/health','/go/health']
];
$('real-path').onchange = () => {
  const [path, template] = live[$('real-path').selectedIndex];
  $('stats-link').href = '/status/?' + new URLSearchParams({endpoint:'GET ' + template});
  ApierCode.render($('real-request'), 'GET ' + path + '\nAccept: application/json', 'http');
  $('real-response').hidden = true;
  $('real-status').textContent = 'Send et offentligt læsekald uden login. Kaldet tæller med i platformens statistik.';
};
$('real-path').onchange();
$('real-send').onclick = async () => {
  const [path] = live[$('real-path').selectedIndex];
  const output = $('real-response');
  $('real-send').disabled = $('real-path').disabled = true;
  $('real-status').textContent = 'Venter på API’et …';
  output.hidden = true;
  const start = performance.now();
  try {
    const response = await fetch(path, {headers:{Accept:'application/json'}, credentials:'omit', cache:'no-store',
      redirect:'error', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(12000)});
    const body = await response.text();
    const ms = Math.round(performance.now() - start);
    const headers = ['content-type', 'content-length', 'cache-control', 'etag', 'date']
      .filter(name => response.headers.has(name)).map(name => name + ': ' + response.headers.get(name));
    const type = response.headers.get('content-type') || '';
    const data = document.createElement('code');
    ApierCode.render(data, body, type.includes('json') ? 'json' : 'text');
    output.replaceChildren(headers.join('\n') + '\n\n', data);
    output.hidden = false;
    $('real-status').textContent = 'HTTP ' + response.status + ' på ' + ms + ' ms. ' +
      (response.ok && type.includes('json') ? 'Kaldet lykkedes. Se format og felter nedenfor.'
        : response.ok ? 'Kontrollér formatet. Svaret er ikke markeret som JSON.' : 'Serveren svarede med en fejl. Slå koden op ovenfor.');
  } catch (error) {
    $('real-status').textContent = error.name === 'TimeoutError' ? 'Tidsgrænsen på 12 sekunder blev nået. Prøv senere.'
      : 'Kaldet kunne ikke læses. Undersøg Network og prøv igen fra API-opgaver.';
  } finally {
    $('real-send').disabled = $('real-path').disabled = false;
  }
};

const descriptions = {
  'Program.cs':['csharp', 'Se hvordan hver rute vælger sin statuskode. Fejl i serveren kan undersøges lokalt via /demo/fejl.'],
  'Klient.cs':['csharp', 'Følg de seks kald. Find kontrollen for 204, og læg mærke til, hvornår klienten læser ProblemDetails.'],
  'BogApi.csproj':['markup', 'Web-SDK’et leverer ASP.NET Core. Begge programmer bruger .NET 10.'],
  'Dockerfile':['text', 'Første trin bygger programmet. Næste trin indeholder kun runtime og det publicerede projekt.']
};
const files = new Map();
async function showFile() {
  const name = $('source-name').value;
  const [language, description] = descriptions[name];
  const code = $('source-text').querySelector('code');
  const copy = $('copy-source');
  copy.disabled = true;
  copy.textContent = 'Kopiér hele filen';
  $('excerpt').hidden = true;
  code.textContent = 'Henter kildekode …';
  $('source-intro').textContent = description;
  try {
    if (!files.has(name)) {
      const response = await fetch('./dotnet/' + name + '.txt');
      if (!response.ok) throw new Error();
      files.set(name, await response.text());
    }
    if (name !== $('source-name').value) return;
    code.textContent = files.get(name);
    const sample = name === 'Program.cs' ? /app\.MapGet\("\/api\/boeger[\s\S]*?\n\}\);/
      : name === 'Klient.cs' ? /await KaldAsync[\s\S]*?HttpMethod\.Delete[^;]*;/ : null;
    const snippet = sample && files.get(name).match(sample)?.[0];
    if (snippet) {
      const short = $('excerpt').querySelector('code');
      short.textContent = snippet.replace(/\n {12}/g, '\n');
      short.className = 'language-csharp';
      Prism.highlightElement(short);
      $('excerpt').hidden = false;
    }
    $('full-file').open = !snippet;
    code.className = 'language-' + language;
    if (language !== 'text') Prism.highlightElement(code);
    $('source-text').scrollTop = 0;
    copy.disabled = false;
  } catch {
    if (name === $('source-name').value) {
      code.textContent = 'Kildefilen kunne ikke hentes. Hent projektet som ZIP eller prøv igen.';
      $('full-file').open = true;
    }
  }
}
$('source-name').onchange = showFile;
$('copy-source').onclick = async () => {
  try {
    await navigator.clipboard.writeText(files.get($('source-name').value));
    $('copy-source').textContent = 'Kopieret';
  } catch {
    $('copy-source').textContent = 'Markér og kopiér manuelt';
  }
};
showFile();
