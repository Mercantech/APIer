(() => {
  const get = id => document.getElementById(id);
  const control = get('catch');
  const message = get('message');
  const intro = message.textContent;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const transform = (id, value) => get(id).setAttribute('transform', value);
  const opacity = (id, value) => get(id).setAttribute('opacity', value);
  const ease = t => t * t * (3 - 2 * t);
  let frame;

  function pose(t) {
    // All beats use milliseconds from the same clock, including the paper's impact.
    const progress = (from, to) => Math.min(1, Math.max(0, (t - from) / (to - from)));
    const ramp = (from, to) => ease(progress(from, to));
    const wave = (from, to) => Math.sin(Math.PI * progress(from, to));
    const reach = ramp(720, 1240) - ramp(1590, 2170);
    const swipe = ramp(1190, 1470) - ramp(1470, 1770);
    const hit = ramp(1440, 1520) - ramp(1650, 1980);
    const shake = wave(2130, 2790) * Math.sin((t - 2130) / 55);
    const look = ramp(2600, 3040) - ramp(3380, 3980);
    const blink = wave(410, 550) + wave(3200, 3340);
    const startled = t >= 1460 && t < 2590;
    const gasp = t > 1160 && t < 3310;

    // Eyes lead, antenna and scarf follow through.
    transform('pupils', `translate(${4 - 7 * swipe + look} ${-3 + 6 * swipe + look})`);
    transform('eyes', `translate(0 185) scale(1 ${1 - .96 * blink}) translate(0 -185)`);
    transform('face', `translate(${3 * reach} ${2 * look})`);
    opacity('eyes', startled ? 0 : 1);
    opacity('shut', startled ? 1 : 0);
    opacity('smile', gasp ? 0 : 1);
    opacity('gasp', gasp ? 1 : 0);
    transform('helmet', `translate(${10 * reach + 6 * shake} ${10 * wave(480, 960) - 13 * reach + 20 * hit})
      rotate(${7 * reach - 11 * hit + 8 * shake + 8 * look} 450 255)`);
    transform('radio', `rotate(${-10 * reach + 14 * hit - 12 * shake} 375 109)`);
    transform('scarf', `rotate(${-9 * reach + 15 * hit + 6 * shake} 398 284)`);

    // Keep the glove attached to the suit throughout the lunge.
    const x = 517 + 72 * reach - 59 * swipe;
    const y = 316 - 118 * reach + 27 * swipe;
    const sleeve = `M510 304 Q${x + 31 * reach} ${y + 60 * reach} ${x} ${y}`;
    get('sleeve-edge').setAttribute('d', sleeve);
    get('sleeve').setAttribute('d', sleeve);
    transform('paw', `translate(${x} ${y}) rotate(${-18 + 43 * reach - 60 * swipe})`);

    // The sheet sticks to the visor, then tumbles back into orbit.
    const drift = ramp(0, 1140) - ramp(1140, 1480);
    const stuck = progress(1140, 1480) ** 2 - ramp(2420, 3700);
    const fly = wave(2420, 3700);
    const paperX = 662 - 32 * drift - 212 * stuck + 17 * shake + 32 * fly;
    const paperY = 83 + 26 * drift + 81 * stuck + 20 * hit - 32 * fly + 8 * wave(3660, 4220);
    const spin = 17 + 10 * drift - 23 * stuck + 8 * shake + 360 * ramp(2420, 3630);
    const size = 1 + .66 * stuck + .17 * wave(1450, 1660);
    transform('page', `translate(${paperX} ${paperY}) rotate(${spin}) scale(${size})`);
    opacity('bonk', ramp(1460, 1510) - ramp(1840, 2010));
    transform('bonk', `translate(450 175) scale(${.82 + .28 * ramp(1460, 2010)}) translate(-450 -175)`);
    opacity('stars', 1 - .6 * wave(0, 1430) - .6 * wave(2380, 4210));
  }

  function stop() {
    cancelAnimationFrame(frame);
    pose(0);
    delete control.dataset.playing;
    control.querySelector('span').textContent = 'Fang siden';
  }

  function play() {
    const start = performance.now();
    message.textContent = intro;
    control.dataset.playing = 'true';
    control.querySelector('span').textContent = 'Stop jagten';
    function draw(now) {
      const t = now - start;
      if (t >= 4220) {
        stop();
        message.textContent = 'Tæt på, Pixel. Prøv med poterne!';
        return;
      }
      pose(t);
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
  }

  control.hidden = false;
  control.addEventListener('click', () => control.dataset.playing ? stop() : play());
  reduced.addEventListener('change', stop);
  if (!reduced.matches) play();
})();
