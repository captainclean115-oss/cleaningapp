#!/usr/bin/env python3
"""Smart Day support: PentaDriveLegs.peek(a,b) (cached road leg, else a
marked estimate -- synchronous, for the optimizer) and .matrix(points, cb)
(ONE OSRM table call for every pair of a day's stops, each pair
sanity-checked, then cached). Also exports PentaMoveGuard.timeWindow
(done by a separate inline replace in this PR, mirrored in move_guard.js)."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once
c = load()
c = replace_once(c,
"""  return { route: route, straightMiles: straightMiles, plausible: plausible, estimate: estimate, _key: key };
})();""",
"""  // Synchronous: cached road leg, else an estimate (est:true).
  function peek(a, b) {
    if (!a || !b) return null;
    return cache[key(a, b)] || estimate(a, b);
  }
  // ONE OSRM table request for every pair of points (Smart Day). Each
  // pair is plausibility-checked like route legs; good pairs are cached.
  // cb(ok:boolean). Shares the 1.1s request queue with route().
  function matrix(points, cb) {
    points = (points || []).filter(function (s) { return s && typeof s.lat === 'number' && typeof s.lng === 'number' && !isNaN(s.lat); });
    var uniq = [], seen = {};
    points.forEach(function (p) { var k = r5(p.lat) + ',' + r5(p.lng); if (!seen[k]) { seen[k] = 1; uniq.push(p); } });
    var missing = false;
    for (var i = 0; i < uniq.length && !missing; i++) for (var j = i + 1; j < uniq.length; j++) { if (!cache[key(uniq[i], uniq[j])]) { missing = true; break; } }
    if (uniq.length < 2 || !missing) { setTimeout(function () { cb(true); }, 0); return; }
    if (uniq.length > 95) uniq = uniq.slice(0, 95);
    queue.push({ stops: uniq, table: true, finish: function () {} });
    var job = queue[queue.length - 1];
    job.run = function () {
      var url = 'https://router.project-osrm.org/table/v1/driving/' +
        uniq.map(function (s) { return s.lng + ',' + s.lat; }).join(';') + '?annotations=duration,distance';
      return fetch(url).then(function (r) { return r.json(); }).then(function (data) {
        var D = data && data.durations, M = data && data.distances, good = 0;
        if (!D || !M) { cb(false); return; }
        for (var a = 0; a < uniq.length; a++) for (var b = a + 1; b < uniq.length; b++) {
          var d1 = D[a] && D[a][b], d2 = D[b] && D[b][a], m1 = M[a] && M[a][b], m2 = M[b] && M[b][a];
          if (d1 == null || m1 == null) continue;
          // Average both directions (one-way streets), same as a route leg.
          var dur = d2 != null ? (d1 + d2) / 2 : d1, dist = m2 != null ? (m1 + m2) / 2 : m1;
          var mins = Math.round(dur / 60), miles = Math.round(dist / 1609.344 * 10) / 10;
          if (plausible(uniq[a], uniq[b], mins, miles)) { cache[key(uniq[a], uniq[b])] = { mins: mins, miles: miles, est: false }; good++; }
        }
        save();
        cb(good > 0);
      }).catch(function () { cb(false); });
    };
    pump();
  }

  return { route: route, matrix: matrix, peek: peek, straightMiles: straightMiles, plausible: plausible, estimate: estimate, _key: key };
})();""", "peek + matrix")

# pump(): run table jobs through their own runner
c = replace_once(c,
"""      var job = queue.shift();
      nextSlot = Date.now() + 1100;
      var url = 'https://router.project-osrm.org/route/v1/driving/' +""",
"""      var job = queue.shift();
      nextSlot = Date.now() + 1100;
      if (job.run) { job.run().then(function () { running = false; pump(); }); return; }
      var url = 'https://router.project-osrm.org/route/v1/driving/' +""", "pump table")
save(c)
print("ok")
