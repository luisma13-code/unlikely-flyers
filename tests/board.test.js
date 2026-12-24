// Run with: node --test
// Tries the leaderboard's rules on a real SQLite database in memory, with a clock the test can move.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

async function newBoard() {
  const { Board } = await import('../src/board.js');
  const db = new DatabaseSync(':memory:');
  const sql = { exec(query, ...values) { const rows = db.prepare(query).all(...values); return { toArray: () => rows }; } };
  const clock = { now: 1e12 };
  const board = new Board(sql, () => clock.now);
  const play = (player, score, seconds = score * 2, twists = false, gaps, day) => {
    const { run } = board.start(player);
    clock.now += seconds * 1000;
    return board.finish(player, run, score, twists, gaps, day);
  };
  return { board, clock, play, reopen: () => new Board(sql, () => clock.now) };
}

test('players are ranked by their best score, and ids stay private', async () => {
  const { board, play } = await newBoard();
  board.rename('a', 'Ana'); board.rename('b', 'Ben');
  play('a', 5); play('b', 9); play('a', 3);
  const seen = board.show('a');
  assert.deepEqual(seen.rows, [{ rank: 1, name: 'Ben', score: 9, you: false }, { rank: 2, name: 'Ana', score: 5, you: true }]);
  assert.equal(seen.total, 2);
});

test('a tie goes to whoever got there first', async () => {
  const { board, play } = await newBoard();
  board.rename('a', 'Ana'); board.rename('b', 'Ben');
  play('b', 5); play('a', 5);
  assert.deepEqual(board.show('a').rows.map(r => r.name), ['Ben', 'Ana']);
});

test('a score from before you gave a name counts once you do', async () => {
  const { board, play } = await newBoard();
  assert.equal(play('a', 4).rows.length, 0);
  assert.deepEqual(board.rename('a', 'Ana').rows, [{ rank: 1, name: 'Ana', score: 4, you: true }]);
});

test('a score that came too fast does not count', async () => {
  const { play } = await newBoard();
  assert.equal(play('a', 100, 10).counted, false);
  assert.equal(play('a', 100, 155).counted, true);
  assert.equal(play('a', 100, 70, true).counted, false);
  assert.equal(play('a', 100, 80, true).counted, true, 'snacks make points come faster with twists');
});

test('a score needs its own unused ticket', async () => {
  const { board, clock } = await newBoard();
  const { run } = board.start('a');
  clock.now += 60000;
  assert.equal(board.finish('b', run, 5).counted, false, "someone else's ticket");
  assert.equal(board.finish('a', 'invented', 5).counted, false);
  assert.equal(board.finish('a', run, 5).counted, true);
  assert.equal(board.finish('a', run, 6).counted, false, 'used twice');
  for (const odd of [0, -1, 2.5, '7', null, 1e99]) {
    const next = board.start('a').run;
    clock.now += 60000;
    assert.equal(board.finish('a', next, odd).counted, false, String(odd));
  }
});

test('far down the board, you still see yourself and whoever is just ahead', async () => {
  const { board, play } = await newBoard();
  for (let i = 1; i <= 15; i++) { board.rename('p' + i, 'P' + i); play('p' + i, 100 - i); }
  const seen = board.show('p15');
  assert.deepEqual(seen.rows.map(r => r.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 14, 15]);
  assert.equal(seen.total, 15);
});

test('the twists have their own board, with the same names', async () => {
  const { board, play } = await newBoard();
  board.rename('a', 'Ana'); board.rename('b', 'Ben');
  play('a', 9); play('b', 5);
  assert.equal(board.show('a', true).rows.length, 0);
  assert.deepEqual(play('b', 7, 14, true, 5).rows, [{ rank: 1, name: 'Ben', score: 7, you: true, gaps: 5 }]);
  play('b', 3, 6, true);
  assert.equal(board.show('b', true).you.score, 7, 'only the best counts');
  assert.deepEqual(board.show('a').rows.map(r => [r.name, r.score]), [['Ana', 9], ['Ben', 5]]);
  play('c', 8, 16, true);
  assert.deepEqual(board.rename('c', 'Cy', true).rows.map(r => r.name), ['Cy', 'Ben'], 'a score from before the name');
});

test('each day of the daily challenge has its own board, apart from the others', async () => {
  const { board, clock, play } = await newBoard();
  clock.now = Date.parse('2026-12-23T12:00Z');
  board.rename('a', 'Ana'); board.rename('b', 'Ben');
  play('a', 20, 40, true);
  play('a', 6, 12, true, undefined, '2026-12-23'); play('b', 8, 16, true, undefined, '2026-12-23'); play('a', 4, 8, true, undefined, '2026-12-23');
  assert.deepEqual(board.show('a', true, '2026-12-23').rows.map(r => [r.name, r.score]), [['Ben', 8], ['Ana', 6]]);
  assert.equal(board.show('a', true, '2026-12-23').you.score, 6);
  assert.deepEqual(board.show('a', true).rows.map(r => [r.name, r.score]), [['Ana', 20]]);
  assert.equal(board.show('a').rows.length, 0);
  clock.now = Date.parse('2026-12-24T12:00Z');
  assert.deepEqual(play('b', 3, 6, true, undefined, '2026-12-24').rows.map(r => [r.name, r.score]), [['Ben', 3]]);
  assert.equal(board.show('a', true, '2026-12-23').rows.length, 2, 'the day before is still there');
});

test('a daily score keeps how far it got, and only a better score moves it', async () => {
  const { board, clock, play } = await newBoard(), day = '2026-12-23';
  clock.now = Date.parse(day + 'T12:00Z');
  board.rename('a', 'Ana');
  const gaps = () => board.show('a', true, day).rows[0].gaps;
  play('a', 6, 12, true, 4, day); assert.equal(gaps(), 4);
  play('a', 6, 12, true, 6, day); assert.equal(gaps(), 4);
  play('a', 9, 18, true, 5, day); assert.equal(gaps(), 5);
  play('a', 10, 20, true, 11, day); assert.equal(gaps(), null, 'more gaps than points cannot be right');
  assert.equal(board.show('a', true).rows.length, 0);
  assert.equal(board.show('a').you.score, 0);
});

test('a daily score only counts for a date that it is somewhere in the world', async () => {
  const { clock, play } = await newBoard();
  const at = (time, day) => { clock.now = Date.parse(time); return play('a', 1, 2, true, undefined, day).counted; };
  assert.equal(at('2026-12-22T09:59Z', '2026-12-23'), false, 'nowhere yet');
  assert.equal(at('2026-12-22T10:00Z', '2026-12-23'), true, 'midnight in Kiribati');
  assert.equal(at('2026-12-24T11:59:59Z', '2026-12-23'), true, 'a run that ends after midnight counts for the day it started');
  assert.equal(at('2026-12-24T12:00Z', '2026-12-23'), false, 'over everywhere');
  assert.equal(at('2026-12-23T12:00Z', '2026-99-99'), false, 'no such day');
});

test('scores from before the twists stay on the original board', async () => {
  const { Board } = await import('../src/board.js');
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE players (id TEXT PRIMARY KEY, name TEXT, score INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
    INSERT INTO players VALUES ('a', 'Ana', 31, 1)`);
  const board = new Board({ exec(query, ...values) { const rows = db.prepare(query).all(...values); return { toArray: () => rows }; } });
  assert.deepEqual(board.show('a').you, { name: 'Ana', score: 31 });
  assert.deepEqual(board.show('a', true).you, { name: 'Ana', score: 0 });
});

test('the twists board says how far the best run got, not the latest one', async () => {
  const { board, play } = await newBoard();
  board.rename('a', 'Ana');
  const gaps = () => board.show('b', true).rows[0].gaps;
  play('a', 9, 20, true, 6); assert.equal(gaps(), 6);
  play('a', 8, 20, true, 8); assert.equal(gaps(), 6);
  play('a', 12, 30, true, 7); assert.equal(gaps(), 7);
  play('a', 13, 30, true); assert.equal(gaps(), null, 'an older copy of the game does not say');
  let score = 13;
  for (const odd of [0, -1, 2.5, '7', 99, {}]) {
    assert.equal(play('a', ++score, 60, true, odd).counted, true);
    assert.equal(gaps(), null, String(odd));
  }
});

test('scores from before the snacks get their distance once, and later ones stay unknown', async () => {
  const { Board } = await import('../src/board.js');
  const db = new DatabaseSync(':memory:');
  const before = Date.parse('2026-12-22T22:00:00Z'), after = Date.parse('2026-12-23T03:00:00Z');
  db.exec(`CREATE TABLE players (id TEXT PRIMARY KEY, name TEXT, score INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
    CREATE TABLE twist_scores (player TEXT PRIMARY KEY, score INTEGER NOT NULL, at INTEGER NOT NULL);
    INSERT INTO players VALUES ('a', 'Ana', 0, 1), ('b', 'Ben', 0, 1);
    INSERT INTO twist_scores VALUES ('a', 31, ${before}), ('b', 20, ${after})`);
  const open = () => new Board({ exec(query, ...values) { const rows = db.prepare(query).all(...values); return { toArray: () => rows }; } });
  for (const board of [open(), open()]) {
    assert.deepEqual(board.show('c', true).rows.map(r => [r.name, r.score, r.gaps]), [['Ana', 31, 31], ['Ben', 20, null]]);
  }
});

test('a name that is not allowed changes nothing', async () => {
  const { board } = await newBoard();
  board.rename('a', 'Ana');
  for (const name of ['fuck', 'www.spam', '...', undefined]) {
    const seen = board.rename('a', name);
    assert.equal(seen.refused, true);
    assert.equal(seen.you.name, 'Ana');
  }
  assert.equal(board.rename('a', 'Bea').refused, undefined);
});

test('a bad name already on the board comes off, and its score waits for a new one', async () => {
  const { board, play, reopen } = await newBoard();
  board.rename('a', 'Ana'); play('a', 5); play('b', 9);
  board.sql.exec("UPDATE players SET name = 'fuck' WHERE id = 'b'");
  const again = reopen();
  assert.deepEqual(again.show('b').rows.map(r => r.name), ['Ana']);
  assert.deepEqual(again.rename('b', 'Ben').rows.map(r => [r.name, r.score]), [['Ben', 9], ['Ana', 5]]);
});

test('the speed check matches the real game', async () => {
  const { secondsPerPoint } = await import('../src/board.js');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const number = name => Number(html.match(new RegExp(`\\b${name} = (\\d+)`))[1]);
  const gap = number('SPACING') / number('SPEED');
  assert.equal(secondsPerPoint(false), gap);
  assert.equal(secondsPerPoint(true), gap / (1 + number('SNACK_POINTS') / 2), 'at most one snack every second gap');
  assert.equal(secondsPerPoint(true, '2026-12-25'), gap / (1 + number('SNACK_POINTS')), 'a snack at every gap on Feast Day');
});
