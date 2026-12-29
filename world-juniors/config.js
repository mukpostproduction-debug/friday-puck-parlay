/**
 * WORLD JUNIORS WEEK: the switch and the settings (temporary)
 *
 * OFF: set enabled to false. The normal Friday NHL app comes back as it was.
 * It also turns itself off at endsAt.
 * "no" is the IIHF game number. "live" is the Sofascore number for their free score box.
 * A day is one ticket. The guys can split it into two half-price tickets in the app; "tickets: 2" on a day starts it that way.
 * notBet: a day nobody bet on. The picks stay on screen, locked, and count for nothing. The text says why.
 * groupSlip: a settled group parlay placed for the whole squad instead of individual picks.
 * hidePerPerson / stakeNote: hides the automatic per-guy split and adds a short note under the ticket amount.
 * placer, stake or lockAt can be null: the screens then say "To be confirmed".
 */
window.WJC = {
  enabled: true,
  endsAt: '2026-12-31T06:00:00-05:00',

  days: [
    {
      date: '2026-12-27',
      label: 'Sunday',
      short: 'Sun, Dec 27',
      showUntil: '2026-12-28T06:00:00-05:00', // then the app opens on Tuesday
      placer: 'Edward', // next after Alex, who placed Dec 18
      stake: 15,        // the whole ticket
      lockAt: '2026-12-27T12:30:00-05:00',
      groupSlip: {
        status: 'won',
        book: 'Betway',
        placer: 'Edward',
        stake: 15,
        odds: '-119',
        payout: 27.67,
        note: "Bet late as a 4-leg group parlay combining the squad's best picks. All 4 hit — rolling the $27.67 win into Tuesday's $42 ticket.",
        legs: [
          { gameNo: 5, pick: 'Czechia to win', betType: 'Match Winner (OT & SO)', result: 'hit' },
          { gameNo: 6, pick: 'Sweden to win', betType: 'Match Winner (OT & SO)', result: 'hit' },
          { gameNo: 7, pick: 'Switzerland to win', betType: 'Match Winner (OT & SO)', result: 'hit' },
          { gameNo: 8, pick: 'Finland to win', betType: 'Match Winner (OT & SO)', result: 'hit' }
        ],
        scores: {
          5: { a: 1, b: 4, status: 'final', ot: false },
          6: { a: 2, b: 5, status: 'final', ot: false },
          7: { a: 3, b: 2, status: 'final', ot: false },
          8: { a: 2, b: 5, status: 'final', ot: false }
        }
      },
      games: [
        { no: 5, live: 17314624, a: 'LAT', b: 'CZE', start: '2026-12-27T18:00:00Z', venue: 'Edmonton' },
        { no: 6, live: 17314625, a: 'SVK', b: 'SWE', start: '2026-12-27T20:30:00Z', venue: 'Red Deer' },
        { no: 7, live: 17314622, a: 'SUI', b: 'NOR', start: '2026-12-27T23:00:00Z', venue: 'Edmonton' },
        { no: 8, live: 17314623, a: 'GER', b: 'FIN', start: '2026-12-28T01:30:00Z', venue: 'Red Deer' }
      ]
    },
    {
      date: '2026-12-29',
      label: 'Tuesday',
      short: 'Tue, Dec 29',
      showUntil: '2026-12-31T06:00:00-05:00',
      placer: 'Edward',
      stake: 42, // two $21 Betway 3-leg parlays, rolling in Sunday's $27.67 win
      hidePerPerson: true,
      stakeNote: "Placed on Betway as two $21.00 3-leg parlays (+419 boosted → $131.18 & +680 → $163.86), rolling in Sunday's $27.67 win.",
      payoutNote: 'Slip 1 ($21 @ +419 boosted): $131.18 • Slip 2 ($21 @ +680): $163.86',
      lockAt: '2026-12-29T15:30:00-05:00',
      games: [
        { no: 11, live: 17314631, a: 'SUI', b: 'CZE', start: '2026-12-29T18:00:00Z', venue: 'Edmonton' },
        { no: 12, live: 17314632, a: 'FIN', b: 'USA', start: '2026-12-29T20:30:00Z', venue: 'Red Deer' },
        { no: 13, live: 17314629, a: 'NOR', b: 'CAN', start: '2026-12-29T23:00:00Z', venue: 'Edmonton' },
        { no: 14, live: 17314630, a: 'SWE', b: 'GER', start: '2026-12-30T01:30:00Z', venue: 'Red Deer' }
      ]
    }
  ],

  teams: {
    LAT: 'Latvia', CZE: 'Czechia', SVK: 'Slovakia', SWE: 'Sweden', SUI: 'Switzerland',
    NOR: 'Norway', GER: 'Germany', FIN: 'Finland', USA: 'USA', CAN: 'Canada'
  },

  // Betting apps by province. `about` is general, `seen` says what the app offered for a day when it was checked.
  // The section stays hidden while this is empty.
  books: [
    { area: 'BC (19+)', apps: [
      { name: 'PlayNow', about: "playnow.com. BC's only legal online betting site. We haven't confirmed it has these games." },
      { name: 'PROLINE', about: 'No account needed. Build the slip on proline.bclc.com or the BCLC PROLINE app, then pay at a BC lottery store. It refuses two picks from the same game in one parlay.',
        seen: { '2026-12-27': 'Had all four Sunday games' } }
    ] },
    { area: 'Alberta (18+)', apps: [
      { name: 'Sports Interaction', about: 'Account needed. It refused two picks from the same game in one parlay.', seen: { '2026-12-27': 'Had Latvia v Czechia and Slovakia v Sweden' } },
      { name: 'Also licensed', about: "BET99, FanDuel, bet365, BetMGM, Betway, DraftKings and theScore Bet. We haven't confirmed which have these games." }
    ] },
    { area: 'Saskatchewan (19+)', apps: [{ name: 'PlayNow', about: "playnow.com. We haven't confirmed it has these games." }] },
    { area: 'Manitoba (18+)', apps: [{ name: 'PlayNow', about: "playnow.com. We haven't confirmed it has these games." }] },
    { area: 'Ontario (19+)', apps: [
      { name: 'FanDuel', seen: { '2026-12-27': 'Had all four Sunday games' } },
      { name: 'BET99', seen: { '2026-12-27': 'Had three Sunday games, not Latvia v Czechia' } },
      { name: 'Sports Interaction', seen: { '2026-12-27': 'Had Latvia v Czechia and Slovakia v Sweden' } }
    ] },
    { area: 'Quebec (18+)', apps: [{ name: 'Mise-o-jeu', about: 'miseojeu.espacejeux.com', seen: { '2026-12-27': 'Had all four Sunday games' } }] },
    { area: 'NB, NS, PEI and NL (19+)', apps: [
      { name: 'Pro-Line', about: 'alc.ca with an account, or at a lottery store. It only takes one pick per game in a parlay.',
        seen: { '2026-12-27': "Has a World Juniors section, but Sunday's games weren't posted yet" } }
    ] }
  ],
  booksNote: 'You must be in the province to use its apps. Checked Dec 26. Games and odds change, so check the app for your game before you pick.',

  gamesUrl: 'https://www.iihf.com/tournaments/2027/iihf-world-junior-championship-2027/games'
};

(function (W) {
  // Only the real site may use the friends' shared data. Every other copy is a test copy.
  W.isLive = location.hostname === 'mukpostproduction-debug.github.io';

  // Test copies only: ?now=2026-12-27T19:00:00Z tries another time, ?wjc=off shows the Friday app
  const params = new URLSearchParams(W.isLive ? '' : location.search);
  const testNow = Date.parse(params.get('now') || '');
  const shift = isNaN(testNow) ? 0 : testNow - Date.now();
  W.now = () => Date.now() + shift;

  W.active = W.enabled && params.get('wjc') !== 'off' && W.now() < Date.parse(W.endsAt);
  if (W.active) document.documentElement.classList.add('wjc-week');
})(window.WJC);
