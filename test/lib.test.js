// node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../pose-ton-son-tools.user.js');

test('subscriber cells cut on the half degree', () => {
  assert.equal(L.subCell(44.08, 7.46).x, 14);
  assert.equal(L.subCell(44.08, 7.54).x, 15);
  assert.equal(L.subCell(44.08, 6.58).y, 88);
  // The 3x3 window of a spot at 7.46° E reaches 6.5° E, one at 7.54° E does not.
  assert.ok(L.subWindow(44.08, 7.46).w <= 6.5);
  assert.ok(L.subWindow(44.08, 7.54).w > 6.99);
});

test('weather zones match the ids the API returns', () => {
  assert.equal(L.wxZone(44.1, 6.4).id, '67_0');
  assert.equal(L.wxZone(49, 6.4).id, '69_0');
  assert.equal(L.wxZone(10, -10).sector, 23);
});

test('village factor and verdict', () => {
  assert.equal(L.villeFactor(0), 1);
  assert.equal(L.villeFactor(15), 0.5);
  assert.equal(L.villeFactor(40), 0.15);
  assert.equal(L.verdictOf(599), 'exposed');
  assert.equal(L.verdictOf(600), 'risky');
  assert.equal(L.verdictOf(1000), 'isolated');
});

test('distances', () => {
  const d = L.distM({ lat: 44, lng: 6 }, { lat: 44, lng: 6.01 });
  assert.ok(Math.abs(d - 801) < 5, String(d));
  const s = L.segDistM({ lat: 44.001, lng: 6.005 }, { lat: 44, lng: 6 }, { lat: 44, lng: 6.01 });
  assert.ok(Math.abs(s - 110.6) < 2, String(s));
});

test('config diff', () => {
  const a = L.flatten({ game: { 'player.moveCost': 150, x: 1 } });
  const b = L.flatten({ game: { 'player.moveCost': 1500, y: 2 } });
  assert.deepEqual(L.diffConfig(a, b).map((c) => c.k), ['game.player.moveCost', 'game.x', 'game.y']);
});

test('nearest by rings matches the exhaustive search', () => {
  let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const idx = L.makeIndex(500, 44);
  const pts = [];
  for (let i = 0; i < 400; i++) { const p = { lat: 44 + rnd() * 0.1, lng: 6 + rnd() * 0.15 }; pts.push(p); idx.add(p.lat, p.lng, p); }
  for (let k = 0; k < 300; k++) {
    const q = { lat: 46.98 + rnd() * 0.14, lng: 1.97 + rnd() * 0.21 };
    const brute = Math.min(...pts.map((p) => L.distM(q, p)));
    const got = idx.nearestM(q, 3000);
    assert.equal(got, brute <= 3000 ? brute : Infinity);
  }
  assert.equal(L.makeIndex(500, 44).nearestM({ lat: 44, lng: 6 }, 3000), Infinity);
});

// ---------------------------------------------------------------- spot grid

// A tile at Bourges's latitude, with a hamlet in its south-west, a track
// along its south, a footpath along its north, a village to the east and a
// lake in its middle (with an island).
const T = { ty: Math.floor(44 / 0.25), tx: Math.floor(6.25 / 0.25) };
function sampleData() {
  const b = L.tileBox(T.ty, T.tx);
  const buildings = [];
  for (let i = 0; i < 20; i++) buildings.push({ lat: b.s + 0.02 + i * 1e-4, lng: b.w + 0.02 });
  const roads = [
    { type: 'track', pts: [{ lat: b.s + 0.01, lng: b.w - 0.01 }, { lat: b.s + 0.01, lng: b.e + 0.01 }] },
    { type: 'path', pts: [{ lat: b.n - 0.01, lng: b.w - 0.01 }, { lat: b.n - 0.01, lng: b.e + 0.01 }] },
  ];
  const places = [{ name: 'Est', place: 'village', lat: b.s + 0.1, lng: b.e + 0.05 }, { name: 'Loin', place: 'village', lat: b.n + 2, lng: b.w }];
  const sq = (s, w, n, e) => [{ lat: s, lng: w }, { lat: s, lng: e }, { lat: n, lng: e }, { lat: n, lng: w }];
  const lake = L.polyOf([sq(b.s + 0.1, b.w + 0.1, b.s + 0.15, b.w + 0.15), sq(b.s + 0.12, b.w + 0.12, b.s + 0.13, b.w + 0.13)]);
  return { buildings, roads, places, water: [lake] };
}

test('tiles cover a box and pad by what the cells look for', () => {
  const ts = L.tilesIn({ s: 44.1, n: 44.4, w: 6.1, e: 6.6 });
  assert.equal(ts.length, 2 * 3);
  assert.deepEqual(L.tileOf(44.1, 6.1), { ty: 176, tx: 24 });
  assert.deepEqual(L.tileOf(-0.1, -0.1), { ty: -1, tx: -1 });
  const p = L.tilePad(176);
  assert.ok(p.building.lat > 2540 / 110574 && p.building.lng > p.building.lat);
});

test('a tile measures buildings, access, water and the village', () => {
  const t = L.computeTile(sampleData(), T.ty, T.tx);
  const b = L.tileBox(T.ty, T.tx), N = L.GRID.N, C = L.GRID.CELL_DEG;
  const at = (lat, lng) => L.tileCell(t, Math.floor((lat - b.s) / C) * N + Math.floor((lng - b.w) / C));
  // Next to the hamlet, and far from it.
  const near = at(b.s + 0.021, b.w + 0.021);
  assert.ok(near.buildingM != null && near.buildingM < 150, JSON.stringify(near));
  assert.equal(at(b.s + 0.2, b.e - 0.01).buildingM, null);
  // Access: the track on the south, the path on the north, nothing between.
  assert.equal(at(b.s + 0.011, b.w + 0.1).access, 'road');
  assert.equal(at(b.n - 0.011, b.w + 0.1).access, 'path');
  assert.equal(at(b.s + 0.08, b.w + 0.05).access, 'none');
  // The lake is water, its island is not.
  assert.equal(at(b.s + 0.105, b.w + 0.105).water, true);
  assert.equal(at(b.s + 0.125, b.w + 0.125).water, false);
  assert.equal(at(b.s + 0.2, b.w + 0.2).water, false);
  // The village, to a fifth of a km.
  const c = at(b.s + 0.1, b.e - 0.001);
  assert.equal(c.village, 'Est');
  assert.ok(Math.abs(c.villageKm - L.distM(c, { lat: b.s + 0.1, lng: b.e + 0.05 }) / 1000) <= 0.11);
  assert.deepEqual(t.places.map((p) => p[0]), ['Est']);
});

test('a tile survives its binary form', () => {
  const t = L.computeTile(sampleData(), T.ty, T.tx, { at: 1765899960000 });
  const back = L.decodeTile(L.encodeTile(t));
  assert.deepEqual([back.ty, back.tx, back.n, back.at], [t.ty, t.tx, t.n, 1765899960000]);
  assert.deepEqual(back.bld, t.bld);
  assert.deepEqual(back.flags, t.flags);
  assert.deepEqual(back.vkm, t.vkm);
  assert.deepEqual(back.vil, t.vil);
  assert.deepEqual(back.places, t.places);
  assert.throws(() => L.decodeTile(new Uint8Array(40)), /grille/);
});

test('without land, everything is sea; with it, only what it leaves out', () => {
  const b = L.tileBox(T.ty, T.tx);
  const half = L.polyOf([[{ lat: b.s - 1, lng: b.w - 1 }, { lat: b.s - 1, lng: b.w + 0.125 }, { lat: b.n + 1, lng: b.w + 0.125 }, { lat: b.n + 1, lng: b.w - 1 }]]);
  const t = L.computeTile(Object.assign(sampleData(), { land: [half] }), T.ty, T.tx);
  const N = L.GRID.N;
  assert.equal(t.flags[100 * N + 10] & 4, 0);
  assert.equal(t.flags[100 * N + 190] & 4, 4);
});

test('overpass parsing: places, buildings, roads and paths, lakes in pieces', () => {
  const out = L.parseOverpass({ elements: [
    { type: 'node', lat: 1, lon: 2, tags: { place: 'village', name: 'A' } },
    { type: 'way', center: { lat: 3, lon: 4 }, tags: { building: 'yes' } },
    { type: 'node', lat: 5, lon: 6, tags: { building: 'house' } },
    { type: 'way', geometry: [{ lat: 1, lon: 1 }, { lat: 1, lon: 2 }], tags: { highway: 'track' } },
    { type: 'way', geometry: [{ lat: 1, lon: 1 }, { lat: 2, lon: 2 }], tags: { highway: 'footway' } },
    { type: 'relation', tags: { natural: 'water' }, members: [
      { role: 'outer', geometry: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }] },
      { role: 'outer', geometry: [{ lat: 1, lon: 1 }, { lat: 1, lon: 0 }, { lat: 0, lon: 0 }] },
    ] },
  ] });
  assert.equal(out.places.length, 1);
  assert.equal(out.buildings.length, 2);
  assert.deepEqual(out.roads.map((r) => L.accessClass(r.type)), [2, 1]);
  assert.equal(out.water.length, 1);
  assert.equal(out.water[0].rings.length, 1);
});

test('lake pieces are joined into rings', () => {
  const r = L.joinRings([
    [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }],
    [{ lat: 1, lng: 1 }, { lat: 0, lng: 1 }],
    [{ lat: 1, lng: 1 }, { lat: 1, lng: 0 }, { lat: 0, lng: 0 }],
  ]);
  assert.equal(r.length, 1);
  assert.equal(r[0].length, 5);
});

test('the game\'s rules: carry, neighbour, verdict and public', () => {
  const r = L.spotRules({ 'party.neighbourDb': 90 });
  assert.ok(Math.abs(L.carryM(130, r) - 1000) < 1e-6);
  assert.ok(Math.abs(L.carryM(136, r) - 1995) < 1);
  // A building at 1 200 m: isolated; heard by a 130 dB wall? No (1 000 m). By 136 dB? Yes.
  const cell = { lat: 44, lng: 6, buildingM: 1200, access: 'road', water: false, villageKm: 15 };
  assert.equal(L.judgeCell(cell, r, 130).complaint, false);
  const loud = L.judgeCell(cell, r, 136);
  assert.equal(loud.complaint, true);
  assert.equal(loud.verdict, 'isolated');
  assert.equal(loud.risk, 1.5); // thresholds moved out to 1 197 / 1 995 m
  assert.equal(loud.publicF, 0.5);
  // No building within 1 500 m: the village is the neighbour, at 1 500 m at least.
  const empty = L.judgeCell({ lat: 44, lng: 6, buildingM: 2000, access: 'path', water: false, villageKm: 1 }, r, 140);
  assert.deepEqual(empty.neighbour, { m: 1500, kind: 'village' });
  assert.equal(empty.complaint, true);
  assert.equal(empty.publicF, r.accessPath * (1 - 1 / 30));
  assert.equal(L.judgeCell({ buildingM: null, access: 'none', villageKm: null }, r, 150).complaint, false);
});

test('spots are ranked by public, home or a mix, and kept apart', () => {
  const r = L.spotRules({});
  const t = L.computeTile(sampleData(), T.ty, T.tx);
  const cells = [];
  for (let k = 0; k < t.n * t.n; k++) cells.push(L.judgeCell(L.tileCell(t, k), r, 120));
  const pub = L.rankSpots(cells, { mode: 'pub' }).kept;
  assert.ok(pub.length > 3);
  for (const c of pub) assert.ok(!c.water && (c.buildingM == null || c.buildingM >= 1000) && !c.complaint);
  for (let i = 1; i < pub.length; i++) assert.ok(pub[i - 1].score >= pub[i].score);
  for (let i = 0; i < pub.length; i++) for (let j = i + 1; j < pub.length; j++) assert.ok(L.distM(pub[i], pub[j]) >= 800);
  // The best has a road (full public) and is towards the village, to the east.
  assert.equal(pub[0].access, 'road');
  const b = L.tileBox(T.ty, T.tx);
  assert.ok(pub[0].lng > (b.w + b.e) / 2);
  const home = { lat: b.n, lng: b.w };
  const near = L.rankSpots(cells, { mode: 'home', home }).kept;
  for (let i = 1; i < near.length; i++) assert.ok(near[i - 1].homeKm <= near[i].homeKm + 1e-9);
});

test('a big lake costs its edges, not edges times rows', () => {
  const b = L.tileBox(T.ty, T.tx);
  const ring = [];
  for (let k = 0; k < 20000; k++) { const a = (k / 20000) * 2 * Math.PI; ring.push({ lat: (b.s + b.n) / 2 + 0.5 * Math.sin(a), lng: (b.w + b.e) / 2 + 0.7 * Math.cos(a) }); }
  let n = 0;
  const t0 = Date.now();
  L.fillPolys([L.polyOf([ring])], b, 200, () => n++);
  assert.equal(n, 200 * 200);
  assert.ok(Date.now() - t0 < 500);
});

// ---------------------------------------------------------------- wiring search

// A fake judge: subs (enclosure:1) play on a sub channel, tops (enclosure:2)
// on a top channel, an amp channel tolerates two boxes (a third puts it in
// protection, a forbidden issue). 100 dB + 3 per box playing.
function fakeWall() {
  const W = L.makeWireLib();
  const S = (n) => 'enclosure:1#' + n, T = (n) => 'enclosure:2#' + n;
  const ctx = {
    amps: [{ id: 'A#0', channels: 2 }, { id: 'A#1', channels: 2 }],
    procs: ['P#0'],
    outlets: [{ gen: 'G#0', outlet: 0, sockets: 1 }, { gen: 'G#0', outlet: 1, sockets: 4 }],
    monitors: [],
    boxes: [S(0), S(1), S(2), S(3), T(0), T(1)],
  };
  const plays = { 'enclosure:1': 'sub', 'enclosure:2': 'top' };
  const evaluate = (w) => {
    let n = 0; const codes = [];
    for (const c of w.channels) {
      if (c.boxes.length > 2) { codes.push('amp.protect'); continue; }
      if (c.signal) n += c.boxes.filter((b) => plays[W.keyOf(b)] === c.signal.voie).length;
    }
    return { db: 100 + 3 * n, quality: 100, codes };
  };
  return { W, ctx, evaluate, S, T };
}

test('the wiring search finds the loudest wiring the rules allow', () => {
  const { W, ctx, evaluate, S, T } = fakeWall();
  // Everything on one channel: the amp is in protection.
  const start = W.toState({ channels: [{ amp: 'A#0', ch: 0, signal: { proc: 'P#0', voie: 'sub' }, boxes: [S(0), S(1), S(2), S(3), T(0), T(1)] }], lines: [] }, ctx);
  assert.equal(W.score(evaluate(W.toWiring(start, {}, 'safe')), 'safe') < 100, true);
  const run = W.anneal({ ctx, start, base: {}, evaluate, mode: 'safe', frac: (i) => i / 4000, seed: 7 });
  let r; while (!(r = run.next()).done);
  assert.equal(r.value.summary.db, 118);
  assert.deepEqual(r.value.summary.codes, []);
  const w = W.toWiring(r.value.state, {}, 'safe');
  const seen = w.channels.flatMap((c) => c.boxes);
  assert.equal(new Set(seen).size, seen.length, 'no box twice');
});

test('a channel linked to another plays what the first one takes from the processor', () => {
  const { W, ctx, S } = fakeWall();
  const st = W.toState({ channels: [
    { amp: 'A#0', ch: 0, signal: { proc: 'P#0', voie: 'sub' }, boxes: [S(0)] },
    { amp: 'A#1', ch: 1, link: { amp: 'A#0', ch: 0 }, boxes: [S(1), S(2)], series: [[S(1), S(2)], [S(1), S(3)]] },
  ], lines: [] }, ctx);
  const c = st.chans['A#1|1'];
  assert.deepEqual(c.src, { proc: 'P#0', voie: 'sub' });
  assert.equal(c.fixed, false);
  assert.deepEqual(c.series, [[S(1), S(2)]], 'a pair naming a box that is not on the channel is dropped');
  const w = W.toWiring(st, { decks: ['kept'] }, 'full');
  assert.equal(w.drive, 'full');
  assert.deepEqual(w.decks, ['kept']);
  assert.deepEqual(w.channels.find((x) => x.amp === 'A#1').signal, { proc: 'P#0', voie: 'sub' });
});

test('monitors and channels fed by something else stay as they are', () => {
  const { W, ctx, evaluate, S } = fakeWall();
  ctx.monitors = ['enclosure:9#0'];
  const fixedA = { amp: 'A#1', ch: 0, signal: { proc: 'P#0', voie: 'top' }, boxes: ['enclosure:9#0'] };
  const fixedB = { amp: 'A#1', ch: 1, direct: { deck: 'D#0' }, boxes: [S(3)] };
  const start = W.toState({ channels: [{ amp: 'A#0', ch: 0, signal: { proc: 'P#0', voie: 'sub' }, boxes: [S(0)] }, fixedA, fixedB], lines: [] }, ctx);
  const run = W.anneal({ ctx, start, base: {}, evaluate, mode: 'safe', frac: (i) => i / 1500, seed: 3 });
  let r; while (!(r = run.next()).done);
  const w = W.toWiring(r.value.state, {}, 'safe');
  assert.deepEqual(w.channels.find((c) => c.amp === 'A#1' && c.ch === 0), fixedA);
  assert.deepEqual(w.channels.find((c) => c.amp === 'A#1' && c.ch === 1), fixedB);
  assert.equal(w.channels.filter((c) => c.boxes.includes(S(3))).length, 1);
});

test('an amp is only moved to an outlet with a free socket', () => {
  const { W, ctx } = fakeWall();
  let st = W.toState({ channels: [], lines: [{ gen: 'G#0', outlet: 0, devices: ['A#0'] }, { gen: 'G#0', outlet: 1, devices: ['A#1', 'X', 'Y'] }] }, ctx);
  const r = W.rng(11);
  for (let i = 0; i < 3000; i++) {
    const n = W.mutate(st, ctx, r);
    if (!n) continue;
    st = n;
    for (const o of ctx.outlets) {
      const l = st.lines.find((x) => x.gen === o.gen && x.outlet === o.outlet);
      assert.ok(!l || l.devices.length <= o.sockets);
    }
    const amps = st.lines.flatMap((l) => l.devices).filter((d) => d.startsWith('A#'));
    assert.equal(amps.length, 2, 'each amp stays plugged in once');
  }
});

test('the processor cuts move inside their green zone towards the loudest', () => {
  const { W, ctx, S } = fakeWall();
  const st = W.toState({ channels: [{ amp: 'A#0', ch: 0, signal: { proc: 'P#0', voie: 'sub' }, boxes: [S(0)] }], lines: [] }, ctx);
  const evaluate = (w) => {
    const hz = (w.procs && w.procs['P#0'] && w.procs['P#0'].low) || 40;
    return { db: 120 - Math.abs(hz - 47) / 10, quality: 100, codes: [], procs: [{ id: 'P#0', on: true, cuts: [{ key: 'low', autoHz: 40, zone: { lo: 30, hi: 50 } }] }] };
  };
  const out = W.tuneProcs(st, {}, 'safe', evaluate);
  assert.ok(out.summary.db > 119.9);
  const hz = out.state.procs['P#0'].low;
  assert.ok(hz >= 30 && hz <= 50);
});

test('the processor cuts stay in order, even when the zones overlap', () => {
  // The case a player met: sub/kick green 76–280, low/high green 65–500, and
  // a calculation that rewards a high sub/kick and a low low/high. Tuned one
  // by one, that gave 76 over 65.
  const { W, ctx, S } = fakeWall();
  const st = W.toState({ channels: [{ amp: 'A#0', ch: 0, signal: { proc: 'P#0', voie: 'sub' }, boxes: [S(0)] }], lines: [] }, ctx);
  const evaluate = (w) => {
    const set = (w.procs && w.procs['P#0']) || {};
    const sk = set.subKick || 100, lh = set.lowHigh || 250, lo = set.low || 39;
    return { db: 120 + sk / 100 - lh / 100 + (lo === 46 ? 0.1 : 0), quality: 100, codes: [], procs: [{ id: 'P#0', on: true, cuts: [
      { key: 'low', autoHz: 39, zone: { lo: 35, hi: 46 } },
      { key: 'subKick', autoHz: 100, zone: { lo: 76, hi: 280 } },
      { key: 'lowHigh', autoHz: 250, zone: { lo: 65, hi: 500 } },
    ] }] };
  };
  const ordered = (p) => p.low < p.subKick && p.subKick < p.lowHigh;
  const out = W.tuneProcs(st, {}, 'safe', evaluate);
  const p = Object.assign({ low: 39, subKick: 100, lowHigh: 250 }, out.state.procs['P#0']);
  assert.ok(ordered(p), JSON.stringify(p));
  assert.ok(out.summary.db > 120, 'it still gains what the order allows');
  // A wall saved with the cuts crossed starts over from auto, and ends in order.
  const crossed = Object.assign(W.cloneState ? W.cloneState(st) : JSON.parse(JSON.stringify(st)), { procs: { 'P#0': { low: 46, subKick: 76, lowHigh: 65 } } });
  const fixed = W.tuneProcs(crossed, {}, 'safe', evaluate);
  assert.ok(ordered(Object.assign({ low: 39, subKick: 100, lowHigh: 250 }, fixed.state.procs['P#0'])), JSON.stringify(fixed.state.procs));
});

test('the two inputs of one head are never put in series together', () => {
  const W = L.makeWireLib();
  assert.equal(W.keyOf('enclosure:50:53:0:54#0~hi'), 'enclosure:50:53:0:54~hi');
  assert.equal(W.keyOf('enclosure:50:53:0:54#1'), 'enclosure:50:53:0:54');
  const H = 'enclosure:50:53:0:54#';
  const ctx = { amps: [{ id: 'A#0', channels: 1 }], procs: ['P#0'], outlets: [], monitors: [], boxes: [H + '0', H + '0~hi', H + '1', H + '1~hi'] };
  let st = W.toState({ channels: [{ amp: 'A#0', ch: 0, signal: { proc: 'P#0', voie: 'top' }, boxes: [H + '0', H + '0~hi', H + '1', H + '1~hi'] }], lines: [] }, ctx);
  const r = W.rng(5);
  for (let i = 0; i < 2000; i++) {
    const n = W.mutate(st, ctx, r);
    if (!n) continue;
    st = n;
    for (const c of Object.values(st.chans)) for (const [a, b] of c.series) assert.equal(W.keyOf(a), W.keyOf(b));
  }
});

test('a plan is fingerprinted exactly as the game does before a save', () => {
  // Expected values computed by the game's own fieldWall functions.
  const P = { key: 'enclosure:1:2:0:0', unit: 0, x: 0 };
  assert.equal(L.planFingerprint({ v: 1, pieces: [P], items: [] }), 'o97fev.18');
  assert.equal(L.planFingerprint({ v: 1, pieces: [P], items: [{ key: 'amplifier:5:0:0:0', unit: 0 }] }), '16fchck.2d');
  assert.equal(L.planFingerprint({ v: 1, pieces: [P], items: [], wiring: { channels: [], lines: [] } }), '18u72f0.24');
  assert.equal(L.planFingerprint({ v: 1, pieces: [{ key: 'é', unit: 0, x: -3 }], items: [] }), '1k5uzw3.t');
});

test('applying a wiring changes nothing else in the plan', () => {
  const plan = { v: 1, pieces: [{ key: 'a', unit: 0, x: 0 }], items: [{ key: 'b', unit: 0 }], wiring: { channels: [1] } };
  const out = L.withWiring(plan, { channels: [2] });
  assert.deepEqual(out, { v: 1, pieces: plan.pieces, items: plan.items, wiring: { channels: [2] } });
  assert.deepEqual(plan.wiring, { channels: [1] });
});

// A fake judge for the power: three 1800 W generators advised at 1440 W.
function powerJudge(draw) {
  return (w) => {
    const load = {};
    for (const l of w.lines || []) for (const d of l.devices) load[l.gen] = (load[l.gen] || 0) + draw[d];
    const lit = (w.lines || []).some((l) => l.devices.includes('L#0'));
    const codes = Object.values(load).filter((x) => x > 1440).map(() => 'power.high');
    const powered = new Set((w.lines || []).flatMap((l) => l.devices));
    for (const d of Object.keys(draw)) if (!powered.has(d)) codes.push('power.unplugged');
    return { db: 100, quality: 100, codes, comfort: lit ? 0.1 : 0, gensOn: Object.keys(load).length,
      gens: ['G#0', 'G#1', 'G#2'].map((g) => ({ gen: g, loadW: load[g] || 0, usableW: 1440, continuousW: 1800 })), draws: draw };
  };
}

test('the power is packed on as few generators as carry it under 80 %', () => {
  const W = L.makeWireLib();
  const draw = { 'A#0': 1400, 'B#0': 600, 'C#0': 300, 'L#0': 1500 };
  const ctx = { amps: [], procs: [], monitors: [], boxes: [], stripOutlets: 4,
    outlets: ['G#0', 'G#1', 'G#2'].flatMap((g) => [0, 1].map((o) => ({ gen: g, outlet: o }))),
    devices: Object.keys(draw).map((id) => ({ id, light: id === 'L#0' })) };
  const start = W.toState({ channels: [], lines: [
    { gen: 'G#0', outlet: 0, devices: ['A#0'] }, { gen: 'G#1', outlet: 0, devices: ['B#0'] },
    { gen: 'G#2', outlet: 0, devices: ['C#0', 'L#0'] }] }, ctx);
  const res = W.packPower(start, {}, 'safe', powerJudge(draw), ctx);
  assert.equal(res.summary.codes.filter((c) => c === 'power.high').length, 0);
  assert.equal(res.summary.gensOn, 2);
  // the smoke machine fits nowhere under 80 %: it is the one left out
  assert.ok(!res.state.lines.some((l) => l.devices.includes('L#0')));
  for (const d of ['A#0', 'B#0', 'C#0']) assert.equal(res.state.lines.filter((l) => l.devices.includes(d)).length, 1);
  // the strips follow the devices on each outlet
  const w = W.toWiring(res.state, {}, 'safe', ctx);
  for (const l of w.lines) assert.equal(((w.strips || []).find((x) => x.gen === l.gen && x.outlet === l.outlet) || { count: 0 }).count, W.stripsFor(l.devices.length, 4));
});

test('moving the power keeps every device on one outlet at most', () => {
  const W = L.makeWireLib();
  const ctx = { amps: [{ id: 'A#0', channels: 1 }], procs: ['P#0'], monitors: [], boxes: [], stripOutlets: 4,
    outlets: ['G#0', 'G#1'].flatMap((g) => [0, 1].map((o) => ({ gen: g, outlet: o }))),
    devices: [{ id: 'A#0' }, { id: 'P#0' }, { id: 'L#0', light: true }, { id: 'L#1', light: true }] };
  let st = W.toState({ channels: [{ amp: 'A#0', ch: 0, signal: { proc: 'P#0', voie: 'sub' }, boxes: [] }], lines: [{ gen: 'G#0', outlet: 0, devices: ['A#0', 'P#0', 'L#0'] }] }, ctx);
  const r = W.rng(11);
  let unpluggedLight = false, sawL1 = false;
  for (let i = 0; i < 4000; i++) {
    const n = W.mutate(st, ctx, r);
    if (!n) continue;
    st = n;
    const all = st.lines.flatMap((l) => l.devices);
    assert.equal(new Set(all).size, all.length);
    assert.ok(all.includes('A#0') && all.includes('P#0'), 'sound devices never come out');
    if (!all.includes('L#0')) unpluggedLight = true;
    if (all.includes('L#1')) sawL1 = true;
  }
  assert.ok(unpluggedLight && sawL1);
});

test('the best driver for a box: an off-plan one can win back its 3 dB', () => {
  const drivers = [
    { id: 1, model: 'Plan 15', kind: 'woofer', sizeIn: 15, sensitivityDb: 97, powerAesW: 500, impedanceOhm: 8 },
    { id: 2, model: 'Gros 15', kind: 'woofer', sizeIn: 15, sensitivityDb: 98, powerAesW: 1600, impedanceOhm: 8 },
    { id: 3, model: 'Prévu 15', kind: 'woofer', sizeIn: 15, sensitivityDb: 96, powerAesW: 600, impedanceOhm: 4 },
    { id: 4, model: 'Petit 12', kind: 'woofer', sizeIn: 12, sensitivityDb: 99, powerAesW: 2000, impedanceOhm: 8 },
    { id: 5, model: 'Usine 15', kind: 'woofer', sizeIn: 15, sensitivityDb: 100, powerAesW: 3000, impedanceOhm: 8, factoryOnly: true },
    { id: 6, model: 'Moteur', kind: 'compression', sizeIn: 1.4, sensitivityDb: 108, powerAesW: 80, impedanceOhm: 16 },
  ];
  const enc = { id: 9, model: 'Bass', lfSizeIn: 15, lfCount: 2, lfWiring: 'parallel', mfSizeIn: null, hfSizeIn: null, sensitivityDb: 103, lfRefDriverId: 1, compatibleDriverIds: [3] };
  const cat = { drivers, enclosures: [enc] };
  assert.equal(L.driverFits(enc, 'lf', drivers[1]), true);
  assert.equal(L.driverFits(enc, 'lf', drivers[3]), false, 'wrong size');
  assert.equal(L.driverFits(enc, 'lf', drivers[4]), false, 'factory-only elsewhere');
  assert.equal(L.driverFits(enc, 'lf', drivers[5]), false, 'not a woofer');

  const spec = L.findCabSpec({}, cat, 3);
  const rows = L.bestDrivers(cat, enc, spec, { lfDriverId: 1 });
  assert.deepEqual(rows.map((r) => r.driver.id), [2, 1, 3]);
  const [gros, plan, prevu] = rows;
  // 103 + (98 − 97) − 3 = 101 dB; 2 × 1600 W.
  assert.equal(gros.fit, 'other');
  assert.equal(gros.sensitivityDb, 101);
  assert.equal(gros.powerAesW, 3200);
  assert.equal(gros.impedanceOhm, 4);
  assert.ok(Math.abs(gros.gain - (101 + 10 * Math.log10(3200) - 103 - 30)) < 1e-9);
  assert.ok(gros.gain > 0);
  assert.equal(plan.current, true);
  assert.equal(prevu.fit, 'compatible');
  assert.equal(prevu.sensitivityDb, 102);
  assert.equal(prevu.impedanceOhm, 2);
});

test('the game\'s own box sheet is used when it is there', () => {
  const ref = { id: 1, kind: 'woofer', sizeIn: 15, sensitivityDb: 97, powerAesW: 500, impedanceOhm: 8 };
  const enc = { id: 9, lfSizeIn: 15, lfCount: 1, lfRefDriverId: 1, compatibleDriverIds: [], sensitivityDb: 100 };
  const game = (e, lf, lfRef, hf = null, mf = null) => ({ impedanceOhm: 8, powerAesW: 1, sensitivityDb: 42, fit: lf.id === e.lfRefDriverId ? 'reference' : 'other' });
  const other = (a, b) => ({ ok: true });
  const spec = L.findCabSpec({ other, game }, { drivers: [ref], enclosures: [enc] }, 3);
  assert.equal(spec(enc, ref, ref).sensitivityDb, 42);
});

test('eleven tools in four groups, and an old tab id still finds its group', () => {
  assert.deepEqual(L.GROUPS.map((g) => g.id), ['mur', 'teuf', 'spot', 'veille']);
  assert.deepEqual(L.GROUPS.flatMap((g) => g.tabs).sort(), ['achats', 'buvette', 'cablage', 'classement', 'devis', 'meteo', 'oasis', 'spots', 'stack', 'styles', 'veille', 'zones']);
  assert.equal(L.groupOf('achats'), 'mur');
  assert.equal(L.groupOf('meteo'), 'teuf');
  assert.equal(L.groupOf('oasis'), 'spot');
  assert.equal(L.groupOf('nimporte'), 'mur');
});

test('the toolbox button goes before the phone, wherever the game draws it', () => {
  const ctl = { id: 'ctl' }, btn = { parentElement: { id: 'par' } };
  assert.equal(L.dockTarget({ querySelector: (s) => (s === '.phone-ctl' ? ctl : null) }), ctl);
  assert.equal(L.dockTarget({ querySelector: (s) => (s === 'button.phone-btn' ? btn : null) }).id, 'par');
  assert.equal(L.dockTarget({ querySelector: () => null }), null);
});

test('a moved panel stays on screen when the window shrinks', () => {
  assert.equal(L.clampPanel(null, { w: 700, h: 900 }, { w: 1000, h: 800 }), null);
  assert.deepEqual(L.clampPanel({ x: 1500, y: 900 }, { w: 700, h: 900 }, { w: 1000, h: 800 }), { x: 880, y: 760 });
  assert.deepEqual(L.clampPanel({ x: -50, y: -10 }, { w: 700, h: 900 }, { w: 1000, h: 800 }), { x: 0, y: 0 });
});

test('the advice keeps the best value, and the biggest gain', () => {
  const o = (label, cents, gain, extra = {}) => Object.assign({ label, cents, gain, perK: gain / (cents / 100000), locked: false }, extra);
  const opts = [o('a', 100000, 1), o('b', 100000, 0.9), o('c', 100000, 0.8), o('big', 1000000, 3), o('lock', 1000, 5, { locked: true }), o('dear', 9e9, 9)];
  assert.deepEqual(L.pickAdvice(opts, 2000000, false).map((x) => x.label), ['big', 'a', 'b']);
  assert.deepEqual(L.pickAdvice(opts, 0, false), []);
  assert.equal(L.pickAdvice(opts, Infinity, true)[0].label, 'dear');
});

test('an off-plan driver is explained in plain words', () => {
  const cat = { drivers: [{ id: 103, model: '12-280/8-A', powerAesW: 280 }, { id: 201, model: 'WD12S351', powerAesW: 650 }],
    enclosures: [{ id: 86, model: 'Planar BR', lfRefDriverId: 103, compatibleDriverIds: [], lfCount: 1 }] };
  const t = L.adviceText({ kind: 'hp', key: 'driver:201:0:0:0', box: 'enclosure:86:201:0:0', from: 'enclosure:86:103:0:0', count: 6, gain: 2.62, db: 133.92, spare: 0, newIssues: [] }, { cat, baseDb: 131.3 });
  assert.equal(t.head, 'Change les HP de tes 6 Planar BR pour des WD12S351');
  assert.match(t.why, /^Ton mur passerait à 133,9 dB\./);
  assert.match(t.why, /pas prévu par le plan \(−3 dB\), mais il encaisse 650 W au lieu de 280 W/);
});

test('a click on the header without a move leaves the panel where it was', () => {
  // A plain click stored { x: NaN, y: NaN }, which JSON turns into nulls.
  assert.equal(L.clampPanel({ x: null, y: null }, { w: 700, h: 900 }, { w: 1000, h: 800 }), null);
  assert.equal(L.clampPanel({ x: NaN, y: 10 }, { w: 700, h: 900 }, { w: 1000, h: 800 }), null);
});

test('the wiring verdict never advises something quieter than the wall as it is', () => {
  // The prudent best beats the current wiring.
  assert.deepEqual(L.wiringVerdict(128, 130, 131), { kind: 'better', show: 'opt_safe', full: true });
  // Wired « à fond » by the game: louder than any prudent wiring.
  assert.deepEqual(L.wiringVerdict(131, 130, 130.5), { kind: 'louder', show: 'current', full: false });
  assert.deepEqual(L.wiringVerdict(131, 130, 132), { kind: 'louder', show: 'opt_full', full: true });
  // Nothing better.
  assert.deepEqual(L.wiringVerdict(130, 130.02, null), { kind: 'same', show: 'current', full: false });
});

test('every variant of every box, with its level for 1 000 g and for 100 kg', () => {
  const drivers = [
    { id: 1, model: 'Plan 15', kind: 'woofer', sizeIn: 15, sensitivityDb: 97, powerAesW: 500, impedanceOhm: 8, priceEur: 100, weightKg: 5 },
    { id: 2, model: 'Gros 15', kind: 'woofer', sizeIn: 15, sensitivityDb: 98, powerAesW: 1600, impedanceOhm: 8, priceEur: 300, weightKg: 10 },
    { id: 3, model: 'Usine 12', kind: 'woofer', sizeIn: 12, sensitivityDb: 99, powerAesW: 1000, impedanceOhm: 8, priceEur: 0, weightKg: 4, factoryOnly: true },
  ];
  const bass = { id: 9, model: 'Bass', family: 'sub', lfSizeIn: 15, lfCount: 2, lfWiring: 'parallel', sensitivityDb: 103, lfRefDriverId: 1, compatibleDriverIds: [], priceEur: 800, weightKg: 40 };
  const top = { id: 8, model: 'Top', family: 'top', lfSizeIn: 12, lfCount: 1, sensitivityDb: 100, lfRefDriverId: 3, factoryFitted: true, priceEur: 500, weightKg: 20 };
  const cat = { drivers, enclosures: [bass, top] };
  const rows = L.rankVariants(cat, L.findCabSpec({}, cat, 3));
  assert.equal(rows.length, 3);
  const origin = rows.find((r) => r.enc.id === 9 && r.origin);
  // The box's own price and weight plus its two drivers.
  assert.equal(origin.priceEur, 1000);
  assert.equal(origin.weightKg, 50);
  assert.ok(Math.abs(origin.maxSpl - (103 + 10 * Math.log10(1000))) < 1e-9);
  assert.ok(Math.abs(origin.perK - (origin.maxSpl + 10 * Math.log10(1000 / 1000))) < 1e-9);
  assert.ok(Math.abs(origin.perKg - (origin.maxSpl + 10 * Math.log10(100 / 50))) < 1e-9);
  const gros = rows.find((r) => r.driver.id === 2);
  assert.equal(gros.origin, false);
  assert.equal(gros.fit, 'other');
  assert.ok(Math.abs(gros.gain - (gros.maxSpl - origin.maxSpl)) < 1e-9);
  const fac = rows.find((r) => r.enc.id === 8);
  assert.equal(fac.origin, true, 'a factory box is its own origin');
  // A factory box's price and weight already hold its drivers (the game's sheet).
  assert.equal(fac.weightKg, 20);
  assert.equal(fac.priceEur, 500);
  // The level to buy it, from the game's rule, by the full gear key.
  const leveled = L.rankVariants(cat, L.findCabSpec({}, cat, 3), (key) => (key === 'enclosure:9:2:0:0' ? 12 : 3));
  assert.equal(leveled.find((r) => r.driver.id === 2).level, 12);
  assert.equal(leveled.find((r) => r.driver.id === 1).level, 3);
  assert.equal(rows[0].level, null, 'unknown without the rule');

  // Only the best and the origin of each box, by the sort in use.
  const byMax = L.pickVariants(rows, { sort: 'maxSpl', onlyBest: true });
  assert.deepEqual(byMax.map((r) => `${r.enc.id}:${r.driver.id}`), ['9:2', '9:1', '8:3']);
  const byPrice = L.pickVariants(rows, { sort: 'perK', onlyBest: true });
  assert.ok(byPrice.every((r, i, a) => i === 0 || a[i - 1].perK >= r.perK), 'sorted by the chosen measure');
  // The origin shows once even when it is the best.
  assert.equal(L.pickVariants(rows, { sort: 'perK', onlyBest: true }).filter((r) => r.enc.id === 8).length, 1);
  assert.equal(L.pickVariants(rows, { sort: 'maxSpl', onlyBest: false }).length, 3);
  assert.deepEqual(L.pickVariants(rows, { sort: 'maxSpl', family: 'top' }).map((r) => r.enc.id), [8]);
  // No price: no level for 1 000 g, sorted last.
  const free = { ...origin, priceEur: null, perK: null };
  assert.equal(L.pickVariants([free, gros], { sort: 'perK' })[1], free);
});

test('the party history is kept past the three the game shows', () => {
  const item = (id, vis, don, extra = {}) => ({ id, liveStartAt: `2026-12-${10 + id}T20:00:00Z`, durationMin: 120, placeName: 'x', result: { visitors: vis, donationsCents: don, costsCents: 100, wearCents: 50, finesCents: 0, netCents: don - 150, moodAvg: 60, ...extra } });
  let h = L.mergeHistory([], [item(1, 100, 25000), item(2, 200, 60000)]);
  assert.equal(h.length, 2);
  h = L.mergeHistory(h, [item(2, 200, 60000), item(3, 300, 81000), { id: 4, result: null }]);
  assert.deepEqual(h.map((x) => x.id), [3, 2, 1], 'newest first, no duplicate, unfinished left out');
  assert.deepEqual(Object.keys(h[0]).sort(), ['at', 'costsCents', 'donationsCents', 'durationMin', 'finesCents', 'id', 'moodAvg', 'netCents', 'visitors', 'wearCents']);
  assert.equal(L.mergeHistory(Array.from({ length: 250 }, (_, i) => ({ id: i, at: i })), []).length, 200);
});

test('a forecast of what a party brings in, from the quote and the history', () => {
  const hist = [{ visitors: 100, donationsCents: 25000 }, { visitors: 300, donationsCents: 90000 }, { visitors: 0, donationsCents: 0 }];
  const per = L.donationPerHead(hist, 200);
  assert.equal(per.n, 2, 'a party with nobody does not count');
  assert.equal(per.avg, 115000 / 400);
  assert.equal(per.lo, 250);
  assert.equal(per.hi, 300);
  // Never under the minimum fee a head leaves.
  assert.equal(L.donationPerHead([{ visitors: 100, donationsCents: 10000 }], 200).lo, 200);
  assert.equal(L.donationPerHead([], 200), null);
  const f = L.forecastGain({ min: 100, max: 200 }, 5000, per);
  assert.equal(f.lo, 100 * 250 - 5000);
  assert.equal(f.hi, 200 * 300 - 5000);
  assert.equal(f.mid, Math.round(150 * per.avg - 5000));
});

test('an editor draft blocks a save only when it is live and still about the saved wall', () => {
  const saved = { pieces: [{ key: 'a', unit: 1 }], items: [], wiring: { x: 1 } };
  const edited = { pieces: [{ key: 'a', unit: 1 }, { key: 'b', unit: 1 }], items: [], wiring: { x: 1 } };
  const T = L.planText;
  const draft = (plan, savedText) => ({ plan, current: { id: 7, name: 'new wall' }, saved: savedText });
  // In « Ton terrain », edits not saved yet: refuse.
  assert.equal(L.draftBlocks(draft(edited, T(saved)), 7, saved, '/terrain'), true);
  // Saved: nothing to protect.
  assert.equal(L.draftBlocks(draft(saved, T(saved)), 7, saved, '/terrain'), false);
  // On a party's setup the editor never writes the draft: what is there is old.
  assert.equal(L.draftBlocks(draft(edited, T(saved)), 7, saved, '/teuf/abc/montage'), false);
  assert.equal(L.draftBlocks(draft(edited, T(saved)), 7, saved, '/jeu'), false);
  // The wall changed on the server since the draft: the game itself replaces it.
  assert.equal(L.draftBlocks(draft(edited, T(saved)), 7, edited, '/terrain'), false);
  // Another wall, or no draft.
  assert.equal(L.draftBlocks(draft(edited, T(saved)), 8, saved, '/terrain'), false);
  assert.equal(L.draftBlocks(null, 7, saved, '/terrain'), false);
});

test('two plans are the same wall whatever the order of their keys', () => {
  const a = { v: 1, pieces: [{ key: 'k', unit: 1, x: 0 }], items: [], wiring: { amps: [1], drive: 'safe' } };
  const b = { wiring: { drive: 'safe', amps: [1] }, items: [], pieces: [{ x: 0, unit: 1, key: 'k' }], v: 1 };
  assert.equal(L.samePlan(a, b), true);
  assert.equal(L.samePlan(a, { ...b, wiring: { drive: 'full', amps: [1] } }), false);
  assert.equal(L.samePlan(a, { ...b, pieces: [{ x: 10, unit: 1, key: 'k' }] }), false);
  assert.equal(L.samePlan({ pieces: [], items: [] }, { pieces: [], items: [], wiring: null }), true);
});

test('the game modules load as modules when the page refuses code built from text', async () => {
  const urls = { garage: 'g', fieldWall: 'w', fieldWiring: 'f', gearLevel: 'l', graphics: 'gr' };
  const fromText = (u) => ({ src: 'text', u });
  const fromImport = (u) => ({ src: 'import', u });
  const csp = () => { throw new EvalError('Refused to evaluate a string as JavaScript because unsafe-eval is not allowed'); };
  let m = await L.loadGameModulesWith(urls, async (u) => fromText(u), async (u) => fromImport(u));
  assert.equal(m.G.src, 'text');
  m = await L.loadGameModulesWith(urls, async () => csp(), async (u) => fromImport(u));
  assert.deepEqual([m.G.src, m.FWall.u, m.FW.u, m.GL.u], ['import', 'w', 'f', 'l']);
  // The level module stays optional.
  m = await L.loadGameModulesWith({ ...urls, gearLevel: undefined }, async () => csp(), async (u) => fromImport(u));
  assert.equal(m.GL, null);
  assert.equal(m.GR.u, 'gr', 'the truck load module comes along');
  m = await L.loadGameModulesWith({ ...urls, graphics: undefined }, async (u) => fromText(u), async (u) => fromImport(u));
  assert.equal(m.GR, null, 'and stays optional');
  // Any other failure is not hidden.
  await assert.rejects(L.loadGameModulesWith(urls, async () => { throw new Error('garage.js : 404'); }, async (u) => fromImport(u)), /404/);
});

test('the amp purchases that fix amps running short, best first', () => {
  const weak = (amp, pct) => ({ code: 'amp.weak', values: { pct }, amp });
  const base = { db: 130, issues: [weak('amplifier:8:0:0:0#0', 94), weak('amplifier:8:0:0:0#0', 94), weak('amplifier:5:0:0:0#0', 73)] };
  const o = (label, key, cents, gain, issues, extra = {}) => ({ label, key, cents, gain, perK: gain / (cents / 100000), issues, locked: false, ...extra });
  const opts = [
    o('1 ampli A de plus', 'amplifier:1', 50000, 1.0, [weak('amplifier:8:0:0:0#0', 94)]),
    o('1 ampli B de plus', 'amplifier:2', 90000, 1.2, []),
    o('ZX7 → C', 'amplifier:3', 30000, 0.6, []),
    o('1 ampli D de plus', 'amplifier:4', 10000, 2.0, [], { locked: true }),
    o('1 caisson de plus', 'enclosure:9:1:0:0', 10000, 3.0, []),
  ];
  const s = L.ampFixes(opts, base);
  assert.deepEqual(s.map((x) => x.label), ['ZX7 → C', '1 ampli B de plus', '1 ampli A de plus'], 'none left first, then dB per galette; never a box, never above the level');
  assert.deepEqual(s.map((x) => x.weakLeft), [0, 0, 1]);
  assert.deepEqual(L.ampFixes(opts, { db: 130, issues: [] }), [], 'nothing to fix, nothing to say');
  assert.deepEqual(L.ampFixes([o('1 ampli A de plus', 'amplifier:1', 50000, 1, base.issues)], base), [], 'a purchase that fixes none is not a fix');
});

test('one fix per amplifier model', () => {
  const weak = { code: 'amp.weak', values: { pct: 73 }, amp: 'a' };
  const o = (label, key, cents) => ({ label, key, cents, gain: 1, perK: 1 / (cents / 100000), issues: [], locked: false });
  const s = L.ampFixes([o('1 K2+ de plus', 'amplifier:7', 100), o('ZM → K2+', 'amplifier:7', 100), o('1 ZX7 de plus', 'amplifier:8', 200)], { issues: [weak] });
  assert.deepEqual(s.map((x) => x.label), ['1 K2+ de plus', '1 ZX7 de plus']);
});

// ---------------------------------------------------------------- Meilleur stack

const VEH = {
  van: { id: 1, model: 'Van', category: 'van', licence: 'B', gvwKg: 3000, weightKg: 1800, lengthMm: 5000, widthMm: 2000, heightMm: 2500, cargoM3: 10, bays: [{ lengthMm: 3000, widthMm: 1700, heightMm: 1800 }], fuelL100: 9, rentPerDayEur: 100, priceEur: 8000, units: 1 },
  rigid: { id: 7, model: 'Porteur', category: 'rigid', licence: 'C1', gvwKg: 7500, weightKg: 3800, lengthMm: 7000, widthMm: 2400, heightMm: 3300, cargoM3: 30, bays: [{ lengthMm: 5000, widthMm: 2300, heightMm: 2200 }], fuelL100: 14, rentPerDayEur: 170, priceEur: 10000, units: 1 },
  semi: { id: 15, model: 'Semi', category: 'artic', licence: 'CE', gvwKg: 40000, weightKg: 15000, lengthMm: 16000, widthMm: 2550, heightMm: 4000, cargoM3: 90, bays: [{ lengthMm: 13000, widthMm: 2450, heightMm: 2700 }], fuelL100: 30, rentPerDayEur: 650, priceEur: 39000, units: 1 },
  small: { id: 25, model: 'Remorque bagagère', category: 'trailer', licence: 'B', gvwKg: 750, weightKg: 230, lengthMm: 2500, widthMm: 1500, heightMm: 1200, cargoM3: 2, bays: [{ lengthMm: 2000, widthMm: 1300, heightMm: 1000 }], fuelL100: null, rentPerDayEur: 25, priceEur: 1400, units: 1 },
  plate: { id: 26, model: 'Remorque plateau', category: 'trailer', licence: 'BE', gvwKg: 3500, weightKg: 850, lengthMm: 5000, widthMm: 2200, heightMm: 2200, cargoM3: null, bays: [{ lengthMm: 4500, widthMm: 2100, heightMm: 2000 }], fuelL100: null, rentPerDayEur: 55, priceEur: 3300, units: 1 },
  sold: { id: 99, model: 'Plus vendu', category: 'van', licence: 'B', gvwKg: 3000, weightKg: 1800, bays: [{ lengthMm: 1, widthMm: 1, heightMm: 1 }], rentPerDayEur: null, priceEur: null, units: 1 },
};

test('which licence drives what, as the game says', () => {
  assert.ok(L.canDrive([], 'B'), 'B is held by everyone');
  assert.ok(!L.canDrive([], 'BE'));
  assert.ok(L.canDrive(['CE'], 'C1E') && L.canDrive(['CE'], 'B') && L.canDrive(['C'], 'C1'));
  assert.ok(!L.canDrive(['C'], 'CE') && !L.canDrive(['C1'], 'BE') && !L.canDrive(['C1E'], 'C'));
});

test('a vehicle and its trailer, with the game rules', () => {
  assert.equal(L.towLicence(VEH.van, VEH.small), 'B', 'a light trailer keeps the licence');
  assert.equal(L.towLicence(VEH.van, VEH.plate), 'BE', 'over 3.5 t together: BE');
  assert.equal(L.towLicence(VEH.rigid, VEH.plate), 'C1E');
  assert.ok(L.canTow(VEH.van, VEH.small) && L.canTow(VEH.rigid, VEH.plate));
  assert.ok(!L.canTow(VEH.semi, VEH.small), 'an articulated truck takes no trailer');
  assert.ok(!L.canTow(VEH.van, { ...VEH.plate, gvwKg: 4000 }), 'no trailer heavier than the vehicle');
  const c = L.coupleVehicles(VEH.van, VEH.plate);
  assert.equal(c.licence, 'BE');
  assert.equal(c.gvwKg, 6500);
  assert.equal(c.weightKg, 2650);
  assert.equal(c.bays.length, 2);
  assert.equal(c.cargoM3, 10);
});

test('the vehicles a player can take: his own, rentals he can drive, with trailers', () => {
  const opts = L.vehicleOptions({ vehicles: Object.values(VEH), rows: [{ vehicleId: 1 }, { vehicleId: 7, lentTo: 'x' }, { vehicleId: 25 }], held: [] });
  const names = opts.map((o) => o.label);
  assert.ok(names.includes('Van'), 'his van');
  assert.ok(!opts.some((o) => o.label === 'Porteur' && o.owned), 'a lent truck is not his today');
  assert.ok(!names.includes('Porteur'), 'C1 not held: no rental either');
  assert.ok(!names.some((n) => /Semi|Plus vendu/.test(n)), 'nothing he cannot drive or rent');
  const tow = opts.find((o) => o.label === 'Van + Remorque bagagère');
  assert.ok(tow, 'his van with his own trailer');
  assert.equal(tow.rentEur, 0, 'both are his');
  assert.ok(!names.includes('Van + Remorque plateau'), 'BE not held');
  assert.equal(opts.find((o) => o.label === 'Van').rentEur, 0);
  const hired = L.vehicleOptions({ vehicles: Object.values(VEH), rows: [{ vehicleId: 1, mode: 'rented', dueAt: '2026-12-18T18:57:20Z' }], held: [] });
  const h = hired.find((o) => o.label === 'Van');
  assert.ok(h.owned && h.rented && h.rentEur === 0, 'a hire already paid is his for now, marked as hired');
  assert.equal(hired.filter((o) => o.label === 'Van').length, 1, 'not offered twice');
  const withC = L.vehicleOptions({ vehicles: Object.values(VEH), rows: [], held: ['CE'] });
  const r = withC.find((o) => o.label === 'Porteur + Remorque plateau');
  assert.ok(r && r.rentEur === 225 && r.licence === 'C1E', 'both rented, prices added');
  assert.ok(withC.some((o) => o.label === 'Semi'));
  assert.ok(!withC.some((o) => o.category === 'trailer'), 'a trailer alone goes nowhere');
});

test('a stack laid out in rows, low boxes at the bottom', () => {
  const enc = { 1: { id: 1, family: 'top', widthMm: 400 }, 2: { id: 2, family: 'sub', widthMm: 700 } };
  const p = L.stackLayout({ 'enclosure:1:5:0:6': 2, 'enclosure:2:3:0:0': 3, 'amplifier:4:0:0:0': 2, 'processor:5:0:0:0': 1, 'generator:6:0:0:0': 1 }, (id) => enc[id]);
  assert.deepEqual(p.pieces.map((x) => x.key), ['enclosure:2:3:0:0', 'enclosure:2:3:0:0', 'enclosure:2:3:0:0', 'enclosure:1:5:0:6', 'enclosure:1:5:0:6']);
  const subs = p.pieces.filter((x) => x.key.startsWith('enclosure:2'));
  assert.deepEqual(subs.map((x) => x.x - subs[0].x), [0, 700, 1400], 'side by side, touching');
  const tops = p.pieces.filter((x) => x.key.startsWith('enclosure:1'));
  assert.equal(subs[0].x + 1050, tops[0].x + 400, 'rows share their centre');
  assert.deepEqual(p.pieces.map((x) => x.unit), [0, 1, 2, 0, 1]);
  assert.equal(p.items.filter((x) => x.key.startsWith('amplifier')).length, 2);
  assert.deepEqual(p.items.filter((x) => x.key.startsWith('amplifier')).map((x) => x.y), [0, 240]);
  assert.ok(p.items.some((x) => x.key.startsWith('generator') && x.z < -20000), 'the generator away from the wall');
  const wide = L.stackLayout({ 'enclosure:2:3:0:0': 14 }, (id) => enc[id]);
  const xs = wide.pieces.map((x) => x.x);
  assert.equal(new Set(xs).size, 11, 'a row over 8 m goes on two: 11 positions, 3 boxes on top');
});

test('the game entry names the optional truck load module', () => {
  const u = L.gameModuleUrls('x assets/garage-a1.js assets/fieldWall-b2.js assets/fieldWiring-c3.js assets/graphics-DVt6.js', 'https://posetonson.com');
  assert.equal(u.graphics, 'https://posetonson.com/assets/graphics-DVt6.js');
  assert.equal(L.gameModuleUrls('assets/garage-a1.js assets/fieldWall-b2.js assets/fieldWiring-c3.js', 'https://p').graphics, undefined);
});

test('the best stack for each vehicle, from all the gear down', async () => {
  // A toy wall: each box adds 1 dB if it has an amp (one amp per 2 boxes),
  // a generator is needed, the processor adds 2 dB. Weight decides the fit.
  const W = { 'enclosure:1:0:0:0': 100, 'amplifier:2:0:0:0': 10, 'processor:3:0:0:0': 5, 'generator:4:0:0:0': 300 };
  const inv = { 'enclosure:1:0:0:0': 6, 'amplifier:2:0:0:0': 2, 'processor:3:0:0:0': 1, 'generator:4:0:0:0': 1 };
  const n = (c, k) => c[k] || 0;
  const measure = (c) => {
    if (!n(c, 'generator:4:0:0:0')) return null;
    const boxes = Math.min(n(c, 'enclosure:1:0:0:0'), 2 * n(c, 'amplifier:2:0:0:0'));
    return { db: 100 + boxes + 2 * n(c, 'processor:3:0:0:0') - 0.1 * n(c, 'amplifier:2:0:0:0'), wiring: { boxes } };
  };
  const weight = (c) => Object.entries(c).reduce((s, [k, q]) => s + W[k] * q, 0);
  const fits = (v, c) => { const w = weight(c); return { ok: w <= v.max, weightKg: w, payloadKg: v.max, volumeM3: 0, usableM3: 1, tooBig: [] }; };
  const share = (v, k) => W[k] / v.max;
  const vehicles = [{ id: 'big', max: 5000 }, { id: 'mid', max: 640 }, { id: 'tiny', max: 200 }];
  const r = await L.bestStack({ inv, vehicles, measure, fits, share, breathe: async () => {} });
  const big = r.find((x) => x.vehicle.id === 'big').best;
  assert.equal(big.db, 106 - 0.2, 'all of it: 4 boxes on 2 amps, processor');
  assert.equal(n(big.cnt, 'enclosure:1:0:0:0'), 4, 'boxes no amp can drive are left out');
  const mid = r.find((x) => x.vehicle.id === 'mid').best;
  assert.ok(weight(mid.cnt) <= 640);
  assert.equal(mid.db, 105 - 0.2, 'a box less: 3 boxes, 2 amps, the processor (625 kg)');
  assert.deepEqual(mid.wiring, { boxes: 3 }, 'the wiring of the best is kept');
  assert.equal(r.find((x) => x.vehicle.id === 'tiny').best, null, 'the generator alone does not fit');
  assert.equal(n(big.cnt, 'generator:4:0:0:0'), 1);
});

test('the best stacks ranked once tuned, like Branchement does', async () => {
  // A: louder with the plain wiring; B (A with the processor) louder once tuned.
  const A = { 'enclosure:1:0:0:0': 4, 'generator:4:0:0:0': 1 };
  const P = 'processor:3:0:0:0';
  const inv = { 'enclosure:1:0:0:0': 6, 'generator:4:0:0:0': 1, [P]: 1 };
  const auto = (c) => 100 + (c['enclosure:1:0:0:0'] || 0) - (c[P] ? 0.2 : 0);
  const measure = (c) => ({ db: auto(c), wiring: 'auto' });
  const tuned = [];
  const tune = async (c) => { tuned.push(c); return { db: auto(c) + (c[P] ? 1.3 : 0.5), wiring: 'tuned' }; };
  const fits = (v, c) => ({ ok: (c['enclosure:1:0:0:0'] || 0) <= v.max });
  const out = [{ vehicle: { max: 4 }, best: { cnt: A, db: 104, wiring: 'auto' } }, { vehicle: { max: 0 }, best: null }];
  const wallOfMine = { 'enclosure:1:0:0:0': 9, 'generator:4:0:0:0': 1, [P]: 1 };
  await L.polishStacks({ out, extras: [wallOfMine], inv, measure, fits, tune, limit: 6 });
  const b = out[0].best;
  assert.equal(b.tuned, true);
  assert.equal(b.cnt[P], 1, 'the processor variant wins once tuned');
  assert.equal(b.db, 103.8 + 1.3);
  assert.equal(b.auto, 103.8);
  assert.equal(b.wiring, 'tuned');
  assert.ok(tuned.every((c) => c['enclosure:1:0:0:0'] <= 6), 'a wall of mine is cut down to what the garage holds');
  assert.equal(out[1].best, null, 'nothing fits: still nothing');
  const keys = tuned.map((c) => JSON.stringify(c));
  assert.equal(new Set(keys).size, keys.length, 'each stack tuned once');
  // limit 1: the loudest plain one, and still each vehicle's own best.
  tuned.length = 0;
  const out2 = [{ vehicle: { max: 4 }, best: { cnt: A, db: 104, wiring: 'auto' } }];
  await L.polishStacks({ out: out2, extras: [], inv, measure, fits, tune, limit: 1 });
  assert.ok(tuned.some((c) => JSON.stringify(c) === JSON.stringify(A)), 'the vehicle best is tuned even past the limit');
  assert.equal(out2[0].best.tuned, true);
});

test('purchases are ranked by what they gain once the wall is tuned', async () => {
  // Plain wiring says: amp +0.2, hp +1.5, box +1.0, far +0.3 (not tuned: past the limit).
  const o = (label, gain, cents, extra) => Object.assign({ label, plan: label, gain, db: 100 + gain, cents, perK: gain / (cents / 100000), locked: false }, extra);
  const options = [o('amp', 0.2, 100), o('hp', 1.5, 2000), o('box', 1.0, 1000), o('far', 0.3, 50000), o('lock', 3, 100, { locked: true })];
  const real = { wall: 101.2, amp: 101.2, hp: 102.0, box: 102.5, lock: 104 };
  const asked = [];
  const tune = async (p) => { asked.push(p); return real[p] == null ? null : real[p]; };
  const r = await L.tuneOptions({ plan: 'wall', options, tune, limit: 2, picks: (opts) => opts.filter((x) => x.label === 'far') });
  assert.equal(r.base, 101.2);
  assert.deepEqual(r.options.map((x) => x.label).sort(), ['box', 'far', 'hp', 'lock']);
  assert.equal(r.dropped, 1, 'the amp adds nothing once tuned');
  const by = Object.fromEntries(r.options.map((x) => [x.label, x]));
  assert.ok(Math.abs(by.hp.gain - 0.8) < 1e-9 && by.hp.tuned && Math.abs(by.hp.autoGain - 1.5) < 1e-9);
  assert.ok(Math.abs(by.box.gain - 1.3) < 1e-9 && by.box.db === 102.5);
  assert.ok(Math.abs(by.box.perK - 1.3 / (1000 / 100000)) < 1e-9);
  assert.equal(by.lock.tuned, undefined, 'a locked purchase is not tuned unless picked');
  assert.equal(by.far.tuned, undefined, 'a pick that cannot be tuned keeps its estimate');
  assert.ok(asked.includes('far'), 'the advice picks are tuned too');
  assert.ok(Math.abs(by.far.db - (101.2 + 0.3)) < 1e-9, 'an estimate is set against the tuned wall');
  assert.equal(new Set(asked).size, asked.length, 'each plan tuned once');
  // Picks keep coming (each dropped amp lets the next in): extra caps them.
  const many = Array.from({ length: 20 }, (_, i) => o('a' + i, 0.2, 100));
  let calls = 0;
  const flat = async () => { calls++; return 101; };
  const r3 = await L.tuneOptions({ plan: 'w', options: many, tune: flat, limit: 1, extra: 3, picks: (opts) => opts.filter((x) => x.tuned == null).slice(0, 1) });
  assert.equal(calls, 1 + 1 + 3, 'the wall, the one best, and 3 extra');
  assert.equal(r3.dropped, 4);
  // A wall the tuner cannot handle: the estimates stand.
  const r2 = await L.tuneOptions({ plan: 'nope', options: [o('x', 1, 100)], tune, limit: 2 });
  assert.equal(r2.base, null);
  assert.equal(r2.options[0].gain, 1);
});

test('a purchase needs the level of what it turns the box into', () => {
  const need = (k) => ({ 'driver:23:0:0:0': 1, 'enclosure:86:23:0:0': 6, 'enclosure:86:103:0:0': 4 })[k] ?? null;
  assert.equal(L.purchaseLevel({ key: 'driver:23:0:0:0', box: 'enclosure:86:23:0:0' }, need), 6, 'the box re-equipped, not the driver');
  assert.equal(L.purchaseLevel({ key: 'enclosure:86:103:0:0' }, need), 4);
  assert.equal(L.purchaseLevel({ key: 'amplifier:9:0:0:0' }, need), null);
  assert.equal(L.purchaseLevel({ key: 'driver:23:0:0:0', box: 'enclosure:86:23:0:0' }, null), null);
});

test('drivers that reach the game cap tie: the cheaper one first', () => {
  const enc = { id: 1, lfCount: 2, lfRefDriverId: 10, compatibleDriverIds: [], lfSizeIn: 12, sensitivityDb: 100 };
  const d = (id, priceEur) => ({ id, model: 'D' + id, sizeIn: 12, kind: 'woofer', sensitivityDb: 95, powerAesW: 500, impedanceOhm: 8, priceEur });
  const cat = { drivers: [d(10, 50), d(11, 300), d(12, 120)] };
  const spec = (e, dv) => ({ fit: dv.id === 10 ? 'reference' : 'other', sensitivityDb: dv.id === 10 ? 100 : 102, powerAesW: 1000, impedanceOhm: 4, cappedDb: dv.id === 10 ? 0 : 1.2 });
  const rows = L.bestDrivers(cat, enc, spec, { lfDriverId: 10 });
  assert.deepEqual(rows.map((r) => r.driver.id), [12, 11, 10]);
  assert.equal(rows[0].cappedDb, 1.2);
});
