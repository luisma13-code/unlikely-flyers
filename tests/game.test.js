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
// `flags` changes the twists' hidden flags, as an edit to the file would.
function loadGame(saved = {}, server, flags = {}) {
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
    requestAnimationFrame() {}, addEventListener() {}, scrollTo() {}, navigator: {}, devicePixelRatio: 1,
    location: { protocol: 'https:', origin: 'https://game.test', hostname: host, pathname: address }, history: { replaceState(state, title, to) { browser.location.pathname = to; } }
  });
  const flagged = Object.entries(flags).reduce((code, [name, on]) => code.replace(new RegExp(`(const TWISTS = {[^}]*\\b${name}: )\\w+`), `$1${on}`), script);
  vm.runInContext(flagged, browser);
  const read = code => vm.runInContext(code, browser);
  return { G: read('G'), WORLDS: read('WORLDS'), run: read, saved, elements, body, sent, listeners };
}
const replies = () => new Promise(done => setImmediate(done));                   // lets the pretend server answer
// Opens the game from a link, such as a challenge.
let address = '/', host = 'play.unlikely-flyers.workers.dev';
function openLink(path, saved, flags) { address = path; try { return loadGame(saved, null, flags); } finally { address = '/'; } }
const wait = (game, seconds) => { for (let i = 0; i < seconds * 120; i++) game.run('step(STEP)'); };

// Flaps whenever the animal sinks close to the bottom of the next gap, unless the gap after it is lower and it can drop out of
// this one without touching. Flapping there can carry it over the lower gap when a gust pushes up, which is the bot's mistake:
// the gap itself can be passed. Snacks are cleared away, so the score counts gaps.
function playUntil(game, score) {
  game.run(`while (G.mode === 'play' && G.score < ${score}) {
    G.snacks = [];
    const at = G.pillars.findIndex(p => p.x + PILLAR_W + hitX() > flyerX()), next = G.pillars[at], after = G.pillars[at + 1];
    const left = (next.x + PILLAR_W + hitX() - flyerX()) / SPEED;          // seconds until it is clear of this obstacle
    const pull = (rule('gravity') ?? GRAVITY) * (1 + HEAVIER * G.girth + (rule('wind') ?? 0) / GRAVITY);
    const drops = after?.mid > next.mid && G.y + G.vy * left + pull * left ** 2 / 2 < next.bottom - hitY();
    if (!drops && G.y > next.bottom - 38 && G.vy > (G.y > next.bottom + 20 ? -250 : -100)) flap();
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

test('hitting an obstacle ends the run, in every world', () => {
  for (const [i, world] of loadGame().WORLDS.entries()) {
    const game = loadGame();
    game.run(`G.world = ${i}; press(); G.pillars[0].x = flyerX(); G.pillars[0].mid = G.y + 100 + GAP / 2 + G.pillars[0].sway; place(G.pillars[0]); step(STEP)`);
    assert.equal(game.G.mode, 'fall', world.name);
  }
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
  assert.equal(game.saved['unlikely-flyers-twists-best'], String(best));
  wait(game, 1);
  game.run('press()');
  wait(game, 2);
  assert.equal(game.G.best, best);
});

test('every world is complete and draws in every mode', () => {
  const game = loadGame();
  for (const [i, world] of game.WORLDS.entries()) {
    for (const part of ['obstacle', 'back', 'front']) assert.equal(typeof world[part], 'function', `${world.name} needs ${part}`);
    assert.ok(game.run('CHARACTERS').some(c => c.home === world.name && !c.stamps), `${world.name} needs an animal that everyone has`);
    assert.ok(world.twist.says && Object.keys(world.twist).length > 1, `${world.name} needs a twist`);
    assert.equal(typeof game.run('sound')[world.landing], 'function', `${world.name} needs a landing sound`);
    game.run(`G.mode = 'over'; start(true); G.world = ${i}; G.pillars = []; G.made = 0; addPillar(200)`);
    for (const mode of ['ready', 'play', 'fall', 'over']) game.run(`G.mode = '${mode}'; G.gust = { age: 1, way: 1 }; throwMud(); draw()`);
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

test('a sliding finger cannot drag the page, only the text that scrolls', () => {
  const { listeners } = loadGame();
  const slide = place => {
    let stopped = false;
    listeners.touchmove({ cancelable: true, target: { closest: names => names.split(', ').includes(place) }, preventDefault() { stopped = true; } });
    return stopped;
  };
  assert.equal(slide('#stage'), true);
  assert.equal(slide('#rows'), false);
  assert.equal(slide('#twists-help'), false);
  assert.equal(slide('#racks'), false);
});

test('a score can be shared from every world, with a link that brings the friend to the same game', async () => {
  for (const [i, world] of loadGame().WORLDS.entries()) {
    for (const twists of ['on', 'off']) {
      const game = loadGame({ 'unlikely-flyers-twists': twists });
      let shared;
      game.run('navigator').share = async what => { shared = what; };
      game.run(`press(); G.world = ${i}; G.score = 7; G.y = SEA; step(STEP)`);
      assert.equal(game.elements.share.hidden, false);
      await game.elements.share.react.click({ currentTarget: game.elements.share });
      assert.match(shared.text, /7.*Can you beat my score\?/, world.name);
      assert.equal(shared.text.includes('Original game'), twists === 'off');
      const challenge = openLink(new URL(shared.url).pathname, {}).run('challenge');
      assert.deepEqual([challenge.score, challenge.world, challenge.twists], [7, i, twists === 'on']);
    }
  }
});

test('without a share sheet the message is copied, and closing the sheet copies nothing', async () => {
  const game = loadGame(), copied = [], nav = game.run('navigator');
  nav.clipboard = { writeText: async text => { copied.push(text); } };
  nav.share = async () => { throw Object.assign(new Error(), { name: 'AbortError' }); };
  game.run('press(); G.score = 4; G.y = SEA; step(STEP)');
  const click = () => game.elements.share.react.click({ currentTarget: game.elements.share });
  await click();
  assert.equal(copied.length, 0);
  delete nav.share;
  await click();
  assert.match(copied[0], /Can you beat my score\? https:\/\/game\.test\/beat\/4\//);
  assert.match(game.elements['share-says'].textContent, /Copied/);
});

test('a challenge uses the game it was scored in, without changing the setting', () => {
  const saved = { 'happy-walrus-best': '5' };
  const game = openLink('/beat/2/pig/original', saved);
  assert.equal(game.G.twists, false);
  assert.equal(game.G.best, 5);
  assert.equal(game.WORLDS[game.G.world].name, 'Farm');
  assert.match(game.elements.dare.textContent, /scored 2 in the original game/);
  assert.equal(saved['unlikely-flyers-twists'], undefined);
  game.elements.twists.react.click();
  assert.equal(game.elements.dare.hidden, true, 'the score does not compare with the other game');
});

test('a challenge lasts until it is beaten, and a level score does not beat it', () => {
  const game = openLink('/beat/2/pig', {});
  game.run('press()');
  playUntil(game, 2);
  game.run('G.y = SEA; step(STEP)');
  assert.match(game.elements.verdict.textContent, /1 more to beat/);
  wait(game, 1);
  game.run('press()');
  playUntil(game, 3);
  game.run('cheer()');
  assert.equal(game.elements.target.textContent, 'You beat 2!');
  game.run('G.y = SEA; step(STEP)');
  assert.match(game.run('dareText()'), /You scored 2, I scored 3/);
  wait(game, 1);
  game.run('press()');
  assert.equal(game.run('challenge'), null);
  assert.equal(game.run('location').pathname, '/');
  assert.equal(game.elements.target.hidden, true);
});

test('a dare keeps its animal on every try', () => {
  const game = openLink('/beat/50/sloth', {});
  for (let i = 0; i < 12; i++) {
    game.run('press()');
    assert.equal(game.WORLDS[game.G.world].name, 'Jungle');
    game.run('G.y = SEA; step(STEP)'); wait(game, 1);
  }
});

test('after a dare is beaten, the player is back in their own game', () => {
  for (const [link, own] of [['/beat/1/pig/original', 'on'], ['/beat/1/pig', 'off']]) {
    const game = openLink(link, { 'unlikely-flyers-twists': own, 'happy-walrus-best': '30', 'unlikely-flyers-twists-best': '40' });
    assert.equal(game.G.twists, own !== 'on');
    game.run('press(); G.score = 1; G.y = SEA; step(STEP)'); wait(game, 1);
    game.run('press()');
    assert.equal(game.G.twists, own !== 'on', 'still on while the dare is');
    game.run('G.score = 2; G.y = SEA; step(STEP)'); wait(game, 1);
    game.run('press()');
    assert.equal(game.G.twists, own === 'on');
    assert.equal(game.G.best, own === 'on' ? 40 : 30);
  }
});

test('the word that a dare was copied stays until the next run', async () => {
  const game = loadGame();
  game.run('navigator').clipboard = { writeText: async () => {} };
  game.run('press(); G.score = 4; G.y = SEA; step(STEP)'); wait(game, 1);
  await game.elements.share.react.click({ currentTarget: game.elements.share });
  game.run('ui()');                                                 // as when the leaderboard answers
  assert.match(game.elements['share-says'].textContent, /Copied/);
  game.run('press(); G.score = 4; G.y = SEA; step(STEP)');
  assert.equal(game.elements['share-says'].textContent, 'Dare a friend');
});

test('every character has a line for sharing, and the server knows it', async () => {
  const { challengePage } = await import('../src/challenge.js');
  const game = loadGame();
  for (const { id, home } of game.run('CHARACTERS')) {
    assert.match(game.run(`BRAGS.${id}(7)`), /7/, `${id} is missing from BRAGS`);
    assert.ok(challengePage(html, { origin: 'https://game.test', pathname: `/beat/5/${id}` }), `${id} is missing from WHO in src/challenge.js`);
    if (home) assert.ok(game.WORLDS.some(w => w.name === home), `${id} needs a world`);
  }
});

test('a dare link still works with capitals or a slash at the end', () => {
  for (const path of ['/beat/5/pig/', '/Beat/5/Pig', '/beat/5/pig/original/']) assert.equal(openLink(path, {}).run('challenge')?.score, 5, path);
});

test('a broken challenge link is a normal game', () => {
  for (const path of ['/', '/beat/', '/beat/0/pig', '/beat/99999/pig', '/beat/5/cat', '/beat/5/pig/x']) assert.equal(openLink(path, {}).run('challenge'), null, path);
});

test('with every twist flagged off, a challenge from the twists game is a normal game', () => {
  const none = { quirks: false, snacks: false, ghosts: false, daily: false, rewards: false, decor: false, modes: false, powers: false };
  assert.equal(openLink('/beat/5/pig', {}, none).G.twists, false);
  assert.equal(openLink('/beat/5/pig', {}, none).run('challenge'), null);
  assert.equal(openLink('/beat/5/pig/original', {}, none).run('challenge').score, 5);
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

for (const [name, saved] of [['with twists', {}], ['in the original game', { 'unlikely-flyers-twists': 'off' }]]) {
  test(`the gaps can always be beaten ${name}: a simple bot clears 100 obstacles, 20 times`, () => {
    for (let i = 0; i < 20; i++) {
      const game = loadGame({ ...saved });
      game.run('press()');
      playUntil(game, 100);
      assert.equal(game.G.score, 100, `crashed in ${game.WORLDS[game.G.world].name}`);
    }
  });
}

test('the steepest drop and climb can be flown at any moment of a gust, up or down', () => {
  const game = loadGame();
  for (const [first, second] of [[250, 415], [415, 250]]) for (const way of [-1, 1]) for (let age = -2.5; age < .6; age += .05) {
    game.run(`G.mode = 'over'; start(true); G.world = 0; G.made = 1; G.seams = []; G.pillars = [];
      for (const [i, mid] of [${first}, ${second}, ${second}].entries()) {
        const p = { x: flyerX() + 110 + i * SPACING, mid, world: 0, sway: 0, passed: false, seed: 0 };
        place(p); G.pillars.push(p);
      }
      G.y = ${first}; G.vy = 0; G.gust = { age: ${age}, way: ${way} }`);
    playUntil(game, 2);
    assert.equal(game.G.score, 2, `from ${first} to ${second}, wind ${way} at ${age.toFixed(2)}`);
  }
});

test('everyone finds their own snack, and it plays the same as any other', () => {
  const { CHARACTERS, SNACKS } = loadGame().run('({ CHARACTERS, SNACKS })');
  assert.deepEqual(Object.keys(SNACKS).filter(name => !CHARACTERS.some(c => c.snack === name)), [], 'a snack nobody eats');
  for (const { id, home, snack } of CHARACTERS) {
    assert.equal(typeof SNACKS[snack]?.draw, 'function', `the ${id} needs a snack`);
    const game = loadGame();
    game.run(`G.world = WORLDS.findIndex(w => w.name === '${home}'); chosen.cast['${home}'] = byId('${id}'); press()`);
    game.run(`var drawn = []; for (const [name, it] of Object.entries(SNACKS)) it.draw = () => drawn.push(name)`);
    game.run('G.snacks = [{ x: 300, y: 300, world: G.world }]; draw()');
    assert.deepEqual([...game.run('drawn')], [snack], id);
    feed(game);
    assert.deepEqual([game.G.score, game.G.chonk, game.G.bits[0].colour], [2, 1, SNACKS[snack].crumbs], id);
  }
});

// Puts a snack right on the animal in one world, and lets it eat.
const feed = game => game.run(`G.snacks = [{ x: flyerX(), y: G.y, world: G.world }]; step(STEP)`);

test('a snack gives 2 points and one level of chonk, once, in every world', () => {
  for (const [i, world] of loadGame().WORLDS.entries()) {
    const game = loadGame();
    game.run(`G.world = ${i}; press()`);
    feed(game);
    game.run('step(STEP); draw()');
    assert.deepEqual([game.G.score, game.G.chonk, game.G.snacks.length], [2, 1, 0], world.name);
    assert.equal(game.elements.score.textContent, 2);
  }
});

test('chonk makes the animal bigger and heavier, up to a limit', () => {
  const game = loadGame();
  game.run('G.world = 2; press()');
  const size = game.run('hitY()'), max = game.run('CHONK_MAX');
  for (let i = 0; i < max + 2; i++) feed(game);
  assert.equal(game.G.chonk, max);
  assert.equal(game.G.score, (max + 2) * 2, 'a full animal still gets the points');
  game.run('G.girth = G.chonk');
  assert.ok(game.run('hitY()') > size * 1.3);
  const fall = girth => game.run(`G.y = 200; G.vy = 0; G.chonk = G.girth = ${girth}; step(STEP); G.vy`);
  assert.ok(fall(max) > fall(0) * 1.2);
});

test('a hint gets its full time before the next one shows', () => {
  const game = loadGame();
  game.run('G.world = 0; press(); G.chonk = CHONK_MAX - 1');
  const { quirk } = game.elements, hint = game.WORLDS[0].twist.says;
  feed(game);
  assert.equal(quirk.textContent, hint);
  game.run('G.t = G.sayUntil; step(STEP)');
  assert.equal(quirk.textContent, 'Maximum chonk!');
  assert.equal(quirk.hidden, false);
  game.run('G.world = 1; enter(); ui()');
  assert.equal(quirk.textContent, game.WORLDS[1].twist.says, 'a new world goes first');
  game.run('G.t = G.sayUntil; step(STEP)');
  assert.equal(quirk.hidden, true);
});

test('every third gap without a snack takes one level off, and a snack starts the count again', () => {
  const game = loadGame();
  game.run('press(); G.chonk = 2; digest(); digest()');
  assert.equal(game.G.chonk, 2);
  feed(game);
  game.run('digest(); digest()');
  assert.equal(game.G.chonk, 3);
  game.run('digest()');
  assert.equal(game.G.chonk, 2);
  game.run('for (let i = 0; i < 20; i++) digest()');
  assert.equal(game.G.chonk, 0);
});

test('the fullest animal can still beat the gaps: 100 obstacles, 20 times', () => {
  for (let i = 0; i < 20; i++) {
    const game = loadGame();
    game.run('press(); digest = () => {}; G.chonk = CHONK_MAX');
    playUntil(game, 100);
    assert.equal(game.G.score, 100, `crashed in ${game.WORLDS[game.G.world].name}`);
  }
});

test('snacks are a detour, never follow each other directly, and stay clear of the clouds', () => {
  const game = loadGame();
  game.run('press(); G.snacks = []; for (let i = 0; i < 400; i++) addPillar(G.pillars.at(-1).x + SPACING)');
  const { snacks, seams, pillars } = game.G;
  assert.ok(snacks.length > 100);
  for (const [i, s] of snacks.entries()) {
    const next = pillars.findIndex(p => p.x > s.x), line = (pillars[next - 1].mid + pillars[next].mid) / 2;
    const off = Math.abs(s.y - line);
    assert.ok(off > 109.9 && off < 140.1, `${off} from the straight line`);
    assert.ok(s.y >= 60 && s.y <= game.run('SEA') - 60);
    assert.equal(s.world, pillars[next].world);
    assert.ok(!i || s.x - snacks[i - 1].x > 500);
    assert.ok(seams.every(c => Math.abs(c.x - s.x) > 100));
  }
});

test('snacks are rarely eaten by accident', () => {
  let eaten = 0, passed = 0;
  for (let i = 0; i < 10; i++) {
    const game = loadGame();
    game.run('press(); var ate = 0, eatIt = eat; eat = s => { ate++; eatIt(s); }; var seen = new Set()');
    game.run(`while (G.mode === 'play' && G.made < 100) {
      const next = G.pillars.find(p => p.x + PILLAR_W + 25 > flyerX());
      for (const s of G.snacks) if (s.x < flyerX() + 60) seen.add(s);
      if (G.y > next.bottom - 38 && G.vy > (G.y > next.bottom + 20 ? -250 : -100)) flap();
      step(STEP);
    }`);
    eaten += game.run('ate'); passed += game.run('seen.size');
  }
  assert.ok(passed > 200);
  assert.ok(eaten / passed < .15, `${eaten} of ${passed} eaten by a bot that ignores them`);
});

// ---------- Power-ups ----------
const POWER_KINDS = ['gold', 'berry', 'magnet', 'bubble', 'snail'];
// Starts a run with an empty course, and puts a power-up right on the animal.
function withPower(kind, saved) {
  const game = loadGame(saved);
  game.run('G.world = 0; press(); wind = () => 0; G.y = 300; G.vy = 0; G.pillars = []; addPillar(flyerX() + 600)');
  take(game, kind);
  return game;
}
const take = (game, power) => game.run(`G.snacks = [{ x: flyerX(), y: G.y, world: G.world, power: '${power}' }]; step(STEP)`);
// Keeps the animal in the air for some seconds, or until something is no longer so.
const hover = (game, seconds, as = 'true') => game.run(`{ let n = 0; while (n < ${seconds} * 120 && G.mode === 'play' && ${as}) { G.y = 300; G.vy = 0; G.snacks = []; step(STEP); n++; } n / 120 }`);
// An obstacle that is solid where the animal hovers, right in front of it.
const wall = game => game.run('G.pillars = [{ x: flyerX() + 60, mid: 480, world: 0, sway: 0, passed: false, seed: 0, before: 0 }]; place(G.pillars[0])');

test('power-ups show up every 10 gaps or so, in place of a snack, and the golden one is the rarest', () => {
  const seen = {};
  for (let i = 0; i < 24; i++) {
    const game = loadGame();
    game.run('press(); G.snacks = []; for (let i = 0; i < 400; i++) addPillar(G.pillars.at(-1).x + SPACING)');
    const { pillars, snacks } = game.G, powers = snacks.filter(s => s.power);
    const at = powers.map(s => pillars.findIndex(p => p.x > s.x));
    assert.ok(at[0] >= 6 && at[0] <= 12, `the first one at ${at[0]}`);
    for (let k = 1; k < at.length; k++) {
      assert.ok(at[k] - at[k - 1] >= 10 && at[k] - at[k - 1] <= 16, `${at[k] - at[k - 1]} gaps apart`);
      assert.notEqual(powers[k].power, powers[k - 1].power);
    }
    for (const s of powers) seen[s.power] = (seen[s.power] ?? 0) + 1;
  }
  assert.deepEqual(Object.keys(seen).sort(), [...POWER_KINDS].sort());
  const others = POWER_KINDS.slice(1).reduce((sum, kind) => sum + seen[kind], 0) / 4;             // together, so chance can't upset it
  assert.ok(seen.gold < others, `gold: ${seen.gold}, the others: ${others} each`);
});

test('a power-up gives no points, and every kind draws in every world', () => {
  for (const kind of POWER_KINDS) for (let world = 0; world < 5; world++) {
    const game = loadGame();
    game.run(`G.world = ${world}; press(); G.snacks = [{ x: 300, y: 300, world: ${world}, power: '${kind}' }]; draw()`);
    take(game, kind);
    game.run('draw(); if (G.power) G.power.left = .5; draw(); G.safe = { left: 1 }; draw()');
    assert.deepEqual([game.G.score, game.G.chonk, game.G.eaten, game.G.snacks.length], [0, 0, 0, 0]);
  }
});

test('there are no power-ups in the daily challenge, the Christmas modes or the original game', () => {
  const many = 'for (let i = 0; i < 100; i++) addPillar(G.pillars.at(-1).x + SPACING); G.snacks.some(s => s.power)';
  const start = game => { game.run('press()'); return game.run(many); };
  assert.equal(start(loadGame()), true);
  assert.equal(start(loadGame({ 'unlikely-flyers-twists': 'off' })), false);
  assert.equal(start(loadGame({}, null, { powers: false })), false);
  assert.equal(start(openDaily('2026-12-25')), false);
  const merry = loadGame(); merry.run("today = () => '2026-12-25'; takeMode('delivery')");
  assert.equal(start(merry), false);
});

test('the golden snack lasts 5 seconds, passes through obstacles and still counts them', () => {
  const game = withPower('gold');
  wall(game);
  const lasted = hover(game, 20, "using('gold')");
  assert.ok(lasted >= 4.9 && lasted < 6.6, `${lasted} s`);
  assert.equal(game.G.mode, 'play');
  assert.ok(game.G.gaps >= 1);
  wall(game); hover(game, 2);
  assert.equal(game.G.mode, 'fall', 'solid again');
});

test('gold and berry end only just after an obstacle, however full the animal is', () => {
  for (const kind of ['gold', 'berry']) for (let i = 0; i < 40; i++) {
    const game = withPower(kind);
    game.run(`G.chonk = G.girth = CHONK_MAX; digest = () => {}; G.pillars = []; addPillar(flyerX() + ${i * 7}); hits = () => false`);
    hover(game, 20, 'G.power');
    assert.equal(game.G.power, null);
    const room = game.run(`Math.min(...G.pillars.map(p => p.x > flyerX() ? p.x - flyerX() : Infinity))`);
    assert.ok(room > 140, `${kind}: the next obstacle is ${room} away`);
    assert.ok(game.run('G.pillars.every(p => p.x > flyerX() || p.x + PILLAR_W < flyerX() - 33)'), 'inside an obstacle');
  }
});

test('when the golden snack ends, the next gap can still be reached, from the top, the middle or the ground, in every world', () => {
  let stuck = 0, ended = 0;
  for (let world = 0; world < 5; world++) for (const y of [26, 150, 300, 450, 545]) for (let i = 0; i < 20; i++) {
    const game = loadGame();
    game.run(`G.world = ${world}; press(); wind = () => 0; G.made = 1; G.pillars = []; addPillar(flyerX() + 200); G.chonk = G.girth = ${i % 6}; digest = () => {}; G.power = { kind: 'gold', left: .1 }`);
    game.run(`for (let n = 0; n < 6000 && G.power; n++) { globalThis.left = G.power.left; G.made = 2; G.y = ${y}; G.vy = 0; G.snacks = []; step(STEP); }`);
    assert.equal(game.G.power, null, 'it must end');
    assert.ok(game.run('left') > -9, 'and not much too late');
    if (game.run('left < -OVERTIME')) continue;                    // it waited long enough for someone who never leaves the ground
    ended++;
    // Tries many ways to fly on: tap whenever the animal is below some height, at most 8 times a second.
    const found = game.run(`{
      const keep = JSON.stringify({ y: G.y, vy: G.vy, t: G.t, pillars: G.pillars }), gaps = G.gaps;
      let ok = false;
      for (let low = -10; low <= 80 && !ok; low += 10) {
        Object.assign(G, JSON.parse(keep), { gaps, mode: 'play', snacks: [] });
        const p = G.pillars.find(p => p.x > flyerX());
        for (let n = 0, wait = 0; G.mode === 'play' && p.x + PILLAR_W > flyerX() - 34 && n < 400; n++) {
          G.made = 2; G.snacks = []; wait -= STEP;
          if (wait <= 0 && G.y > (p.top + p.bottom) / 2 + low) { flap(); wait = .125; }
          step(STEP);
        }
        ok = G.mode === 'play';
      }
      ok }`);
    if (!found) stuck++;
  }
  assert.ok(ended > 450, `only ${ended} ended in time`);
  assert.equal(stuck, 0, `${stuck} of ${ended} had no way out`);
});

test('a power-up says what it does right away, even while another hint is up', () => {
  const game = loadGame();
  game.run('G.world = 0; press()');
  assert.equal(game.elements.quirk.textContent, game.WORLDS[0].twist.says);
  take(game, 'snail');
  assert.equal(game.elements.quirk.textContent, 'Slow motion!');
});

test('the berry makes everyone a quarter of their usual size, then the chonk is back', () => {
  const game = loadGame();
  game.run('G.world = 0; press(); wind = () => 0; hits = () => false');
  const usual = game.run('hitY()');
  game.run('digest = () => {}; G.chonk = G.girth = 4');
  const full = game.run('hitY()');
  take(game, 'berry'); hover(game, 1);
  assert.ok(Math.abs(game.run('hitY()') / usual - .25) < 1e-9);
  const lasted = 1 + hover(game, 20, 'G.power');
  assert.ok(lasted >= 7.9 && lasted < 9.6, `${lasted} s`);
  hover(game, .5);
  assert.ok(Math.abs(game.run('hitY()') - full) < 1e-9);
});

test('the magnet pulls every snack in reach until maximum chonk, and is not offered after that', () => {
  const game = withPower('magnet');
  game.run('digest = () => {}');
  for (let n = 1; n <= 5; n++) {
    assert.ok(game.run("using('magnet')"));
    game.run(`G.snacks = [{ x: flyerX() + 200, y: ${n % 2 ? 60 : 500}, world: 0 }]; hits = () => false`);
    for (let i = 0; i < 240 && game.G.snacks.length; i++) game.run('G.y = 300; G.vy = 0; step(STEP)');
    assert.equal(game.G.chonk, n);
  }
  assert.equal(game.G.power, null, 'it ends at maximum chonk');
  game.run('G.pillars = []; G.snacks = []; for (let i = 0; i < 400; i++) addPillar(i * SPACING)');
  assert.ok(game.G.snacks.some(s => s.power) && !game.G.snacks.some(s => s.power === 'magnet'));
  game.run("G.chonk = 4; G.snacks = [{ x: flyerX(), y: G.y, world: 0 }, { x: 900, y: 300, world: 0, power: 'magnet' }]; step(STEP)");
  assert.equal(game.G.snacks[0].power, 'bubble', 'one already on its way turns into something useful');
});

test('with the magnet there is a snack at every gap, except at a cloud', () => {
  const game = withPower('magnet');
  game.run('G.snacks = []; G.pillars = []; G.made = 1; for (let i = 0; i < 9; i++) addPillar(i * SPACING)');
  assert.equal(game.G.snacks.length, 8);
});

test('the bubble takes one hit from an obstacle or the ground, and only one', () => {
  const game = withPower('bubble');
  hover(game, 3); wall(game); hover(game, 1.2);
  assert.deepEqual([game.G.mode, game.G.bubble], ['play', false]);
  game.run('G.pillars = []; addPillar(flyerX() + 500); step(STEP)');
  assert.equal(game.G.safe, null);
  wall(game); hover(game, 2);
  assert.equal(game.G.mode, 'fall');
  const low = withPower('bubble');
  low.run('G.y = SEA');
  low.run('step(STEP)');
  assert.deepEqual([low.G.mode, low.G.bubble], ['play', false]);
  assert.ok(low.G.vy < 0, 'it bounces');
  wait(low, 3);
  assert.equal(low.G.mode, 'over');
});

test('after a bubble pops, nobody stays safe for long, not even at the very top', () => {
  for (let world = 0; world < 5; world++) for (let i = 0; i < 20; i++) {
    const game = loadGame();
    game.run(`G.world = ${world}; press(); wind = () => 0; popBubble()`);
    const lasted = game.run(`{ let n = 0; while (G.safe && n < 2400) { G.made = 2; G.y = 26; G.vy = 0; G.snacks = []; step(STEP); n++; } n / 120 }`);
    assert.ok(lasted < 4.8, `${lasted} s in ${game.WORLDS[world].name}`);
  }
});

test('a bubble stays while another power-up is on, and is not offered twice', () => {
  const game = withPower('bubble');
  take(game, 'gold'); wall(game); hover(game, 1);
  assert.deepEqual([game.G.bubble, game.run("using('gold')")], [true, true], 'gold goes through without popping it');
  game.run('G.power = null; G.snacks = []; for (let i = 0; i < 400; i++) addPillar(G.pillars.at(-1).x + SPACING)');
  assert.ok(game.G.snacks.some(s => s.power) && !game.G.snacks.some(s => s.power === 'bubble'));
});

test('slow motion halves the speed of everything for 5 seconds, and flies the same', () => {
  const game = withPower('snail');
  game.run('G.pillars = []; addPillar(flyerX() + 2000)'); hover(game, .5);
  const far = () => { const from = game.G.scroll; hover(game, 1); return game.G.scroll - from; };
  assert.ok(Math.abs(far() - 175 / 2) < 1);
  const lasted = 1.5 + hover(game, 20, 'G.power');
  assert.ok(Math.abs(lasted - 5) < .05, `${lasted} s`);
  hover(game, .5);
  assert.ok(Math.abs(far() - 175) < 1);
  for (let i = 0; i < 10; i++) {
    const slow = loadGame();
    slow.run("press(); runPower = () => { G.slow = 1; }");
    playUntil(slow, 40);
    assert.equal(slow.G.score, 40, `crashed in ${slow.WORLDS[slow.G.world].name}`);
  }
});

test('a crash or a new run ends every power-up', () => {
  for (const kind of POWER_KINDS.filter(kind => kind !== 'bubble')) {
    const game = withPower(kind);
    hover(game, .6); wait(game, 6);
    assert.deepEqual([game.G.mode, game.G.power], ['over', null], kind);
    game.run('start(true)');
    assert.deepEqual([game.G.power, game.G.bubble, game.G.safe, game.G.tiny, game.G.slow], [null, false, null, 0, 0], kind);
  }
});

test('a preview can pick which power-up shows up, and the live game cannot', () => {
  const live = loadGame();
  assert.equal(live.elements['power-picks'].hidden, true);
  live.elements['only-gold'].react.click();
  assert.equal(live.run('onlyPower'), null);
  host = 'some-branch-play.unlikely-flyers.workers.dev';
  let game;
  try { game = loadGame(); } finally { host = 'play.unlikely-flyers.workers.dev'; }
  assert.equal(game.elements['power-picks'].hidden, false);
  game.elements['only-gold'].react.click();
  assert.equal(game.elements['only-gold'].attributes['aria-pressed'], true);
  game.run('press(); for (let i = 0; i < 60; i++) addPillar(G.pillars.at(-1).x + SPACING)');
  const kinds = game.G.snacks.filter(s => s.power).map(s => s.power);
  assert.ok(kinds.length > 10 && kinds.every(kind => kind === 'gold'));
});

test('a new run starts slim, and so does the title after changing the setting', () => {
  const game = loadGame();
  game.run('press()');
  feed(game); feed(game);
  wait(game, 4);
  assert.equal(game.G.mode, 'over');
  assert.ok(game.G.girth > 1, 'still round on the score card');
  game.elements.twists.react.click();
  assert.deepEqual([game.G.chonk, game.G.girth, game.G.snacks.length], [0, 0, 0]);
  game.elements.twists.react.click();
  game.run('G.chonk = G.girth = 3; start(true)');
  assert.deepEqual([game.G.chonk, game.G.girth], [0, 0]);
});

// Drops the animal through open air in one world for a while, and says how far it fell.
function drop(world, saved = {}) {
  const game = loadGame({ ...saved });
  game.run(`G.world = WORLDS.findIndex(w => w.name === '${world}'); press(); G.y = 100; G.vy = 0`);
  wait(game, .4);
  return game.G.y - 100;
}

test('the elephant is heavy and space has low gravity, but only with twists', () => {
  const off = { 'unlikely-flyers-twists': 'off' };
  assert.ok(drop('Savanna') > drop('Farm') + 5);
  assert.ok(drop('Space') < drop('Farm') - 20);
  for (const { name } of loadGame().WORLDS) assert.equal(drop(name, off), drop('Farm', off), name);
});

test('gusts are seen before they push, up or down', () => {
  const game = loadGame();
  for (const way of [-1, 1]) {
    game.run(`G.world = 0; G.gust = { age: 0, way: ${way} }`);
    assert.equal(game.run('wind(GUST_WARNING / 2)'), 0, 'only a warning at first');
    assert.equal(Math.sign(game.run('wind(GUST_WARNING)')), way);
  }
});

test('the wind stops when the run ends, in the air or in the sea', () => {
  for (const end of ['crash()', 'G.y = SEA; step(STEP)']) {
    const game = loadGame();
    game.run(`G.world = 0; press(); G.gust = { age: 1, way: 1 }; ${end}`);
    assert.notEqual(game.G.mode, 'play');
    assert.equal(game.G.gust, null, end);
  }
});

test('vines move, and their gaps keep their size and stay on screen', () => {
  const game = loadGame();
  game.run('G.world = 3; press()');
  const tops = [];
  for (let i = 0; i < 400; i++) {
    game.run('G.t += 1 / 60; place(G.pillars[0])');
    const { top, bottom } = game.G.pillars[0];
    tops.push(top);
    assert.ok(Math.abs(bottom - top - game.run('GAP')) < .001);
    assert.ok(top > 40 && bottom < game.run('SEA') - 40);
  }
  assert.ok(Math.max(...tops) - Math.min(...tops) > 40);
});

test('mud never lands on the pig or hides a whole gap, and washes off', () => {
  const game = loadGame();
  assert.ok(game.run('MUD_R * 2 < GAP'));
  game.run('G.world = 2; press(); for (let i = 0; i < 200; i++) throwMud()');
  assert.ok(game.G.mud.every(m => m.x - game.run('MUD_R') > game.run('flyerX() + HIT_RX')));
  wait(game, 3);
  assert.ok(game.G.mud.length < 3);
});

test('without twists nothing sways, blows, splats or tempts, and nothing is announced', () => {
  const game = loadGame({ 'unlikely-flyers-twists': 'off' });
  game.run('press()');
  assert.equal(game.elements.chonk.hidden, true);
  for (let n = 1; n <= 50; n++) {
    assert.equal(game.G.snacks.length, 0);
    playUntil(game, n);
    assert.equal(game.G.gust, null);
    assert.equal(game.G.mud.length, 0);
    assert.ok(game.G.pillars.every(p => !p.sway));
    assert.equal(game.elements.quirk.hidden, true);
  }
});

test('every twist is on for everyone, unless its hidden flag is off', () => {
  assert.deepEqual({ ...loadGame().run('TWISTS') }, { quirks: true, snacks: true, ghosts: true, daily: true, rewards: true, decor: true, modes: true, powers: true });
  for (const quirks of [true, false]) for (const snacks of [true, false]) {
    const game = loadGame({}, undefined, { quirks, snacks, powers: false });
    assert.deepEqual({ ...game.run('TWISTS') }, { quirks, snacks, ghosts: true, daily: true, rewards: true, decor: true, modes: true, powers: false });
    game.run('G.world = 4; press()');
    const label = JSON.stringify({ quirks, snacks });
    assert.equal(game.run("rule('gravity')"), quirks ? 900 : undefined, label);
    assert.equal(game.elements.quirk.hidden, !quirks, label);
    assert.equal(game.elements.chonk.hidden, !snacks, label);
    assert.equal(game.elements['help-quirks'].hidden, !quirks, label);
    assert.equal(game.elements['help-snacks'].hidden, !snacks, label);
    game.run('for (let i = 0; i < 60; i++) addPillar(G.pillars.at(-1).x + SPACING)');
    assert.equal(game.G.snacks.length > 0, snacks, label);
    assert.equal(game.G.pillars.some(p => p.sway), quirks, label);
  }
});

test('with every flag off, only the original game is left, and no switch', () => {
  const game = loadGame({ 'happy-walrus-best': '12' }, undefined, { quirks: false, snacks: false, ghosts: false, daily: false, rewards: false, decor: false, modes: false, powers: false });
  assert.equal(game.G.twists, false);
  assert.equal(game.G.best, 12);
  assert.equal(game.elements.gear.hidden, true);
});

test('the setting is remembered, and each game keeps its own best score', () => {
  const saved = { 'happy-walrus-best': '12' };
  const game = loadGame(saved);
  assert.equal(game.G.twists, true, 'on for everyone at first');
  assert.equal(game.G.best, 0);
  game.elements.gear.react.click();
  assert.equal(game.elements.settings.hidden, false);
  game.elements.twists.react.click();
  assert.equal(game.elements.twists.attributes['aria-checked'], false);
  assert.equal(game.G.best, 12, 'scores from before the twists belong to the original game');
  assert.equal(loadGame(saved).G.twists, false);
});

test('the setting is out of reach during a run, and changing it afterwards goes back to the title', () => {
  const game = loadGame();
  game.run('press()');
  assert.equal(game.elements.gear.hidden, true);
  wait(game, 3);
  assert.equal(game.G.mode, 'over');
  assert.equal(game.elements.gear.hidden, false);
  game.elements.twists.react.click();
  assert.equal(game.G.mode, 'ready');
  game.run('draw(); press()');
  assert.equal(game.G.mode, 'play');
});

test('a run counts for the game it was played in, even if the setting changes before it is sent', async () => {
  let give;
  const table = { total: 0, rows: [], you: { name: null, score: 0 } };
  const game = loadGame({}, action => action === 'start' ? new Promise(done => { give = done; }) : table);
  game.run('press()');
  playUntil(game, 1);
  wait(game, 4);
  await replies();
  game.elements.twists.react.click();
  give({ run: 'ticket' });
  await replies();
  const [, news] = game.sent.find(([action]) => action === 'finish');
  assert.equal(news.twists, true);
  assert.equal(game.sent.findLast(([action]) => action === 'show')[1].twists, false);
});

// Opens the daily challenge on a given day. `width` is the screen's, in pixels.
function openDaily(day, { width = 390, saved = {}, server, link = true } = {}) {
  address = link ? '/daily' : '/';
  try {
    const game = loadGame(saved, server);
    game.setDay = next => game.run(`today = () => '${next}'`);
    game.setDay(day);
    game.run(`$('c').clientWidth = ${width}; resize()`);
    if (link) game.run('takeDaily(); ui()'); else game.elements.daily.react.click({ currentTarget: game.elements.daily });
    return game;
  } finally { address = '/'; }
}
// Plays a run with a bot that never crashes, and writes down everything that depends on luck, with the time it happened.
function diary(game, rate = 120) {
  game.run(`var log = [], met = new Set(); hits = () => false; press()`);
  return JSON.parse(game.run(`{
    const began = G.t, at = () => Math.round((G.t - began) * 20) / 20;
    let gust = null, mud = 0;
    while (G.t - began < 100) {
      const next = G.pillars.find(p => p.x + PILLAR_W + 25 > flyerX());
      if (G.y > next.bottom - 38 && G.vy > -100) flap();
      step(1 / ${rate});
      for (const p of G.pillars) if (p.passed && !met.has(p)) { met.add(p); log.push(['gap', WORLDS[p.world].name, Math.round(p.top)]); }
      for (const s of G.snacks) if (s.x < flyerX() + 100 && !met.has(s)) { met.add(s); log.push(['snack', Math.round(s.y)]); }
      if (G.gust && G.gust !== gust) log.push(['gust', G.gust.way, Math.round(G.gust.age * 5)]);
      gust = G.gust;
      const last = G.mud.at(-1);
      if (last && !met.has(last)) { met.add(last); log.push(['mud', Math.round(last.y / 5)]); }
    }
    JSON.stringify(log);
  }`));
}

test('the daily challenge is the same run for everyone, on any screen and at any moment', () => {
  // Five days in a row, so that every world gets its turn to be the first.
  for (const day of ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']) {
    const first = diary(openDaily(day));
    for (const kind of ['gap', 'snack', 'gust', 'mud']) assert.ok(first.some(([what]) => what === kind), `no ${kind} on ${day}`);
    const wide = openDaily(day, { width: 1900 });
    wait(wide, 7.3);                                                // a while on the title screen
    // Something can happen a hair earlier or later on another screen, so compare each kind on its own.
    const only = (log, kind) => log.filter(([what]) => what === kind);
    const again = diary(wide);
    for (const kind of ['gap', 'snack', 'gust', 'mud']) {
      const [a, b] = [only(first, kind), only(again, kind)], n = Math.min(a.length, b.length);
      assert.ok(Math.abs(a.length - b.length) <= 1);
      assert.deepEqual(a.slice(0, n), b.slice(0, n), `${kind} on ${day}`);
    }
  }
});

test('trying again gives the same run, and another day gives another', () => {
  const course = game => game.run('JSON.stringify([G.world, G.pillars.map(p => [p.mid, p.seed])])');
  const game = openDaily('2026-12-23');
  const extend = () => game.run('for (let i = 0; i < 20; i++) addPillar(G.pillars.at(-1).x + SPACING)');
  game.run('press()'); extend();
  const first = course(game);
  game.run('G.y = SEA; step(STEP)'); wait(game, 1);
  game.run('press()'); extend();
  assert.equal(course(game), first);
  game.setDay('2026-12-24');
  game.run('G.y = SEA; step(STEP)'); wait(game, 1);
  game.run('press()'); extend();
  assert.equal(game.G.daily, '2026-12-24', 'past midnight, the next run is the new day');
  assert.notEqual(course(game), first);
});

test('every daily challenge can be beaten: a simple bot clears 60 obstacles, 30 days in a row', () => {
  for (let i = 1; i <= 30; i++) {
    const game = openDaily(`2027-01-${String(i).padStart(2, '0')}`);
    game.run('press()');
    playUntil(game, 60);
    assert.equal(game.G.score, 60, `crashed on day ${i}`);
  }
});

test('the daily challenge keeps its own best score for the day, and leaves the others alone', () => {
  const saved = { 'unlikely-flyers-twists-best': '40' };
  const game = openDaily('2026-12-23', { saved, link: false });
  assert.equal(game.G.best, 0);
  assert.equal(game.elements.day.hidden, false);
  assert.equal(game.elements['day-name'].textContent, 'Today is Wobble Day 🪀');
  game.run('press(); G.score = 6; G.y = SEA; step(STEP)');
  assert.equal(game.G.best, 6);
  assert.equal(game.elements['best-says'].textContent, 'Best today');
  assert.equal(openDaily('2026-12-23', { saved }).G.best, 6);
  assert.equal(openDaily('2026-12-24', { saved }).G.best, 0, 'a new day starts from nothing');
  const swap = () => game.elements.swap.react.click({ currentTarget: game.elements.swap });
  swap();
  assert.equal(game.G.mode, 'over', 'a late flap must not skip the score');
  wait(game, 1);
  swap();
  assert.deepEqual([game.G.mode, game.G.daily, game.G.best], ['ready', null, 40]);
  assert.equal(saved['unlikely-flyers-twists-best'], '40');
});

test('the daily link opens the challenge without changing the setting, and leaving it brings back the own game', () => {
  const saved = { 'unlikely-flyers-twists': 'off', 'happy-walrus-best': '12' };
  address = '/daily';
  const game = loadGame(saved);
  address = '/';
  assert.ok(game.G.daily);
  assert.equal(game.G.twists, true);
  game.elements.daily.react.click({ currentTarget: game.elements.daily });
  assert.deepEqual([game.G.daily, game.G.twists, game.G.best], [null, false, 12]);
  assert.equal(game.run('location').pathname, '/');
  assert.equal(saved['unlikely-flyers-twists'], 'off');
  assert.equal(game.elements.daily.hidden, true, 'it is one of the twists');
});

test('turning the twists off leaves the daily challenge', () => {
  const game = openDaily('2026-12-23');
  game.elements.twists.react.click();
  assert.deepEqual([game.G.daily, game.G.twists], [null, false]);
});

test('a dare waits while you play the daily challenge', () => {
  const game = openLink('/beat/5/pig', {});
  const swap = () => game.elements.daily.react.click({ currentTarget: game.elements.daily });
  swap();
  game.run('press(); G.score = 9; ui()');
  assert.equal(game.elements.target.hidden, true, 'the scores do not compare');
  game.run('G.y = SEA; step(STEP)'); wait(game, 1);
  swap();
  assert.equal(game.elements.dare.hidden, false);
  assert.equal(game.WORLDS[game.G.world].name, 'Farm');
});

test('a beaten dare is not waiting after the daily challenge', () => {
  for (const own of ['on', 'off']) {
    const game = openLink('/beat/5/pig', { 'unlikely-flyers-twists': own });
    const swap = () => game.elements.swap.react.click({ currentTarget: game.elements.swap });
    game.run('press(); G.score = 6; G.y = SEA; step(STEP)'); wait(game, 1);
    swap();
    assert.ok(game.G.daily);
    swap();
    assert.equal(game.run('challenge'), null);
    assert.equal(game.elements.dare.hidden, true);
    assert.equal(game.G.twists, own === 'on');
  }
});

const crashNow = 'G.y = SEA; step(STEP)', click = (game, id) => game.elements[id].react.click({ currentTarget: game.elements[id] });
const WEEK = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'];       // Sunday to Saturday

test('each day of the week has its own rule, in every world, and says so', () => {
  const seen = { 'Tiny Day': "hitX() < 16 && hitY() < 12", 'Moon Day': "rule('gravity') === 900 && rule('flap') === -340", 'Storm Day': "rule('wind') > 0",
    'Wobble Day': "rule('sway') > 0", 'Mud Day': "rule('mud')", 'Feast Day': "rule('feast')", 'Full Chonk Day': "G.chonk === CHONK_MAX && G.girth === CHONK_MAX" };
  assert.deepEqual(WEEK.map(day => openDaily(day).run('theme().name')), Object.keys(seen));
  for (const day of WEEK) {
    const game = openDaily(day), { name, says } = game.run('theme()');
    game.run('press()');
    assert.equal(game.elements.quirk.textContent, says);
    for (let world = 0; world < 5; world++) assert.ok(game.run(`G.world = ${world}; ${seen[name]}`), `${name} in world ${world}`);
    game.run(crashNow); wait(game, 1);
    click(game, 'swap');
    for (let world = 0; world < 5; world++) {
      assert.equal(game.run('G.world = ' + world + "; rule('gravity')"), { 1: 1750, 4: 900 }[world], `${name} must not reach the normal game`);
      assert.ok(game.run("hitX() === HIT_RX && G.chonk === 0 && !rule('feast')"), name);
    }
  }
});

test('on Feast Day every gap has a snack, except at a cloud', () => {
  const game = openDaily('2026-12-25');
  game.run('press(); for (let i = 0; i < 40; i++) addPillar(G.pillars.at(-1).x + SPACING)');
  assert.ok(game.G.pillars.every(p => p.snack === (p.before % 10 !== 0)));
});

test('a world does not announce its own rule when the rule of the day replaces it', () => {
  const says = (day, world) => { const game = openDaily(day); game.run(`press(); G.world = ${world}; enter()`); return game.G.says; };
  assert.equal(says('2026-12-21', 1), 'Low gravity everywhere!', 'elephants are not heavy on Moon Day');
  assert.equal(says('2026-12-21', 2), 'Mind the mud!');
});

// Finds a way to do a day's goal, or returns null. It follows many flights at once through the day's run, flapping at most ten
// times a second and staying `room` clear of every obstacle, and of flights that are at almost the same place and speed it keeps
// the one closest to the goal. Returns the moments to flap, in steps, so that the real game can play them back.
function planGoal(game, { kind, n }, room = 6, seconds = 70) {
  const { H, SEA, STEP, PILLAR_W, HIT_RX, HIT_RY, WIDER, TALLER, HEAVIER, SNACK_R, CHONK_MAX, SLIM_AFTER } =
    game.run('({ H, SEA, STEP, PILLAR_W, HIT_RX, HIT_RY, WIDER, TALLER, HEAVIER, SNACK_R, CHONK_MAX, SLIM_AFTER })');
  // What happens around the animal doesn't depend on how it flies, so let the game play that part with nobody in the way.
  game.run(`var push = 0, blow = wind; wind = dt => push = blow(dt); hits = () => false; eat = s => { s.eaten = false; }; press(); G.vy = 0;`);
  const size = game.run("rule('size') ?? 1"), x = game.run('flyerX()'), look = game.run(`() => {
    const gravity = rule('gravity') ?? GRAVITY, flap = rule('flap') ?? FLAP, maxFall = rule('maxFall') ?? MAX_FALL;       // as they are when the step begins
    G.y = 300; G.vy = 0; step(STEP);
    return { push, gaps: G.gaps, visits: G.visits, gravity, flap, maxFall,
      near: G.pillars.filter(p => Math.abs(p.x + PILLAR_W / 2 - flyerX()) < 90).map(p => [p.x, p.top, p.bottom]),
      snacks: G.snacks.filter(s => Math.abs(s.x - flyerX()) < 80).map(s => [s.x, s.y, s]) }; }`);
  const chonk = game.run('G.chonk'), progress = {
    gaps: f => f.gaps, worlds: f => f.visits - 1, points: f => f.gaps + 2 * f.eaten, eat: f => f.eaten, row: f => f.row, round: f => f.round, slim: f => CHONK_MAX - f.chonk
  }[kind];
  // Being slimmer is easier, unless the goal is to stay round.
  const worth = f => progress(f) * 100 + (kind === 'round' ? f.chonk * 10 - f.fasting : -f.chonk);
  const fly = (f, now, flaps) => {
    if (flaps) f.vy = now[0].flap;
    for (const at of now) {
      f.girth += (f.chonk - f.girth) * Math.min(1, STEP * 8);
      f.vy = Math.min(at.maxFall, f.vy + (at.gravity * (1 + HEAVIER * f.girth) + at.push) * STEP);
      f.y += f.vy * STEP;
      if (f.y < 26) { f.y = 26; f.vy = Math.max(0, f.vy); }
      if (at.gaps > f.gaps) { f.gaps++; if (f.chonk && ++f.fasting >= SLIM_AFTER) { f.chonk--; f.fasting = 0; } f.round = f.chonk === CHONK_MAX ? f.round + 1 : 0; }
      const wide = size * HIT_RX * (1 + WIDER * f.girth), tall = size * HIT_RY * (1 + TALLER * f.girth);
      for (const [sx, sy, id] of at.snacks) if (sx < x - 60 && f.last !== id) f.row = 0;
      else if (f.last !== id && ((sx - x) / (wide + SNACK_R)) ** 2 + ((sy - f.y) / (tall + SNACK_R)) ** 2 < 1) {
        f.last = id; f.eaten++; f.row++; f.fasting = 0; f.chonk = Math.min(CHONK_MAX, f.chonk + 1);
      }
      f.visits = at.visits;
      if (f.y > SEA - 12 - room) return false;
      for (const [px, top, bottom] of at.near) {
        if (px - x < wide + room && x - px - PILLAR_W < wide + room && (f.y - top < tall + room || bottom - f.y < tall + room)) return false;
      }
    }
    return true;
  };
  let flights = [{ y: 300, vy: game.run("rule('flap') ?? FLAP"), chonk, girth: chonk, fasting: 0, gaps: 0, eaten: 0, row: 0, round: 0, visits: 1, last: null, flaps: null }];
  for (let t = 0; t < seconds * 120; t += 12) {
    const now = Array.from({ length: 12 }, look), next = new Map();
    for (const from of flights) for (const flaps of [false, true]) {
      const f = { ...from };
      if (!fly(f, now, flaps)) continue;
      if (flaps) f.flaps = { at: t, before: from.flaps };
      if (progress(f) >= n) { const all = []; for (let e = f.flaps; e; e = e.before) all.unshift(e.at); return { flaps: all, steps: t + 12, gaps: f.gaps }; }
      const key = Math.round(f.y / 7) * 1000 + Math.round(f.vy / 60), best = next.get(key);
      if (!best || worth(f) > worth(best)) next.set(key, f);
    }
    flights = [...next.values()];
    if (!flights.length) return null;
  }
  return null;
}

test('every goal can be done on its own day, with room to spare', () => {
  // The rules come round every week and each has four goals, so 28 days have them all.
  const seen = new Set();
  for (let i = 0; i < 28; i++) {
    const day = new Date(Date.parse(WEEK[0]) + i * 864e5).toISOString().slice(0, 10);
    const goal = openDaily(day).run('({ ...goal(), of: theme().name })'), what = `${goal.of} ${day}: ${goal.text}`;
    seen.add(`${goal.of} ${goal.kind} ${goal.n}`);
    const plan = planGoal(openDaily(day), goal);
    assert.ok(plan, `no way to do it: ${what}`);
    const game = openDaily(day);
    game.run(`{ const at = new Set(${JSON.stringify(plan.flaps)}); press(); for (let i = 0; i < ${plan.steps}; i++) { if (at.has(i)) flap(); step(STEP); } }`);
    assert.equal(game.run('goalDone()'), true, `the game disagrees: ${what}`);
  }
  assert.equal(seen.size, 28);
});

test('the goal gets its stamp the moment it is done, and keeps it for the day', () => {
  const saved = {}, game = openDaily('2026-12-23', { saved });            // Wobble Day: pass 20 gaps
  assert.equal(game.elements['day-goal'].textContent, 'Goal: Pass 20 gaps');
  assert.equal(game.elements.badge.hidden, true);
  game.run('press(); G.gaps = G.score = 19; ui()');
  assert.deepEqual([game.elements.badge.hidden, game.elements['goal-now'].textContent], [false, '19 of 20 gaps']);
  assert.equal(game.elements.goal.textContent, 'Goal: Pass 20 gaps (19 of 20 gaps)');
  game.run('G.gaps = G.score = 20; tally()');
  assert.equal(game.elements['goal-now'].textContent, 'Done ✓');
  assert.equal(game.G.sayNext, 'Goal done!', 'after the hint that is still up');
  game.run(crashNow); wait(game, 1);
  assert.deepEqual([game.elements.goal.textContent, game.elements.goal.className], ['✓ Pass 20 gaps', 'done']);
  game.run('press()');
  assert.equal(game.elements['goal-now'].textContent, 'Done ✓', 'also in the next run');
  assert.equal(openDaily('2026-12-23', { saved }).elements['day-goal'].textContent, 'Goal done ✓ Pass 20 gaps');
  assert.match(openDaily('2026-12-24', { saved }).elements['day-goal'].textContent, /^Goal: /);
});

test('snacks in a row start over when one is missed', () => {
  const game = openDaily('2026-12-21');
  game.run('hits = () => false; press()'); feed(game); feed(game);
  assert.deepEqual([game.G.row, game.G.eaten], [2, 2]);
  game.run('G.snacks = [{ x: flyerX(), y: G.y < 300 ? 500 : 60, world: G.world }]; for (let i = 0; i < 60; i++) { G.y = 300; G.vy = 0; step(STEP); }');
  assert.deepEqual([game.G.row, game.G.eaten, game.G.near], [0, 2, 2]);
});

test('gaps at maximum chonk start over when you slim down', () => {
  const game = openDaily('2027-01-02'), pass = () => game.run('G.pillars = [{ x: flyerX() - PILLAR_W / 2, mid: 300, top: 0, bottom: 640, world: G.world, before: 0, seed: 0 }]; G.y = 300; G.vy = 0; step(STEP)');
  assert.equal(game.run('goal().kind'), 'points');
  game.run('hits = () => false; press()');
  pass(); pass();
  assert.equal(game.G.round, 2);
  pass();
  assert.deepEqual([game.G.chonk, game.G.round], [4, 0]);
});

test('the goal says in words how far you are, with nothing that looks like the thing to collect', () => {
  const emojis = loadGame().run('DAYS.map(d => d.emoji)');
  for (let i = 0; i < 28; i++) {
    const game = openDaily(new Date(Date.parse(WEEK[0]) + i * 864e5).toISOString().slice(0, 10));
    game.run('press(); ui()');
    const now = game.elements['goal-now'].textContent;
    assert.match(now, /^[A-Za-z0-9: ]+$/); assert.ok(now.length <= 19, now);
    assert.ok(!emojis.some(e => (game.elements['day-goal'].textContent + game.elements.goal.textContent).includes(e)));
  }
  const game = openDaily('2026-12-24');
  assert.equal(game.elements['day-goal'].textContent, 'Goal: Reach the jungle, 20 gaps away');
  game.run('press(); G.gaps = 8; tally()');
  assert.equal(game.elements['goal-now'].textContent, 'Jungle in 12 gaps');
});

test('the score says how many digits it has, so the page can keep it clear of the goal', () => {
  const game = openDaily('2026-12-24');
  for (const [score, digits] of [[9, 1], [42, 2], [128, 3]]) { game.run(`G.score = ${score}; tally()`); assert.equal(game.elements.score.style.cssText, `--digits:${digits}`); }
});

test('Mud Day throws more than twice the mud of the farm', () => {
  const thrown = day => { const game = openDaily(day); return game.run(`var n = 0; { const real = throwMud; throwMud = () => { n++; real(); }; } hits = () => false; press(); G.world = 2; for (let i = 0; i < 30 * 120; i++) { G.y = 300; G.vy = 0; G.seams = []; G.snacks = []; step(STEP); } n`); };
  const [farm, muddy] = [thrown('2026-12-23'), thrown('2026-12-24')];
  assert.ok(muddy >= farm * 2, `${muddy} against ${farm}`);
});

test('the streak counts days in a row with a score', () => {
  const saved = {}, play = (day, score = 1) => { const game = openDaily(day, { saved }); game.run(`press(); G.score = ${score}; ${crashNow}`); return game; };
  assert.equal(play('2026-12-23').run('inARow()'), '', 'one day is no streak yet');
  assert.equal(play('2026-12-24').run('inARow()'), '2 days in a row');
  assert.equal(play('2026-12-24').run('inARow()'), '2 days in a row', 'a second run on the same day changes nothing');
  assert.equal(play('2026-12-25', 0).run('streak()'), 2, 'still there, waiting for a score');
  assert.match(openDaily('2026-12-25', { saved }).elements['day-note'].textContent, /play to make it 3/);
  assert.equal(play('2026-12-23').run('streak()'), 2, 'where it is still yesterday');
  assert.equal(play('2026-12-25').run('streak()'), 3);
  assert.equal(play('2026-12-27').run('streak()'), 1, 'a missed day starts it over');
  for (const [day, next] of [['2026-12-31', '2027-01-01'], ['2027-03-28', '2027-03-29']]) { play(day); assert.equal(play(next).run('streak()'), 2, next); }
});

test('the card leads with the place of the day, and sharing tells the whole day', async () => {
  const table = { total: 12, rows: [{ rank: 2, name: 'Ana', score: 26 }, { rank: 3, name: 'Me', score: 24, you: true }], you: { name: 'Me', score: 24 } };
  const saved = { 'unlikely-flyers-daily-streak': '2026-12-20 3' };
  const game = openDaily('2026-12-21', { saved, server: action => action === 'start' ? { run: 'ticket' } : table });
  game.run(`press(); G.score = 24; ${crashNow}`);
  assert.doesNotMatch(game.elements.quip.textContent, /of 12/, 'not while the score is on its way');
  await replies();
  assert.equal(game.elements.quip.textContent, '3rd of 12 today');
  assert.equal(game.elements.standing.textContent, '2 behind Ana');
  assert.equal(game.elements['which-day'].textContent, 'Moon Day 🌙, 4 days in a row');
  assert.equal(game.run('dareText()'), 'Moon Day 🌙 24 points, 3rd of 12, 4 days in a row. Can you beat me?');
  assert.equal(game.run('dareLink()'), 'https://game.test/daily');
  game.run("dailyStore().set(DAILY_GOAL, G.daily)"); wait(game, 1); game.run(`press(); ${crashNow}`);
  assert.match(game.run('dareText()'), /24 points, goal done, 3rd of 12/, 'the best of the day, not the last run');
  assert.equal(game.elements.share.hidden, false);
});

test('a preview can try other days, and none of it is saved or sent', async () => {
  const table = { total: 0, rows: [], you: { name: null, score: 0 } }, server = action => action === 'start' ? { run: 'ticket' } : table;
  const saved = { 'unlikely-flyers-daily-best': '2026-12-23 5 5', 'unlikely-flyers-daily-streak': '2026-12-23 2' };
  host = 'claude-some-branch-play.unlikely-flyers.workers.dev';
  let game;
  try { game = openDaily('2026-12-23', { saved, server }); } finally { host = 'play.unlikely-flyers.workers.dev'; }
  await replies();
  assert.equal(game.elements.tryout.hidden, false);
  const before = { ...saved }, sent = game.sent.length;
  click(game, 'next-day');
  assert.match(game.elements['day-name'].textContent, /Dec 24 is Mud Day/);
  assert.deepEqual([game.G.best, game.run('streak()')], [0, 0]);
  const first = game.run('goal().text');
  const course = () => game.run('JSON.stringify(G.pillars.map(p => p.mid))');
  game.run('press(); addPillar(900); addPillar(1200)');
  const tried = course();
  game.run(`G.score = 9; ${crashNow}`); wait(game, 1);
  assert.deepEqual([game.G.best, game.elements.tryout.hidden, game.elements.trophy.hidden], [9, false, true]);
  click(game, 'next-day');
  assert.equal(game.G.mode, 'ready');
  game.run(`press(); G.score = 3; ${crashNow}`); wait(game, 1);
  assert.equal(game.run('inARow()'), '2 days in a row', 'the streak can be tried too');
  click(game, 'next-goal');
  assert.notEqual(game.run('goal().text'), first);
  await replies();
  assert.equal(game.sent.length, sent, 'nothing reaches the leaderboard');
  for (const [key, value] of Object.entries(before)) assert.equal(saved[key], value, key);
  click(game, 'real-day');
  assert.deepEqual([game.G.daily, game.G.trial, game.G.best, game.run('streak()')], ['2026-12-23', null, 5, 2]);
  const real = openDaily('2026-12-24'); real.run('press(); addPillar(900); addPillar(1200)');
  assert.equal(real.run('JSON.stringify(G.pillars.map(p => p.mid))'), tried, 'the same run as on the day itself');
});

test('the goal can be done when the browser blocks saving', () => {
  const blocked = new Proxy({}, { get() { throw new Error('blocked'); }, set() { throw new Error('blocked'); } });
  const game = openDaily('2026-12-23', { saved: blocked });
  game.run('press(); G.gaps = G.score = 20; tally(); step(STEP)');
  assert.equal(game.elements['goal-now'].textContent, 'Done ✓');
  game.run(crashNow); wait(game, 1);
  assert.deepEqual([game.G.best, game.run('streak()')], [20, 1], 'remembered until the page closes');
});

test('a page left open overnight shows the new day, but never in the middle of a run', () => {
  const game = openDaily('2026-12-23'), comeBack = () => game.listeners.visibilitychange();
  game.run(`shown = today(); press(); G.score = 4; ${crashNow}`); wait(game, 1);
  comeBack();
  assert.equal(game.G.mode, 'over', 'the same day changes nothing');
  game.setDay('2026-12-24'); comeBack();
  assert.deepEqual([game.G.mode, game.G.best], ['ready', 0]);
  assert.equal(game.elements['day-name'].textContent, 'Today is Mud Day 🟤');
  game.run('press()'); game.setDay('2026-12-25'); comeBack();
  assert.deepEqual([game.G.mode, game.G.daily], ['play', '2026-12-24']);
  const normal = openDaily('2026-12-23', { link: false }); click(normal, 'daily'); normal.run('shown = today()');
  normal.setDay('2026-12-24'); normal.listeners.visibilitychange();
  assert.equal(normal.elements['daily-says'].textContent, 'Today is Mud Day 🟤');
});

test('a leaderboard left open overnight closes, so it never shows the wrong day', async () => {
  const table = { total: 1, rows: [{ rank: 1, name: 'Ana', score: 5 }], you: { name: 'Me', score: 0 } };
  let online = true;
  const game = openDaily('2030-01-02', { server: () => { if (!online) throw new Error('offline'); return table; } });
  game.run('refresh()'); await replies();                       // far from the real date, which the game loaded with
  game.run('shown = today(); openBoard()');
  assert.equal(game.elements.board.hidden, false);
  online = false; game.setDay('2030-01-03'); game.listeners.visibilitychange();
  await replies();
  assert.deepEqual([game.elements.board.hidden, game.run('sheet'), game.elements.trophy.hidden, game.elements.title.inert], [true, null, true, false]);
  assert.equal(game.elements['day-name'].textContent, 'Today is Mud Day 🟤');
});

test('previews are recognised under any account name, and the live game never is', () => {
  const at = name => { host = name; try { return loadGame().run('isPreview()'); } finally { host = 'play.unlikely-flyers.workers.dev'; } };
  for (const name of ['my-branch-play.unlikely-flyers.workers.dev', 'my-branch-play.someone-else.workers.dev', 'localhost']) assert.equal(at(name), true, name);
  for (const name of ['play.unlikely-flyers.workers.dev', 'play.someone-else.workers.dev', 'game.example', 'x-play.example']) assert.equal(at(name), false, name);
});

test('the live game offers no other days', () => {
  const game = openDaily('2026-12-23');
  assert.equal(game.elements.tryout.hidden, true);
  assert.equal(game.elements['day-name'].textContent, 'Today is Wobble Day 🪀');
});

test('a daily run is sent to the board of the day it started', async () => {
  const table = { total: 0, rows: [], you: { name: null, score: 0 } };
  const game = openDaily('2026-12-23', { server: action => action === 'start' ? { run: 'ticket' } : table });
  game.run('press(); G.score = 3; G.gaps = 2');
  game.setDay('2026-12-24');
  game.run('G.y = SEA; step(STEP)');
  await replies();
  const [, news] = game.sent.findLast(([action]) => action === 'finish');
  assert.deepEqual(news, { player: 'made-up-id', twists: true, day: '2026-12-23', run: 'ticket', score: 3, gaps: 2 });
});

test('the daily challenge has its own flags: your best of the day, and the players on that board', async () => {
  const saved = { 'unlikely-flyers-twists-best': '40', 'unlikely-flyers-twists-best-gaps': '30' };
  const you = { name: null, score: 0 }, row = (name, gaps) => ({ rank: 1, name, score: 9, gaps, you: false });
  const server = (action, { day }) => action === 'start' ? { run: 'ticket' } : { total: 1, rows: [day ? row('Dee', 5) : row('Tess', 7)], you };
  const open = day => openDaily(day, { saved, server, link: false });
  const game = open('2026-12-23');
  await replies();
  const flags = g => g.run('[ownBest(), fallen({ before: 5 }).join(), fallen({ before: 7 }).join()].join("|")');
  assert.equal(flags(game), '|Dee|', 'no best yet today');
  game.run('press(); G.score = 6; G.gaps = 4; G.y = SEA; step(STEP)');
  assert.equal(flags(game), '4|Dee|');
  assert.equal(flags(open('2026-12-23')).split('|')[0], '4', 'remembered for the day');
  assert.equal(flags(open('2026-12-24')).split('|')[0], '');
  wait(game, 1);
  game.elements.swap.react.click({ currentTarget: game.elements.swap });
  await replies();
  assert.equal(flags(game), '30||Tess', 'the normal game keeps its own');
  assert.equal(saved['unlikely-flyers-twists-best-gaps'], '30');
});

// ---------- Rewards ----------
const STAMPS = 'unlikely-flyers-stamps', LOOK = 'unlikely-flyers-look';
const later = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
const doGoal = game => game.run(`if (G.mode !== 'play') press(); { const { kind, n } = goal(); GOALS[kind].done = () => n; } tally()`);
// The stamps of a player who did every goal from `day` on, for `n` days, or every seventh day with `every`.
const stampsFrom = (day, n, every = 1) => { const game = loadGame(); return Array.from({ length: n }, (_, i) => later(day, i * every)).map(d => `${d}:${game.run(`goal('${d}').kind`)}`).join(' '); };
const keys = (stamps, day = '2027-12-31', flags) => { const game = loadGame({ [STAMPS]: stamps }, null, flags); return [...game.run(`unlocked(readStamps(), '${day}').map(it => it.key)`)]; };

test('a goal earns one stamp a day, which unlocks the outfit of that weekday', () => {
  const saved = {}, names = ['propeller', 'boots', 'donut', 'ring', 'antennae', 'helmet', 'umbrella'];
  for (const [i, name] of names.entries()) {
    const game = openDaily(later('2026-12-23', i), { saved });
    doGoal(game);
    assert.deepEqual([...game.run('G.won.map(it => it.key)')], [name]);
    game.run(crashNow);
    assert.match(game.elements.prize.textContent, /^New: /);
    assert.equal(saved[STAMPS].split(' ').length, i + 1);
    wait(game, 1); doGoal(game); game.run(crashNow);
    assert.equal(saved[STAMPS].split(' ').length, i + 1, 'a second time on the same day');
    assert.equal(game.elements.prize.hidden, true);
  }
});

test('characters and special outfits come after a number of stamps, and missed days cost nothing', () => {
  const due = [...loadGame().run('[...CHARACTERS, ...Object.values(OUTFITS)].filter(it => it.stamps).map(it => [it.stamps, it.id])')].sort((a, b) => a[0] - b[0]);
  assert.equal(new Set(due.map(([n]) => n)).size, due.length, 'never two at once');
  assert.equal(due.at(-1)[0], 45, 'everything in 45 days, for who does every goal');
  const news = Array.from({ length: 45 }, (_, i) => keys(stampsFrom('2026-12-23', i + 1)).length);
  assert.equal(news[44], keys(stampsFrom('2026-12-23', 200)).length);
  assert.deepEqual(news, news.map((_, i) => i + 1), 'one new thing every day');
  const every = stampsFrom('2026-12-23', 70, 3).split(' ');
  for (const [n, id] of due) {
    assert.ok(!keys(every.slice(0, n - 1).join(' ')).includes(id), id);
    assert.ok(keys(every.slice(0, n).join(' ')).includes(id), id);
  }
  const saved = { [STAMPS]: every.slice(0, 9).join(' ') }, game = openDaily('2027-02-20', { saved });
  assert.equal(game.elements['day-prize'].textContent, 'Today’s goal unlocks a new character');
  doGoal(game); game.run(crashNow);
  assert.equal(game.elements.prize.textContent, 'New: the polar bear! Fly it');
  click(game, 'prize');
  assert.equal(game.elements.prize.textContent, 'Flying the polar bear ✓');
  const again = openDaily('2027-02-21', { saved });
  assert.equal(again.run('flying(0).id'), 'polarbear', 'remembered');
  assert.match(game.run('G.daily = null; G.flew = null; G.world = 0; dareText()'), /polar bear/);
});

test('an outfit made for one character goes to that character, whoever is flying', () => {
  const saved = { [STAMPS]: stampsFrom('2026-12-23', 12) }, game = openDaily('2027-01-04', { saved });
  assert.equal(game.elements['day-prize'].textContent, 'Today’s goal unlocks the top hat for the walrus');
  doGoal(game); game.run(`G.world = 2; ${crashNow}`);
  assert.equal(game.elements.prize.textContent, 'New: top hat for the walrus! Put on');
  click(game, 'prize');
  assert.equal(game.elements.prize.textContent, 'The walrus is wearing it ✓');
  assert.equal(saved[LOOK], 'walrus:tophat');
});

test('every stamp unlocks something new until there is nothing left, whichever days a player skips', () => {
  const game = loadGame({}); game.run("today = () => '2028-12-31'");
  const kind = day => `${day}:${game.run(`goal('${day}').kind`)}`, all = 45;
  for (const week of [[0, 1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5], [0, 2, 4, 6], [1, 3, 5], [0, 6], [6]]) {
    const days = []; for (let i = 0; days.length < all; i++) { const day = later('2026-12-23', i); if (week.includes(game.run(`weekday('${day}')`))) days.push(kind(day)); }
    let before = [];
    days.forEach((_, i) => {
      const now = [...game.run(`unlocked(readStamps({ get: () => '${days.slice(0, i + 1).join(' ')}' })).map(it => it.key)`)];
      assert.deepEqual(now.slice(0, before.length), before, `${week}: nothing is taken back`);
      assert.equal(new Set(now).size, now.length, 'nothing comes twice');
      assert.ok(now.length > before.length || before.length === all, `${week}: stamp ${i + 1} brings nothing`);
      if (i === 8) for (const id of game.run('SETS[0].outfits')) assert.ok(now.includes(id), `${week}: ${id} within nine stamps, though its day was missed`);
      before = now;
    });
    assert.equal(before.length, all, `${week}: everything within ${all} stamps`);
  }
  // What is added later, with its first day, doesn't change what older stamps gave, also when its number is long passed.
  const long = stampsFrom('2026-12-23', 60, 2), had = keys(long);
  game.run("TRAILS.late = { id: 'late', name: 'late trail', from: '2027-04-10', draw() {} }");
  const then = [...game.run(`unlocked(readStamps({ get: () => '${long}' })).map(it => it.key)`)];
  assert.deepEqual(then.filter(key => key !== 'late'), had); assert.ok(then.includes('late'));
  for (const every of [1, 2, 3]) for (const n of [12, 20, 30]) for (const number of [4, 9, 10, 12]) {
    const list = stampsFrom('2026-12-23', n, every), old = keys(list);
    const added = loadGame({}).run(`OUTFITS.hat = { ...OUTFITS.viking, id: 'hat', stamps: ${number}, from: '2027-12-01' }; unlocked(readStamps({ get: () => '${list}' }), '2027-12-31').map(it => it.key)`);
    assert.deepEqual([...added].filter(key => key !== 'hat'), old, `a hat for ${number} stamps, after ${n}`); assert.ok(added.includes('hat'));
  }
});

test('a trail follows one character, beside its outfit, and never touches the run', () => {
  const saved = { [STAMPS]: stampsFrom('2026-12-23', 45) }, game = openDaily('2027-02-20', { saved }), { elements } = game;
  elements.hanger.react.click(); elements.places.children[0].react.click();
  assert.equal(elements['trails-say'].textContent, 'What follows the walrus?');
  assert.equal(elements.trails.children.length, 8);
  elements.outfits.children[2].react.click(); elements.trails.children[1].react.click();
  assert.match(saved[LOOK], /^walrus:\w+ walrus~bubbles$/);
  assert.equal(elements.trails.children[1].attributes['aria-pressed'], true);
  assert.equal(loadGame({ ...saved }).run("trailOf('walrus').id"), 'bubbles', 'remembered');
  assert.equal(loadGame({ [LOOK]: saved[LOOK] }).run("trailOf('walrus')"), undefined, 'not without the stamps');
  const day = '2026-12-23', bare = openDaily(day), id = bare.run('flying().id');
  const full = openDaily(day, { saved: { [STAMPS]: saved[STAMPS], [LOOK]: ['walrus', 'elephant', 'pig', 'sloth', 'human'].map(who => `${who}~rainbow`).join(' ') } });
  assert.equal(full.run(`trailOf('${id}').id`), 'rainbow');
  full.run('const step_ = step; var most = 0; step = dt => { step_(dt); most = Math.max(most, G.puffs.length); }');
  assert.deepEqual(diary(full), diary(bare));
  const most = full.run('most'); assert.ok(most > 3 && most < 20, `${most} shapes at a time`);
  full.run('for (const trail of Object.values(TRAILS)) for (let n = 0; n < 9; n++) puff(trail, { x: 0, y: 0, age: n / 9, n }, 1)');
  elements.trails.children[0].react.click();
  assert.doesNotMatch(saved[LOOK], /~/);
});

test('a dare lends the friend the character it was scored with, unless they pick another', () => {
  const lent = openLink('/beat/5/polarbear', {});
  assert.deepEqual([lent.WORLDS[lent.G.world].name, lent.run('flying().id'), lent.run('flying(1).id')], ['Arctic', 'polarbear', 'elephant']);
  lent.run('press(); G.score = 3'); lent.run(crashNow);
  assert.match(lent.run('dareText()'), /polar bear/); assert.match(lent.run('dareLink()'), /beat\/3\/polarbear$/);
  lent.run("choose({ character: byId('walrus') }, 0)");
  assert.equal(lent.run('flying(0).id'), 'walrus');
  const beaten = openLink('/beat/5/polarbear', {});
  beaten.run('press(); G.score = 6'); beaten.run(crashNow); wait(beaten, 1); beaten.run('press()');
  assert.equal(beaten.run('flying(0).id'), 'walrus', 'given back once beaten');
  const other = openLink('/beat/5/lion', {});
  other.run("choose({ character: byId('scientist') }, 4)");
  assert.deepEqual([other.run('flying(1).id'), other.run('flying(4).id')], ['lion', 'scientist'], 'a pick for another world leaves the dare alone');
  const shared = loadGame({}); shared.run('G.world = 4; press(); G.score = 9'); shared.run(crashNow);
  shared.run("choose({ character: byId('scientist') }, 4)");
  assert.match(shared.run('dareLink()'), /beat\/9\/human$/, 'the one who flew'); assert.doesNotMatch(shared.run('dareText()'), /[Ss]cien/);
  assert.equal(openLink('/beat/5/polarbear', {}, { rewards: false }).run('flying().id'), 'walrus');
});

test('an outfit turns gold after four different goals on its weekday', () => {
  const golds = stamps => keys(stamps).filter(key => key.includes(' gold'));
  assert.deepEqual(golds(stampsFrom('2026-12-23', 3, 7)), []);
  assert.deepEqual(golds(stampsFrom('2026-12-23', 4, 7)), ['propeller gold']);
  const fourTimesTheSame = stampsFrom('2026-12-23', 4, 28);
  assert.deepEqual(golds(fourTimesTheSame), [], 'the same goal four times is not enough');
  const weekly = n => golds(stampsFrom('2026-12-23', n)).length;
  assert.deepEqual([weekly(21), weekly(27), weekly(28)], [0, 6, 7], 'all seven in gold take four weeks');
  for (const { goals } of loadGame().run('DAYS')) assert.equal(new Set(goals.map(([kind]) => kind)).size, 4, 'gold needs four kinds of goal on every weekday');
});

test('a new set stays hidden until its first day, and then nobody has missed anything', () => {
  const start = '2027-03-08', stamps = stampsFrom('2026-12-23', 7 * 11);          // a Monday, after weeks of stamps
  const withSet = (saved, day) => {
    const game = openDaily(day, { saved });
    game.run(`for (let i = 0; i < 7; i++) OUTFITS['new' + i] = { ...OUTFITS.boots, id: 'new' + i, name: 'new ' + i };
      SETS.push({ from: '${start}', outfits: [0, 1, 2, 3, 4, 5, 6].map(i => 'new' + i) });
      prizesFor = null; CHARACTERS.push({ ...CHARACTERS[0], id: 'hippo', name: 'hippo', from: '${start}', stamps: 31 })`);
    return game;
  };
  const got = game => [...game.run('unlocked(readStamps()).map(it => it.key)')].filter(k => /new|hippo/.test(k));
  const before = stamps.split(' ').filter(s => s < start).join(' ');
  const early = withSet({ [STAMPS]: before }, '2027-03-07');
  assert.deepEqual(got(early), []);
  assert.equal(early.run('nextText()'), 'You have everything there is to unlock!', 'and nothing gives it away');
  const veteran = withSet({ [STAMPS]: before }, start);
  assert.deepEqual(got(veteran), ['hippo'], 'enough stamps already');
  assert.equal(veteran.run('nextText()'), 'Today’s goal unlocks the new 1');
  // Someone new gets the first set first, one outfit a stamp.
  const mondays = stampsFrom(start, 6, 7), started = withSet({ [STAMPS]: mondays }, '2027-04-12');
  assert.deepEqual([...started.run('unlocked(readStamps()).map(it => it.key)')], ['helmet', 'new1', 'antennae', 'helmet gold', 'new1 gold', 'umbrella'], 'and then the ones of other days');
});

test('the game names only the next unlock', () => {
  const next = (day, stamps = '') => openDaily(day, { saved: { [STAMPS]: stamps } }).run('nextText()');
  assert.equal(next('2026-12-23'), 'Today’s goal unlocks the propeller hat');
  assert.equal(next('2026-12-23', stampsFrom('2026-12-23', 1)), 'Tomorrow’s goal unlocks the rubber boots');
  assert.equal(next('2026-12-30', stampsFrom('2026-12-23', 7)), 'Today’s goal unlocks the sunglasses');
  assert.equal(next('2026-12-31', stampsFrom('2026-12-23', 8)), 'Today’s goal unlocks the bubble trail');
  assert.equal(next('2027-01-13', stampsFrom('2026-12-23', 21)), 'Today’s goal turns your propeller hat gold');
  assert.equal(next('2027-03-20', stampsFrom('2026-12-23', 70)), 'You have everything there is to unlock!');
});

test('a look that is not unlocked is not worn, and broken saved text does no harm', () => {
  const worn = (stamps, look) => loadGame({ [STAMPS]: stamps, [LOOK]: look }).run('tryingSeason = false; [...WORLDS.map((w, i) => flying(i).id), ...CHARACTERS.map(c => clothes(c.id)).map(({ outfit, gold }) => outfit ? outfit.id + (gold ? " gold" : "") : "-")].join()');
  const own = 'walrus,elephant,pig,sloth,human', nothing = ',-'.repeat(10), one = stampsFrom('2026-12-23', 1), all = stampsFrom('2026-12-23', 70);
  assert.equal(worn(one, 'pig:propeller'), own + ',-,-,propeller' + ',-'.repeat(7));
  assert.equal(worn(one, 'Arctic=polarbear Farm=cow pig:propeller.gold sloth:boots'), own + nothing);
  assert.equal(worn(one, 'Space=scientist'), own.replace('human', 'scientist') + nothing, 'there from the start');
  assert.equal(worn(all, 'Arctic=lion Farm=gone Mars=pig pig:tophat gone:boots walrus:gone'), own + nothing);
  assert.equal(worn(all, 'Arctic=polarbear Farm=cow walrus:tophat walrus:tophat'), 'polarbear,elephant,cow,sloth,human,tophat' + ',-'.repeat(9));
  assert.equal(worn('nonsense 2026-99-99:gaps', 'polarbear donut gold'), own + nothing);
  assert.equal(loadGame({ [STAMPS]: '2026-12-24:points 2026-12-23:gaps 2026-12-23:gaps' }).run('readStamps().length'), 2, 'two lists can be put together');
});

test('every character can wear every outfit and has one of its own and one for Christmas, in every mode', () => {
  const game = loadGame();
  game.run('press()');
  const count = game.run(`{
    const missing = [];
    let drawn = 0;
    for (const outfit of Object.values(OUTFITS)) {
      const { draw } = outfit; outfit.draw = (...colours) => { drawn++; if (colours.length !== 3) missing.push(outfit.id); draw(...colours); };
      for (const who of CHARACTERS) if ((outfit.only ?? who.id) === who.id) for (const mode of ['ready', 'play', 'fall', 'over']) {
        G.mode = mode; drawn = 0; dressed(who, { outfit, gold: mode === 'play' });
        if (!drawn) missing.push(outfit.id + ' on ' + who.id);
      }
      if (!SPOTS.includes(outfit.spot)) missing.push(outfit.spot);
    }
    missing.join();
  }`);
  assert.equal(count, '');
  for (const { id } of game.run('CHARACTERS')) assert.deepEqual([...game.run(`Object.values(OUTFITS).filter(o => o.only === '${id}').map(o => o.season ?? 'stamps').sort()`)], ['christmas', 'stamps'], id);
  for (const { outfits } of game.run('SETS')) { assert.equal(outfits.length, 7); for (const id of outfits) assert.ok(game.run('OUTFITS')[id], id); }
});

const CASTED = 'Arctic=polarbear Savanna=lion Farm=cow Jungle=monkey Space=scientist '
  + ['polarbear', 'lion', 'cow', 'monkey', 'scientist'].map(id => `${id}:ring.gold`).join(' ');

test('rewards change looks only', () => {
  const saved = { [STAMPS]: stampsFrom('2026-12-23', 70), [LOOK]: CASTED }, bare = openDaily('2026-12-23'), full = openDaily('2026-12-23', { saved });
  assert.deepEqual([full.run('flying() === bareOwn'.replace('bareOwn', 'CHARACTERS.find(c => c.home === WORLDS[G.world].name)')), full.run('clothes(flying().id).outfit.id')], [false, 'ring']);
  assert.deepEqual(diary(full), diary(bare));
  assert.equal(full.run('hitX()'), bare.run('hitX()'));
});

test('the original game has no outfits, and neither does a game with the flag off', () => {
  const saved = { [STAMPS]: stampsFrom('2026-12-23', 70), [LOOK]: CASTED };
  const game = loadGame({ ...saved });
  assert.equal(game.elements.hanger.hidden, false);
  game.elements.twists.react.click();
  assert.deepEqual([game.elements.hanger.hidden, game.run('flying(2).id'), game.run("clothes('cow').outfit")], [true, 'pig', undefined]);
  const off = loadGame({ ...saved }, null, { rewards: false });
  assert.deepEqual([off.elements.hanger.hidden, off.run('flying(2).id'), off.elements['help-rewards'].hidden], [true, 'pig', true]);
});

test('the wardrobe is out of reach during a run, and picks what to wear', () => {
  const saved = { [STAMPS]: stampsFrom('2026-12-23', 10) }, game = openDaily('2027-02-20', { saved }), { elements } = game;
  elements.hanger.react.click();
  assert.equal(elements.wardrobe.hidden, false);
  assert.equal(elements.samples.hidden, true, 'the made-up stamps are for previews only');
  for (const id of ['add-stamp', 'add-all']) elements[id].react.click();
  assert.equal(saved[STAMPS].split(' ').length, 10); assert.equal(game.run('readStamps().length'), 10);
  const tap = (row, i) => elements[row].children[i].react.click(), labels = row => elements[row].children.map(c => c.attributes['aria-label']);
  tap('places', 0);
  assert.deepEqual([labels('who'), elements.outfits.children.length], [['the walrus', 'the polar bear'], 9]);
  tap('outfits', 1); tap('who', 1); tap('outfits', 2);
  tap('places', 4);
  assert.deepEqual(labels('who'), ['the office worker', 'the scientist']);
  tap('who', 1); tap('outfits', 3);
  assert.equal(saved[LOOK], 'Arctic=polarbear Space=scientist walrus:propeller polarbear:boots scientist:donut', 'everyone has their own');
  assert.equal(elements.outfits.children[3].attributes['aria-pressed'], true);
  tap('outfits', 0); tap('who', 0);
  assert.equal(saved[LOOK], 'Arctic=polarbear Space=human walrus:propeller polarbear:boots');
  elements.hung.react.click();
  assert.equal(elements.wardrobe.hidden, true);
  game.run('press()');
  assert.equal(elements.hanger.hidden, true);
});

test('an outfit that can turn gold does not look golden before that', () => {
  const game = loadGame(), rgb = colour => [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16));
  const gold = rgb(game.run('GOLD[0]'));
  for (const id of game.run('SETS.flatMap(s => s.outfits)')) {
    const main = rgb(game.run(`OUTFITS['${id}'].colours[0]`));
    assert.ok(Math.hypot(...main.map((c, i) => c - gold[i])) > 100, id);
  }
});

test('Christmas outfits are free, come and go by date, and leave the usual clothes alone', () => {
  const saved = { [STAMPS]: stampsFrom('2026-12-23', 1), [LOOK]: 'walrus:propeller' };
  const on = day => openDaily(day, { saved }), worn = game => game.run("clothes('walrus').outfit?.id");
  const game = on('2026-12-24'), { elements } = game, tiles = () => elements.outfits.children.map(c => c.attributes['aria-label']);
  assert.equal(elements.hanger.className, 'festive');
  elements.hanger.react.click(); elements.places.children[0].react.click();
  assert.deepEqual(tiles(), ['nothing', 'Santa hat and beard for the walrus', 'propeller hat']);
  assert.equal(elements.season.textContent, 'Christmas outfits until January 6!');
  elements.outfits.children[1].react.click();
  assert.equal(worn(game), 'santa');
  assert.equal(saved[LOOK], 'walrus:propeller walrus:santa');
  assert.deepEqual(['2027-01-06', '2027-01-07', '2027-11-30', '2027-12-01'].map(day => worn(on(day))), ['santa', 'propeller', 'propeller', 'santa']);
  const after = on('2027-01-07');
  after.elements.hanger.react.click(); after.elements.places.children[0].react.click();
  assert.deepEqual([after.elements.outfits.children.length, after.elements.season.hidden, after.elements.hanger.className], [2, true, '']);
  elements.outfits.children[2].react.click();
  assert.deepEqual([worn(game), saved[LOOK]], ['propeller', 'walrus:propeller'], 'other clothes replace it');
  assert.ok(!game.run('unlocked(readStamps()).some(it => it.outfit?.season)'), 'never counted as a reward');
  const newcomer = openDaily('2026-12-25');
  newcomer.elements.hanger.react.click();
  assert.equal(newcomer.elements.outfits.children.length, 2, 'no stamps needed');
});

test('characters wear their Christmas outfit by themselves, unless the player chose something else', () => {
  const stamps = stampsFrom('2026-12-23', 1), on = (day, saved) => openDaily(day, { saved });
  const worn = (game, id = 'walrus') => game.run(`clothes('${id}').outfit?.id`), tap = (game, world, n) => {
    game.elements.hanger.react.click(); game.elements.places.children[world].react.click(); game.elements.outfits.children[n].react.click();
  };
  for (const { id } of loadGame().run('CHARACTERS')) {
    assert.deepEqual(['2026-11-30', '2026-12-01', '2027-01-06', '2027-01-07'].map(day => on(day, {}).run(`clothes('${id}').outfit?.season`)), [undefined, 'christmas', 'christmas', undefined], id);
  }
  const untouched = {}; on('2026-12-24', untouched).run('draw(); ui()');
  assert.equal(untouched[LOOK], undefined, 'nothing is saved for the player');

  const picky = { [STAMPS]: stamps, [LOOK]: 'walrus:propeller' }, game = on('2026-12-24', picky);
  assert.deepEqual([worn(game), worn(game, 'pig') !== undefined, picky[LOOK]], ['propeller', true, 'walrus:propeller'], 'their own choice stays');

  const bare = {}, first = on('2026-12-24', bare);
  tap(first, 0, 0);
  assert.deepEqual([worn(first), bare[LOOK], first.elements.outfits.children.map(c => String(c.attributes['aria-pressed']))], [undefined, 'walrus:none', ['true', 'false']]);
  assert.deepEqual(['2026-12-25', '2027-01-07'].map(day => worn(on(day, bare))), [undefined, undefined], 'taken off stays off');
  assert.ok(worn(on('2026-12-25', bare), 'pig'), 'only for that character');
  const again = on('2026-12-25', bare); tap(again, 0, 1);
  assert.deepEqual([worn(again), bare[LOOK]], ['santa', 'walrus:santa']);

  const both = { [STAMPS]: stamps, [LOOK]: 'walrus:propeller walrus:santa' }, over = on('2026-12-24', both);
  tap(over, 0, 0); tap(over, 0, 0);
  assert.deepEqual([worn(over), worn(on('2027-01-07', both))], [undefined, 'propeller'], 'the usual clothes are back afterwards');
  tap(over, 0, 2); tap(over, 0, 0);
  assert.deepEqual([worn(over), worn(on('2027-01-07', both))], [undefined, undefined], 'unless they were taken off themselves');

  const july = { [STAMPS]: stamps, [LOOK]: 'walrus:propeller' }; tap(on('2027-07-01', july), 0, 0);
  assert.deepEqual([july[LOOK], worn(on('2027-12-24', july))], ['', 'santa'], 'taking off a hat in July says nothing about Christmas');
});

test('the worlds are decorated at Christmas, for looks only', () => {
  const merry = game => game.run('draw(); merry');
  for (const [day, on] of [['2026-11-30', false], ['2026-12-01', true], ['2027-01-06', true], ['2027-01-07', false]]) assert.equal(merry(openDaily(day)), on, day);
  const original = loadGame({}); original.run("today = () => '2026-12-24'"); assert.equal(merry(original), true);
  original.elements.twists.react.click(); assert.equal(merry(original), false, 'the original game stays as it was');
  const plain = openDaily('2026-12-24'); plain.run('TWISTS.decor = false'); assert.equal(merry(plain), false);
  const festive = openDaily('2026-12-24'); festive.run('const step_ = step; step = dt => { step_(dt); if (G.gaps % 5 === 0) draw(); }');
  assert.deepEqual(diary(festive), diary(plain));
});

test('a preview shows every reward with made-up stamps, and saves none of it', () => {
  const saved = {};
  host = 'some-branch-play.unlikely-flyers.workers.dev';
  let game;
  try { game = openDaily('2026-12-23', { saved }); } finally { host = 'play.unlikely-flyers.workers.dev'; }
  const { elements } = game;
  elements.hanger.react.click();
  assert.equal(elements.samples.hidden, false);
  elements['add-stamp'].react.click();
  assert.equal(elements.outfits.children.length, 3, 'nothing, the Christmas outfit and the first one');
  elements['add-all'].react.click();
  elements.places.children[4].react.click();
  assert.deepEqual([elements.who.children.length, elements.outfits.children.length], [2, 27]);
  elements.outfits.children[3].react.click();
  assert.ok(game.run("clothes('human').outfit"));
  assert.equal(game.run('nextText()'), 'You have everything there is to unlock!');
  assert.equal(saved[STAMPS], undefined); assert.equal(saved[LOOK], undefined);
  elements['try-season'].react.click();
  assert.deepEqual([elements.outfits.children.length, elements['try-season'].textContent, elements.season.hidden], [26, 'Xmas', true]);
  elements['try-season'].react.click();
  assert.equal(elements.outfits.children.length, 27);
  elements['add-none'].react.click();
  assert.deepEqual([game.run('readStamps().length'), game.run("clothes('human').outfit.season")], [0, 'christmas']);
  elements.hung.react.click();
  click(game, 'next-day'); doGoal(game); game.run(crashNow);
  assert.equal(elements.prize.textContent, 'New: rubber boots! Put on', 'a goal on a day that is tried out counts as made-up');
  assert.equal(saved[STAMPS], undefined);
  wait(game, 1); click(game, 'real-day'); doGoal(game);
  assert.equal(saved[STAMPS], '2026-12-23:gaps', 'and a real one is kept');
});

test('a goal done before there were stamps gets one', () => {
  const saved = { 'unlikely-flyers-daily-goal': '2026-12-23' };
  loadGame(saved);
  assert.equal(saved[STAMPS], '2026-12-23:gaps');
});

test('with its flag off there is no daily challenge, not even from a link', () => {
  const game = openLink('/daily', {}, { daily: false });
  assert.equal(game.G.daily, null);
  assert.equal(game.elements.daily.hidden, true);
  assert.equal(game.elements['help-daily'].hidden, true);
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
  assert.deepEqual({ ...news }, { player: 'made-up-id', twists: true, run: 'ticket', score: game.G.score, gaps: game.G.gaps });
  assert.equal(game.elements.standing.textContent, "You're 2nd, 7 behind Ana");
});

// The names on the flags at the obstacles now in the game, by how many gaps come before each.
const flags = game => game.run(`Object.fromEntries(G.pillars.map(p => [p.before, fallen(p).join()]).filter(([, names]) => names))`);
const crowd = { total: 5, you: { name: 'Me', score: 9 }, rows: [
  { rank: 1, name: 'Me', score: 9, you: true, gaps: 1 }, { rank: 2, name: 'Ana', score: 5, you: false, gaps: 3 },
  { rank: 3, name: 'Ben', score: 4, you: false, gaps: 3 }, { rank: 4, name: 'Cy', score: 4, you: false, gaps: null }, { rank: 5, name: 'Di', score: 2, you: false, gaps: 2 }
] };

test('a flag stands at the obstacle where each other player crashed, in every world', async () => {
  for (const [i, world] of loadGame().WORLDS.entries()) {
    const game = loadGame({}, () => crowd);
    await replies();
    game.run(`G.world = ${i}; press()`);
    const seen = {};
    for (let n = 1; n <= 4; n++) { playUntil(game, n); Object.assign(seen, flags(game)); game.run('draw()'); }
    assert.deepEqual(seen, { 2: 'Di', 3: 'Ana,Ben' }, world.name);
    // Ana cleared 3 gaps, so after 3 gaps the flagged obstacle is the next one.
    playUntil(game, 3);
    assert.equal(game.run('G.pillars.find(p => p.before === 3).passed'), game.G.gaps > 3, world.name);
  }
});

test('your own best gets a flag, which only moves when you beat it', () => {
  const saved = {}, game = loadGame(saved), run = n => { game.run('start(true)'); playUntil(game, n); game.run('G.y = SEA + 1; crash(); G.vy = 0'); wait(game, 1); };
  assert.ok(!game.run('ownBest()'), 'no best yet');
  run(3); assert.equal(game.G.mode, 'over'); assert.equal(game.run('ownBest()'), 3);
  run(1); assert.equal(game.run('ownBest()'), 3);
  run(4); assert.equal(game.run('ownBest()'), 4);
  assert.equal(loadGame(saved).run('ownBest()'), 4, 'remembered for the next visit');
  assert.ok(!loadGame({ 'unlikely-flyers-twists-best': '30' }).run('ownBest()'), 'an older best does not say how far it got');
});

test('your flag shares a pole with another at the same obstacle, and the leaderboard can place it', async () => {
  const banners = async (rows, saved) => {
    const game = loadGame(saved, () => ({ ...crowd, rows }));
    await replies();
    game.run('press(); var texts = []; banner = (y, high, fill, ink, text) => texts.push(text); for (const before of [1, 2, 3]) flag({ before, x: 100, seed: 0 })');
    return [...game.run('texts')];
  };
  assert.deepEqual(await banners(crowd.rows, {}), ['Your best', 'Di', 'Ana +1']);
  assert.deepEqual(await banners(crowd.rows, { 'unlikely-flyers-twists-best-gaps': '3' }), ['Di', 'Ana +1', 'Your best']);
  assert.deepEqual(await banners([], { 'unlikely-flyers-twists-best-gaps': '2' }), ['Your best']);
});

test('gaps are counted apart from snack points', () => {
  const game = loadGame();
  game.run('press()');
  playUntil(game, 1);
  feed(game);
  assert.deepEqual([game.G.gaps, game.G.score], [1, 3]);
  game.run('start(true)');
  assert.equal(game.G.gaps, 0);
});

test('no flags in the original game, with the flag off, or offline', async () => {
  for (const [saved, server, on] of [[{ 'unlikely-flyers-twists': 'off' }, () => crowd, true], [{}, () => crowd, false], [{}, null, true]]) {
    const game = loadGame(saved, server, { ghosts: on });
    await replies();
    game.run('press(); let planted = 0; const plant = flag; flag = p => { if (fallen(p).length) planted++; plant(p); }');
    playUntil(game, 2);
    game.run('draw()');
    assert.equal(game.run('planted'), 0);
    assert.equal(game.elements['help-ghosts'].hidden, !on);
  }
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
  game.run('closeSheet()');
  assert.deepEqual(behind(), [false, false, false]);
});

// Writes down the name of every sound the game plays, in place of playing it.
const listen = game => game.run(`globalThis.heard = []; for (const name in sound) if (typeof sound[name] === 'function' && name !== 'wake') sound[name] = () => heard.push(name); heard`);
// Plays one world without touching anything, and returns the sounds. The obstacles all sway together, so chance can't keep them quiet.
function soundsOf(world, seconds, saved) {
  const game = loadGame(saved), heard = listen(game);
  game.run(`G.world = ${world}; press(); G.pillars = []; addPillar(G.W + 130); hits = () => false`);
  for (let i = 0; i < seconds * 4; i++) { game.run('G.y = 300; G.vy = 0; G.snacks = []; for (const p of G.pillars) p.seed = .5'); wait(game, .25); }
  return [...heard];
}

test('every world effect has its own sound, and the original game has none of them', () => {
  const { WORLDS } = loadGame(), effects = { Arctic: 'gust', Savanna: 'heavyFlap', Farm: 'mud', Jungle: 'leaves', Space: 'floatyFlap' };
  for (const [i, world] of WORLDS.entries()) {
    const own = effects[world.name], others = Object.values(effects).filter(name => name !== own);
    const heard = soundsOf(i, 12);
    assert.ok(heard.includes(own), `${world.name} should play ${own}`);
    assert.ok(!heard.some(name => others.includes(name)), `${world.name} should not play another world's sound`);
    const original = soundsOf(i, 12, { 'unlikely-flyers-twists': 'off' });
    assert.equal(original[0], 'flap');
    assert.ok(!original.some(name => name === own || others.includes(name)), `${world.name} in the original game has no effects`);
  }
});

test('the leaves rustle when the vine turns, however long the title was up', () => {
  const game = loadGame();
  wait(game, 3.1);
  const heard = listen(game), late = [];
  game.run('G.world = 3; press(); hits = () => false');
  for (let i = 0; i < 12 * 120; i++) {
    game.run('G.y = 300; G.vy = 0; G.snacks = []'); heard.length = 0;
    const vine = game.run('G.pillars.find(p => !p.passed)'), before = vine.top; game.run('step(STEP)');
    if (heard.includes('leaves')) late.push([before, vine.mid - 86 - vine.sway]);
  }
  assert.ok(late.length);
  for (const [top, highest] of late) assert.ok(Math.abs(top - highest) < .1, `${top} is not the highest point, ${highest}`);
});

test('the leaves rustle now and then, not all the time', () => {
  const { WORLDS } = loadGame(), rustles = soundsOf(WORLDS.findIndex(w => w.name === 'Jungle'), 14).filter(name => name === 'leaves').length;
  assert.ok(rustles >= 1 && rustles <= 10, `${rustles} rustles in 14 seconds`);
});

// A game whose sound works. `online()` says whether the recordings can be reached.
function withAudio(online) {
  const game = loadGame(), asked = [], page = game.run('globalThis');
  page.window = { AudioContext: class { state = 'running'; decodeAudioData = async () => ({ duration: 1 }); } };
  page.fetch = async address => { asked.push(address); if (!online()) throw new Error('offline'); return { arrayBuffer: async () => null }; };
  return { game, asked, async tap() { game.run('sound.wake()'); await replies(); } };
}

test('the recordings are fetched once, from files that exist', async () => {
  const { game, asked, tap } = withAudio(() => true);
  await tap(); await tap();
  assert.equal(asked.length, 2, 'each one once');
  for (const address of asked) assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', address)), `${address} is missing`);
  assert.equal(game.run('sound.clips.munch.duration + sound.clips.splat.duration'), 2);
});

test('a recording that did not arrive is tried again before the next run, not during one', async () => {
  let online = false;
  const { game, asked, tap } = withAudio(() => online);
  await tap();
  game.run("sound.clip('munch', 1)");                                // must not break without the recording
  game.G.mode = 'play'; online = true;
  await tap();
  assert.equal(asked.length, 2, 'no new tries during a run');
  game.G.mode = 'over';
  await tap();
  assert.equal(game.run('sound.clips.munch.duration'), 1);
});

// ---------- Christmas modes ----------
const onDay = (day, saved, server) => { const game = loadGame(saved, server); game.run(`today = () => '${day}'; ui()`); return game; };

test('the Christmas modes are there from December 24 to 26, and gone after', () => {
  for (const [day, open] of [['2026-12-23', false], ['2026-12-24', true], ['2026-12-26', true], ['2026-12-27', false], ['2027-01-02', false]]) {
    const { elements } = onDay(day);
    assert.equal(elements.merry.hidden, !open, day);
    assert.equal(elements['swap-merry'].hidden, !open, day);
  }
  assert.equal(onDay('2026-12-25', { 'unlikely-flyers-twists': 'off' }).elements.merry.hidden, true, 'the original game stays as it was');
});

test('a mode left open past the 26th makes way for the normal game, but never during a run', () => {
  for (const back of ['wakeUp()', 'press()']) {
    const game = onDay('2026-12-26', { 'unlikely-flyers-twists-best': '9' });
    game.run("shown = today(); pickMode('delivery'); press(); today = () => '2026-12-27'; wakeUp(); step(STEP)");
    assert.equal(game.G.xmas, 'delivery');
    game.run('G.y = SEA; step(STEP)'); wait(game, 1);
    game.run(back);
    assert.equal(game.G.xmas, null, back);
    assert.equal(game.G.best, 9, back);
  }
});

test('a Christmas mode keeps its own best score and touches nothing else', async () => {
  for (const mode of ['delivery', 'rednose']) {
    const saved = { 'unlikely-flyers-twists-best': '9' }, server = () => ({ run: 'r', you: {}, total: 0, rows: [] }), game = onDay('2026-12-25', saved, server);
    await replies();
    const before = { ...saved }, asked = game.sent.length;
    game.run(`pickMode('${mode}'); press()`);
    playUntil(game, 3);
    game.run('G.y = SEA; step(STEP)');
    await replies();
    const { [`unlikely-flyers-${mode}-best`]: best, [`unlikely-flyers-${mode}-best-gaps`]: gaps, ...rest } = saved;
    assert.ok(Number(best) >= 3 && Number(gaps) >= 1, mode);
    assert.deepEqual(rest, before);
    assert.equal(game.sent.length, asked, 'nothing goes to the leaderboard');
    for (const id of ['share', 'standing', 'trophy', 'goal', 'daily', 'swap']) assert.equal(game.elements[id].hidden, true, id);
    wait(game, 1);
    game.run('pickMode(null)');
    assert.deepEqual([game.G.xmas, game.G.best, game.G.mode], [null, 9, 'ready']);
    assert.equal(game.run("rule('speed') ?? rule('dark')"), undefined);
  }
});

test('a dare and the daily challenge make way for a mode, and the dare is back after it', () => {
  const game = openLink('/beat/50/pig', {});
  game.run("today = () => '2026-12-25'; pickMode('rednose')");
  assert.equal(game.elements.dare.hidden, true);
  game.run('pickMode(null)');
  assert.equal(game.elements.dare.hidden, false);
  game.run("takeDaily(); pickMode('delivery')");
  assert.deepEqual([game.G.daily, game.G.xmas], [null, 'delivery']);
});

test('the modes have none of the worlds\' own rules, snacks or flags', () => {
  for (const mode of ['delivery', 'rednose']) for (let world = 0; world < 5; world++) {
    const game = onDay('2026-12-25');
    game.run(`pickMode('${mode}'); G.world = ${world}; press()`);
    for (const name of ['gravity', 'wind', 'sway', 'mud']) assert.equal(game.run(`rule('${name}')`), undefined);
    assert.equal(game.run("twist('snacks') || twist('ghosts')"), false);
    assert.equal(game.elements.chonk.hidden, true);
    game.run('step(STEP); draw()');
  }
});

test('a present in a chimney gives 2 points once, and a miss costs nothing', () => {
  const game = onDay('2026-12-25');
  const drop = off => game.run(`G.presents = [{ x: 100, y: CHIMNEY_Y - 5, vy: 300, n: 0, age: 0 }]; G.chimneys[0].x = 100 + ${off}; for (let i = 0; i < 40; i++) deliver(STEP)`);
  game.run("pickMode('delivery'); press(); G.pillars = []; G.chimneys = [{ x: 100, done: false, seed: 0 }]");
  drop(50); assert.deepEqual([game.G.score, game.G.delivered, game.G.presents.length], [0, 0, 0]);
  drop(20); assert.deepEqual([game.G.score, game.G.delivered], [2, 1]);
  drop(0); assert.deepEqual([game.G.score, game.G.delivered], [2, 1]);
});

test('everyone is smaller in Special Delivery, to look at and to bump into, and only there', () => {
  const game = onDay('2026-12-25'), size = () => game.run('hitY()'), usual = size();
  game.run("pickMode('delivery')"); assert.equal(size(), usual * .75);
  game.run("pickMode('rednose')"); assert.equal(size(), usual);
  game.run('pickMode(null)'); assert.equal(size(), usual);
});

test('Special Delivery is easy: a bot that never aims clears 60 gaps in every world and still hits some chimneys', () => {
  for (let world = 0; world < 5; world++) {
    const game = onDay('2026-12-25');
    game.run(`pickMode('delivery'); G.world = ${world}; press()`);
    game.run(`while (G.mode === 'play' && G.gaps < 60) { const next = G.pillars.find(p => p.x + PILLAR_W + hitX() > flyerX()); if (G.y > next.bottom - 60 && G.vy > -100) flap(); step(STEP); }`);
    assert.equal(game.G.gaps, 60);
    assert.ok(game.G.delivered >= 6, `only ${game.G.delivered}`);
    assert.equal(game.G.score, 60 + game.G.delivered * 2);
  }
});

test('Red Nose Night is fair: a bot that reacts 0.15 s after a gap is lit clears 60, on a narrow phone', () => {
  for (let world = 0; world < 5; world++) {
    const game = onDay('2026-12-25');
    game.G.W = 296;
    game.run(`pickMode('rednose'); G.world = ${world}; press()`);
    game.run(`var lit = null, since = 0, aim = G.y; while (G.mode === 'play' && G.gaps < 60) {
      const next = G.pillars.find(p => p.x + PILLAR_W + hitX() > flyerX()), off = Math.max(0, next.top - G.y, G.y - next.bottom);
      if (lit !== next && Math.hypot(Math.max(0, next.x - flyerX() - 30), off) < glow() * .78) { lit = next; since = G.t; }
      if (lit === next && G.t - since > .15) aim = next.bottom - 38;
      if (G.y > aim && G.vy > -100) flap(); step(STEP);
    }`);
    assert.equal(game.G.gaps, 60);
  }
});

test('the lights go out for Red Nose Night and on again after a crash, and every character has a nose', () => {
  const game = onDay('2026-12-25');
  game.run("pickMode('rednose')"); wait(game, 1);
  assert.equal(game.G.dark, 1);
  game.run('frame(last + 16)');
  assert.equal(game.body.style.background, game.run('NIGHT'));
  for (const { id, nose } of game.run('CHARACTERS')) assert.equal(nose?.length, 2, id);
  game.run('press(); G.y = SEA; step(STEP)'); wait(game, 1);
  assert.equal(game.G.dark, 0);
});

test('every flap in a Christmas mode rings the next note of its carol, and no other game rings', () => {
  for (const mode of ['delivery', 'rednose', null]) {
    const game = onDay('2026-12-25');
    game.run(`pickMode(${JSON.stringify(mode)}); var rung = []; sound.bell = note => rung.push(note); press()`);
    game.run('for (let i = 0; i < 59; i++) flap()');
    const carol = mode ? [...game.run(`MODES.${mode}.carol`)] : [];
    assert.deepEqual([...game.run('rung')], mode ? [...carol, ...carol, ...carol].slice(0, 60) : [], mode);
  }
});

test('the modes are dressed up in every world, for looks only, and the own look is back after', () => {
  for (const mode of ['delivery', 'rednose']) for (let world = 0; world < 5; world++) {
    const game = onDay('2026-12-25');
    game.run(`var worn = [], drawn = []; { const real = dressed; dressed = (who, look) => { worn.push(look); real(who, look); }; } candy = () => drawn.push('candy');`);
    game.run(`pickMode('${mode}'); G.world = ${world}; press(); G.seams = [{ x: 100, from: ${world}, to: ${(world + 1) % 5}, crossed: true }]; draw()`);
    assert.equal(game.run('worn.at(-1)'), game.run(`COSTUMES.${mode}`));
    assert.ok(game.run('drawn').length, mode);
    game.run('G.y = SEA; step(STEP)'); wait(game, 1);
    game.run('pickMode(null); drawn = []; start(); draw()');
    assert.equal(game.run('worn.at(-1)'), undefined);
    assert.equal(game.run('drawn').length, 0);
  }
});

// ---------- Telling players about the wardrobe and the next character ----------
// Opens the normal game on a given day.
function openOn(day, saved = {}) { const game = loadGame(saved); game.run(`today = () => '${day}'; ui()`); return game; }
test('the title and the score card show the next character only as a shadow, with a clue and the stamps to go', () => {
  const show = (n, day = '2027-03-20') => { const game = openOn(day, { [STAMPS]: stampsFrom('2026-12-23', n) }); return [game.elements.tip.hidden, game.elements['tip-says']?.textContent, game.elements['unlock-says']?.textContent, game.elements.clue?.textContent]; };
  assert.deepEqual(show(0).slice(0, 3), [false, '10 more stamps to find out', '0 of 10 stamps']);
  assert.match(show(0)[3], /Lives in the Arctic\.$/);
  assert.equal(show(9)[1], '1 more stamp to find out');
  assert.deepEqual(show(10).slice(1, 3), ['10 more stamps to find out', '10 of 20 stamps']);
  assert.equal(show(39)[0], true, 'nobody left to unlock');
  const game = loadGame();
  for (const { id, name, stamps, clue } of game.run('CHARACTERS')) {
    if (!stamps) continue;
    assert.ok(clue, `${id} needs a clue`);
    assert.ok(!clue.toLowerCase().includes(name), `the clue gives away the ${name}`);
  }
});

test('the countdown is right for players who skip days, who can get a character before its number', () => {
  for (const [name, plays] of [['every other day', i => i % 2 === 0], ['weekends', i => [3, 4].includes(i % 7)], ['weekdays', i => ![3, 4].includes(i % 7)]]) {
    const days = Array.from({ length: 400 }, (_, i) => i).filter(plays).map(i => later('2026-12-23', i)).slice(0, 45);
    const goals = loadGame(), all = days.map(d => `${d}:${goals.run(`goal('${d}').kind`)}`), game = openOn(days[0]);
    const count = n => game.run(`today = () => '${days[n]}'; localStorage.setItem('${STAMPS}', '${all.slice(0, n).join(' ')}'); (() => { const next = nextCharacter(); return next && [next.character.id, next.left]; })()`);
    const early = n => keys(all.slice(0, n).join(' '));
    for (let n = 0; n < 45; n++) {
      const now = count(n); if (!now) break;
      const [id, left] = now, comes = early(n + 1).includes(id);
      assert.equal(left === 1, comes, `${name}, ${n} stamps: ${left} to go for the ${id}`);
    }
  }
});

test('the banner stays away where stamps do not count, and in the middle of a run', () => {
  const hidden = game => [game.elements.tip.hidden, game.elements['tip-over'].hidden];
  assert.deepEqual(hidden(openOn('2027-01-10')), [false, false]);
  assert.deepEqual(hidden(openDaily('2027-01-10')), [true, false], 'the title is full with the daily challenge, the score card is not');
  assert.deepEqual(hidden(openLink('/beat/5/pig')), [true, false]);
  for (const flags of [{ rewards: false }, { daily: false }]) assert.deepEqual(hidden(loadGame({}, null, flags)), [true, true]);
  const game = openOn('2026-12-25');
  game.run("pickMode('rednose')");
  assert.deepEqual(hidden(game), [true, true]);
  game.run('pickMode(null)');
  game.elements.twists.react.click();
  assert.deepEqual(hidden(game), [true, true]);
});

test('the sheet about the next character leads to the challenge and the wardrobe', () => {
  const game = openOn('2027-01-10'), { elements } = game;
  click(game, 'tip');
  assert.equal(elements.unlock.hidden, false);
  elements['unlock-play'].react.click();
  assert.deepEqual([elements.unlock.hidden, game.G.daily, game.G.mode], [true, '2027-01-10', 'ready']);
  doGoal(game); game.run(crashNow); wait(game, 1);
  click(game, 'tip-over');
  assert.equal(elements['unlock-play'].hidden, true, 'one stamp a day');
  assert.match(elements['unlock-today'].textContent, /tomorrow/);
  elements['unlock-dress'].react.click();
  assert.deepEqual([elements.unlock.hidden, elements.wardrobe.hidden], [true, false]);
});

test('a label points at the wardrobe until it was opened once', () => {
  const saved = {}, game = loadGame(saved), { elements } = game;
  assert.equal(elements['dress-up'].hidden, false);
  game.run('press()');
  assert.equal(elements['dress-up'].hidden, true, 'not during a run');
  game.run(crashNow);
  assert.equal(elements['dress-up'].hidden, false);
  elements['dress-up'].react.click();
  assert.deepEqual([elements.wardrobe.hidden, elements['dress-up'].hidden], [false, true]);
  assert.equal(loadGame(saved).elements['dress-up'].hidden, true, 'remembered');
  assert.equal(loadGame({ [LOOK]: 'pig:none' }).elements['dress-up'].hidden, true, 'nor for someone who already dressed up');
});
