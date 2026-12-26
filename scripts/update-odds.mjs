/**
 * Gets World Juniors odds from OddsPapi and saves them in the shared row "wjc-odds", which the app shows.
 * Run by .github/workflows/odds.yml. The key comes from the ODDSPAPI_KEY secret and is never printed or saved.
 *
 * Runs once an hour, and every 15 minutes in the hours before picks lock. The free plan allows 250 requests a
 * month in all, so it counts its own and stops at MAX_REQUESTS.
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';

const API = 'https://api.oddspapi.io/v4';
const HOCKEY = 15;
const MAX_REQUESTS = 230;
const STATE_ID = 'odds-state-wjc2027'; // not "wjc-…", so phones don't download it
// First one with odds for a game wins. The label is what the guys see.
export const BOOKS = [['playnow', 'PlayNow'], ['bet99', 'BET99'], ['sportsinteraction', 'Sports Interaction']];
// Markets whose id is known. Other lines of the same kind are found by matching these.
const KNOWN = { winner: 151, winner60: 153, spread: 15228, spread60: 1580, total: 15178, total60: 1530 };
// false: look and take notes, but show nothing in the app. Turn on once real odds have been compared with the betting app.
const SHOW_IN_APP = process.env.SHOW_IN_APP === 'yes';
const MINUTE = 60000;

export function readConfig() {
  const window = {};
  const el = { classList: { add() {} } };
  vm.runInNewContext(readFileSync(new URL('../world-juniors/config.js', import.meta.url), 'utf8'), {
    window, location: { hostname: '', search: '' }, document: { documentElement: el, querySelector: () => null, head: { append() {} } }, URLSearchParams, Date, console
  });
  return window.WJC;
}
function readDatabase() {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const block = app.slice(app.indexOf('DEFAULT_SUPABASE_CONFIG'));
  return { url: block.match(/url:\s*['"]([^'"]+)/)[1], key: block.match(/key:\s*['"]([^'"]+)/)[1] };
}

const plain = name => String(name || '').toLowerCase().replace(/\b(u-?20|under 20|juniors?|jr)\b/g, '').replace(/[^a-z]/g, '');
const ALIASES = { CZE: ['czechrepublic'], USA: ['unitedstates', 'unitedstatesofamerica'], SVK: ['slovakrepublic'] };

/** Matches the API's fixtures to our games, by both team names and the start time. */
export function matchFixtures(fixtures, W) {
  const codeOf = name => Object.keys(W.teams).find(c => [plain(W.teams[c]), ...(ALIASES[c] || [])].includes(plain(name)));
  const found = {};
  for (const g of W.days.flatMap(d => d.games)) {
    const same = fixtures.filter(f => {
      const codes = [codeOf(f.participant1Name), codeOf(f.participant2Name)];
      return codes.includes(g.a) && codes.includes(g.b) && Math.abs(Date.parse(f.startTime) - Date.parse(g.start)) < 3 * 60 * MINUTE;
    });
    if (same.length === 1) {
      found[same[0].fixtureId] = { no: g.no, tournamentId: same[0].tournamentId, home: codeOf(same[0].participant1Name), away: codeOf(same[0].participant2Name) };
    }
  }
  return found;
}

/** Keeps the few market ids we use: { 15178: { kind: 'total', line: 6.5, note: '', outcomes: [id, id] } } */
export function pickMarkets(all) {
  const byId = new Map(all.map(m => [m.marketId, m]));
  const base = name => String(name).replace(/[+-]?\d+(\.\d+)?/g, '').trim();
  const kept = {};
  for (const [name, id] of Object.entries(KNOWN)) {
    const known = byId.get(id);
    if (!known) continue;
    const kind = name.replace(/60$/, '');
    for (const m of kind === 'winner' ? [known] : all) {
      if (m.sportId !== known.sportId || m.playerProp || m.marketType !== known.marketType || m.period !== known.period || base(m.marketName) !== base(known.marketName)) continue;
      kept[m.marketId] = { kind: name === 'winner60' ? name : kind, line: m.handicap, note: name.endsWith('60') && kind !== 'winner' ? '60 min' : '',
        outcomes: Object.fromEntries(m.outcomes.map(o => [String(o.outcomeName).toLowerCase(), o.outcomeId])) };
    }
  }
  return kept;
}

const fromDecimal = d => (d >= 2 ? `+${Math.round((d - 1) * 100)}` : `-${Math.round(100 / (d - 1))}`);

// The app's own American price when it gives one that agrees with the decimal price, so -900 doesn't become -901
function american({ price, us }) {
  const n = Number(us);
  const same = Math.abs(n) >= 100 && Math.abs((n > 0 ? 1 + n / 100 : 1 + 100 / -n) - price) < price * 0.01;
  return same ? (n > 0 ? `+${n}` : `${n}`) : fromDecimal(price);
}

/** Turns one bookmaker's markets for a game into what the app reads. Anything unclear is left out. */
export function readGame(book, match, markets) {
  if (!book || book.suspended || book.bookmakerIsActive === false) return null;
  const seen = Object.entries(book.markets || {}).filter(([id, m]) => markets[id] && m.marketActive !== false).map(([id, m]) => {
    const def = markets[id];
    const side = (...names) => {
      const p = m.outcomes?.[names.map(n => def.outcomes[n]).find(x => x !== undefined)]?.players?.['0'];
      return p && p.active !== false && Number(p.price) > 1.001 && Number(p.price) < 1000 ? { price: Number(p.price), us: p.priceAmerican, main: !!p.mainLine } : null;
    };
    return { ...def, home: side('1', 'home'), away: side('2', 'away'), tie: side('x', 'draw', 'tie'), over: side('over'), under: side('under') };
  });
  const { home, away } = match;
  const out = {};
  const win = seen.find(m => m.kind === 'winner' && m.home && m.away);
  if (win) out.winner = { odds: { [home]: american(win.home), [away]: american(win.away) } };
  const three = seen.find(m => m.kind === 'winner60' && m.home && m.away && m.tie);
  if (three) out.winner60 = { odds: { [home]: american(three.home), [away]: american(three.away), tie: american(three.tie) } };

  // One line each: overtime counted first, then the bookmaker's main line, then the most even one
  const best = (kind, a, b) => seen.filter(m => m.kind === kind && m[a] && m[b] && Number.isFinite(m.line))
    .sort((x, y) => (x.note ? 1 : 0) - (y.note ? 1 : 0) || (y[a].main ? 1 : 0) - (x[a].main ? 1 : 0)
      || Math.abs(x[a].price - x[b].price) - Math.abs(y[a].price - y[b].price))[0];
  const total = best('total', 'over', 'under');
  if (total) out.total = { line: total.line, note: total.note, odds: { over: american(total.over), under: american(total.under) } };
  const spread = best('spread', 'home', 'away');
  // The line belongs to the first team. Giving goals must pay more than just winning, and getting goals less.
  // If not, the line was read the wrong way round, so leave it out.
  const signFits = spread && win && spread.line !== 0 && (spread.line < 0
    ? spread.home.price > win.home.price && spread.away.price < win.away.price
    : spread.home.price < win.home.price && spread.away.price > win.away.price);
  if (signFits) {
    out.spread = { line: { [home]: spread.line, [away]: -spread.line }, note: spread.note, odds: { [home]: american(spread.home), [away]: american(spread.away) } };
  }
  return Object.keys(out).length ? out : null;
}

/** Which apps to ask. Between hourly looks, only the one that last had odds, to save requests. */
export function booksToAsk(state, firstLook) {
  const known = BOOKS.filter(([slug]) => slug === state.book);
  return firstLook ? BOOKS : known.length ? known : BOOKS.slice(0, 1);
}

/** Midnight to 8 AM in Toronto: skip, to save requests. */
export const isNight = now => { const h = new Date(now - 5 * 60 * MINUTE).getUTCHours(); return h < 8; };

/** How long to wait before the next look, or 0 to stop until the next hourly run. */
export function nextWait(W, now) {
  const busy = W.days.some(d => now > Date.parse(d.lockAt) - 5 * 60 * MINUTE && now < Date.parse(d.lockAt) + 30 * MINUTE);
  return busy ? 15 * MINUTE : 0;
}

async function main() {
  const key = process.env.ODDSPAPI_KEY?.trim();
  if (!key) return console.log(`::warning::No ODDSPAPI_KEY secret found, so there is nothing to do.${process.env.IS_VARIABLE === 'true' ? ' There is a variable with that name. It must be a secret.' : ''}`);
  const W = readConfig(), db = readDatabase();
  const games = W.days.flatMap(d => d.games);
  if (!W.enabled) return console.log('World Juniors week is off.');

  const headers = { apikey: db.key, 'content-type': 'application/json' };
  const readRow = async id => {
    const r = await fetch(`${db.url}/rest/v1/friday_parlays?id=eq.${id}&select=notes`, { headers });
    if (!r.ok) throw new Error(`Could not read ${id}: ${r.status}`);
    try { return JSON.parse((await r.json())[0]?.notes) || {}; } catch { return {}; }
  };
  const writeRow = async (id, notes) => {
    const r = await fetch(`${db.url}/rest/v1/friday_parlays`, {
      method: 'POST', headers: { ...headers, prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ id, week_date: W.days[0].date, bettor_name: 'Squad', status: 'wjc', stake: 0, total_odds: '--', potential_payout: 0, updated_at: new Date().toISOString(), notes: JSON.stringify(notes) })
    });
    if (!r.ok) throw new Error(`Could not save ${id}: ${r.status}`);
  };
  const state = { requests: 0, ...(await readRow(STATE_ID)) };
  const get = async (path, params) => {
    if (state.requests >= MAX_REQUESTS) throw new Error('Request limit for the month reached.');
    state.requests++;
    await new Promise(done => setTimeout(done, 1000)); // the API wants half a second between calls
    const r = await fetch(`${API}/${path}?${new URLSearchParams({ ...params, apiKey: key })}`, { signal: AbortSignal.timeout(30000) });
    if (r.status === 404 && path.startsWith('odds')) { // how it says this app has no odds for these games
      state.last404 = String((await r.json().catch(() => ({})))?.error?.code || 'none').slice(0, 60);
      return [];
    }
    if (!r.ok) throw new Error(`OddsPapi ${path} answered ${r.status}`); // never print the address: it holds the key
    return r.json();
  };

  async function update(firstLook) {
    const open = games.filter(g => Date.parse(g.start) > Date.now()).map(g => g.no);
    if (!open.length) return console.log('No games left.');
    const missing = open.some(no => !Object.values(state.fixtures || {}).some(f => f.no === no));
    if (!state.markets || !Object.keys(state.markets).length) state.markets = pickMarkets(await get('markets', {}));
    if (missing && Date.now() - (state.lookedAt || 0) > 3 * 60 * MINUTE) {
      const all = await get('fixtures', { sportId: HOCKEY, from: '2026-12-27T00:00:00Z', to: '2026-12-31T00:00:00Z' });
      state.fixtures = matchFixtures(all, W);
      state.lookedAt = Date.now();
      // For checking a game that didn't match: anything in the list that looks like this tournament
      state.similar = all.filter(f => /u-?20|junior/i.test(`${f.tournamentName} ${f.participant1Name}`)).slice(0, 20)
        .map(f => `${f.participant1Name} v ${f.participant2Name}, ${f.startTime}, ${f.tournamentName}, ${f.categoryName}, odds ${f.hasOdds}`);
      state.listed = all.length;
    }
    const fixtures = state.fixtures || {};
    const leagues = [...new Set(Object.values(fixtures).map(f => f.tournamentId))].slice(0, 5);
    state.report = { fixtures: Object.values(fixtures).map(f => f.no), books: {} };
    if (leagues.length) {
      const survey = !state.surveyed || state.lookAgain !== 2; // the very first time, see what every app has
      const books = survey ? BOOKS : booksToAsk(state, firstLook);
      let saved = false;
      state.lookAgain = 2;
      if (!state.everyApp) {
        state.everyApp = {};
        for (const [id, f] of Object.entries(fixtures).filter(([, f]) => open.includes(f.no)).slice(0, 4)) {
          const books = (await get('odds', { fixtureId: id })).bookmakerOdds || {};
          state.everyApp[f.no] = Object.keys(books).filter(b => Object.values(books[b].markets || {}).length).join(' ');
        }
      }
      for (const [slug, label] of books) {
        const result = {}, seen = {};
        for (const f of await get('odds-by-tournaments', { tournamentIds: leagues.join(','), bookmaker: slug })) {
          const match = fixtures[f.fixtureId];
          if (!match || !open.includes(match.no) || Date.parse(f.startTime) < Date.now()) continue;
          const odds = readGame(f.bookmakerOdds?.[slug], match, state.markets);
          if (odds) result[match.no] = odds;
          const own = f.bookmakerOdds?.[slug];
          if (own) state.raw = { ...state.raw, [`${slug} ${match.no}`]: { on: own.bookmakerIsActive, suspended: own.suspended, updatedAt: f.updatedAt, winner: own.markets?.[151] } };
          seen[match.no] = Object.keys(f.bookmakerOdds?.[slug]?.markets || {}).slice(0, 60).join(' ');
        }
        state.report.books[slug] = Object.keys(result).map(Number);
        if (survey) state.surveyed = { ...state.surveyed, [slug]: { markets: seen, odds: result } };
        // One app at a time, so every price on screen is from the same place
        if (!saved && (Object.keys(result).length || slug === books.at(-1)[0])) {
          if (SHOW_IN_APP) await writeRow('wjc-odds', { source: label, updatedAt: new Date().toISOString(), games: result });
          state.book = Object.keys(result).length ? slug : null;
          saved = true;
          if (!survey) break;
        }
      }
    }
    console.log('::notice::' + JSON.stringify({ requests: state.requests, ...state.report }));
  }

  if (isNight(Date.now()) && state.ranAt && !process.env.ASK_NOW) return console.log('Night, so skipping this one.');
  for (let firstLook = true; ; firstLook = false) {
    let failed;
    try { await update(firstLook); state.error = null; } catch (e) { failed = e; state.error = e.message; }
    await writeRow(STATE_ID, { ...state, ranAt: new Date().toISOString() });
    if (failed) console.log(`::error::${failed.message}`);
    const wait = nextWait(W, Date.now());
    if (!wait || state.requests >= MAX_REQUESTS) { if (failed) process.exitCode = 1; return; }
    await new Promise(done => setTimeout(done, wait));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
