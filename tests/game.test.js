// Run with: node --test
// Loads the real game from public/index.html with a pretend browser around it, then plays it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*)<\/script>/)[1];

// Stands in for anything the game draws with: every property is a function that returns another one.
const anything = () => new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => 0 : anything(), set: () => true, apply: () => anything() });

function loadGame(saved = {}) {
  const elements = {};
  const element = id => ({
    hidden: false, textContent: '', style: {}, attributes: {}, clientWidth: 390, clientHeight: 844, offsetTop: 0,
    addEventListener() {}, getContext: () => anything(),
    setAttribute(name, value) { this.attributes[name] = value; },
    cloneNode: () => element(id), replaceWith(next) { elements[id] = next; }
  });
  const body = element();
  const browser = vm.createContext({
    document: { getElementById: id => elements[id] ??= element(id), body, documentElement: element(), addEventListener() {}, hidden: false },
    localStorage: { getItem: k => saved[k] ?? null, setItem: (k, v) => { saved[k] = String(v); } },
    matchMedia: () => ({ matches: false }),
    ResizeObserver: class { observe() {} },
    requestAnimationFrame() {}, addEventListener() {}, navigator: {}, history: {}, devicePixelRatio: 1,
    scrollY: 0, scrollTo(x, y) { browser.scrollY = y; }
  });
  vm.runInContext(script, browser);
  const read = code => vm.runInContext(code, browser);
  return { G: read('G'), WORLDS: read('WORLDS'), run: read, saved, elements, body };
}
const wait = (game, seconds) => { for (let i = 0; i < seconds * 120; i++) game.run('step(STEP)'); };

// Flaps whenever the animal sinks close to the bottom of the next gap.
function playUntil(game, score) {
  game.run(`while (G.mode === 'play' && G.score < ${score}) {
    const next = G.pillars.find(p => p.x + PILLAR_W + 25 > flyerX());
    if (G.y > next.bottom - 38 && G.vy > (G.y > next.bottom + 20 ? -250 : -100)) flap();
    step(STEP);
  }`);
}

test('the first tap starts a run', () => {
  const game = loadGame();
  assert.equal(game.G.mode, 'ready');
  game.run('press()');
  assert.equal(game.G.mode, 'play');
});

test('a flap goes up, then gravity wins', () => {
  const game = loadGame();
  game.run('press()');
  const start = game.G.y;
  wait(game, .2);
  assert.ok(game.G.y < start, 'should rise after a flap');
  wait(game, .8);
  assert.ok(game.G.y > start, 'should fall without another flap');
});

test('hitting the ground ends the run', () => {
  const game = loadGame();
  game.run('press()');
  wait(game, 2);
  assert.equal(game.G.mode, 'over');
  assert.equal(game.G.score, 0);
});

test('hitting an obstacle ends the run', () => {
  const game = loadGame();
  game.run('press()');
  game.run('G.pillars[0].x = flyerX(); G.pillars[0].top = G.y + 100; G.pillars[0].bottom = G.y + 272; step(STEP)');
  assert.equal(game.G.mode, 'fall');
});

test('each obstacle scores one point', () => {
  const game = loadGame();
  game.run('press()');
  playUntil(game, 3);
  assert.equal(game.G.score, 3);
  assert.equal(game.G.pillars.filter(p => p.passed).length <= 3, true);
  wait(game, 1 / 120);
  assert.equal(game.G.score, 3, 'the same obstacle must not score twice');
});

test('pausing freezes the run and the next tap resumes it', () => {
  const game = loadGame();
  game.run('press(); pause()');
  assert.equal(game.G.paused, true);
  const y = game.G.y;
  game.run('last = 0; frame(100)');
  assert.equal(game.G.y, y);
  game.run('press()');
  assert.equal(game.G.paused, false);
});

test('a new best score is saved, and a lower score does not replace it', () => {
  const game = loadGame();
  game.run('press()');
  playUntil(game, 2);
  wait(game, 4);
  assert.equal(game.G.mode, 'over');
  const best = game.G.best;
  assert.ok(best >= 2);
  assert.equal(game.saved['happy-walrus-best'], String(best));
  wait(game, 1);
  game.run('press()');
  wait(game, 2);
  assert.equal(game.G.best, best);
});

test('every world is complete and draws in every mode', () => {
  const game = loadGame();
  for (const [i, world] of game.WORLDS.entries()) {
    for (const part of ['animal', 'obstacle', 'back', 'front']) assert.equal(typeof world[part], 'function', `${world.name} needs ${part}`);
    assert.equal(typeof game.run('sound')[world.landing], 'function', `${world.name} needs a landing sound`);
    game.run(`G.mode = 'over'; start(true); G.world = ${i}; G.pillars = []; G.made = 0; addPillar(200)`);
    for (const mode of ['ready', 'play', 'fall', 'over']) game.run(`G.mode = '${mode}'; draw()`);
  }
});

test('from any starting world, a run can visit them all, one every 10 points', () => {
  const count = loadGame().WORLDS.length;
  for (let first = 0; first < count; first++) {
    const game = loadGame();
    game.run(`G.world = ${first}; press()`);
    for (let n = 0; n < count; n++) {
      playUntil(game, n * 10 + 5);
      assert.equal(game.G.mode, 'play');
      assert.equal(game.G.world, (first + n) % count);
    }
  }
});

test('the edges of the screen take the colours of the current world', () => {
  const game = loadGame();
  for (const [i, world] of game.WORLDS.entries()) {
    game.run(`G.world = ${i}; frame(last + 16)`);
    const [sky, ground] = world.edges;
    assert.equal(game.body.style.background, sky);
    assert.equal(game.elements.theme.attributes.content, sky);
    assert.equal(game.elements['edge-top'].style.background, sky);
    assert.equal(game.elements['edge-bottom'].style.background, ground);
  }
});

test('spare picture behind a phone\'s bars does not change the size of the world', () => {
  const game = loadGame();
  const width = game.G.W, size = game.run('scale');
  Object.assign(game.elements.c, { clientHeight: 844 + 300, offsetTop: -120 });
  game.run('resize()');
  assert.ok(Math.abs(game.G.W - width) < .5, 'the world should stay as wide');
  assert.ok(Math.abs(game.run('scale') - size) < .01, 'the world should stay as tall');
  assert.ok(game.run('up') > 0 && game.run('down') > 0, 'there should be picture above and below');
  assert.equal(game.run('scrollY'), 120, 'the page should rest on the game');
});

test('movement is even from picture to picture, on slow and fast screens', () => {
  for (const rate of [30, 60, 90, 120]) {
    const game = loadGame();
    const moves = [];
    for (let i = 1; i < 200; i++) {
      const before = game.G.scroll;
      game.run(`frame(${1000 + Math.round(i * 1000 / rate)})`);        // whole milliseconds, as phones report them
      if (i > 60) moves.push(game.G.scroll - before);
    }
    assert.ok(Math.max(...moves) / Math.min(...moves) < 1.25, `uneven at ${rate} pictures a second`);
  }
});

test('the gaps can always be beaten: a simple bot clears 100 obstacles, 20 times', () => {
  for (let i = 0; i < 20; i++) {
    const game = loadGame();
    game.run('press()');
    playUntil(game, 100);
    assert.equal(game.G.score, 100);
  }
});

test('the link preview picture is where the page says it is', () => {
  const page = html.match(/property="og:url" content="([^"]+)"/)[1];
  const picture = html.match(/property="og:image" content="([^"]+)"/)[1];
  assert.ok(picture.startsWith(page), 'the picture should be on the same site as the game');
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', picture.slice(page.length))));
});
