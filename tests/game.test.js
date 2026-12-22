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

// `server` stands in for the leaderboard: it gets the action and what was sent, and returns the reply. Without one, the game is offline.
function loadGame(saved = {}, server) {
  const elements = {};
  const element = id => ({
    hidden: new RegExp(`id="${id}"[^>]* hidden`).test(html), textContent: '', style: {}, attributes: {}, clientWidth: 390, clientHeight: 844,
    react: {}, addEventListener(type, react) { this.react[type] = react; }, getContext: () => anything(),
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() {}, blur() {}, replaceChildren(...rows) { this.children = rows; }, append(...parts) { this.children = parts; },
    cloneNode: () => element(id), replaceWith(next) { elements[id] = next; }
  });
  const body = element(), sent = [], listeners = {};
  const browser = vm.createContext({
    document: { getElementById: id => elements[id] ??= element(id), body, documentElement: element(), addEventListener(type, react) { listeners[type] = react; }, hidden: false, createElement: () => element() },
    crypto: { randomUUID: () => 'made-up-id' }, AbortSignal: { timeout() {} },
    fetch: async (address, { body }) => {
      const action = address.replace('/api/', ''), news = JSON.parse(body);
      sent.push([action, news]);
      if (!server) throw new Error('offline');
      return { ok: true, json: async () => server(action, news) };
    },
    localStorage: { getItem: k => saved[k] ?? null, setItem: (k, v) => { saved[k] = String(v); } },
    matchMedia: query => ({ matches: query.includes('coarse') }),                    // a phone
    ResizeObserver: class { observe() {} },
    requestAnimationFrame() {}, addEventListener() {}, scrollTo() {}, navigator: {}, devicePixelRatio: 1
  });
  vm.runInContext(script, browser);
  const read = code => vm.runInContext(code, browser);
  return { G: read('G'), WORLDS: read('WORLDS'), run: read, saved, elements, body, sent, listeners };
}
const replies = () => new Promise(done => setImmediate(done));                   // lets the pretend server answer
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

test('a sliding finger cannot drag the page, only the leaderboard list', () => {
  const { listeners } = loadGame();
  const slide = place => {
    let stopped = false;
    listeners.touchmove({ cancelable: true, target: { closest: name => name === place }, preventDefault() { stopped = true; } });
    return stopped;
  };
  assert.equal(slide('#stage'), true);
  assert.equal(slide('#rows'), false);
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

test('a finished run is sent to the leaderboard with its ticket, and the card says where you stand', async () => {
  const table = { total: 2, rows: [{ rank: 1, name: 'Ana', score: 9, you: false }, { rank: 2, name: 'Me', score: 2, you: true }], you: { name: 'Me', score: 2 } };
  const game = loadGame({}, action => action === 'start' ? { run: 'ticket' } : table);
  await replies();
  assert.equal(game.elements.trophy.hidden, false);
  game.run('press()');
  playUntil(game, 2);
  wait(game, 4);
  await replies();
  const [action, news] = game.sent.at(-1);
  assert.equal(action, 'finish');
  assert.deepEqual({ ...news }, { player: 'made-up-id', run: 'ticket', score: game.G.score });
  assert.equal(game.elements.standing.textContent, "You're 2nd, 7 behind Ana");
});

test('without a connection the game plays as normal and hides the leaderboard', async () => {
  const game = loadGame();
  await replies();
  game.run('press()');
  playUntil(game, 1);
  wait(game, 4);
  await replies();
  assert.equal(game.G.mode, 'over');
  assert.equal(game.elements.trophy.hidden, true);
  assert.equal(game.elements.standing.hidden, true);
});

test('a refused name is explained, and what you typed stays', async () => {
  const table = { total: 0, rows: [], you: { name: null, score: 0 } };
  const game = loadGame({}, action => action === 'rename' ? { refused: true, ...table } : table);
  await replies();
  game.run('openBoard()');
  await replies();
  game.elements.name.value = 'something rude';
  await game.elements.naming.react.submit({ preventDefault() {} });
  assert.match(game.elements.note.textContent, /pick another/);
  assert.equal(game.elements.note.hidden, false);
  assert.equal(game.elements.name.value, 'something rude');
});

test('nothing behind the open leaderboard can be reached', async () => {
  const game = loadGame({}, () => ({ total: 0, rows: [], you: { name: null, score: 0 } }));
  await replies();
  const behind = () => ['title', 'over', 'buttons'].map(id => game.elements[id].inert);
  game.run('openBoard()');
  assert.deepEqual(behind(), [true, true, true]);
  game.run('closeBoard()');
  assert.deepEqual(behind(), [false, false, false]);
});
