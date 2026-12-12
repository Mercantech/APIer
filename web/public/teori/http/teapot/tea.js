const $ = id => document.getElementById(id);
const scene = document.querySelector('.scene');
const motion = $('motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const buttons = [...document.querySelectorAll('[data-drink]')];
const stream = [...$('pour').querySelectorAll('path')];
const ease = t => t * t * (3 - 2 * t);
const ramp = (t, from, to) => ease(Math.min(1, Math.max(0, (t - from) / (to - from))));
const opacity = (id, value) => $(id).setAttribute('opacity', value);
const transform = (id, value) => $(id).setAttribute('transform', value);

let frame;
let serving;
let full = false;
let moving = !reduced.matches;

// Transform the spout opening with the same pivot as the pot. The arc always
// starts on the lip, even while the pot lifts, and ends inside the cup.
function pour(x, y, angle, amount) {
  opacity('pour', amount > 0 ? 1 : 0);
  if (!amount) return;
  const r = angle * Math.PI / 180;
  const sx = 252 + x + 160 * Math.cos(r) + 77 * Math.sin(r);
  const sy = 301 + y + 160 * Math.sin(r) - 77 * Math.cos(r);
  const endY = 346;
  const endX = 517;
  const path = 'M' + sx + ' ' + sy + ' Q' + ((sx + endX) / 2) + ' ' + (sy + 4) + ' ' + endX + ' ' + endY;
  stream.forEach((element, index) => {
    element.setAttribute('d', path);
    element.setAttribute('stroke-width', [11, 7, 2][index] * amount);
  });
}

function pose({x = 0, y = 0, angle = 0, lid = 0, look = 0, happy = 0, oh = 0, frown = 0,
  flow = 0, fill = Number(full), ripple = 0, surprise = 0} = {}) {
  transform('pot', 'translate(' + x + ' ' + y + ') rotate(' + angle + ' 252 301)');
  transform('lid', 'translate(0 ' + -lid + ') rotate(' + (-lid / 3) + ' 251 202)');
  transform('gaze', 'translate(' + look + ' 0)');
  transform('drink', 'translate(0 ' + ((1 - fill) * 19) + ')');
  transform('ripple', 'translate(517 346) scale(' + ripple + ' 1) translate(-517 -346)');
  opacity('drink', fill > 0 ? 1 : 0);
  opacity('cup-steam', fill);
  opacity('ripple', ripple);
  opacity('spout-steam', 1 - flow);
  opacity('pot-shadow', .58 + y * .005);
  opacity('surprise', surprise);
  opacity('eyes', happy ? 0 : 1);
  opacity('happy', happy ? 1 : 0);
  opacity('oh', oh ? 1 : 0);
  opacity('frown', frown ? 1 : 0);
  opacity('smile', oh || frown ? 0 : 1);
  pour(x, y, angle, flow);
}

function coffee(t) {
  const jump = Math.sin(Math.PI * ramp(t, 90, 660));
  const shake = ramp(t, 470, 750) - ramp(t, 1400, 1880);
  const turn = Math.sin((t - 550) / 86) * shake;
  pose({
    x: turn * 6, y: -jump * 15, angle: -jump * 5 + turn * 5,
    look: -jump * 6 + turn * 4,
    lid: 24 * Math.sin(Math.PI * ramp(t, 200, 720)) + 5 * Math.abs(turn),
    oh: t > 60 && t < 680,
    frown: t >= 680 && t < 1770,
    surprise: ramp(t, 160, 300) - ramp(t, 640, 800)
  });
}

function tea(t) {
  const tilt = ramp(t, 340, 1120) - ramp(t, 2360, 3080);
  const lift = ramp(t, 220, 890) - ramp(t, 2540, 3170);
  const back = Math.sin(Math.PI * ramp(t, 0, 460));
  const flow = ramp(t, 1000, 1180) - ramp(t, 2200, 2400);
  pose({
    x: 27 * lift - 5 * back, y: -53 * lift, angle: 28 * tilt - 4 * back,
    look: 5 * (ramp(t, 0, 160) - ramp(t, 2460, 2840)),
    happy: t > 680 && t < 2770,
    flow,
    fill: (full ? 1 - ramp(t, 0, 300) : 0) + ramp(t, 1070, 2330),
    ripple: flow * (.66 + .3 * Math.sin(t / 77))
  });
}

function settle() {
  cancelAnimationFrame(frame);
  if (serving === 'te') full = true;
  serving = null;
  pose();
}

function act(drink) {
  settle();
  serving = drink;
  if (!moving) return settle();
  const start = performance.now();
  function draw(now) {
    const t = now - start;
    if (t >= (drink === 'te' ? 3200 : 1940)) return settle();
    if (drink === 'te') tea(t);
    else coffee(t);
    frame = requestAnimationFrame(draw);
  }
  frame = requestAnimationFrame(draw);
}

function setMotion(value, manual = false) {
  moving = value;
  scene.classList.toggle('moving', moving);
  scene.classList.toggle('manual', manual);
  const action = moving ? 'Pause' : 'Afspil';
  motion.setAttribute('aria-label', action + ' animation');
  motion.querySelector('span').textContent = action;
  if (!moving) settle();
}
motion.onclick = () => setMotion(!moving, true);
motion.hidden = false;
reduced.addEventListener('change', () => setMotion(!reduced.matches));
setMotion(moving);

function showResponse(response, path, body) {
  const status = response.status;
  const code = document.createElement('strong');
  code.textContent = 'HTTP ' + status;
  const message = document.createElement('span');
  message.textContent = body.message;
  $('reply').dataset.status = status;
  $('reply').replaceChildren(code, message);
  const header = document.createElement('code');
  const data = document.createElement('code');
  ApierCode.render(header, 'GET ' + path + '\n\nHTTP ' + status + '\nContent-Type: ' +
    response.headers.get('content-type'), 'http');
  ApierCode.render(data, body, 'json');
  $('wire').replaceChildren(header, '\n\n', data);
  $('exchange').hidden = false;
}

async function order(drink) {
  if (buttons.some(button => button.getAttribute('aria-disabled') === 'true')) return;
  for (const button of buttons) button.setAttribute('aria-disabled', 'true');
  $('reply').textContent = 'Tekanden tænker …';
  const path = '/teori/http/teapot/' + drink;
  try {
    const response = await fetch(path, {credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(8000)});
    // The coffee demonstration intentionally returns an HTTP client error.
    const expected = drink === 'kaffe' ? 418 : 200;
    if (response.status !== expected) throw new Error();
    const body = await response.json();
    if (body.status !== response.status || typeof body.message !== 'string') throw new Error();
    showResponse(response, path, body);
    act(drink);
  } catch {
    $('exchange').hidden = true;
    $('reply').textContent = 'Tekanden svarede ikke som ventet. Prøv igen om lidt.';
  } finally {
    for (const button of buttons) button.removeAttribute('aria-disabled');
  }
}
for (const button of buttons) button.onclick = () => order(button.dataset.drink);
