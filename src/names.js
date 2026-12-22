// Decides which names may go on the leaderboard. No filter catches everything, so this one aims for the common cases
// without turning away real names. The words themselves are in blocked-words.js.
import { ANYWHERE, ALONE, FINE } from './blocked-words.js';

// Up to 16 characters, without line breaks, invisible characters or stacks of accents.
export function tidyName(name) {
  if (typeof name !== 'string') return '';
  const clean = name.normalize('NFC').replace(/\s+/g, ' ')
    .replace(/\p{C}|(?!\uFE0F)\p{Default_Ignorable_Code_Point}|\u2800/gu, '')         // \uFE0F stays: it gives emoji their colour
    .replace(/(\p{M}{2})\p{M}+/gu, '$1').trim();
  return [...clean].slice(0, 16).join('').trim();
}

// Expects a name that has been through tidyName.
export function isAllowed(name) {
  const plain = name.normalize('NFKC');                             // turns fancy letters, such as 𝓕 or Ｆ, into plain ones
  if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(plain)) return false;                     // nothing but dots and dashes
  if (LINK.test(plain) || plain.replace(/[\s().+-]/g, '').match(/\d{7}/)) return false;        // adverts and phone numbers
  if (/\p{Script=Latin}/u.test(plain) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(plain)) return false;     // lookalike letters
  return !words(plain).some(isRude);
}

const LINK = /https?:|www\.|\w\.(com|net|org|io|gg|co|me|tv|xyz|ru|info|biz|shop|site|online|club|link|app|dev|ly)\b/i;

// Every way of reading the name as words: as typed, split at BigLetters and symbols, with digits as letters, and s p e l t  o u t.
function words(name) {
  const typed = name.normalize('NFD').replace(/\p{M}/gu, '');
  const readings = [typed, typed.replace(/[0134578@$!]/g, c => LETTERS[c])];
  return readings.flatMap(text => {
    const split = text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').split(/\P{L}+/u);
    const joined = text.split(' ').map(word => word.replace(/\P{L}/gu, ''));
    const spelt = text.match(/(?<!\p{L})\p{L}(?:\P{L}+\p{L}(?!\p{L}))+/gu) ?? [];
    return [...split, ...joined, ...spelt.map(s => s.replace(/\P{L}/gu, ''))];
  }).filter(Boolean).map(word => word.toLowerCase());
}
const LETTERS = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i' };

// Each letter may be repeated, so "fuck" also finds "fuuuck". A double letter needs two, so "Niger" is fine.
const stretchy = word => word.replace(/(.)\1*/g, run => `${run[0]}{${run.length},}`);
const inside = new RegExp(ANYWHERE.map(stretchy).join('|'));
const whole = new RegExp(`^(${ALONE.map(stretchy).join('|')})$`);
const isRude = word => !FINE.includes(word) && (inside.test(word) || whole.test(word));
