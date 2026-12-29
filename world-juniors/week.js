/**
 * WORLD JUNIORS WEEK: picks, live tracker and results (temporary)
 *
 * Runs beside the Friday app and never changes its picks, results or standings.
 * Shared data uses the same two tables, in rows the Friday app never opens:
 *   parlay_legs     one row per guy per day, dated Dec 27 or Dec 29
 *   friday_parlays  ids starting "wjc-": the placed bet, game scores, pick results
 */
(function () {
  'use strict';
  const W = window.WJC;

  // Test copies must never reach the friends' real data, in either mode.
  if (!W.isLive) window.initSupabase = function () {};
  if (!W.active) return;

  // The Friday app opens its slip scanner when a picture is pasted. Not this week.
  window.addEventListener('paste', e => {
    if ([...(e.clipboardData?.items || [])].some(i => i.type.startsWith('image/'))) e.stopImmediatePropagation();
  });

  const CACHE_KEY = W.isLive ? 'bts_wjc2027_cache_v1' : 'bts_wjc2027_test_v1';
  const BET_TYPES = ['Winner (with OT)', 'Winner (60 min only)', 'Puckline', 'Total Goals', 'Player Prop', 'Other'];
  const esc = v => escapeHTML(String(v ?? ''));
  const now = () => W.now();
  const allGames = W.days.flatMap(d => d.games);
  const gameName = g => `${W.teams[g.a]} vs ${W.teams[g.b]}`;
  // Fixed offsets, right for this week only. BC and Alberta stopped changing their clocks in 2026,
  // and phones with older time zone data would be an hour off.
  const timeAt = (t, hours) => new Date(new Date(t).getTime() + hours * 3600000)
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
  const torontoTime = t => `${timeAt(t, -5)} ET`;
  const bcTime = t => `${timeAt(t, -7)} BC`;
  const clockTime = t => `${torontoTime(t)} / ${bcTime(t)}`;
  const lockTimes = t => `${timeAt(t, -5)} in Toronto, ${timeAt(t, -6)} in Alberta, ${timeAt(t, -7)} in BC`;
  const flag = code => `<img class="team-logo-small" src="themes/world-juniors/flags/${code}.svg" alt="">`;

  // rows: { legs: { 'date|name': row }, info: { id: row } }
  let rows = { legs: {}, info: {} };
  let feed = {};            // live scores by game number, if a feed is ever plugged in
  let view = 'picks';
  let day = W.days.find(d => now() < Date.parse(d.showUntil)) || W.days[W.days.length - 1];
  let editingGame = null;
  let liveGame = null;      // game number showing in the live score box
  let loaded = !W.isLive;
  let loadFailed = false;
  let changeCount = 0;      // spots a save that happened while a load was in flight
  let saving = 0;

  // ---------------------------------------------------------------- storage
  function readCache() {
    try {
      const saved = JSON.parse(localStorage.getItem(CACHE_KEY));
      if (saved?.legs && saved?.info) rows = saved;
    } catch (e) {}
  }
  function writeCache() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(rows)); } catch (e) {}
  }

  async function load() {
    if (!W.isLive || saving) return;
    const startedAt = changeCount;
    try {
      if (!state.supabase) throw new Error('not connected');
      const [legs, info] = await Promise.all([
        state.supabase.from('parlay_legs').select('*').in('week_date', W.days.map(d => d.date)),
        state.supabase.from('friday_parlays').select('*').like('id', 'wjc-%')
      ]);
      if (legs.error || info.error) throw legs.error || info.error;
      if (startedAt !== changeCount) return;
      rows = {
        legs: Object.fromEntries(legs.data.map(r => [`${r.week_date}|${r.user_name}`, r])),
        info: Object.fromEntries(info.data.map(r => [r.id, r]))
      };
      loadFailed = false;
      writeCache();
    } catch (e) {
      console.warn('World Juniors load failed:', e);
      loadFailed = true;
    }
    loaded = true;
    render();
  }

  // Runs one change. Returns true only once it is really saved.
  async function save(remote, local) {
    changeCount++;
    if (W.isLive) {
      saving++;
      try {
        if (!state.supabase) throw new Error('not connected');
        const { error } = await remote(state.supabase);
        if (error) throw error;
      } catch (e) {
        console.error('World Juniors save failed:', e);
        return false;
      } finally {
        saving--;
        changeCount++;
      }
    }
    local();
    writeCache();
    render();
    return true;
  }

  const saveLeg = row => save(
    db => db.from('parlay_legs').upsert(row, { onConflict: 'week_date,user_name' }),
    () => { rows.legs[`${row.week_date}|${row.user_name}`] = row; }
  );
  const removeLeg = (date, name) => save(
    db => db.from('parlay_legs').delete().eq('week_date', date).eq('user_name', name),
    () => { delete rows.legs[`${date}|${name}`]; }
  );
  function saveInfo(id, date, notes, extra = {}) {
    const row = {
      id, week_date: date, bettor_name: 'Squad', status: 'wjc', stake: 0, total_odds: '--',
      potential_payout: 0, updated_at: new Date().toISOString(), ...extra, notes: JSON.stringify(notes)
    };
    return save(db => db.from('friday_parlays').upsert(row), () => { rows.info[id] = row; });
  }
  function readInfo(id) {
    try { return JSON.parse(rows.info[id]?.notes) || {}; } catch (e) { return {}; }
  }

  // ---------------------------------------------------------------- facts
  const legOf = (d, name) => rows.legs[`${d.date}|${name}`];
  const legsOf = d => SQUAD.map(b => legOf(d, b.name)).filter(Boolean);
  const gameOfLeg = (d, leg) => d.games.find(g => gameName(g) === leg.game_title);
  const placedInfo = id => (rows.info[id]?.status === 'placed' ? rows.info[id] : null);
  const dollars = n => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

  // Shares picks over two tickets so that no game is on the same ticket twice. Tickets already placed keep
  // their picks. `clash` lists games with too many picks to fit.
  function shareOut(d, legs, placed) {
    const sides = [0, 1].map(i => (placed[i] ? legs.filter(l => (readInfo(placed[i].id).names || []).includes(l.user_name)) : []));
    const free = legs.filter(l => !sides[0].includes(l) && !sides[1].includes(l));
    const open = [0, 1].filter(i => !placed[i]);
    const has = (i, l) => sides[i].some(x => x.game_title === l.game_title);
    const clash = new Set();
    const put = l => {
      const fits = open.filter(i => !has(i, l));
      if (!fits.length) clash.add(gameOfLeg(d, l));
      const from = fits.length ? fits : open;
      if (from.length) sides[from.length > 1 && sides[1].length < sides[0].length ? 1 : from[0]].push(l);
    };
    // Shared games first, so the rest can even the two tickets out
    const shared = l => free.some(x => x !== l && x.game_title === l.game_title);
    free.filter(shared).sort((a, b) => a.game_title.localeCompare(b.game_title)).forEach(put);
    free.filter(l => !shared(l)).forEach(put);
    const inOrder = side => SQUAD.flatMap(b => side.filter(l => l.user_name === b.name));
    return { sides: sides.map(inOrder), clash: [...clash].filter(Boolean) };
  }

  // A day is one ticket, or two half-price ones when a betting app refuses picks that share a game
  const splitIds = d => [`wjc-${d.date}-1`, `wjc-${d.date}-2`];
  function isSplit(d) {
    if (placedInfo(`wjc-${d.date}`)) return false;
    return splitIds(d).some(placedInfo) || (readInfo(`wjc-split-${d.date}`).tickets || d.tickets) === 2;
  }
  function ticketsOf(d) {
    if (!isSplit(d)) {
      const id = `wjc-${d.date}`;
      return [{ id, name: '', legs: legsOf(d), placed: placedInfo(id), stake: d.stake }];
    }
    const placed = splitIds(d).map(placedInfo);
    const { sides } = shareOut(d, legsOf(d), placed);
    return splitIds(d).map((id, i) => ({ id, name: `Ticket ${i + 1}`, legs: sides[i], placed: placed[i], stake: d.stake && d.stake / 2 }));
  }
  const ticketOf = (d, leg) => ticketsOf(d).find(t => t.legs.some(l => l.user_name === leg.user_name));
  const allPlaced = d => ticketsOf(d).every(t => t.placed);
  const clashOf = (d, legs = legsOf(d)) => shareOut(d, legs, isSplit(d) ? splitIds(d).map(placedInfo) : []).clash;

  function gameClosed(d, g) {
    return !!d.notBet || !!d.groupSlip || now() >= Date.parse(g.start) || (!!d.lockAt && now() >= Date.parse(d.lockAt));
  }
  const dayClosed = d => !!d.notBet || !!d.groupSlip || d.games.every(g => gameClosed(d, g));
  function legClosed(d, leg) {
    const g = gameOfLeg(d, leg);
    return !!ticketOf(d, leg)?.placed || (g ? gameClosed(d, g) : dayClosed(d));
  }

  // Scores: a live feed wins when there is one, otherwise what the guys typed in, or settled groupSlip defaults
  function scoreOf(g) {
    const owner = W.days.find(d => d.games.some(x => x.no === g.no));
    const fallback = owner?.groupSlip?.scores?.[g.no] || {};
    const typed = readInfo(`wjc-game-${g.no}`);
    const s = { a: null, b: null, status: 'pre', ot: false, ...fallback, ...typed, ...(feed[g.no] || {}) };
    if (s.status !== 'pre') { s.a = s.a ?? 0; s.b = s.b ?? 0; }
    return s;
  }

  // "3+ shots" and "Over 2.5 shots" both need 3. Anything unclear has no counter.
  function targetOf(leg) {
    if (leg.bet_type !== 'Player Prop' || /\bunder\b/i.test(leg.pick_text)) return null;
    const plus = leg.pick_text.match(/(\d+)\s*\+/);
    if (plus && !/\.\d*\s*\+/.test(leg.pick_text)) return parseInt(plus[1], 10) || null;
    const over = leg.pick_text.match(/\b(?:over|o)\s*(\d+(?:\.\d+)?)/i) || leg.pick_text.match(/(\d+\.\d+)\s*\+/);
    if (over) return Math.floor(parseFloat(over[1])) + 1;
    return /\banytime\b/i.test(leg.pick_text) ? 1 : null;
  }

  // A result belongs to one exact pick, so changing the pick clears it
  const pickKey = leg => [leg.game_title, leg.bet_type, leg.pick_text].join('|');
  function gradeOf(d, leg) {
    if (d.notBet || d.groupSlip) return { count: 0, result: 'pending' };
    const saved = readInfo(`wjc-pick-${d.date}-${leg.user_name}`);
    return saved.pick === pickKey(leg)
      ? { count: saved.count || 0, result: saved.result || 'pending' }
      : { count: 0, result: 'pending' };
  }
  function ticketResult(d, ticket) {
    const results = ticket.legs.map(l => gradeOf(d, l).result);
    if (results.includes('miss')) return 'miss';
    return results.length && results.every(r => r !== 'pending') && results.includes('hit') ? 'hit' : 'pending';
  }
  const RESULT_WORD = { hit: 'Hit', miss: 'Missed', push: 'Push', pending: 'Pending' };

  function untilText(t) {
    const mins = Math.max(1, Math.ceil((t - now()) / 60000));
    const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    return [d && `${d}d`, h && `${h}h`, !d && m && `${m}m`].filter(Boolean).join(' ');
  }

  // ---------------------------------------------------------------- live odds
  // Real odds come from the shared row "wjc-odds", or from W.setLiveOdds. The app never works out odds itself. Shape:
  // { source: 'PlayNow', updatedAt: ISO time, games: { 5: {
  //   winner: { odds: { LAT: '+900', CZE: '-2000' } }, winner60: { odds: { LAT, CZE, tie } },
  //   spread: { line: { LAT: 3.5, CZE: -3.5 }, odds: { LAT, CZE }, note: '60 min' }, total: { line: 6.5, odds: { over, under }, note } } } }
  let oddsFeed = null;
  const MARKETS = { 'Winner (with OT)': 'winner', 'Winner (60 min only)': 'winner60', Puckline: 'spread', 'Total Goals': 'total' };
  const ODDS_MAX_AGE = 6 * 3600000; // older than this is not shown at all
  function oddsNow() {
    const data = oddsFeed || readInfo('wjc-odds');
    const age = now() - Date.parse(data.updatedAt);
    return data.source && data.games && age < ODDS_MAX_AGE && age > -300000 ? data : null;
  }
  const oddsFrom = data => `${esc(data.source)}, ${clockTime(data.updatedAt)}`;

  // What can be tapped for a game and bet type. odds is null when there are none.
  function optionsFor(g, type) {
    const kind = MARKETS[type];
    if (!kind) return [];
    const market = oddsNow()?.games?.[g.no]?.[kind];
    const priced = side => cleanOdds(market?.odds?.[side]);
    const note = market?.note ? ` (${market.note})` : '';
    const signed = n => (n > 0 ? `+${n}` : `${n}`);
    const lineOf = v => (v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
    let list;
    if (kind === 'winner') list = [g.a, g.b].map(c => [`${W.teams[c]} to win`, priced(c)]);
    else if (kind === 'winner60') list = [...[g.a, g.b].map(c => [`${W.teams[c]} to win in 60 min`, priced(c)]), ['Tied after 60 min', priced('tie')]];
    else if (kind === 'spread') {
      list = [g.a, g.b].map(c => [c, lineOf(market?.line?.[c])]).filter(([, n]) => n !== null)
        .map(([c, n]) => [`${W.teams[c]} ${signed(n)}${note}`, priced(c)]);
    } else {
      const n = lineOf(market?.line);
      list = n === null ? [] : [['Over', 'over'], ['Under', 'under']].map(([word, side]) => [`${word} ${n} goals${note}`, priced(side)]);
    }
    return list.map(([text, odds]) => ({ text, odds })).filter(o => o.odds || kind.startsWith('winner'));
  }

  // Current odds beside a pick, until its bet is placed or its game starts
  function liveOddsHtml(leg) {
    const g = gameOfLeg(day, leg), data = oddsNow();
    if (day.notBet || !g || !data || !MARKETS[leg.bet_type] || ticketOf(day, leg)?.placed || now() >= Date.parse(g.start)) return '';
    const current = optionsFor(g, leg.bet_type).find(o => o.text === leg.pick_text)?.odds;
    return `<p class="wjc-sub wjc-now">${current
      ? `Now <strong>${esc(formatOddsAmericanDisplay(current))}</strong> (${oddsFrom(data)})`
      : 'No live odds for this pick right now.'}</p>`;
  }

  // ---------------------------------------------------------------- screens
  const root = {};

  function buildShell() {
    const sub = document.querySelector('.brand-sub');
    if (sub) sub.textContent = 'World Juniors Week';
    document.title = 'Bet the Show | World Juniors Week';

    const tabs = document.createElement('nav');
    tabs.className = 'view-nav-tabs wjc-tabs';
    tabs.innerHTML = [['picks', 'Picks'], ['tracker', 'Live Tracker'], ['nhl', 'NHL Stats']]
      .map(([id, label]) => `<button class="view-tab-btn" data-wjc="tab" data-id="${id}"><span class="tab-label">${label}</span></button>`).join('');
    document.querySelector('.view-nav-tabs').after(tabs);

    const ribbon = document.createElement('section');
    ribbon.className = 'scoreboard-ribbon wjc-ribbon';
    document.querySelector('.scoreboard-ribbon').after(ribbon);

    const main = document.createElement('main');
    main.id = 'wjcMain';
    main.className = 'nhl-content wjc-stack';
    // The live box stays outside the parts that redraw, or it would reload every time
    main.innerHTML = '<div class="wjc-stack"></div><section class="b365-card wjc-pad" hidden></section><div class="wjc-stack"></div>';
    ribbon.after(main);

    const modal = document.createElement('div');
    modal.className = 'nhl-modal-backdrop wjc-modal';
    document.body.append(modal);

    const [top, live, body] = main.children;
    Object.assign(root, { tabs, ribbon, main, top, live, body, modal });
  }

  function render() {
    if (!root.main) return;
    document.documentElement.classList.toggle('wjc-show-nhl', view === 'nhl');
    root.tabs.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.id === view));
    renderRibbon();
    if (view !== 'nhl') {
      root.top.innerHTML = noticesHtml() + daysHtml() + (view === 'tracker' ? summaryHtml() : '');
      // Redrawing must not close a province someone is reading
      const open = [...root.body.querySelectorAll('.wjc-area[open]')].map(x => x.dataset.area);
      root.body.innerHTML = view === 'picks' ? picksHtml() : trackerHtml();
      root.body.querySelectorAll('.wjc-area').forEach(x => { x.open = open.includes(x.dataset.area); });
    }
    renderLiveBox();
  }

  // Sofascore's own score box. The app can't read it, so results are still typed in below.
  function renderLiveBox() {
    const show = view === 'tracker';
    root.live.hidden = !show;
    if (!show) { root.live.innerHTML = ''; liveGame = null; return; }
    if (day.games.some(g => g.no === liveGame)) return;
    const game = day.games.find(g => now() < Date.parse(g.start) + 3 * 3600000) || day.games[day.games.length - 1];
    liveGame = game.no;
    root.live.innerHTML = `
      <label class="wjc-h" for="wjcLive">Live score</label>
      <select id="wjcLive" class="nhl-select" style="margin:8px 0;font-size:16px">${day.games.map(g =>
        `<option value="${g.no}" ${g === game ? 'selected' : ''}>${esc(gameName(g))}, ${clockTime(g.start)}</option>`).join('')}</select>
      <iframe title="Live score from Sofascore" scrolling="no" loading="lazy"></iframe>
      <p class="wjc-sub">Updates by itself. <a target="_blank" rel="noopener" style="text-decoration:underline">Score box not showing? Open it on Sofascore</a></p>`;
    const point = no => {
      liveGame = no;
      const url = `https://widgets.sofascore.com/en/embed/liveResult?id=${day.games.find(g => g.no === no).live}&widgetTheme=light`;
      root.live.querySelector('iframe').src = url;
      root.live.querySelector('a').href = url;
    };
    point(game.no);
    root.live.querySelector('select').addEventListener('change', e => point(Number(e.target.value)));
  }

  function renderRibbon() {
    const scroll = root.ribbon.querySelector('.ribbon-scroll')?.scrollLeft || 0;
    root.ribbon.innerHTML = `
      <div class="ribbon-label"><span>WORLD JUNIORS</span><span class="ribbon-count">${esc(day.short.toUpperCase())}</span></div>
      <div class="ribbon-scroll">${day.games.map(g => {
        const s = scoreOf(g);
        const line = (code, score) => `
          <div class="ticker-team-line"><div class="ticker-team-left">
            <img class="ticker-team-logo" src="themes/world-juniors/flags/${code}.svg" alt=""><span class="ticker-team-abbrev">${code}</span>
          </div>${s.status === 'pre' ? '' : `<span class="ticker-score">${esc(score)}</span>`}</div>`;
        return `<div class="ticker-game-chip" data-wjc="tab" data-id="tracker">
          <div class="ticker-teams">${line(g.a, s.a)}${line(g.b, s.b)}</div>
          <div class="ticker-status"><div class="ticker-time ${s.status === 'live' ? 'live' : ''}">${statusText(g, s).replace(' / ', '<br>')}</div></div>
        </div>`;
      }).join('')}</div>`;
    root.ribbon.querySelector('.ribbon-scroll').scrollLeft = scroll;
  }

  function statusText(g, s) {
    if (s.status === 'final') return s.ot ? 'Final (OT/SO)' : 'Final';
    if (s.status === 'live') return esc(s.clock || 'Live');
    return now() >= Date.parse(g.start) ? 'Started, no score yet' : clockTime(g.start);
  }

  function noticesHtml() {
    return `
      ${W.isLive ? '' : `<div class="wjc-test wjc-row"><span><strong>Test copy.</strong> Picks here stay on this phone. The guys can't see them.</span>
        <button class="wjc-small" data-wjc="clear-test">Clear test picks</button></div>`}
      ${loadFailed ? `<div class="wjc-alert wjc-row" role="alert"><span>Can't reach the shared slip, so this may be out of date.</span>
        <button class="wjc-small" data-wjc="reload">Try again</button></div>` : ''}
      ${loaded ? '' : '<div class="wjc-sub" role="status">Loading the shared slip…</div>'}`;
  }

  const daysHtml = () => `<div class="wjc-days">${W.days.map(d =>
    `<button data-wjc="day" data-id="${d.date}" aria-pressed="${d === day}">${esc(d.short)}</button>`).join('')}</div>`;

  const countedDays = () => W.days.filter(d => !d.notBet && !d.groupSlip);
  // A day nobody bet on: what happened, and the way to the next day
  function notBetHtml() {
    const next = countedDays().find(d => d.date > day.date);
    return `<section class="b365-card wjc-pad">
      <h2 class="wjc-h">${esc(day.label)}: no bet placed</h2>
      <p style="margin-top:8px">${esc(day.notBet)}</p>
      ${next ? `<button class="nhl-action-btn primary" style="margin-top:12px;width:100%" data-wjc="day" data-id="${next.date}">Go to ${esc(next.label)}'s picks</button>` : ''}
    </section>`;
  }

  // A day bet as a single group slip instead of individual picks
  function groupSlipPicksHtml() {
    const gs = day.groupSlip;
    const hits = gs.legs.filter(l => l.result === 'hit').length;
    const won = gs.status === 'won';
    const profit = gs.payout - gs.stake;
    const next = countedDays().find(d => d.date > day.date);
    return `
      <section class="bettor-banner b365-card"><div class="wjc-pad">
        <div class="wjc-row">
          <h2 class="wjc-h">${esc(day.label)}'s World Juniors ticket</h2>
          <span class="wjc-status ${won ? 'hit' : 'miss'}">${won ? `Won $${gs.payout.toFixed(2)}` : 'Lost'}</span>
        </div>
        <p class="wjc-sub" style="margin-top:4px">${hits} of ${gs.legs.length} group picks hit${gs.book ? ` on ${esc(gs.book)}` : ''}</p>
        <dl class="wjc-facts">
          <div><dt>Placed by</dt><dd>${esc(gs.placer)}</dd></div>
          ${gs.book ? `<div><dt>Sportsbook</dt><dd>${esc(gs.book)}</dd></div>` : ''}
          <div><dt>Amount bet</dt><dd>$${gs.stake.toFixed(2)}</dd></div>
          <div><dt>Parlay odds</dt><dd>${esc(gs.odds)}</dd></div>
          ${won ? `<div><dt>Cashed</dt><dd>$${gs.payout.toFixed(2)} (+$${profit.toFixed(2)} profit)</dd></div>` : ''}
        </dl>
        ${gs.note ? `<p class="wjc-sub" style="margin-top:10px">${esc(gs.note)}</p>` : ''}
        ${next ? `<button class="nhl-action-btn primary" style="margin-top:12px;width:100%" data-wjc="day" data-id="${next.date}">Go to ${esc(next.label)}'s picks</button>` : ''}
      </div></section>
      <section class="sportsbook-ticket b365-card">
        <div class="ticket-top"><div class="ticket-brand-row"><span class="ticket-logo">${gs.book ? `${esc(gs.book.toUpperCase())} ` : ''}GROUP PARLAY</span>
          <span class="ticket-badge ${won ? 'ready' : ''}">${won ? `WON • ${hits}/${gs.legs.length} HIT` : `${hits}/${gs.legs.length} HIT`}</span></div>
          <div class="ticket-date-line">${esc(day.short)}, 2026</div></div>
        <div class="ticket-legs-box">${gs.legs.map((l, i) => {
          const g = day.games.find(x => x.no === l.gameNo);
          const s = g ? scoreOf(g) : null;
          const scoreLabel = g && s && s.status !== 'pre' ? `${g.a} ${s.a}–${s.b} ${g.b}` : (g ? gameName(g) : '');
          return `<div class="ticket-leg-row"><span class="t-boy-name">Leg ${i + 1}</span>
            <span class="t-pick-desc"><strong>${esc(l.pick)}</strong><br><span class="wjc-sub">${esc(scoreLabel)} • ${esc(l.betType)}</span></span>
            <span class="wjc-status ${l.result}">${RESULT_WORD[l.result] || esc(l.result)}</span></div>`;
        }).join('')}</div>
        <div class="ticket-math-section">
          <div class="math-row"><span class="math-label">${gs.book ? `${esc(gs.book.toUpperCase())} ` : ''}PARLAY ODDS</span>
            <span class="odds-american">${esc(gs.odds)}</span></div>
          <div class="payout-box"><div class="payout-label">${won ? `CASHED ON $${gs.stake.toFixed(2)} BET` : `STAKE $${gs.stake.toFixed(2)}`}</div>
            <div class="payout-number">$${gs.payout.toFixed(2)}</div>
            ${won ? `<div class="payout-profit-line">+$${profit.toFixed(2)} profit • Rolled into Tuesday's ticket</div>` : ''}</div>
        </div>
      </section>
      <section class="b365-card wjc-pad"><h2 class="wjc-h">${esc(day.label)}'s games</h2>
        ${day.games.map(g => {
          const s = scoreOf(g);
          return `<div class="wjc-pick wjc-row">
            <div class="wjc-teams">${teamLines(g, s)}</div>
            <span class="wjc-status">${statusText(g, s)}</span>
          </div>`;
        }).join('')}
      </section>`;
  }

  function picksHtml() {
    if (day.notBet) return `${notBetHtml()}<section class="legs-list" aria-label="Picks">${SQUAD.map(cardHtml).join('')}</section>`;
    if (day.groupSlip) return groupSlipPicksHtml();
    const legs = legsOf(day);
    const tickets = ticketsOf(day);
    const split = tickets.length > 1;
    const done = tickets.every(t => t.placed);
    const placers = [...new Set(tickets.filter(t => t.placed).map(t => t.placed.bettor_name))].join(' and ');
    const first = Math.min(...day.games.map(g => Date.parse(g.start)));
    const TBC = 'To be confirmed';
    const each = day.stake && !day.hidePerPerson ? ` ($${(day.stake / SQUAD.length).toFixed(2)} each)` : '';
    const amount = done ? tickets.map(t => `$${Number(t.placed.stake).toFixed(2)}`).join(' + ')
      : day.stake ? (split ? `2 x $${(day.stake / 2).toFixed(2)}` : `$${day.stake.toFixed(2)}`) + each : TBC;
    const deadline = day.lockAt ? `${torontoTime(day.lockAt)}<br>${bcTime(day.lockAt)}` : TBC;
    const cutoff = day.lockAt ? Date.parse(day.lockAt) : first;

    return `
      <section class="bettor-banner b365-card"><div class="wjc-pad">
        <h2 class="wjc-h">${esc(day.label)}'s World Juniors ${split ? 'tickets' : 'ticket'}</h2>
        <p class="wjc-sub">${done ? 'Bet placed — all picks locked'
          : now() < cutoff
            ? `${untilText(cutoff)} until ${day.lockAt ? 'picks lock' : 'the first game'}`
            : (dayClosed(day) ? 'Picks are closed' : 'Games are under way')}</p>
        <dl class="wjc-facts">
          <div><dt>${done ? 'Placed by' : 'Placing the bet'}</dt><dd>${esc(done ? placers : day.placer || TBC)}</dd></div>
          <div><dt>${done ? 'Amount bet' : split ? 'Two tickets' : 'Ticket amount'}</dt><dd>${amount}</dd></div>
          <div><dt>Picks lock</dt><dd>${deadline}</dd></div>
        </dl>
        ${day.stakeNote ? `<p class="wjc-sub" style="margin-top:8px">${esc(day.stakeNote)}</p>` : ''}
        ${done ? '' : day.lockAt ? `<p class="wjc-sub" style="margin-top:8px">Picks lock at the same moment for everyone: ${lockTimes(day.lockAt)}.</p>`
          : '<p class="wjc-sub" style="margin-top:8px">Until a lock time is set, each game closes when it starts.</p>'}
        <div class="progress-labels" style="margin-top:12px"><span class="progress-title">PICKS IN</span><span class="progress-fraction">${legs.length} / ${SQUAD.length}</span></div>
        <div class="progress-track"><div class="progress-bar" style="width:${legs.length / SQUAD.length * 100}%"></div></div>
        <div class="wjc-btns" style="margin-top:12px">
          ${done
            ? `<button class="nhl-action-btn secondary" data-wjc="copy">Copy bet slip</button>
               <button class="nhl-action-btn primary" data-wjc="tab" data-id="tracker">Open Live Tracker</button>`
            : `<button class="nhl-action-btn secondary" data-wjc="chirp">Copy reminder</button>
               <button class="nhl-action-btn primary" data-wjc="copy">Copy bet slip</button>`}
        </div>
      </div></section>
      <section class="legs-list" aria-label="Picks">${SQUAD.map(cardHtml).join('')}</section>
      ${done ? '' : sharedGamesHtml(legs)}
      ${tickets.map(ticketHtml).join('')}
      ${tickets.some(t => t.placed) ? '' : splitHtml(split)}
      <section class="b365-card wjc-pad"><h2 class="wjc-h">${esc(day.label)}'s games</h2>
        ${day.games.map(g => `<div class="wjc-pick wjc-row">
          <div class="wjc-teams">${teamLines(g)}</div>
          <div class="wjc-sub">${torontoTime(g.start)}<br>${bcTime(g.start)}<br>${esc(g.venue)}</div>
          ${gameClosed(day, g) || done ? '<span class="wjc-status">Closed</span>'
            : `<button class="wjc-small" data-wjc="pick" data-game="${g.no}">Pick this game</button>`}
        </div>`).join('')}
      </section>
      ${W.books.length ? `<section class="b365-card wjc-pad"><h2 class="wjc-h">Betting apps by province</h2>
        <p class="wjc-sub">Tap your province.</p>
        ${W.books.map(p => `<details class="wjc-area" data-area="${esc(p.area)}"><summary>${esc(p.area)}</summary>${p.apps.map(b => `<div class="wjc-pick"><strong>${esc(b.name)}</strong>
          ${b.about ? `<div class="wjc-sub">${esc(b.about)}</div>` : ''}
          <div class="wjc-sub">${esc(b.seen?.[day.date] || (b.seen ? `${day.label}'s games not checked yet` : ''))}</div></div>`).join('')}</details>`).join('')}
        <p class="wjc-sub" style="margin-top:8px">${esc(W.booksNote)}</p>
      </section>` : ''}`;
  }

  const teamLines = (g, s) => [[g.a, s?.a], [g.b, s?.b]].map(([c, score]) =>
    `<div class="wjc-team">${flag(c)}<span>${esc(W.teams[c])}</span>${s && s.status !== 'pre' ? `<b>${esc(score)}</b>` : ''}</div>`).join('');

  function cardHtml(boy) {
    const leg = legOf(day, boy.name);
    const top = tag => `<div class="leg-card-top"><div class="boy-info-group"><div class="boy-jersey">${boy.initials}</div>
      <span class="boy-name-text">${boy.name}</span></div>${tag}</div>`;
    if (!leg) {
      const closed = dayClosed(day) || allPlaced(day);
      return `<div class="leg-card-nhl empty">${top(`<span class="leg-status-tag waiting">${closed ? 'NO PICK' : 'WAITING'}</span>`)}
        ${closed ? '' : `<div class="empty-action-row"><span class="empty-state-text">No ${esc(day.label)} pick yet.</span>
          <button class="lock-in-leg-btn" data-wjc="pick" data-boy="${boy.name}">+ Add pick</button></div>`}</div>`;
    }
    const closed = legClosed(day, leg);
    const grade = gradeOf(day, leg).result;
    return `<div class="leg-card-nhl locked">
      ${top(grade === 'pending' ? `<span class="leg-status-tag ${day.notBet ? 'waiting' : 'locked'}">${day.notBet ? 'NOT BET' : closed ? 'LOCKED' : 'PICK IN'}</span>`
        : `<span class="wjc-status ${grade}">${RESULT_WORD[grade]}</span>`)}
      <div class="leg-pick-box"><div class="wjc-text"><div class="matchup-tag">${ticketTag(leg)}${esc(leg.game_title)} • ${esc(leg.bet_type)}</div>
        <div class="pick-headline">${esc(leg.pick_text)}</div></div>
        <div class="odds-pill-box"><div class="odds-num">${esc(formatOddsAmericanDisplay(leg.odds))}</div>
        <div class="odds-dec-sub">when picked</div></div></div>
      ${liveOddsHtml(leg)}
      ${leg.chirp ? `<div class="leg-chirp-row wjc-text"><span>"${esc(leg.chirp)}"</span></div>` : ''}
      ${closed ? '' : `<div class="wjc-btns" style="margin-top:10px">
        <button class="wjc-small" data-wjc="pick" data-boy="${boy.name}">Change</button>
        <button class="wjc-small" data-wjc="remove" data-boy="${boy.name}">Remove</button></div>`}
    </div>`;
  }

  const ticketTag = leg => { const name = !day.notBet && ticketOf(day, leg)?.name; return name ? `${name} • ` : ''; };

  // Betting apps don't always let two picks from one game go in the same parlay
  function sharedGamesHtml(legs) {
    const shared = day.games.map(g => [g, legs.filter(l => gameOfLeg(day, l) === g)]).filter(([, on]) => on.length > 1);
    const clash = clashOf(day);
    if (isSplit(day) ? !clash.length : !shared.length) return '';
    const crowded = clash.map(g => esc(gameName(g))).join(' and ');
    return `<section class="b365-card wjc-pad wjc-shared"><h2 class="wjc-h">${isSplit(day) ? 'Too many picks on one game' : 'Picks on the same game'}</h2>
      ${shared.map(([g, on]) => `<p>${esc(gameName(g))}: ${on.map(l => esc(l.user_name)).join(', ')}</p>`).join('')}
      <p class="wjc-sub">${isSplit(day) ? `These can't go on two tickets without repeating ${crowded}. Someone needs to change their pick before picks lock.`
        : `Many betting apps won't combine these in one parlay. ${esc(day.placer || 'Whoever places the bet')} should check the app before picks lock.${clash.length
          ? ` <strong>${crowded} has more than two picks, so this bet can't be split into two tickets either.</strong>` : ''}`}</p></section>`;
  }

  function splitHtml(split) {
    const half = day.stake ? ` ${dollars(day.stake / 2)}` : '';
    const stuck = !split && clashOf(day).length;
    return `<section class="b365-card wjc-pad"><h2 class="wjc-h">${split ? 'Betting on two tickets' : 'App refuses the parlay?'}</h2>
      <p class="wjc-sub">${split ? 'No game is on the same ticket twice. Each ticket wins or loses on its own.'
        : stuck ? "It can't be split while a game has more than two picks." : `Split the picks over two${half} tickets, with no game on the same ticket twice.`}</p>
      <button class="wjc-small" style="margin-top:10px;width:100%" data-wjc="split" ${stuck ? 'disabled' : ''}>${split
        ? `Go back to one${day.stake ? ` ${dollars(day.stake)}` : ''} ticket` : `Split into two${half} tickets`}</button></section>`;
  }

  function ticketHtml(ticket) {
    const { legs, placed, name } = ticket;
    const stake = placed ? Number(placed.stake) : ticket.stake;
    const totals = calculateParlayTotals(legs, stake || 5);
    const slipPayout = placed && Number(placed.potential_payout);
    const slipOdds = placed && placed.total_odds !== '--' && placed.total_odds;
    const payout = slipPayout || (slipOdds && stake ? stake * americanToDecimal(slipOdds) : totals.payout);
    return `
      <section class="sportsbook-ticket b365-card">
        <div class="ticket-top"><div class="ticket-brand-row"><span class="ticket-logo">${name ? name.toUpperCase() : 'WORLD JUNIORS TICKET'}</span>
          <span class="ticket-badge ${placed ? 'ready' : ''}">${placed ? 'BET PLACED' : name ? `${legs.length} ${legs.length === 1 ? 'PICK' : 'PICKS'}` : `${legs.length}/${SQUAD.length} PICKS`}</span></div>
          <div class="ticket-date-line">${esc(day.short)}, 2026</div></div>
        ${changedSincePlaced(ticket) ? '<div class="wjc-alert" role="alert">A pick changed as this bet was being marked as placed. Check these against the slip. If they don\'t match, undo "bet placed" and fix the pick.</div>' : ''}
        <div class="ticket-legs-box">${name && !legs.length ? '<div class="ticket-leg-row">No picks yet</div>' : ''}${SQUAD.filter(b => !name || legs.some(l => l.user_name === b.name)).map(b => {
          const l = legOf(day, b.name);
          return `<div class="ticket-leg-row" ${l ? '' : 'style="opacity:.6"'}><span class="t-boy-name">${b.name}</span>
            <span class="t-pick-desc">${l ? esc(l.pick_text) : 'No pick yet'}</span><span class="t-odds">${l ? esc(formatOddsAmericanDisplay(l.odds)) : '--'}</span></div>`;
        }).join('')}</div>
        <div class="ticket-math-section">
          <div class="math-row"><span class="math-label">${slipOdds ? 'ODDS ON THE SLIP' : 'ODDS MULTIPLIED TOGETHER'}</span>
            <span class="odds-american">${legs.length || slipOdds ? esc(slipOdds || totals.american) : '--'}</span></div>
          <div class="payout-box"><div class="payout-label">${slipPayout ? 'PAYS IF ALL HIT' : (stake ? `ESTIMATED RETURN ON ${dollars(stake)}` : 'ESTIMATED RETURN PER $5 BET')}</div>
            <div class="payout-number">${legs.length || slipPayout ? `$${payout.toFixed(2)}` : '--'}</div>
            ${slipPayout && day.payoutNote ? `<div class="payout-profit-line">${esc(day.payoutNote)}</div>`
              : slipPayout || name ? '' : '<div class="payout-profit-line">Your sportsbook may pay less when picks share a game.</div>'}</div>
        </div>
        <div class="ticket-actions-group">${placed
          ? `<button class="btn-ticket secondary" data-wjc="unplace" data-id="${ticket.id}">Undo "bet placed"</button>`
          : `<button class="btn-ticket b365-btn-green" data-wjc="place" data-id="${ticket.id}" ${legs.length && !(name && clashOf(day).length) ? '' : 'disabled style="opacity:.5"'}>Mark ${name ? name.toLowerCase() : 'bet'} as placed</button>`}</div>
      </section>`;
  }

  function summaryHtml() {
    if (day.notBet) return notBetHtml();
    if (day.groupSlip) {
      const gs = day.groupSlip;
      const hits = gs.legs.filter(l => l.result === 'hit').length;
      const won = gs.status === 'won';
      const profit = gs.payout - gs.stake;
      return `
        <section class="b365-card wjc-pad">
          <div class="wjc-row"><h2 class="wjc-h">World Juniors tracker</h2>
            <span class="wjc-status ${won ? 'hit' : 'miss'}">${won ? `Won $${gs.payout.toFixed(2)}` : 'Ticket lost'}</span></div>
          <p class="wjc-sub" style="margin:4px 0 10px">${hits} of ${gs.legs.length} group picks hit</p>
          <div class="tracker-overall-track"><div class="tracker-overall-bar" style="width:${gs.legs.length ? hits / gs.legs.length * 100 : 0}%"></div></div>
          <p class="wjc-sub" style="margin-top:10px">${esc(gs.placer)} placed a $${gs.stake.toFixed(2)} ${gs.legs.length}-leg group parlay${gs.book ? ` on ${esc(gs.book)}` : ''} @ ${esc(gs.odds)}${won ? ` — cashed $${gs.payout.toFixed(2)} (+$${profit.toFixed(2)} profit)` : ''}.</p>
        </section>`;
    }
    const legs = legsOf(day);
    const hits = legs.filter(l => gradeOf(day, l).result === 'hit').length;
    const tickets = ticketsOf(day);
    const pill = t => {
      const outcome = ticketResult(day, t);
      return `<span class="wjc-status ${outcome}">${outcome === 'hit' ? 'All hit' : outcome === 'miss' ? 'Ticket lost' : (t.placed ? 'Bet placed' : 'Not placed yet')}</span>`;
    };
    return `
      <section class="b365-card wjc-pad">
        <div class="wjc-row"><h2 class="wjc-h">World Juniors tracker</h2>
          ${tickets.length === 1 ? pill(tickets[0]) : ''}</div>
        <p class="wjc-sub" style="margin:4px 0 10px">${hits} of ${legs.length} picks hit</p>
        <div class="tracker-overall-track"><div class="tracker-overall-bar" style="width:${legs.length ? hits / legs.length * 100 : 0}%"></div></div>
        ${tickets.length === 1 && tickets[0].placed ? `<p class="wjc-sub" style="margin-top:10px"><strong>${esc(tickets[0].placed.bettor_name)}</strong> bet $${Number(tickets[0].placed.stake).toFixed(2)}${tickets[0].placed.total_odds && tickets[0].placed.total_odds !== '--' ? ` (${esc(tickets[0].placed.total_odds)})` : ''}${Number(tickets[0].placed.potential_payout) ? ` • Pays <strong>$${Number(tickets[0].placed.potential_payout).toFixed(2)}</strong> if all hit` : ''}.${day.payoutNote ? `<br>${esc(day.payoutNote)}` : ''}</p>` : ''}
        ${tickets.length === 1 ? '' : tickets.map(t => `<div class="wjc-pick"><div class="wjc-row"><strong>${t.name}</strong>${pill(t)}</div>
          <p class="wjc-sub">${t.legs.length ? `${t.legs.map(l => esc(l.user_name)).join(', ')}. ${t.legs.filter(l => gradeOf(day, l).result === 'hit').length} of ${t.legs.length} hit.` : 'No picks yet.'}${
            Number(t.placed?.potential_payout) ? ` Pays $${Number(t.placed.potential_payout).toFixed(2)} if all hit.` : ''}</p></div>`).join('')}
        <p class="wjc-sub" style="margin-top:10px">Scores and hits below are typed in by the guys and show on every phone. <a href="${W.gamesUrl}" target="_blank" rel="noopener" style="text-decoration:underline">Official scores on iihf.com</a></p>
      </section>`;
  }

  function trackerHtml() {
    if (day.groupSlip) {
      const gs = day.groupSlip;
      return `
        ${day.games.map(g => {
          const s = scoreOf(g);
          const groupLegs = gs.legs.filter(l => l.gameNo === g.no);
          return `<section class="b365-card wjc-pad">
            <div class="wjc-row"><div class="wjc-teams">${teamLines(g, s)}</div><span class="wjc-status">${statusText(g, s)}</span></div>
            ${groupLegs.map(l => `<div class="wjc-pick">
              <div class="wjc-row"><strong>Squad</strong><span class="wjc-status ${l.result}">${RESULT_WORD[l.result] || esc(l.result)}</span></div>
              <div class="wjc-text">${esc(l.pick)} <span class="wjc-sub">${esc(l.betType)}</span></div>
            </div>`).join('')}
          </section>`;
        }).join('')}
        ${recordHtml()}`;
    }
    const legs = legsOf(day);
    const other = legs.filter(l => !gameOfLeg(day, l));
    return `
      ${day.games.map(g => gameHtml(g, legs.filter(l => gameOfLeg(day, l) === g))).join('')}
      ${other.length ? `<section class="b365-card wjc-pad"><h3 class="wjc-h">Other picks</h3>${other.map(legTrackHtml).join('')}</section>` : ''}
      ${recordHtml()}`;
  }

  function gameHtml(g, legs) {
    const s = scoreOf(g);
    const step = (side, code) => `<div class="wjc-row"><span class="wjc-team">${esc(W.teams[code])}</span><span class="wjc-step">
      <button class="wjc-small" data-wjc="score" data-game="${g.no}" data-side="${side}" data-by="-1" aria-label="${esc(W.teams[code])} minus one">−</button><output>${esc(s[side] ?? 0)}</output>
      <button class="wjc-small" data-wjc="score" data-game="${g.no}" data-side="${side}" data-by="1" aria-label="${esc(W.teams[code])} plus one">+</button></span></div>`;
    return `<section class="b365-card wjc-pad">
      <div class="wjc-row"><div class="wjc-teams">${teamLines(g, s)}</div><span class="wjc-status ${s.status === 'live' ? 'live' : ''}">${statusText(g, s)}</span></div>
      ${legs.map(legTrackHtml).join('')}
      ${feed[g.no] ? '' : editingGame === g.no ? `<div class="wjc-edit">
        <div class="wjc-btns">${[['pre', 'Not started'], ['live', 'Live'], ['final', 'Final']].map(([v, t]) =>
          `<button class="wjc-small ${s.status === v ? 'on' : ''}" data-wjc="status" data-game="${g.no}" data-id="${v}">${t}</button>`).join('')}</div>
        ${s.status === 'pre' ? '' : step('a', g.a) + step('b', g.b) +
          `<button class="wjc-small ${s.ot ? 'on' : ''}" data-wjc="ot" data-game="${g.no}" aria-pressed="${!!s.ot}">Went to overtime or shootout</button>`}
        <button class="nhl-btn primary" data-wjc="edit-game" data-game="">Done</button></div>`
        : `<button class="wjc-small" style="margin-top:12px;width:100%" data-wjc="edit-game" data-game="${g.no}">Update score</button>`}
    </section>`;
  }

  function legTrackHtml(leg) {
    const { count, result } = gradeOf(day, leg);
    const target = targetOf(leg);
    const boy = esc(leg.user_name);
    if (day.notBet) return `<div class="wjc-pick"><div class="wjc-row"><strong>${boy}</strong><span class="wjc-status">Not bet</span></div>
      <div class="wjc-text">${esc(leg.pick_text)} <span class="wjc-sub">${esc(leg.bet_type)}, ${esc(formatOddsAmericanDisplay(leg.odds))}</span></div></div>`;
    return `<div class="wjc-pick">
      <div class="wjc-row"><strong>${boy}</strong><span class="wjc-status ${result}">${RESULT_WORD[result]}</span></div>
      <div class="wjc-text">${esc(leg.pick_text)} <span class="wjc-sub">${ticketTag(leg)}${esc(leg.bet_type)}, ${esc(formatOddsAmericanDisplay(leg.odds))}</span></div>
      ${target ? `<div class="wjc-row"><span class="wjc-sub">${count} of ${target} so far</span><span class="wjc-step">
        <button class="wjc-small" data-wjc="count" data-boy="${boy}" data-by="-1" aria-label="${boy} minus one">−</button><output>${count}</output>
        <button class="wjc-small" data-wjc="count" data-boy="${boy}" data-by="1" aria-label="${boy} plus one">+</button></span></div>
        <div class="tracker-overall-track"><div class="tracker-overall-bar" style="width:${Math.min(100, count / target * 100)}%"></div></div>` : ''}
      <div class="wjc-btns">${['hit', 'miss', 'push'].map(r =>
        `<button class="wjc-small ${result === r ? 'on' : ''}" data-wjc="grade" data-boy="${boy}" data-id="${r}" aria-pressed="${result === r}">${r === 'miss' ? 'Miss' : RESULT_WORD[r]}</button>`).join('')}</div>
    </div>`;
  }

  function recordHtml() {
    const tally = SQUAD.map(b => {
      const t = { hit: 0, miss: 0, push: 0, pending: 0 };
      countedDays().forEach(d => { const l = legOf(d, b.name); if (l) t[gradeOf(d, l).result]++; });
      return { name: b.name, ...t };
    });
    const groupDays = W.days.filter(d => d.groupSlip);
    const scopeText = countedDays().length === W.days.length
      ? 'Both days'
      : `${countedDays().map(d => esc(d.label)).join(' and ')} only${groupDays.length ? ` (${groupDays.map(d => esc(d.label)).join(' and ')} was a group slip)` : ''}`;
    return `<section class="b365-card wjc-pad"><h2 class="wjc-h">World Juniors record</h2>
      <p class="wjc-sub" style="margin-bottom:8px">${scopeText}. This doesn't count toward the NHL standings.</p>
      <table class="wjc-table"><thead><tr><th>Name</th><th>Hit</th><th>Missed</th><th>Push</th><th>Pending</th></tr></thead>
      <tbody>${tally.map(t => `<tr><td>${t.name}</td><td>${t.hit}</td><td>${t.miss}</td><td>${t.push}</td><td>${t.pending}</td></tr>`).join('')}</tbody></table></section>`;
  }

  // ---------------------------------------------------------------- pop-ups
  function openModal(title, body, saveLabel = 'Save') {
    root.modal.innerHTML = `<div class="nhl-modal-card b365-card" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-top"><div class="modal-title-group"><span class="modal-tag">WORLD JUNIORS • ${esc(day.short.toUpperCase())}</span>
      <h3 class="modal-title">${esc(title)}</h3></div><button type="button" class="modal-close" data-wjc="close" aria-label="Close">&times;</button></div>
      <form class="modal-form" novalidate>${body}<p class="wjc-error" role="alert"></p>
      <div class="modal-bottom"><button type="button" class="nhl-btn outline" data-wjc="close">Cancel</button>
      <button type="submit" class="nhl-btn primary">${saveLabel}</button></div></form></div>`;
    root.modal.classList.add('open');
    return root.modal.querySelector('form');
  }
  const closeModal = () => { root.modal.classList.remove('open'); root.modal.innerHTML = ''; };
  const namePicker = (selected, blocked = () => false) => `<div class="form-group"><span class="form-label">NAME</span><div class="boys-selector-grid">${SQUAD.map(b =>
    `<button type="button" class="boy-pick-btn ${b.name === selected ? 'active' : ''}" data-wjc="name" data-boy="${b.name}" ${blocked(b.name) ? 'disabled style="opacity:.4"' : ''}>${b.name}</button>`).join('')}</div>
    <input type="hidden" name="boy" value="${esc(selected || '')}"></div>`;

  // Saving can take a second on a phone, so the button shows it and can't be tapped twice
  function onSubmit(form, handler) {
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const button = form.querySelector('[type=submit]');
      const label = button.textContent;
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = 'Saving…';
      const problem = await handler(Object.fromEntries(new FormData(form)));
      if (!problem) return closeModal();
      form.querySelector('.wjc-error').textContent = problem;
      button.disabled = false;
      button.textContent = label;
    });
  }
  // Asks before anything that takes something away. The job returns true, false, or its own error message.
  function ask(title, text, yes, job) {
    onSubmit(openModal(title, `<p>${esc(text)}</p>`, yes), async () => {
      const done = await job();
      return typeof done === 'string' ? done : done ? '' : NOT_SAVED;
    });
  }
  const NOT_SAVED = "That didn't save. Check your connection and try again.";

  function cleanOdds(raw) {
    const text = String(raw || '').replace(/[\s−–—]/g, c => (/\s/.test(c) ? '' : '-'));
    if (!/^[+-]?\d+(\.\d+)?$/.test(text)) return null;
    const n = Math.abs(parseFloat(text));
    if (/^[+-]/.test(text)) return n >= 100 ? text : null;
    if (n < 50) return n > 1 ? text : null;
    // The app reads a plain number from 50 up as +odds, so turn big decimals like 143.31 into +14231.
    // A whole number like 150 could mean either, so it needs a + or a decimal point.
    return text.includes('.') ? `+${Math.round((n - 1) * 100)}` : null;
  }
  const ODDS_HELP = 'Enter odds like -130, +125 or 2.40. Big ones need a + or a decimal point, like +15000 or 151.00.';

  function openPick(boy, gameNo) {
    const d = day;
    const taken = name => { const l = legOf(d, name); return !!l && legClosed(d, l); };
    const old = boy && legOf(d, boy);
    const chosen = d.games.find(g => g.no === Number(gameNo)) || (old && gameOfLeg(d, old));
    const type = old?.bet_type || BET_TYPES[0];
    const form = openModal(old ? `Change ${boy}'s pick` : 'Add a pick', `
      ${namePicker(boy, taken)}
      <div class="form-group"><label class="form-label" for="wjcGame">GAME</label><select id="wjcGame" name="game" class="nhl-select">
        <option value="">Choose a game</option>${d.games.map(g => `<option value="${g.no}" ${g === chosen ? 'selected' : ''} ${gameClosed(d, g) ? 'disabled' : ''}>${esc(gameName(g))}, ${gameClosed(d, g) ? 'closed' : clockTime(g.start)}</option>`).join('')}</select>
        <p class="wjc-sub" id="wjcGameHint" role="status"></p></div>
      <div class="form-group"><label class="form-label" for="wjcType">BET TYPE</label><select id="wjcType" name="type" class="nhl-select">
        ${BET_TYPES.map(t => `<option ${t === type ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <p class="wjc-sub" id="wjcTypeHint" role="status"></p>
        <div class="wjc-options" role="group" aria-label="Tap a pick"></div><p class="wjc-sub" id="wjcOddsHint" role="status"></p></div>
      <div class="form-group"><label class="form-label" for="wjcText">PICK</label>
        <input id="wjcText" name="text" class="nhl-input" maxlength="120" autocomplete="off" placeholder="e.g. Czechia to win, or a player 3+ shots" value="${esc(old?.pick_text)}"></div>
      <div class="form-group"><label class="form-label" for="wjcOdds">ODDS</label>
        <input id="wjcOdds" name="odds" class="nhl-input" maxlength="8" autocomplete="off" placeholder="-130, +125 or 2.40" value="${esc(old?.odds)}"></div>
      <div class="form-group"><label class="form-label" for="wjcChirp">CHIRP (OPTIONAL)</label>
        <input id="wjcChirp" name="chirp" class="nhl-input" maxlength="120" autocomplete="off" value="${esc(old?.chirp)}"></div>`);
    form.dataset.kind = 'pick';
    form.dataset.editing = old ? 'yes' : '';
    const hints = () => {
      const g = d.games.find(x => x.no === Number(form.elements.game.value));
      const others = g ? legsOf(d).filter(l => l.user_name !== form.elements.boy.value && gameOfLeg(d, l) === g) : [];
      form.querySelector('#wjcGameHint').textContent = others.length
        ? `${others.map(l => l.user_name).join(', ')} already picked this game. ${others.length > 1
          ? 'Two picks per game is the limit, so choose another game.'
          : "Many betting apps won't combine two picks from one game."}` : '';
      form.querySelector('#wjcTypeHint').textContent = form.elements.type.value === 'Player Prop'
        ? 'Only pick a player if the betting app offers it. FanDuel only had game bets for Sunday when we checked.' : '';
    };
    const { text: textBox, odds: oddsBox } = form.elements;
    // The tapped pick, so it can be cleared when the game or bet type changes
    let filled = old && chosen && optionsFor(chosen, type).some(o => o.text === old.pick_text) ? { text: old.pick_text, odds: old.odds } : null;
    const markChosen = () => form.querySelectorAll('.wjc-options button').forEach(b => b.classList.toggle('on', b.dataset.text === textBox.value));
    const showOptions = () => {
      const g = d.games.find(x => x.no === Number(form.elements.game.value));
      const type = form.elements.type.value;
      const list = g ? optionsFor(g, type) : [], data = oddsNow();
      form.querySelector('.wjc-options').innerHTML = list.map(o => `<button type="button" class="wjc-small"
        data-wjc="option" data-text="${esc(o.text)}" data-odds="${esc(o.odds)}"><span>${esc(o.text)}</span><b>${o.odds ? esc(formatOddsAmericanDisplay(o.odds)) : ''}</b></button>`).join('');
      form.querySelector('#wjcOddsHint').innerHTML = !g || !MARKETS[type] ? ''
        : list.some(o => o.odds) ? `Odds from ${oddsFrom(data)}. Your betting app may differ.`
          : 'No live odds for this right now. Type the odds from your betting app.';
      markChosen();
    };
    form.addEventListener('option', e => {
      const { text, odds } = e.detail;
      // Without live odds, keep odds typed before the tap, but not ones that were for an earlier tapped pick
      const forOldPick = filled && ((textBox.value === filled.text && text !== filled.text) || (filled.odds && oddsBox.value === filled.odds));
      if (odds || forOldPick) oddsBox.value = odds;
      textBox.value = text;
      filled = { text, odds };
      markChosen();
    });
    form.addEventListener('change', e => {
      // Leaving a text box also lands here. Redrawing the buttons then would swallow the tap that caused it.
      if (!['game', 'type'].includes(e.target.name)) return markChosen();
      if (filled && textBox.value === filled.text) {
        textBox.value = '';
        oddsBox.value = '';
        filled = null;
      }
      hints();
      showOptions();
    });
    hints();
    showOptions();

    onSubmit(form, async v => {
      const g = d.games.find(x => x.no === Number(v.game));
      const odds = cleanOdds(v.odds);
      if (!v.boy) return 'Choose a name.';
      if (!g) return 'Choose a game.';
      if (!v.text.trim()) return 'Enter the pick.';
      if (!odds) return ODDS_HELP;
      await load(); // the two-per-game limit has to count picks from every phone
      if (loadFailed) return NOT_SAVED;
      if (allPlaced(d)) return 'The bet has been placed, so picks are locked.';
      if (gameClosed(d, g)) return 'That game is closed. Choose another one.';
      if (taken(v.boy)) return `${v.boy}'s pick is already locked.`;
      const leg = {
        week_date: d.date, user_name: v.boy, game_title: gameName(g), pick_text: v.text.trim(),
        odds, bet_type: v.type, chirp: v.chirp.trim(), locked: true
      };
      // At most two picks per game, so the bet can always be split if an app refuses it
      if (clashOf(d, [...legsOf(d).filter(l => l.user_name !== v.boy), leg]).includes(g)) {
        return ticketsOf(d).some(t => t.placed) ? `The ticket that's still open already has a pick on ${gameName(g)}. Choose another game.`
          : `${gameName(g)} already has two picks, which is the limit. Choose another game.`;
      }
      const ok = await saveLeg(leg);
      if (!ok) return NOT_SAVED;
      showToast(`${v.boy}'s pick is in`, 'check');
    });
  }

  const picksOn = ticket => ticket.legs.map(l => `${l.user_name}|${pickKey(l)}|${l.odds}`).join('\n');
  // A pick saved on another phone in the same second can still slip in after the bet is marked placed
  function changedSincePlaced(ticket) {
    const { picks } = ticket.placed ? readInfo(ticket.id) : {};
    return typeof picks === 'string' && picks !== picksOn(ticket);
  }

  function openPlace(id) {
    const d = day;
    const ticket = ticketsOf(d).find(t => t.id === id);
    if (!ticket || ticket.placed) return;
    const before = picksOn(ticket);
    const count = legsOf(d).length;
    const form = openModal(`Mark ${ticket.name ? ticket.name.toLowerCase() : 'bet'} as placed`, `
      ${ticket.name ? `<p><strong>Check that these are the picks on the slip:</strong></p>${ticket.legs.map(l => `<p class="wjc-text">${esc(l.user_name)}: ${esc(l.pick_text)} (${esc(l.game_title)})</p>`).join('')}` : ''}
      <p class="wjc-sub">Do this after the bet is in at your sportsbook. It locks ${ticket.name ? 'these' : "everyone's"} picks.${count < SQUAD.length ? ` <strong>Only ${count} of ${SQUAD.length} picks are in.</strong>` : ''}</p>
      ${namePicker(d.placer)}
      <div class="form-group"><label class="form-label" for="wjcStake">AMOUNT BET ($)</label>
        <input id="wjcStake" name="stake" class="nhl-input" inputmode="decimal" autocomplete="off" value="${ticket.stake ? dollars(ticket.stake).slice(1) : ''}"></div>
      <div class="form-group"><label class="form-label" for="wjcSlipOdds">ODDS ON THE SLIP (OPTIONAL)</label>
        <input id="wjcSlipOdds" name="odds" class="nhl-input" maxlength="9" autocomplete="off"></div>
      <div class="form-group"><label class="form-label" for="wjcPayout">PAYOUT ON THE SLIP (OPTIONAL, $)</label>
        <input id="wjcPayout" name="payout" class="nhl-input" inputmode="decimal" autocomplete="off"></div>`);
    const money = s => { const t = String(s).replace(/[$,\s]/g, ''); return /^\d+(\.\d{1,2})?$/.test(t) && Number(t) > 0 ? Number(t) : null; };
    onSubmit(form, async v => {
      const stake = money(v.stake);
      const odds = v.odds.trim() ? cleanOdds(v.odds.replace(/,/g, '')) : '--';
      const payout = v.payout.trim() ? money(v.payout) : 0;
      if (!v.boy) return 'Choose who placed it.';
      if (!stake) return 'Enter the amount bet, like 30.';
      if (!odds) return ODDS_HELP;
      if (payout === null) return 'Enter the payout as dollars, like 250.00.';
      await load(); // catches anything changed on another phone
      const latest = ticketsOf(d).find(t => t.id === id);
      if (latest?.placed) return 'This was already marked as placed.';
      if (!latest || picksOn(latest) !== before) return 'The picks changed while this was open. Close this and check them against your slip.';
      const ok = await saveInfo(id, d.date, { event: 'World Juniors', names: latest.legs.map(l => l.user_name), picks: picksOn(latest) },
        { bettor_name: v.boy, status: 'placed', stake, total_odds: odds, potential_payout: payout });
      if (!ok) return NOT_SAVED;
      showToast('Bet marked as placed', 'check');
    });
  }

  // ---------------------------------------------------------------- copy text
  function copyText(text, done) {
    const failed = () => showToast("Couldn't copy on this phone", 'alert');
    if (!navigator.clipboard) return failed();
    navigator.clipboard.writeText(text).then(() => showToast(done, 'check'), failed);
  }
  const APP_LINK = 'https://mukpostproduction-debug.github.io/friday-puck-parlay/';
  function copySlip() {
    const legs = legsOf(day);
    if (!legs.length) return showToast('No picks to copy yet', 'alert');
    copyText([`BET THE SHOW: World Juniors, ${day.short}`, `${legs.length} of ${SQUAD.length} picks in`, '',
      ...ticketsOf(day).filter(t => t.legs.length).flatMap(t => [
        ...(t.name ? [`${t.name.toUpperCase()}${t.stake ? `, ${dollars(t.stake)}` : ''}`] : []),
        ...t.legs.map((l, i) => `${i + 1}. ${l.user_name}: ${l.pick_text} (${l.game_title}, ${l.bet_type}, ${formatOddsAmericanDisplay(l.odds)})`),
        '', `Odds multiplied together: ${calculateParlayTotals(t.legs, 5).american}`, ...(t.name ? [''] : [])]),
      APP_LINK].join('\n'), 'Bet slip copied');
  }
  function copyReminder() {
    const missing = SQUAD.filter(b => !legOf(day, b.name)).map(b => b.name);
    const when = day.lockAt ? `Picks lock at ${lockTimes(day.lockAt)}.` : `First game is ${clockTime(day.games[0].start)}.`;
    copyText(missing.length
      ? `World Juniors, ${day.short}: still need picks from ${missing.join(', ')}. ${when} ${APP_LINK}`
      : `World Juniors, ${day.short}: all ${SQUAD.length} picks are in. ${APP_LINK}`, 'Reminder copied');
  }

  // ---------------------------------------------------------------- taps
  async function report(saved) { if (!(await saved)) { showToast(NOT_SAVED, 'alert'); load(); } }

  // Two quick taps must both count, so each change waits for the one before it
  let queue = Promise.resolve();
  const inTurn = job => { queue = queue.then(job).catch(e => console.error(e)); };

  function changeGame(no, edit) {
    const d = W.days.find(x => x.games.some(g => g.no === no));
    const g = d.games.find(x => x.no === no);
    inTurn(() => {
      const { a, b, status, ot } = scoreOf(g);
      return report(saveInfo(`wjc-game-${no}`, d.date, { a, b, status, ot, ...edit({ a, b, status, ot }) }));
    });
  }
  function changeGrade(name, edit) {
    const d = day;
    inTurn(() => {
      const leg = legOf(d, name);
      if (!leg || d.notBet || d.groupSlip) return;
      const before = gradeOf(d, leg);
      return report(saveInfo(`wjc-pick-${d.date}-${name}`, d.date, { ...before, ...edit(before, targetOf(leg)), pick: pickKey(leg) }));
    });
  }

  const actions = {
    tab: el => {
      view = el.dataset.id;
      if (view === 'nhl') switchView('statsView', false);
      window.scrollTo(0, 0);
      render();
    },
    day: el => { day = W.days.find(d => d.date === el.dataset.id); editingGame = null; render(); },
    reload: () => load(),
    pick: el => openPick(el.dataset.boy, el.dataset.game),
    remove: el => {
      const name = el.dataset.boy, d = day;
      const leg = legOf(d, name);
      if (!leg || legClosed(d, leg)) return;
      ask('Remove pick', `Remove ${name}'s pick: ${leg.pick_text}?`, 'Remove', () =>
        // Picks may have locked while this was open
        legClosed(d, legOf(d, name) || leg) ? `${name}'s pick is locked now, so it can't be removed.` : removeLeg(d.date, name));
    },
    place: el => openPlace(el.dataset.id),
    split: () => {
      const d = day, split = isSplit(d);
      const half = d.stake ? ` ${dollars(d.stake / 2)}` : '', full = d.stake ? ` ${dollars(d.stake)}` : '';
      ask(split ? `Go back to one${full} ticket` : `Split into two${half} tickets`,
        split ? 'All the picks go back on one ticket, on every phone.' : "The app shares the picks over two tickets, on every phone. Nobody's pick changes.",
        split ? 'One ticket' : 'Split', async () => {
          await load(); // catches a bet placed on another phone
          if (ticketsOf(d).some(t => t.placed)) return 'A bet is already marked as placed. Undo that first.';
          if (!split && clashOf(d).length) return "It can't be split while a game has more than two picks.";
          return saveInfo(`wjc-split-${d.date}`, d.date, { tickets: split ? 1 : 2 });
        });
    },
    unplace: el => {
      const d = day, id = el.dataset.id, row = placedInfo(id);
      if (!row) return;
      const { bettor_name, stake, total_odds, potential_payout } = row;
      ask('Undo "bet placed"', "This doesn't cancel the bet at your sportsbook. Picks open again until they lock.", 'Undo', () =>
        saveInfo(id, d.date, { event: 'World Juniors' }, { bettor_name, stake, total_odds, potential_payout, status: 'building' }));
    },
    copy: copySlip,
    chirp: copyReminder,
    close: closeModal,
    name: el => {
      const form = el.closest('form');
      if (form.dataset.kind === 'pick' && (form.dataset.editing || legOf(day, el.dataset.boy))) return openPick(el.dataset.boy);
      form.elements.boy.value = el.dataset.boy;
      form.querySelectorAll('.boy-pick-btn').forEach(b => b.classList.toggle('active', b === el));
    },
    option: el => el.closest('form').dispatchEvent(new CustomEvent('option', { detail: { text: el.dataset.text, odds: el.dataset.odds } })),
    'edit-game': el => { editingGame = Number(el.dataset.game) || null; render(); },
    status: el => changeGame(Number(el.dataset.game), () => ({ status: el.dataset.id })),
    ot: el => changeGame(Number(el.dataset.game), s => ({ ot: !s.ot })),
    score: el => changeGame(Number(el.dataset.game), s => ({ [el.dataset.side]: Math.max(0, (s[el.dataset.side] || 0) + Number(el.dataset.by)) })),
    // Reaching the number is a hit. Falling short is never marked a miss for you.
    count: el => changeGrade(el.dataset.boy, (g, target) => {
      const count = Math.max(0, g.count + Number(el.dataset.by));
      const crossed = (g.count >= target) !== (count >= target);
      return { count, result: crossed ? (count >= target ? 'hit' : 'pending') : g.result };
    }),
    grade: el => changeGrade(el.dataset.boy, g => ({ result: g.result === el.dataset.id ? 'pending' : el.dataset.id })),
    'clear-test': () => {
      if (W.isLive) return;
      ask('Clear test picks', 'Clear all the test picks on this phone?', 'Clear', async () => {
        rows = { legs: {}, info: {} };
        writeCache();
        render();
        return true;
      });
    }
  };

  // For a live feed: scores by game number, { 5: { a: 1, b: 2, status: 'live', clock: '2nd 10:41' } }
  W.setLiveScores = scores => {
    feed = Object.fromEntries(Object.entries(scores || {}).filter(([no]) => allGames.some(g => g.no === Number(no))));
    render();
  };

  // For a live odds source the page can read itself. Same shape as the shared row above.
  W.setLiveOdds = data => { oddsFeed = data || null; render(); };

  // ---------------------------------------------------------------- start
  // On window, like app.js: its handler connects the database and must run before this one
  window.addEventListener('DOMContentLoaded', () => {
    buildShell();
    readCache();
    document.addEventListener('click', e => {
      const el = e.target.closest('[data-wjc]');
      if (el && !el.disabled) actions[el.dataset.wjc]?.(el);
    });
    root.modal.addEventListener('mousedown', e => { if (e.target === root.modal) closeModal(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
    render();

    let soon;
    const loadSoon = () => { clearTimeout(soon); soon = setTimeout(load, 300); };
    if (W.isLive) {
      load();
      state.supabase?.channel('public:bts_wjc2027')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'parlay_legs' }, loadSoon)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'friday_parlays' }, loadSoon)
        .subscribe();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
    }
    // Keeps countdowns and closing times right, and catches anything the live link missed
    setInterval(() => {
      if (now() >= Date.parse(W.endsAt)) return location.reload();
      if (W.isLive && document.visibilityState === 'visible') load(); else render();
    }, 30000);
  });
})();
