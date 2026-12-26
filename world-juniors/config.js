/**
 * WORLD JUNIORS WEEK: the switch and the settings (temporary)
 *
 * OFF: set enabled to false. The normal Friday NHL app comes back as it was.
 * It also turns itself off at endsAt.
 * "no" is the IIHF game number. "live" is the Sofascore number for their free score box.
 * null means Jackson hasn't decided yet. The screens then say "to be confirmed".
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
      placer: null,   // e.g. 'Jackson'
      stake: null,    // whole ticket in dollars, e.g. 30
      lockAt: null,   // e.g. '2026-12-27T12:45:00-05:00'. Until set, each game closes when it starts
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
      placer: null,
      stake: null,
      lockAt: null,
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
