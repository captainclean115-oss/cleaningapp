// A same-named town in another state (Jefferson, MA -> Jefferson County, NY;
// Cohasset, MA -> Cohasset, MN) must not be accepted as a client's location.
const fs = require('fs'), path = require('path'), vm = require('vm');
const s = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = s.indexOf('window.PentaGeocode = (function() {');
const end = s.indexOf('})();', start) + 5;
let fails = 0;
function check(name, ok) { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) fails++; }

function load(responses, offices) {
  const calls = [];
  const ctx = { console: { warn() {}, log() {} }, encodeURIComponent, isFinite, Math, Number, setTimeout, Date, Promise,
    window: { PentaOffices: { listSync: () => offices } },
    fetch: async (url) => {
      calls.push({url, at: Date.now()});
      const r = responses(url);
      return { status: 200, ok: true, json: async () => r };
    } };
  vm.createContext(ctx);
  vm.runInContext(s.slice(start, end), ctx);
  return { G: ctx.window.PentaGeocode, calls };
}
const MANNA = [{ name: 'Abington', lat: '42.0932067', lng: '-70.9687121' },
               { name: 'Marlborough', lat: '42.3509580', lng: '-71.4948242' }];
const NY = { lat: '43.980321', lon: '-75.8811164' };
const HOLDEN = { lat: '42.37', lon: '-71.86' };
const photonNY = { features: [{ geometry: { coordinates: [-75.88, 43.98] } }] };

(async () => {
  // 1. Full query matches NY on both providers; zip-only query finds Holden area.
  let t = load(url => {
    const zipOnly = !/Jefferson/.test(decodeURIComponent(url));
    if (url.includes('nominatim')) return zipOnly ? [HOLDEN] : [NY];
    return photonNY;
  }, MANNA);
  let r = await t.G.geocodeAddress('429 North St.', 'Jefferson', '01522');
  check('out-of-state match rejected, zip fallback used', r.status === 'ok' && Math.abs(r.lat - 42.37) < 0.01);
  const nomTimes = t.calls.filter(c => c.url.includes('nominatim')).map(c => c.at);
  const gaps = nomTimes.slice(1).map((x, i) => x - nomTimes[i]);
  check('lookups to the same service spaced >= 1.1s (' + gaps.join(',') + 'ms)', nomTimes.length === 2 && gaps.every(g => g >= 1090));

  // 2. Every result far away -> failed (no wrong pin saved).
  t = load(url => url.includes('nominatim') ? [NY] : photonNY, MANNA);
  r = await t.G.geocodeAddress('429 North St.', 'Jefferson', '01522');
  check('all far-away results -> failed', r.status === 'failed' && r.lat === null);

  // 3. Normal nearby result accepted on first try.
  t = load(() => [HOLDEN], MANNA);
  r = await t.G.geocodeAddress('119 Chapin Rd', 'Holden', '01520');
  check('nearby result accepted', r.status === 'ok' && t.calls.length === 1);

  // 4. No offices configured -> don't block anything.
  check('no offices -> accept', load(() => [], []).G.isNearOffices(43.98, -75.88) === true);
  check('NY far from Manna offices', load(() => [], MANNA).G.isNearOffices(43.98, -75.88) === false);
  check('Minnesota far from Manna offices', load(() => [], MANNA).G.isNearOffices(47.215, -93.626) === false);
  check('Cohasset MA near offices', load(() => [], MANNA).G.isNearOffices(42.24, -70.80) === true);

  process.exit(fails ? 1 : 0);
})();
