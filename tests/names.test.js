// Run with: node --test
// Tries names that should and shouldn't be allowed on the leaderboard.
const test = require('node:test');
const assert = require('node:assert/strict');

const allowed = async name => { const { tidyName, isAllowed } = await import('../src/names.js'); return isAllowed(tidyName(name)); };
const refuses = async names => { for (const name of names) assert.equal(await allowed(name), false, `"${name}" should be refused`); };
const allows = async names => { for (const name of names) assert.equal(await allowed(name), true, `"${name}" should be allowed`); };

test('ordinary names are allowed, in any language', () => allows([
  'Luis', 'Ana Maria', 'José', "O'Brien", 'Jean-Luc', 'Player 1', 'xX_Walrus_Xx', 'Zoë 🦭', '🐘🐷', '李雷', 'Мария', 'Γιώργος', 'محمد', 'J. R. R.', '2026', 'A'
]));

test('names that only look rude are allowed', () => allows([
  'Harshit', 'Nishita', 'Hitchcock', 'Peacock', 'Cassandra', 'Nazir', 'Nigeria', 'Niger', 'Nigel', 'Scunthorpe', 'Raccoon', 'Vergara', 'Dick Van Dyke',
  'Grape', 'Therapist', 'Analise', 'Siriporn', 'Essex', 'Cumming', 'Titania', 'Rabbit Chaser', 'Glass', 'Sam I Am', 'Computadora', 'Torpedo', 'Mr T'
]));

test('rude names are refused, and so are the usual ways around it', () => refuses([
  'fuck', 'FUCK YOU', 'BigFucker', 'fuuuuck', 'f.u.c.k', 'f u c k', 'fu_ck', 'sh1t', '$hit', 'shit69', 'a$$', 'BigShit', 'b1tch', 'fück', '𝓯𝓾𝓬𝓴', 'ｆｕｃｋ',
  'f\u200buck', 'fuсk', 'H1tler', 'mierda', 'Puta', 'cabrón'
]));

test('adverts, phone numbers and blank names are refused', () => refuses([
  'www.spam', 'buy.example.com', 'https://a.b', 'spam.xyz', 'call 555-123-4567', '+1 5551234567', '...', '   ', '', '\u3164', '\u2800', '\u202e\u200b', null, {}
]));

test('names are tidied', async () => {
  const { tidyName } = await import('../src/names.js');
  assert.equal(tidyName('  Ana \n  Maria '), 'Ana Maria');
  assert.equal(tidyName('x'.repeat(50)).length, 16);
  assert.equal(tidyName('Z' + '\u0335\u0336\u0337\u0338'.repeat(9)).length, 3, 'stacks of accents are cut down');
  assert.equal(tidyName('\u202e\u200b'), '');
  assert.equal(tidyName({}), '');
});
