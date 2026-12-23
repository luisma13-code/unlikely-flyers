// The page behind a challenge link such as /beat/14/walrus: the usual game, with the friend's score in the link's preview.
// Chat apps read only the og: tags and don't run the page's JavaScript, so the score has to be in them from the start.
const WHO = new Map([
  ['walrus', 'A walrus'], ['elephant', 'An elephant'], ['pig', 'A pig'], ['sloth', 'A sloth'], ['human', 'An office worker'],
  ['polarbear', 'A polar bear'], ['lion', 'A lion'], ['cow', 'A cow'], ['monkey', 'A monkey'], ['scientist', 'A scientist'], ['ostrich', 'An ostrich']
]);

// Gives null if the address isn't a challenge. The game reads the same address in readChallenge, in public/index.html.
export function challengePage(page, { origin, pathname }) {
  if (/^\/daily\/?$/i.test(pathname)) return withTags(page, {
    title: 'Can you beat the daily challenge?',
    description: 'A new silly rule and goal every day, and the same run for everyone. How far can you get?',
    url: origin + '/daily'
  });
  const [, score, animal, original] = pathname.toLowerCase().match(/^\/beat\/([1-9]\d{0,3})\/([a-z]+)(\/original)?\/?$/) ?? [];
  if (!WHO.has(animal)) return null;
  return withTags(page, {
    title: `Can you beat ${score}?`,
    description: `${WHO.get(animal)} scored ${score} ${original ? 'in the original game' : 'with fun twists'}. Your turn to flap.`,
    url: `${origin}/beat/${score}/${animal}${original ?? ''}`
  });
}
function withTags(page, tags) {
  for (const [name, text] of Object.entries(tags)) {
    page = page.replace(new RegExp(`(<meta property="og:${name}" content=")[^"]*`), (_, start) => start + text);
  }
  return page;
}
