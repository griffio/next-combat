// The men's names. A battle is given a roster by the page, which asks the model for one while the lobby is up
// (server/commander.js, POST /names); cleanNames() makes any answer safe to use, and builtinNames() is the roster
// when there is no model to ask, and fills in when the model's runs short. Names never touch the fighting: the same
// seed plays the same battle whatever the men are called.
import { makeRng } from '../util.js';

// English, American and continental European, as the model is asked for
const FIRST = ['Jack', 'Tom', 'Harry', 'George', 'Arthur', 'Frank', 'Walter', 'Stanley', 'Albert', 'Ernest', 'Bill', 'Jim', 'Joe', 'Eddie', 'Ray', 'Hank', 'Earl', 'Dale', 'Wayne', 'Chuck',
  'Sean', 'Liam', 'Callum', 'Ewan', 'Owen', 'Rhys', 'Pierre', 'Luc', 'Henri', 'Marcel', 'Karl', 'Otto', 'Dieter', 'Jürgen', 'Marco', 'Luca', 'Paolo', 'Enzo', 'Javier', 'Diego',
  'Pablo', 'Jan', 'Piet', 'Willem', 'Tomasz', 'Marek', 'Piotr', 'Lars', 'Sven', 'Erik', 'Nils', 'Mikkel', 'Pavel', 'Jiří', 'Nuno', 'Rui', 'Nikos', 'István', 'Mateusz', 'Anders'];
const LAST = ['Smith', 'Baker', 'Fletcher', 'Hughes', 'Carter', 'Marsh', 'Whitlock', 'Ashby', 'Penrose', 'Thorne', 'Miller', 'Kowalczyk', 'Harlan', 'Brennan', 'Castellano', 'Novak', 'Lindqvist', 'Becker', 'Okafor', 'Ramirez',
  'MacLeod', 'Fraser', 'Sinclair', "O'Dowd", 'Gallagher', 'Llewellyn', 'Pritchard', 'Moreau', 'Lefèvre', 'Girard', 'Dubois', 'Schäfer', 'Vogel', 'Brandt', 'Hartmann', 'Krause', 'Ricci', 'Conti', 'Ferrara', 'Bellini',
  'Navarro', 'Ortega', 'Delgado', 'Molina', 'de Vries', 'Jansen', 'van Dijk', 'Bakker', 'Wiśniewski', 'Zieliński', 'Kamiński', 'Nowak', 'Andersson', 'Bergström', 'Holm', 'Nygaard', 'Halvorsen', 'Sørensen', 'Dvořák', 'Svoboda',
  'Carvalho', 'Teixeira', 'Papadakis', 'Kovács', 'Horváth', 'Petrov', 'Keller', 'Baumann', 'Fontaine', 'Mercier', 'Rossetti', 'Marchetti', 'Aguilar', 'Vega', 'Visser', 'Mulder', 'Lund', 'Dahl', 'Eriksen', 'Virtanen',
  'Doyle', 'Kavanagh', 'Sutherland', 'Driscoll', 'Hale', 'Tanner', 'Cobb', 'Reyes', 'Kaplan', 'Jablonski', 'Sorrento', 'Voss', 'Renard', 'Albrecht', 'Lombardi', 'Salazar', 'Hendriks', 'Wójcik', 'Lindholm', 'Maddox'];

// A name is letters with the odd space, hyphen or apostrophe inside it: nothing else gets through, so a roster can
// go straight into a message. Takes "First Surname" strings or { first, last }; a surname is used once only, so
// "Pvt Smith" is one man. Returns [{ first, last }], at most max of them.
const word = (v, n) => typeof v === 'string' ? v.normalize('NFC').replace(/[’`]/g, "'").replace(/[^\p{L}' -]/gu, '').replace(/\s+/g, ' ').replace(/^[' -]+|[' -]+$/g, '').slice(0, n).trim() : '';
export function cleanNames(raw, max = 200) {
  if (!Array.isArray(raw)) return [];
  const out = [], seen = new Set();
  for (const r of raw) {
    let first = '', last = '';
    if (typeof r === 'string') { const s = word(r, 40), i = s.indexOf(' '); if (i > 0) { first = word(s.slice(0, i), 14); last = word(s.slice(i + 1), 18); } }
    else if (r && typeof r === 'object') { first = word(r.first, 14); last = word(r.last, 18); }
    if (first.length < 2 || last.length < 2 || seen.has(last.toLowerCase())) continue;
    seen.add(last.toLowerCase()); out.push({ first, last });
    if (out.length >= max) break;
  }
  return out;
}

// n names from the lists above, no surname twice (while they last) and none of those in taken: the same for the
// same seed
export function builtinNames(seed, n, taken = new Set()) {
  const rng = makeRng((seed | 0) * 977 + 5), out = [], pool = LAST.filter(l => !taken.has(l.toLowerCase()));
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  for (let i = 0; i < n; i++) out.push({ first: FIRST[Math.floor(rng() * FIRST.length)], last: i < pool.length ? pool[i] : `${LAST[i % LAST.length]}-${LAST[(i * 7 + 3) % LAST.length]}` });
  return out;
}
