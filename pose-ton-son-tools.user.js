// ==UserScript==
// @name         Pose ton son : boîte à outils
// @namespace    posetonson-tools
// @version      0.17.3
// @description  Devis comparés, branchement optimisé, styles, buvette, veille des réglages, tableau des spots, chasseur d'oasis et zones vides, zones d'abonnés et météo. Lit et calcule ; n'enregistre un câblage que si tu le confirmes.
// Every page of the game, so a reload anywhere in it brings the toolbox back
// (the site's other pages, sign-in, images and admin, are left alone).
// @match        https://posetonson.com/jeu*
// @match        https://posetonson.com/teuf/*
// @match        https://posetonson.com/en-teuf/*
// @match        https://posetonson.com/garage*
// @match        https://posetonson.com/terrain*
// @match        https://posetonson.com/terrain-sound/*
// @match        https://posetonson.com/chez-toi*
// @match        https://posetonson.com/depot*
// @match        https://posetonson.com/magasin*
// @match        https://posetonson.com/camions*
// @match        https://posetonson.com/auto-ecole*
// @match        https://posetonson.com/undergroundtekno*
// @match        https://posetonson.com/lebonsound*
// @match        https://posetonson.com/decharge*
// @match        https://posetonson.com/catalogue*
// @match        https://posetonson.com/classement*
// @match        https://posetonson.com/tel/*
// @match        https://posetonson.com/compte*
// @run-at       document-idle
// @sandbox      JavaScript
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @connect      overpass-api.de
// @connect      overpass.private.coffee
// @connect      overpass.kumi.systems
// @connect      maps.mail.ru
// @connect      127.0.0.1
// @connect      localhost
// The group's grid server, whatever its address: Tampermonkey asks once.
// @connect      *
// @homepageURL  https://github.com/Couvbat/posetonson-tools
// @updateURL    https://raw.githubusercontent.com/Couvbat/posetonson-tools/main/pose-ton-son-tools.user.js
// @downloadURL  https://raw.githubusercontent.com/Couvbat/posetonson-tools/main/pose-ton-son-tools.user.js
// ==/UserScript==

/*
 * Rule of the whole script: it only ever calls read-only routes of the game
 * (config, spots, prep, quote, weather, spots/check, phone). It never starts an
 * analysis, a party, a purchase or a reply. Anything that acts stays a click by
 * the player in the game itself.
 *
 * Every game request goes through one queue spaced by GAP_MS, so a click on
 * "compare" is a dozen polite requests, not a burst.
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------- pure logic
  // Kept free of DOM and GM_* so `node --test` can load this file directly.

  const M_PER_DEG_LAT = 110574;
  const mPerDegLng = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);

  function distM(a, b) {
    const lat = (a.lat + b.lat) / 2;
    const dx = (b.lng - a.lng) * mPerDegLng(lat);
    const dy = (b.lat - a.lat) * M_PER_DEG_LAT;
    return Math.hypot(dx, dy);
  }

  // Distance from p to segment ab, in a local plane centred on p.
  function segDistM(p, a, b) {
    const kx = mPerDegLng(p.lat);
    const ax = (a.lng - p.lng) * kx, ay = (a.lat - p.lat) * M_PER_DEG_LAT;
    const bx = (b.lng - p.lng) * kx, by = (b.lat - p.lat) * M_PER_DEG_LAT;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(ax + t * dx, ay + t * dy);
  }

  // Live values from /api/config, read 15 Dec 2026. The public of a party is
  // multiplied by how close the village is: max(0.15, 1 - km/30).
  const villeFactor = (km) => Math.max(0.15, 1 - km / 30);

  // spot.exposedM 600 / spot.riskyM 1000 in the config.
  function verdictOf(nearestBuildingM, cfg) {
    const near = (cfg && cfg.nearM) || 600, around = (cfg && cfg.aroundM) || 1000;
    if (nearestBuildingM < near) return 'exposed';
    if (nearestBuildingM < around) return 'risky';
    return 'isolated';
  }

  // Subscriber zones: half a degree of latitude by half a degree of longitude,
  // a spot sees the 3x3 block around its own cell. Measured on 15 Dec 2026: a
  // spot at 3.46° E still drew the subscribers of cells 4-5, one at 3.54° E
  // drew none.
  const subCell = (lat, lng) => ({ y: Math.floor(lat * 2), x: Math.floor(lng * 2) });
  const cellKey = (c) => c.y + ':' + c.x;
  function subWindow(lat, lng) {
    const c = subCell(lat, lng);
    return { s: (c.y - 1) / 2, n: (c.y + 2) / 2, w: (c.x - 1) / 2, e: (c.x + 2) / 2 };
  }

  // Weather zones, as the game's own bundle builds them: bands of 2° of
  // latitude, sectors of 15° of longitude centred on multiples of 15.
  function wxZone(lat, lng) {
    const band = Math.floor((lat + 90) / 2);
    const sector = ((Math.round(lng / 15) % 24) + 24) % 24;
    return { id: band + '_' + sector, band, sector, lat: band * 2 - 90 + 1, lng: sector * 15 };
  }

  function flatten(obj, prefix, out) {
    out = out || {};
    for (const [k, v] of Object.entries(obj || {})) {
      const key = prefix ? prefix + '.' + k : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
      else out[key] = JSON.stringify(v);
    }
    return out;
  }

  function diffConfig(before, after) {
    const changes = [];
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const k of [...keys].sort()) {
      if (before[k] !== after[k]) changes.push({ k, was: before[k], now: after[k] });
    }
    return changes;
  }

  // Spatial hash over lat/lng points, cells of `cellM` metres. Keys are
  // numbers, not strings: the scan looks up hundreds of thousands of cells.
  function makeIndex(cellM, refLat) {
    const ky = cellM / M_PER_DEG_LAT, kx = cellM / mPerDegLng(refLat);
    const cells = new Map();
    const key = (i, j) => (i + 1e6) * 4e6 + (j + 2e6);
    return {
      ky, kx,
      add(lat, lng, item) {
        const k = key(Math.floor(lat / ky), Math.floor(lng / kx));
        let a = cells.get(k);
        if (!a) cells.set(k, (a = []));
        a.push(item);
      },
      near(lat, lng, radiusM) {
        const r = Math.ceil(radiusM / cellM);
        const i0 = Math.floor(lat / ky), j0 = Math.floor(lng / kx);
        const out = [];
        for (let i = i0 - r; i <= i0 + r; i++)
          for (let j = j0 - r; j <= j0 + r; j++) {
            const a = cells.get(key(i, j));
            if (a) for (const it of a) out.push(it);
          }
        return out;
      },
      /*
       * Distance to the nearest point, or Infinity past `maxM`. Reads the
       * cells ring by ring outwards and stops as soon as no further ring can
       * hold anything closer: every point in ring r+1 is at least r cells
       * away. Reading the whole radius instead cost a town's thousands of
       * buildings for every cell of the grid, and froze the browser.
       */
      nearestM(p, maxM) {
        const r = this.nearest(p, maxM);
        return r ? r.d : Infinity;
      },
      // The nearest point and its distance, or null past `maxM`.
      nearest(p, maxM) {
        const i0 = Math.floor(p.lat / ky), j0 = Math.floor(p.lng / kx);
        const rMax = Math.ceil(maxM / cellM) + 1;
        let best = Infinity, item = null;
        for (let r = 0; r <= rMax; r++) {
          for (let i = i0 - r; i <= i0 + r; i++) {
            const edge = i === i0 - r || i === i0 + r;
            for (let j = j0 - r; j <= j0 + r; j += edge ? 1 : 2 * r) {
              const a = cells.get(key(i, j));
              if (a) for (const it of a) { const d = distM(p, it); if (d < best) { best = d; item = it; } }
              if (r === 0) break;
            }
          }
          if (best <= r * cellM) break;
        }
        return best <= maxM ? { d: best, item } : null;
      },
    };
  }

  /*
   * The spot grid. The world is cut in tiles of a quarter of a degree, each
   * of 200 x 200 cells (0.00125°: 139 m north-south, about 95 m east-west in
   * France). A tile carries, for every cell, what the spot sheet of the game
   * looks at: the nearest building, the best access within 400 m, water, and
   * the nearest village. Nothing in it depends on the player: the wall's
   * level, the home and the ranking are applied when it is read, so a tile
   * computed once serves every wall and every player.
   *
   * The tests check that a tile reads back the same after encoding, which is
   * how it is kept in the browser and in the project folder.
   */
  const GRID = { TILE_DEG: 0.25, N: 200, SEARCH_M: 2540, VIL_MAX_KM: 51, VERSION: 1 };
  GRID.CELL_DEG = GRID.TILE_DEG / GRID.N;
  const tileOf = (lat, lng) => ({ ty: Math.floor(lat / GRID.TILE_DEG), tx: Math.floor(lng / GRID.TILE_DEG) });
  const tileKey = (ty, tx) => ty + '_' + tx;
  const tileBox = (ty, tx) => ({ s: ty * GRID.TILE_DEG, n: (ty + 1) * GRID.TILE_DEG, w: tx * GRID.TILE_DEG, e: (tx + 1) * GRID.TILE_DEG });
  // Every tile touching the box, west to east then south to north.
  function tilesIn(b) {
    const out = [];
    const a = tileOf(b.s, b.w), z = tileOf(b.n - 1e-9, b.e - 1e-9);
    for (let ty = a.ty; ty <= z.ty; ty++) for (let tx = a.tx; tx <= z.tx; tx++) out.push({ ty, tx });
    return out;
  }
  // How far past its edges a tile needs each layer: the farthest the cells
  // look for it, in degrees at the tile's worst latitude.
  function tilePad(ty) {
    const box = tileBox(ty, 0);
    const kx = mPerDegLng(Math.min(85, Math.max(Math.abs(box.s), Math.abs(box.n))));
    const deg = (m) => ({ lat: m / M_PER_DEG_LAT, lng: m / kx });
    return { building: deg(GRID.SEARCH_M + 50), road: deg(450), place: deg(GRID.VIL_MAX_KM * 1000 + 500) };
  }
  const padded = (b, p) => ({ s: b.s - p.lat, n: b.n + p.lat, w: b.w - p.lng, e: b.e + p.lng });

  // highway=* values the game reads as a road or a track (everyone comes),
  // and as a path (only part of the public walks it).
  const ROAD_TYPES = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|service|track|living_street|road|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link';
  const PATH_TYPES = 'path|footway|bridleway|cycleway|steps|pedestrian';
  const ROAD_RE = new RegExp(`^(${ROAD_TYPES})$`), PATH_RE = new RegExp(`^(${PATH_TYPES})$`);
  const accessClass = (highway) => (ROAD_RE.test(highway) ? 2 : PATH_RE.test(highway) ? 1 : 0);
  const ACCESS = ['none', 'path', 'road'];

  // One Overpass request for one tile, each layer padded by how far the
  // cells look for it.
  function overpassQuery(ty, tx) {
    const p = tilePad(ty), b = tileBox(ty, tx);
    const box = (q) => { const x = padded(b, q); return `${x.s},${x.w},${x.n},${x.e}`; };
    return `[out:json][timeout:180];
nwr["building"](${box(p.building)});out center qt;
way["highway"~"^(${ROAD_TYPES}|${PATH_TYPES})$"](${box(p.road)});out geom qt;
nwr["natural"="water"](${box(p.road)});out geom qt;
nwr["landuse"~"^(reservoir|basin)$"](${box(p.road)});out geom qt;
nwr["waterway"="riverbank"](${box(p.road)});out geom qt;
node["place"~"^(city|town|village)$"](${box(p.place)});out qt;`;
  }

  /*
   * Joins the pieces of a multipolygon into closed rings: a lake drawn as a
   * relation often has its shore split over several ways, end to end. A
   * piece that closes nothing is closed as it is (a lake cut by the edge of
   * the download).
   */
  function joinRings(pieces) {
    const rest = pieces.filter((p) => p.length >= 2).map((p) => p.slice());
    const rings = [];
    const same = (a, b) => a.lat === b.lat && a.lng === b.lng;
    while (rest.length) {
      let ring = rest.shift();
      for (let grew = true; grew && !same(ring[0], ring[ring.length - 1]);) {
        grew = false;
        for (let i = 0; i < rest.length; i++) {
          const p = rest[i], end = ring[ring.length - 1];
          if (same(p[0], end)) ring = ring.concat(p.slice(1));
          else if (same(p[p.length - 1], end)) ring = ring.concat(p.slice(0, -1).reverse());
          else continue;
          rest.splice(i, 1);
          grew = true;
          break;
        }
      }
      if (ring.length >= 3) rings.push(ring);
    }
    return rings;
  }
  // A polygon: its rings (outer and holes, read even-odd) and its box.
  function polyOf(rings) {
    let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
    for (const r of rings) for (const p of r) { s = Math.min(s, p.lat); n = Math.max(n, p.lat); w = Math.min(w, p.lng); e = Math.max(e, p.lng); }
    return rings.length ? { rings, s, n, w, e } : null;
  }

  function parseOverpass(json) {
    const buildings = [], roads = [], places = [], water = [];
    const pts = (g) => (g || []).filter((x) => x && x.lat != null).map((x) => ({ lat: x.lat, lng: x.lon }));
    for (const el of json.elements || []) {
      const t = el.tags || {};
      if (t.natural === 'water' || t.landuse === 'reservoir' || t.landuse === 'basin' || t.waterway === 'riverbank') {
        const pieces = el.type === 'way' ? [pts(el.geometry)]
          : el.type === 'relation' ? (el.members || []).filter((mb) => mb.role === 'outer' || mb.role === 'inner').map((mb) => pts(mb.geometry)) : [];
        const poly = polyOf(joinRings(pieces));
        if (poly) water.push(poly);
      } else if (t.place && el.type === 'node' && !t.building) {
        places.push({ name: t.name || '?', place: t.place, lat: el.lat, lng: el.lon });
      } else if (t.highway && el.geometry) {
        roads.push({ type: t.highway, pts: pts(el.geometry) });
      } else if (t.building) {
        const c = el.center || el;
        if (c.lat != null) buildings.push({ lat: c.lat, lng: c.lon });
      }
    }
    return { buildings, roads, places, water };
  }

  /*
   * Marks the cells of a tile whose centre is inside the polygons, row by
   * row: each edge gives, for every row it crosses, the longitude where it
   * crosses it, and the cells between two crossings are inside (even-odd, so
   * a hole in a lake stays dry). Edges are bucketed by row first, so a huge
   * polygon (a sea, a big lake) costs its edges, not its edges times rows.
   */
  function fillPolys(polys, box, N, mark) {
    const C = (box.n - box.s) / N, Cx = (box.e - box.w) / N;
    for (const poly of polys) {
      if (poly.n < box.s || poly.s > box.n || poly.e < box.w || poly.w > box.e) continue;
      const rows = new Map();
      for (const r of poly.rings)
        for (let k = 0, l = r.length - 1; k < r.length; l = k++) {
          const a = r[l], b = r[k];
          if (a.lat === b.lat) continue;
          const lo = Math.min(a.lat, b.lat), hi = Math.max(a.lat, b.lat);
          // Rows whose centre lies in [lo, hi): centre of row i is s + (i + .5) C.
          const i0 = Math.max(0, Math.ceil((lo - box.s) / C - 0.5)), i1 = Math.min(N - 1, Math.ceil((hi - box.s) / C - 0.5) - 1);
          for (let i = i0; i <= i1; i++) {
            const lat = box.s + (i + 0.5) * C;
            const x = a.lng + ((lat - a.lat) * (b.lng - a.lng)) / (b.lat - a.lat);
            let xs = rows.get(i);
            if (!xs) rows.set(i, (xs = []));
            xs.push(x);
          }
        }
      for (const [i, xs] of rows) {
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const j0 = Math.max(0, Math.ceil((xs[k] - box.w) / Cx - 0.5)), j1 = Math.min(N - 1, Math.ceil((xs[k + 1] - box.w) / Cx - 0.5) - 1);
          for (let j = j0; j <= j1; j++) mark(i * N + j);
        }
      }
    }
  }

  /*
   * One tile, from the OSM data around it: `data` holds buildings
   * ({lat,lng}), roads ({type, pts}), water polygons, places ({name, lat,
   * lng}) and, optionally, `land` polygons (whatever no land polygon covers
   * is sea: Overpass has no coastline the browser could use).
   * A generator: it yields its progress after each row, so the browser can
   * breathe between rows; computeTile runs it to the end.
   *
   * Per cell: bld, nearest building in tens of metres (255: none within
   * SEARCH_M); flags, the best access within accessM in bits 0-1 and water
   * in bit 2; vkm, the nearest village in fifths of a km (255: none within
   * VIL_MAX_KM); vil, its index in the tile's place list.
   */
  function* computeTileSteps(data, ty, tx, opts) {
    const o = Object.assign({ accessM: 400 }, opts);
    const N = GRID.N, C = GRID.CELL_DEG, box = tileBox(ty, tx), pad = tilePad(ty);
    const refLat = (box.s + box.n) / 2;
    const inBox = (b) => (p) => p.lat >= b.s && p.lat <= b.n && p.lng >= b.w && p.lng <= b.e;
    const N2 = N * N;
    const bld = new Uint8Array(N2).fill(255), flags = new Uint8Array(N2), vkm = new Uint8Array(N2).fill(255), vil = new Uint16Array(N2).fill(65535);

    const bIdx = makeIndex(400, refLat);
    const bIn = inBox(padded(box, pad.building));
    for (const b of data.buildings) if (bIn(b)) bIdx.add(b.lat, b.lng, b);

    const rIdx = makeIndex(400, refLat), rBox = padded(box, pad.road);
    for (const r of data.roads) {
      const cls = r.cls != null ? r.cls : accessClass(r.type);
      if (!cls) continue;
      for (let i = 1; i < r.pts.length; i++) {
        const a = r.pts[i - 1], b = r.pts[i];
        if (Math.max(a.lat, b.lat) < rBox.s || Math.min(a.lat, b.lat) > rBox.n || Math.max(a.lng, b.lng) < rBox.w || Math.min(a.lng, b.lng) > rBox.e) continue;
        const seg = { a, b, cls };
        // Under every index cell its samples cross: a long straight road is
        // found from anywhere along it.
        const n = Math.max(1, Math.ceil(distM(a, b) / 200));
        const seen = new Set();
        for (let s = 0; s <= n; s++) {
          const lat = a.lat + ((b.lat - a.lat) * s) / n, lng = a.lng + ((b.lng - a.lng) * s) / n;
          const k = Math.floor(lat / rIdx.ky) * 1e7 + Math.floor(lng / rIdx.kx);
          if (seen.has(k)) continue;
          seen.add(k);
          rIdx.add(lat, lng, seg);
        }
      }
    }

    const pIn = inBox(padded(box, pad.place));
    const pIdx = makeIndex(5000, refLat);
    for (const p of data.places) if (pIn(p)) pIdx.add(p.lat, p.lng, p);
    const used = new Map(), places = [];

    for (let i = 0; i < N; i++) {
      yield i / N;
      const lat = box.s + (i + 0.5) * C;
      for (let j = 0; j < N; j++) {
        const p = { lat, lng: box.w + (j + 0.5) * C };
        const k = i * N + j;
        const nb = bIdx.nearestM(p, GRID.SEARCH_M);
        if (nb !== Infinity) bld[k] = Math.min(254, Math.round(nb / 10));
        let best = 0;
        for (const s of rIdx.near(lat, p.lng, o.accessM)) {
          if (s.cls <= best) continue;
          if (segDistM(p, s.a, s.b) <= o.accessM) best = s.cls;
          if (best === 2) break;
        }
        flags[k] = best;
        const pl = pIdx.nearest(p, GRID.VIL_MAX_KM * 1000);
        if (pl) {
          let u = used.get(pl.item);
          if (u == null) { u = places.length; used.set(pl.item, u); places.push([pl.item.name, +pl.item.lat.toFixed(5), +pl.item.lng.toFixed(5)]); }
          vil[k] = u;
          vkm[k] = Math.min(254, Math.round(pl.d / 200));
        }
      }
    }
    fillPolys(data.water || [], box, N, (k) => { flags[k] |= 4; });
    if (data.land) {
      const land = new Uint8Array(N2);
      fillPolys(data.land, box, N, (k) => { land[k] = 1; });
      for (let k = 0; k < N2; k++) if (!land[k]) flags[k] |= 4;
    }
    return { v: GRID.VERSION, ty, tx, n: N, at: o.at || Date.now(), bld, flags, vkm, vil, places };
  }
  function computeTile(data, ty, tx, opts) {
    const steps = computeTileSteps(data, ty, tx, opts);
    let r;
    while (!(r = steps.next()).done);
    return r.value;
  }

  // Binary form of a tile, the same in the browser's cache and in grille/:
  // "PTSG", version, size, tile, minute it was built, the four layers, then
  // the place list as JSON. Little-endian.
  const TILE_HEAD = 24;
  function encodeTile(t) {
    const N2 = t.n * t.n;
    const names = new TextEncoder().encode(JSON.stringify(t.places));
    const buf = new Uint8Array(TILE_HEAD + N2 * 5 + names.length);
    const dv = new DataView(buf.buffer);
    buf.set([80, 84, 83, 71], 0);
    dv.setUint8(4, t.v); dv.setUint16(6, t.n, true); dv.setInt16(8, t.ty, true); dv.setInt16(10, t.tx, true);
    dv.setUint32(12, Math.floor(t.at / 60000), true); dv.setUint32(16, names.length, true);
    buf.set(t.bld, TILE_HEAD); buf.set(t.flags, TILE_HEAD + N2); buf.set(t.vkm, TILE_HEAD + 2 * N2);
    for (let k = 0; k < N2; k++) dv.setUint16(TILE_HEAD + 3 * N2 + 2 * k, t.vil[k], true);
    buf.set(names, TILE_HEAD + 5 * N2);
    return buf;
  }
  function decodeTile(bytes) {
    const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (String.fromCharCode(buf[0], buf[1], buf[2], buf[3]) !== 'PTSG') throw new Error('pas une case de grille');
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const v = dv.getUint8(4);
    if (v !== GRID.VERSION) throw new Error(`case de grille en version ${v}, le script lit la ${GRID.VERSION} : mets à jour le script ou le serveur`);
    const n = dv.getUint16(6, true), N2 = n * n;
    const vil = new Uint16Array(N2);
    for (let k = 0; k < N2; k++) vil[k] = dv.getUint16(TILE_HEAD + 3 * N2 + 2 * k, true);
    const len = dv.getUint32(16, true);
    return {
      v, n, ty: dv.getInt16(8, true), tx: dv.getInt16(10, true), at: dv.getUint32(12, true) * 60000,
      // Plain copies: a Node Buffer in, plain arrays out, as in the browser.
      bld: new Uint8Array(buf.subarray(TILE_HEAD, TILE_HEAD + N2)), flags: new Uint8Array(buf.subarray(TILE_HEAD + N2, TILE_HEAD + 2 * N2)), vkm: new Uint8Array(buf.subarray(TILE_HEAD + 2 * N2, TILE_HEAD + 3 * N2)), vil,
      places: JSON.parse(new TextDecoder().decode(buf.subarray(TILE_HEAD + 5 * N2, TILE_HEAD + 5 * N2 + len))),
    };
  }

  function tileCell(t, k) {
    const i = Math.floor(k / t.n), j = k % t.n, box = tileBox(t.ty, t.tx), C = (box.n - box.s) / t.n;
    const pl = t.vil[k] === 65535 ? null : t.places[t.vil[k]];
    return {
      lat: box.s + (i + 0.5) * C, lng: box.w + (j + 0.5) * C,
      buildingM: t.bld[k] === 255 ? null : t.bld[k] * 10,
      access: ACCESS[t.flags[k] & 3], water: !!(t.flags[k] & 4),
      village: pl ? pl[0] : null, villageKm: t.vkm[k] === 255 ? null : t.vkm[k] / 5,
    };
  }

  /*
   * The game's rules for a spot, from its config (flat keys, cfg.game), with
   * the values read on 16 Dec 2026 when one is missing. The spot sheet and
   * the party read them this way:
   * - a building within buildingSearchM is the first neighbour; with none,
   *   the nearest village is, never counted closer than buildingSearchM
   *   (carryVillage);
   * - the wall is heard at the neighbour at its level at 10 m minus
   *   20·log10(distance / 10); past neighbourDb there are complaints. So a
   *   wall carries to 10 · 10^((dB − neighbourDb) / 20) m: 130 dB to 1 000 m,
   *   136 dB to 2 000 m;
   * - with carryVerdict, the « Exposé » / « Isolé » thresholds move out with
   *   the carry once it passes « Isolé »;
   * - the public is multiplied by max(townFloor, 1 − village km / drawKm),
   *   and by accessPath (path only) or accessNone (no way in at all).
   */
  const SPOT_DEFAULTS = {
    'spot.nearM': 600, 'spot.aroundM': 1000, 'spot.buildingSearchM': 1500, 'spot.accessSearchM': 400,
    'party.drawKm': 30, 'party.townFloor': 0.15, 'party.accessPath': 0.5, 'party.accessNone': 0.15, 'party.neighbourDb': 90,
    'party.complaintExposed': 3, 'party.complaintRisky': 1.5, 'party.complaintIsolated': 0.1, 'party.carryVerdict': 1, 'party.carryVillage': 1,
  };
  function spotRules(game) {
    const g = (k) => (game && typeof game[k] === 'number' ? game[k] : SPOT_DEFAULTS[k]);
    return {
      nearM: g('spot.nearM'), aroundM: g('spot.aroundM'), searchM: g('spot.buildingSearchM'), accessM: g('spot.accessSearchM'),
      drawKm: g('party.drawKm'), townFloor: g('party.townFloor'), accessPath: g('party.accessPath'), accessNone: g('party.accessNone'),
      neighbourDb: g('party.neighbourDb'), risk: { exposed: g('party.complaintExposed'), risky: g('party.complaintRisky'), isolated: g('party.complaintIsolated') },
      carryVerdict: g('party.carryVerdict') >= 1, carryVillage: g('party.carryVillage') >= 1,
    };
  }
  const carryM = (wallDb, r) => 10 * 10 ** ((wallDb - r.neighbourDb) / 20);
  function judgeCell(c, r, wallDb) {
    const bm = c.buildingM != null && c.buildingM <= r.searchM ? c.buildingM : null;
    const neighbour = bm != null ? { m: bm, kind: 'building' }
      : r.carryVillage && c.villageKm != null ? { m: Math.max(r.searchM, c.villageKm * 1000), kind: 'village' } : null;
    const verdict = bm == null ? 'none' : verdictOf(bm, { nearM: r.nearM, aroundM: r.aroundM });
    const carry = wallDb > 0 ? carryM(wallDb, r) : null;
    const complaint = carry != null && neighbour != null && neighbour.m < carry;
    let risk = 0;
    if (complaint) {
      const k = r.carryVerdict && carry > r.aroundM ? carry / r.aroundM : 1;
      risk = neighbour.m < r.nearM * k ? r.risk.exposed : neighbour.m < r.aroundM * k ? r.risk.risky : r.risk.isolated;
    }
    const villeF = c.villageKm == null ? r.townFloor : Math.max(r.townFloor, 1 - c.villageKm / r.drawKm);
    const accessF = c.access === 'road' ? 1 : c.access === 'path' ? r.accessPath : r.accessNone;
    return Object.assign({}, c, { neighbour, verdict, carry, complaint, risk, villeF, accessF, publicF: villeF * accessF });
  }

  /*
   * The best spots among judged cells: dry, with no building closer than
   * « Isolé », and if asked none a complaint can come from. Ranked by the
   * public kept (« pub »), the distance from home (« home »), or a mix where
   * every 10 km of road costs a tenth of the public (« mix »); kept apart so
   * the list is not one field ten times.
   */
  function rankSpots(cells, o) {
    const opt = Object.assign({ mode: 'pub', home: null, keepApartM: 800, top: 20, hideComplaint: true, aroundM: 1000 }, o);
    const homeKm = (c) => (opt.home ? distM(c, opt.home) / 1000 : 0);
    const score = opt.mode === 'home' && opt.home ? (c) => -homeKm(c) + c.publicF * 1e-3
      : opt.mode === 'mix' && opt.home ? (c) => c.publicF - homeKm(c) / 100
        : (c) => c.publicF + (c.buildingM == null ? 1e-3 : c.buildingM * 1e-7);
    const cand = [];
    for (const c of cells) {
      if (c.water || (c.buildingM != null && c.buildingM < opt.aroundM)) continue;
      if (opt.hideComplaint && c.complaint) continue;
      c.score = score(c);
      if (opt.home) c.homeKm = homeKm(c);
      cand.push(c);
    }
    cand.sort((a, b) => b.score - a.score);
    const kept = [];
    for (const c of cand) {
      if (kept.some((k) => distM(k, c) < opt.keepApartM)) continue;
      kept.push(c);
      if (kept.length >= opt.top) break;
    }
    return { kept, candidates: cand.length };
  }

  /*
   * The wiring search. The game's own wall calculation is the judge (the
   * page hands it in as `evaluate`), so nothing here models acoustics: this
   * only proposes wirings and keeps the loudest one the rules allow.
   *
   * It takes nothing from outside, so the node tests run it with a fake
   * judge as well as with the game's own.
   *
   * What it may change: which boxes go on which amp channel, the way each
   * channel takes from the processor, pairs of identical boxes in series, the
   * outlet every powered device is plugged into (amps, lights, decks, desk,
   * processor), with the power strips each outlet then needs (a strip is not
   * something the player owns: the editor adds them freely; the limit is
   * the outlet's 16 A breaker, which the calculation reports), whether a
   * light is plugged at all, "à fond" or not, and the processor's cuts inside their
   * green zone. Never what is posed, nor monitors (the DJ's
   * returns), nor a channel fed by something other than a processor.
   */
  function makeWireLib() {
    const VOIES = ['sub', 'kick', 'mid', 'top'];
    // A wiring with one of these is not proposed. "Prudent" refuses all risk
    // to the speakers and sockets loaded past 80 %, as the game's own
    // "Prudent" does; both refuse what cuts the sound, and a wall with
    // nothing on the bass or nothing on the treble: on paper it is louder,
    // since the processor no longer pulls the other side down to balance it
    // (measured: unplugging the tops of a 10-sub wall gives +1.6 dB), but it
    // is no longer a sound system. A generator past its advised load (80 %)
    // is refused in both: the game's documentation calls it a risk of
    // cut-out, and the « plus gros mur » ranking leaves such parties out.
    const CUT_OFF = ['power.high', 'power.overload', 'power.lineTripped', 'power.stalled', 'amp.protect', 'wall.noSub', 'wall.noTop'];
    const HARD = {
      safe: ['box.pushed', 'box.overpowered', ...CUT_OFF],
      full: CUT_OFF,
    };
    const CUTS = ['low', 'subKick', 'lowHigh', 'midTop'];
    const chKey = (amp, ch) => amp + '|' + ch;
    // A model, and for a head with one input per voie, which input: only the
    // same input of two identical boxes may go in series.
    const keyOf = (box) => { const [k, rest = ''] = box.split('#'); const input = rest.split('~')[1]; return input ? k + '~' + input : k; };
    const copy = (o) => JSON.parse(JSON.stringify(o));

    function rng(seed) {
      let x = (seed >>> 0) || 0x9e3779b9;
      return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
    }
    const pick = (a, r) => a[Math.floor(r() * a.length)];

    const hardOk = (s, mode) => !s.codes.some((c) => HARD[mode].includes(c));
    // dB first; each forbidden issue costs far more than any wiring gains, so
    // the search may cross a bad state but never ends on one. The quality
    // grade is the game's note of a clean wiring (5 off per box playing a
    // voie not its own, 10 for a pushed speaker…): 10 points weigh 1 dB, so
    // a wiring that dirties the note for a tenth of a dB is not proposed.
    //
    // Lights do not change the wall's level, but lit ones add to the party's
    // comfort (the game's config: up to 0,2 for the lights, 0,1 for a smoke
    // machine, weighed 20 in the ambiance). They come before the decibels:
    // 0,1 of comfort is worth 3 dB here, under any forbidden issue. A running
    // generator costs a little: one more noise zone, and fuel burnt idle.
    const LIGHT_W = 30, GEN_W = 0.05;
    function score(s, mode) {
      let bad = 0;
      for (const c of s.codes) if (HARD[mode].includes(c)) bad++;
      return (s.db || 0) - 40 * bad + (s.quality || 0) * 0.1 + LIGHT_W * (s.comfort || 0) - GEN_W * (s.gensOn || 0);
    }
    // A bare outlet is one socket; each strip turns one socket into its own:
    // the game drops the devices of a line past its sockets.
    const socketsOf = (strips, per) => 1 + (strips || 0) * ((per || 4) - 1);
    const stripsFor = (n, per) => (n > 1 ? Math.ceil((n - 1) / ((per || 4) - 1)) : 0);

    // ctx: { amps: [{id, channels}], procs: [id], outlets: [{gen, outlet}],
    //        devices: [{id, light}], stripOutlets, monitors: [box], boxes: [box] }
    // Without ctx.devices only the amps move (and only within ctx.outlets[].sockets).
    function toState(wiring, ctx) {
      const raw = (wiring && wiring.channels) || [];
      const find = (amp, ch) => raw.find((c) => c.amp === amp && c.ch === ch);
      // A channel that takes its input from another channel's input plays
      // what that one plays: measured equal, to the thousandth of a dB.
      const rootOf = (c) => { let x = c, n = 0; while (x && x.link && n++ < 16) x = find(x.link.amp, x.link.ch); return x; };
      const monitors = new Set(ctx.monitors || []);
      const ampIds = new Set(ctx.amps.map((a) => a.id));
      const chans = {};
      for (const a of ctx.amps) for (let ch = 0; ch < a.channels; ch++) chans[chKey(a.id, ch)] = { amp: a.id, ch, src: null, boxes: [], series: [], fixed: false, orig: null };
      for (const c of raw) {
        const k = chKey(c.amp, c.ch);
        const st = chans[k] || (chans[k] = { amp: c.amp, ch: c.ch, src: null, boxes: [], series: [], fixed: false, orig: null });
        st.boxes = [...(c.boxes || [])];
        st.series = (c.series || []).filter((p) => p.length === 2 && st.boxes.includes(p[0]) && st.boxes.includes(p[1])).map((p) => [...p]);
        const r = rootOf(c);
        if (r && r.signal && r.signal.proc && VOIES.includes(r.signal.voie)) st.src = { proc: r.signal.proc, voie: r.signal.voie };
        if ((!st.src && (c.signal || c.direct || c.link)) || st.boxes.some((b) => monitors.has(b)) || !ampIds.has(c.amp)) {
          st.fixed = true;
          st.orig = copy(c);
        }
      }
      return {
        chans,
        lines: ((wiring && wiring.lines) || []).map((l) => ({ gen: l.gen, outlet: l.outlet, devices: [...l.devices] })),
        procs: wiring && wiring.procs ? copy(wiring.procs) : null,
      };
    }

    function toWiring(st, base, mode, ctx) {
      const channels = [];
      for (const c of Object.values(st.chans)) {
        if (c.fixed) { channels.push(copy(c.orig)); continue; }
        if (!c.src && !c.boxes.length) continue;
        const o = { amp: c.amp, ch: c.ch };
        if (c.src) o.signal = { proc: c.src.proc, voie: c.src.voie };
        o.boxes = [...c.boxes];
        if (c.series.length) o.series = c.series.map((p) => [...p]);
        channels.push(o);
      }
      const w = Object.assign({}, base || {}, { channels, lines: st.lines.filter((l) => l.devices.length).map((l) => ({ gen: l.gen, outlet: l.outlet, devices: [...l.devices] })) });
      if (mode === 'full') w.drive = 'full'; else delete w.drive;
      if (st.procs && Object.keys(st.procs).length) w.procs = copy(st.procs); else delete w.procs;
      if (ctx && ctx.devices) {
        const strips = w.lines.map((l) => ({ gen: l.gen, outlet: l.outlet, count: stripsFor(l.devices.length, ctx.stripOutlets) })).filter((x) => x.count > 0);
        if (strips.length) w.strips = strips; else delete w.strips;
      }
      return w;
    }

    const cloneState = (st) => ({
      chans: Object.fromEntries(Object.entries(st.chans).map(([k, c]) => [k, Object.assign({}, c, { boxes: [...c.boxes], series: c.series.map((p) => [...p]), src: c.src && { proc: c.src.proc, voie: c.src.voie } })])),
      lines: st.lines.map((l) => ({ gen: l.gen, outlet: l.outlet, devices: [...l.devices] })),
      procs: st.procs,
    });

    // One random change, or null when the drawn one cannot apply.
    function mutate(st0, ctx, r) {
      const st = cloneState(st0);
      const open = Object.values(st.chans).filter((c) => !c.fixed);
      if (!open.length) return null;
      const placed = new Map();
      for (const c of open) for (const b of c.boxes) placed.set(b, c);
      const fixedBoxes = new Set(Object.values(st.chans).filter((c) => c.fixed).flatMap((c) => c.boxes));
      const monitors = new Set(ctx.monitors || []);
      const loose = (ctx.boxes || []).filter((b) => !placed.has(b) && !fixedBoxes.has(b) && !monitors.has(b));
      const take = (c, b) => { c.boxes = c.boxes.filter((x) => x !== b); c.series = c.series.filter((p) => !p.includes(b)); };
      const roll = r();
      if (roll < 0.34) {
        // Move one box, rarely to nowhere.
        const all = [...placed.keys(), ...loose];
        if (!all.length) return null;
        const b = pick(all, r), from = placed.get(b);
        if (from) take(from, b);
        if (from && r() < 0.03) return st;
        const to = pick(open.filter((c) => c !== from), r);
        if (!to) return null;
        to.boxes.push(b);
      } else if (roll < 0.48) {
        // Swap two boxes between channels.
        const all = [...placed.keys()];
        if (all.length < 2) return null;
        const a = pick(all, r), b = pick(all, r), ca = placed.get(a), cb = placed.get(b);
        // Two identical boxes on the same voie trade nothing; on different
        // voies they move which spot of the wall plays what, and only boxes
        // side by side couple.
        if (ca === cb || (keyOf(a) === keyOf(b) && (ca.src && ca.src.voie) === (cb.src && cb.src.voie))) return null;
        take(ca, a); take(cb, b); ca.boxes.push(b); cb.boxes.push(a);
      } else if (roll < 0.62) {
        // What a channel plays.
        if (!(ctx.procs || []).length) return null;
        const c = pick(open, r);
        const voie = pick(VOIES.filter((v) => !c.src || v !== c.src.voie), r);
        c.src = { proc: c.src ? c.src.proc : ctx.procs[0], voie };
      } else if (roll < 0.77) {
        // A pair of identical boxes in series, or back in parallel.
        const c = pick(open.filter((x) => x.boxes.length >= 2), r);
        if (!c) return null;
        if (c.series.length && r() < 0.5) { c.series.splice(Math.floor(r() * c.series.length), 1); return st; }
        const inSeries = new Set(c.series.flat());
        const free = {};
        for (const b of c.boxes) if (!inSeries.has(b)) (free[keyOf(b)] = free[keyOf(b)] || []).push(b);
        const groups = Object.values(free).filter((g) => g.length >= 2);
        if (!groups.length) return null;
        const g = pick(groups, r);
        const i = Math.floor(r() * g.length);
        let j = Math.floor(r() * (g.length - 1)); if (j >= i) j++;
        c.series.push([g[i], g[j]]);
      } else if (roll < 0.88) {
        // Two channels trade their boxes, or what they play.
        if (open.length < 2) return null;
        const a = pick(open, r), b = pick(open.filter((c) => c !== a), r);
        if (r() < 0.5) { [a.boxes, b.boxes] = [b.boxes, a.boxes]; [a.series, b.series] = [b.series, a.series]; } else { [a.src, b.src] = [b.src, a.src]; }
      } else {
        const outlets = ctx.outlets || [];
        if (!outlets.length) return null;
        const line = (o) => st.lines.find((l) => l.gen === o.gen && l.outlet === o.outlet);
        // With the devices known, strips are free; without, the sockets given.
        const free = (o) => ctx.devices || (line(o) ? line(o).devices.length : 0) < (o.sockets || 1);
        const devs = ctx.devices || ctx.amps.map((a) => ({ id: a.id }));
        if (!devs.length) return null;
        // A device to another outlet; a light may also come out, so that a
        // generator can breathe.
        const dv = pick(devs, r);
        const plugged = st.lines.some((l) => l.devices.includes(dv.id));
        const unplug = () => { for (const l of st.lines) l.devices = l.devices.filter((d) => d !== dv.id); st.lines = st.lines.filter((x) => x.devices.length); };
        if (dv.light && plugged && r() < 0.15) { unplug(); return st; }
        const room = outlets.filter((o) => { const l = line(o); return !(l && l.devices.includes(dv.id)) && free(o); });
        if (!room.length) return null;
        unplug();
        const o = pick(room, r);
        let l = line(o);
        if (!l) st.lines.push((l = { gen: o.gen, outlet: o.outlet, devices: [] }));
        l.devices.push(dv.id);
      }
      return st;
    }

    /*
     * Simulated annealing from one start. `frac(i)` says how far along the
     * time (or the iterations) is, from 0 to 1: the temperature falls with it
     * and the run ends at 1. It yields now and then so the page can breathe.
     */
    function* anneal({ ctx, start, base, evaluate, mode, frac, seed }) {
      const r = rng(seed);
      let cur = start, curS = evaluate(toWiring(cur, base, mode, ctx)), curSc = score(curS, mode);
      let best = cur, bestS = curS, bestSc = curSc;
      const T0 = 1.5, T1 = 0.02;
      for (let i = 0; ; i++) {
        const f = frac(i);
        if (f >= 1) break;
        const nxt = mutate(cur, ctx, r);
        if (nxt) {
          const s = evaluate(toWiring(nxt, base, mode, ctx));
          const sc = score(s, mode);
          const T = T0 * Math.pow(T1 / T0, f);
          if (sc >= curSc || r() < Math.exp((sc - curSc) / T)) {
            cur = nxt; curS = s; curSc = sc;
            if (sc > bestSc + 1e-9) { best = nxt; bestS = s; bestSc = sc; }
          }
        }
        if ((i & 31) === 31) yield { i, best: bestS };
      }
      return { state: best, summary: bestS, score: bestSc };
    }

    /*
     * The processor's cuts, one at a time, over their green zone: inside it
     * nothing forces and the grade loses nothing, and moving a cut there gives
     * a little level back (the game's documentation: up to 1 dB a cut). The
     * evaluation must carry `procs`, the cuts and zones the game computed.
     */
    /*
     * The cuts split the spectrum from the bottom up: low cut, then sub/kick,
     * then low/high, then mid/top. Each was once tuned alone inside its own
     * green zone, and that gave a sub/kick cut at 76 Hz over a low/high cut
     * at 65 Hz: a kick band of minus 11 Hz. The game's calculation took it
     * without a word, a player could not set it sensibly. Every cut, set or
     * left on auto, stays strictly above the one below it.
     */
    function inOrder(set, proc) {
      let prev = -Infinity;
      for (const key of CUTS) {
        const c = (proc.cuts || []).find((x) => x.key === key);
        if (!c) continue;
        const hz = set && set[key] != null ? set[key] : Math.round(c.autoHz);
        if (!(hz > prev)) return false;
        prev = hz;
      }
      return true;
    }
    function inZones(set, proc) {
      for (const c of proc.cuts || []) {
        const hz = set && set[c.key];
        if (hz == null || !c.zone) continue;
        if (hz < Math.floor(c.zone.lo) || hz > Math.ceil(c.zone.hi)) return false;
      }
      return true;
    }

    function tuneProcs(st, base, mode, evaluate, ctx) {
      let settings = st.procs ? copy(st.procs) : {};
      const withSettings = (s) => Object.assign(cloneState(st), { procs: Object.keys(s).length ? s : null });
      let s = evaluate(toWiring(withSettings(settings), base, mode, ctx)), sc = score(s, mode);
      // Cuts already saved out of order: back to auto, from where the search
      // can move them again.
      const bad = (s.procs || []).filter((p) => settings[p.id] && !inOrder(settings[p.id], p));
      if (bad.length) {
        settings = copy(settings);
        for (const p of bad) delete settings[p.id];
        s = evaluate(toWiring(withSettings(settings), base, mode, ctx));
        sc = score(s, mode);
      }
      for (let round = 0; round < 2; round++) {
        for (const p of s.procs || []) {
          if (!p.on) continue;
          for (const c of p.cuts || []) {
            if (!CUTS.includes(c.key) || !c.zone || !(c.zone.hi >= c.zone.lo) || !(c.zone.lo > 0)) continue;
            const cands = new Set([Math.round(c.autoHz)]);
            for (let k = 0; k <= 12; k++) cands.add(Math.round(c.zone.lo * Math.pow(c.zone.hi / c.zone.lo, k / 12)));
            const tryHz = (hz) => {
              if (hz < c.zone.lo || hz > c.zone.hi) return false;
              const trial = copy(settings);
              trial[p.id] = Object.assign({}, trial[p.id], { [c.key]: hz });
              if (!inOrder(trial[p.id], p)) return false;
              const s2 = evaluate(toWiring(withSettings(trial), base, mode, ctx));
              // A cut moved can move the green zone of the others: every cut
              // set must still sit in the zone the new evaluation gives it.
              const p2 = (s2.procs || []).find((x) => x.id === p.id);
              if (!p2 || !inOrder(trial[p.id], p2) || !inZones(trial[p.id], p2)) return false;
              const sc2 = score(s2, mode);
              if (sc2 > sc + 0.005 && hardOk(s2, mode)) { settings = trial; s = s2; sc = sc2; return true; }
              return false;
            };
            for (const hz of cands) tryHz(hz);
            // Then to the hertz around the best point of the grid.
            for (const step of [8, 4, 2, 1]) {
              for (let moved = true, n = 0; moved && n < 20; n++) {
                const at = (settings[p.id] && settings[p.id][c.key]) || Math.round(c.autoHz);
                moved = tryHz(at + step) || tryHz(at - step);
              }
            }
          }
        }
      }
      return { state: withSettings(settings), summary: s, score: sc };
    }

    /*
     * The power, put away: as few generators as can carry everything under
     * their advised load, each device on the generator with the most room
     * left (largest first), lights that fit nowhere left out, a generator's
     * load shared between its outlets. Tried with 1, 2… generators, each
     * checked by the calculation; kept only if it scores at least as well.
     * `evaluate` must give `gens` and `draws`.
     */
    function packPower(st, base, mode, evaluate, ctx) {
      const s0 = evaluate(toWiring(st, base, mode, ctx));
      let best = { state: st, summary: s0, score: score(s0, mode) };
      if (!ctx.devices || !s0.gens || !s0.draws) return best;
      const gens = [...s0.gens].sort((a, b) => b.usableW - a.usableW);
      const outletsOf = (gen) => (ctx.outlets || []).filter((o) => o.gen === gen);
      const devs = ctx.devices.map((d) => ({ id: d.id, light: d.light, w: s0.draws[d.id] || d.wantW || 0 })).sort((a, b) => b.w - a.w);
      const lineMax = ctx.lineW || 3680;
      for (let k = 1; k <= gens.length; k++) {
        const use = gens.slice(0, k).map((x) => ({ gen: x.gen, room: x.usableW, outs: outletsOf(x.gen).map((o) => ({ o, w: 0, devices: [] })) }));
        if (use.some((u) => !u.outs.length)) continue;
        let ok = true;
        for (const d of devs) {
          const g = use.filter((u) => u.room >= d.w).sort((a, b) => b.room - a.room)[0];
          if (!g) { if (d.light) continue; ok = false; break; }
          g.room -= d.w;
          const out = g.outs.filter((x) => x.w + d.w <= lineMax).sort((a, b) => a.w - b.w)[0] || g.outs[0];
          out.w += d.w; out.devices.push(d.id);
        }
        if (!ok) continue;
        const cand = Object.assign(cloneState(st), { lines: use.flatMap((u) => u.outs.filter((x) => x.devices.length).map((x) => ({ gen: x.o.gen, outlet: x.o.outlet, devices: x.devices }))) });
        const s = evaluate(toWiring(cand, base, mode, ctx));
        const sc = score(s, mode);
        if (hardOk(s, mode) && sc > best.score + 1e-6) best = { state: cand, summary: s, score: sc };
      }
      return best;
    }

    return { VOIES, HARD, CUTS, LIGHT_W, packPower, rng, score, hardOk, toState, toWiring, mutate, anneal, tuneProcs, keyOf, socketsOf, stripsFor };
  }

  /*
   * The game's wall calculation, run inside the script. It lives in the
   * game's modules (garage, fieldWall, fieldWiring, and three small ones they
   * import), which the page cannot be asked to share: its Content Security
   * Policy forbids any injected script. So the script reads their source like
   * any other file and runs its own copy: each `import{a as b}from"./x.js"`
   * becomes a read of the module already loaded, and the closing `export{…}`
   * an object of getters. Checked on 15 Dec 2026: six modules, no cycle, no
   * dynamic import, no import.meta.
   *
   * The code is minified and its export names change with every deploy, so
   * nothing is found by name: the files by the entry bundle's preload list,
   * each function by what it does.
   */
  const MODULE_IMPORT = /import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["'];?/g;
  const MODULE_EXPORT = /export\s*\{([^}]*)\}\s*;?\s*$/;
  function makeModuleLoader(fetchText) {
    const cache = new Map();
    const pairs = (spec) => spec.split(',').map((x) => x.trim()).filter(Boolean).map((x) => x.split(/\s+as\s+/));
    function load(url) {
      if (cache.has(url)) return cache.get(url);
      const p = (async () => {
        const name = url.split('/').pop();
        const text = await fetchText(url);
        const deps = [];
        let code = text.replace(MODULE_IMPORT, (m, spec, from) => {
          deps.push(new URL(from, url).href);
          return `const{${pairs(spec).map(([a, b]) => (b ? `${JSON.stringify(a)}:${b}` : a)).join(',')}}=__d[${deps.length - 1}];`;
        });
        const ex = code.match(MODULE_EXPORT);
        if (!ex) throw new Error(`Le jeu a changé : le module ${name} ne finit plus par ses exports.`);
        code = code.slice(0, ex.index) + `;return{${pairs(ex[1]).map(([a, b]) => `get ${JSON.stringify(b || a)}(){return ${a}}`).join(',')}};`;
        const mods = [];
        for (const d of deps) mods.push(await load(d));
        let run;
        try { run = new Function('__d', '"use strict";' + code); } catch (e) {
          if (e instanceof SyntaxError) throw new Error(`Le jeu a changé : le module ${name} ne se lit plus (${e.message}).`);
          throw e;
        }
        return run(mods);
      })();
      cache.set(url, p);
      return p;
    }
    return load;
  }
  /*
   * Zen and Firefox run the script's own copy (above). Chrome applies the
   * page's policy to the script, and that policy refuses code built from
   * text; but it lets the page load its own files (script-src 'self'). So
   * there the script asks for the game's modules as modules, and gets the very
   * ones the game runs, already set up with its settings. Checked in Chrome on
   * 17 Dec 2026: new Function refused, import() of the four modules accepted.
   */
  const cspRefusal = (e) => e instanceof EvalError || /unsafe-eval|Content Security|Refused to evaluate/i.test((e && e.message) || '');
  async function loadGameModulesWith(urls, viaText, viaImport) {
    const all = async (load) => {
      const [G, FWall, FW] = await Promise.all([load(urls.garage), load(urls.fieldWall), load(urls.fieldWiring)]);
      const GL = urls.gearLevel ? await load(urls.gearLevel).catch(() => null) : null;
      const GR = urls.graphics ? await load(urls.graphics).catch(() => null) : null;
      return { G, FWall, FW, GL, GR };
    };
    try { return await all(viaText); } catch (e) {
      if (!cspRefusal(e)) throw e;
      return all(viaImport);
    }
  }
  function gameModuleUrls(entryText, origin) {
    const out = {};
    for (const n of ['garage', 'fieldWall', 'fieldWiring']) {
      const m = entryText.match(new RegExp('assets/' + n + '-[\\w-]+\\.js'));
      if (!m) throw new Error(`Le jeu a changé : son module « ${n} » est introuvable.`);
      out[n] = new URL('/' + m[0], origin).href;
    }
    // Optional: the shop's level rule. Without it the advisor says nothing
    // about levels rather than refusing to work.
    const gl = entryText.match(/assets\/gearLevel-[\w-]+\.js/);
    if (gl) out.gearLevel = new URL('/' + gl[0], origin).href;
    // Optional too: the truck load check (Meilleur stack).
    const gr = entryText.match(/assets\/graphics-[\w-]+\.js/);
    if (gr) out.graphics = new URL('/' + gr[0], origin).href;
    return out;
  }

  const parseGearKey = (k) => { const [kind, n, a, b, c] = String(k).split(':'); return { kind, itemId: Number(n), lfDriverId: Number(a) || null, mfDriverId: Number(b) || null, hfDriverId: Number(c) || null }; };
  /*
   * Finds, in the loaded modules, what the wall needs:
   * - the game's settings setter: the app hands it /api/config's `game` as it
   *   starts, and without it this copy would compute with its built-in
   *   defaults (it is the only export that stores a non-empty copy of its
   *   argument);
   * - the function that gives a box's size in mm, the one that lays the wall
   *   out from its pieces, the one whose result carries `db10`, tried
   *   together until one combination analyses the wall;
   * - the game's "Brancher tout", whose mode defaults to "safe".
   */
  function bindGame(mods, d, plan, game) {
    const src = (f) => Function.prototype.toString.call(f);
    const fns = (mod, len, re) => Object.values(mod).filter((f) => typeof f === 'function' && f.length === len && (!re || re.test(src(f))));
    const setters = fns(mods.G, 1, /^function [\w$]+\(([\w$]+)\)\{[\w$]+=\1&&Object\.keys\(\1\)\.length>0\?\{\.\.\.\1\}:null\}$/);
    if (setters.length === 1 && game && typeof game === 'object') setters[0](game);
    const firstKey = ((plan.pieces || [])[0] || (plan.items || [])[0] || {}).key;
    const dimsC = fns(mods.G, 2, /widthMm/).filter((f) => { try { const r = f(d, parseGearKey(firstKey)); return !!r && typeof r.widthMm === 'number'; } catch (e) { return false; } });
    const layC = fns(mods.FWall, 2, /\.pieces/);
    const anaC = fns(mods.FW, 3, /db10/);
    for (const dims of dimsC) {
      const cache = new Map();
      const res = (k) => { if (!cache.has(k)) cache.set(k, dims(d, parseGearKey(k))); return cache.get(k) ?? null; };
      for (const lay of layC) {
        let h;
        try { h = lay(plan, res); } catch (e) { continue; }
        // The layout: the pieces placed, with the wall's size. Not a plan
        // (another export returns the plan with one box turned round, and
        // the calculation accepts it, without the boxes side by side: the
        // subs then stop coupling, 10 dB lower on the wall measured).
        if (!h || typeof h !== 'object' || !Array.isArray(h.pieces) || typeof h.width !== 'number' || 'wiring' in h || 'items' in h) continue;
        for (const ana of anaC) {
          try {
            const an = ana(d, plan, h);
            // db10 is null when the wall plays nothing (no power reaching the
            // signal, say a generator sold): still the calculation.
            if (an && (typeof an.db10 === 'number' || an.db10 === null) && Array.isArray(an.channels) && Array.isArray(an.boxes) && Array.isArray(an.issues)) {
              const auto = fns(mods.FW, 3, /`safe`\)\s*\{/)[0] || null;
              const bind = (p, hh) => ({
                analyse: (w) => ana(d, Object.assign({}, p, { wiring: w }), hh),
                auto: auto && ((mode) => { const q = auto(d, p, hh, mode); return q && q.wiring ? q.wiring : q; }),
              });
              return Object.assign(bind(plan, h), {
                configApplied: setters.length === 1,
                // Another plan (the shopping advisor's walls with one more
                // piece): laid out again, null when the layout refuses it.
                forPlan: (p) => { let hh; try { hh = lay(p, res); } catch (e) { return null; } return hh && Array.isArray(hh.pieces) ? bind(p, hh) : null; },
              });
            }
          } catch (e) { /* not this combination */ }
        }
      }
    }
    throw new Error('Le jeu a changé : je ne retrouve plus son calcul du mur. Il faut mettre le script à jour.');
  }

  /*
   * The whole search for one wall: the wall as it is, the game's own
   * "Brancher tout" both ways, the wall with only its processor tuned, then
   * the best found from each of those starts, prudent and "à fond". The
   * budget is split evenly between the runs; `breathe` is awaited every
   * 30 ms or so, so the page keeps drawing.
   */
  async function optimiseWall({ mods, game, wall, cat, crafts, budgetMs, progress, breathe, now }) {
    const L = makeWireLib();
    const plan = wall.plan;
    const itemId = (id) => Number(String(id).split(':')[1]);
    const d = Object.assign({}, cat, { crafts: (crafts || []).filter((c) => c.ready) });
    const B = bindGame(mods, d, plan, game);
    // Comfort from what is lit, as the game's config describes it: the new
    // price of the lit lights adds up to a cap; a smoke machine adds its own.
    const g = (k, dflt) => (game && typeof game[k] === 'number' ? game[k] : dflt);
    const lightFull = g('party.comfortLightFull', 10000), lightMax = g('party.comfortLightMax', 0.2), smokeC = g('party.comfortSmoke', 0.1);
    const lightInfo = {};
    for (const l of cat.lights || []) lightInfo[l.id] = { smoke: l.kind === 'smoke', price: Number(l.priceEur) || 0 };
    function comfortOf(an) {
      let value = 0, lit = 0, smoke = false;
      for (const x of an.devices || []) {
        if (x.kind !== 'light' || !x.powered || x.off) continue;
        const li = lightInfo[itemId(x.id)] || { price: 0 };
        if (li.smoke) smoke = true; else { value += li.price; lit++; }
      }
      const lights = lit ? (lightFull > 0 ? Math.min(1, value / lightFull) : 1) * lightMax : 0;
      return lights + (smoke ? smokeC : 0);
    }
    const gensOn = (an) => (an.generators || []).filter((x) => x.loadW > 0).length;
    const brief = (an) => ({ db: Number(an.db10) || 0, quality: an.quality, codes: an.issues.map((i) => i.code), comfort: comfortOf(an), gensOn: gensOn(an) });
    const detail = (an) => Object.assign(brief(an), {
      issues: an.issues.map((i) => ({ code: i.code, values: i.values || null, voie: i.voie || null, amp: i.amp || null, devices: i.devices || null, gen: i.gen || null })),
      levels: an.levels || null,
      pushed: (an.boxes || []).filter((b) => b.pushed).length,
      procs: (an.procs || []).map((p) => ({ id: p.id, on: !!p.on, cuts: (p.cuts || []).map((c) => ({ key: c.key, hz: c.hz, autoHz: c.autoHz, zone: c.zone, state: c.state })) })),
      channels: (an.channels || []).map((c) => ({ amp: c.amp, ch: c.ch, voie: c.voie, loadOhm: c.loadOhm, status: c.status })),
      gens: (an.generators || []).map((x) => ({ gen: x.gen, loadW: x.loadW, usableW: x.usableW, continuousW: x.continuousW, stalled: !!x.stalled })),
      unpowered: (an.devices || []).filter((x) => !x.powered && !x.off).map((x) => ({ id: x.id, wantW: x.wantW })),
      draws: Object.fromEntries((an.devices || []).map((x) => [x.id, x.wantW || 0])),
      lights: (an.devices || []).filter((x) => x.kind === 'light').map((x) => ({ id: x.id, on: !!x.powered && !x.off, smoke: !!(lightInfo[itemId(x.id)] || {}).smoke })),
    });
    const evalBrief = (w) => brief(B.analyse(w));
    const evalFull = (w) => detail(B.analyse(w));

    const base = plan.wiring || {};
    const an0 = B.analyse(base);
    const devs = an0.devices || [];
    const ctx = {
      amps: devs.filter((x) => x.kind === 'amplifier').map((x) => ({ id: x.id, channels: ((cat.amplifiers || []).find((a) => a.id === itemId(x.id)) || {}).channels || 2 })),
      procs: devs.filter((x) => x.kind === 'processor').map((x) => x.id),
      outlets: (an0.outlets || []).map((o) => ({ gen: o.gen, outlet: o.outlet })),
      // Everything that takes power and can be moved: amps, lights, decks,
      // desk, processor. Monitors' amps too: a socket is a socket.
      devices: devs.map((x) => ({ id: x.id, wantW: x.wantW, light: x.kind === 'light' })),
      stripOutlets: g('power.stripOutlets', 4),
      monitors: (an0.boxes || []).filter((b) => b.monitor).map((b) => b.id),
      boxes: (an0.boxes || []).map((b) => b.id),
    };

    // Names as the player reads them: the catalogue's model, numbered when
    // the wall has several; a box also by its column on the wall plan (the
    // number after # is the piece's `unit`).
    const names = {};
    const lists = { amplifier: cat.amplifiers, processor: cat.processors, generator: cat.generators, mixer: cat.mixers, deck: cat.decks, light: cat.lights };
    const byKey = {};
    for (const x of devs) (byKey[x.id.split('#')[0]] = byKey[x.id.split('#')[0]] || []).push(x.id);
    for (const ids of Object.values(byKey)) ids.forEach((id, i) => {
      const it = (lists[id.split(':')[0]] || []).find((x) => x.id === itemId(id));
      names[id] = (it ? it.model : id.split(':')[0]) + (ids.length > 1 ? ' n°' + (i + 1) : '');
    });
    // Generators are not consumers: named in the order the calculation
    // ranks them, which is the order the editor lists them in.
    const gensAll = an0.generators || [];
    gensAll.forEach((gn) => {
      const it = (cat.generators || []).find((x) => x.id === itemId(gn.gen));
      const same = gensAll.filter((o) => o.gen.split('#')[0] === gn.gen.split('#')[0]);
      names[gn.gen] = (it ? it.model : 'Groupe') + (same.length > 1 ? ' n°' + (same.indexOf(gn) + 1) : '');
    });
    const xs = [...new Set((plan.pieces || []).map((p) => p.x))].sort((a, b) => a - b);
    const boxes = {};
    // A head with one input per voie is listed once per input: its treble
    // input is the same box with "~hi" after its number.
    for (const b of an0.boxes || []) {
      const [key, rest] = b.id.split('#');
      const [unit, input] = String(rest).split('~');
      const piece = (plan.pieces || []).find((p) => p.key === key && String(p.unit) === unit);
      const enc = (cat.enclosures || []).find((e) => e.id === itemId(b.id));
      boxes[b.id] = { model: enc ? enc.model : key, family: enc ? enc.family : null, col: piece ? xs.indexOf(piece.x) + 1 : null, monitor: !!b.monitor, input: input || null };
    }

    const variants = { current: { wiring: base, s: evalFull(base) } };
    const curMode = base.drive === 'full' ? 'full' : 'safe';
    const autos = {};
    if (B.auto) {
      for (const mode of ['safe', 'full']) {
        try {
          const w = B.auto(mode);
          if (w && Array.isArray(w.channels)) { autos[mode] = w; variants['auto_' + mode] = { wiring: w, s: evalFull(w) }; }
        } catch (e) { /* the game's own button failed: compare without it */ }
      }
    }
    const cur = L.toState(base, ctx);
    const po = L.tuneProcs(cur, base, curMode, evalFull);
    variants.procOnly = { wiring: L.toWiring(po.state, base, curMode), s: po.summary, mode: curMode };

    const modes = ['safe', 'full'];
    // Your wiring starts with its processor already tuned: whatever the search
    // ends on is then at least that.
    // When the wiring has lost its power (a generator sold), it also starts
    // with every device plugged back where the generators left carry it.
    const repowered = L.packPower(po.state, base, curMode, evalFull, ctx).state;
    const starts = [po.state, repowered !== po.state && repowered, autos.safe && L.toState(autos.safe, ctx), autos.full && L.toState(autos.full, ctx)].filter(Boolean);
    const runs = modes.length * starts.length + 1;
    const slot = Math.max(300, budgetMs || 15000) / runs;
    let run = 0, tried = 0;
    for (const mode of modes) {
      let best = null;
      // « À fond » also starts from the best prudent wiring: whatever it
      // finds is then at least that.
      const from = mode === 'full' && variants.opt_safe ? [...starts, variants.opt_safe.state] : starts;
      for (const [k, start] of from.entries()) {
        run++;
        const t0 = now();
        const gen = L.anneal({ ctx, start, base, evaluate: evalBrief, mode, frac: () => (now() - t0) / slot, seed: 1 + k * 7919 + run * 104729 });
        let r, tick = now(), lastI = 0;
        while (!(r = gen.next()).done) {
          lastI = r.value.i;
          if (now() - tick > 30) {
            const shown = best && best.summary.db > r.value.best.db ? best.summary : r.value.best;
            if (progress) progress(`${mode === 'safe' ? 'Recherche prudente' : 'Recherche à fond (caissons poussés permis)'} · départ ${k + 1} sur ${from.length} · ${(tried + r.value.i + 1).toLocaleString('fr-FR')} câblages essayés · meilleur ${mode === 'safe' ? 'prudent' : 'à fond'} ${shown.db.toFixed(1)} dB`, ((run - 1 + Math.min(1, (now() - t0) / slot)) / runs) * 100);
            if (breathe) await breathe();
            tick = now();
          }
        }
        tried += lastI + 1;
        if (!best || r.value.score > best.score) best = r.value;
      }
      const tuned = L.tuneProcs(best.state, base, mode, evalFull, ctx);
      const packed = L.packPower(tuned.state, base, mode, evalFull, ctx);
      variants['opt_' + mode] = { wiring: L.toWiring(packed.state, base, mode, ctx), s: packed.summary, mode, state: packed.state };
    }
    return { wall: { id: wall.id, name: wall.name }, plan, analyse: B.analyse, names, boxes, amps: ctx.amps, variants, configApplied: B.configApplied };
  }

  /*
   * The game's price of a piece of gear: the catalogue page's own function
   * (garage module), found by what it returns for something on sale:
   * { ok, spec: { priceCents, volumeM3 } }, or { ok: false, problem }.
   */
  function findPricer(G, cat) {
    const probe = (cat.enclosures || []).find((e) => e.priceEur > 0);
    if (!probe) return null;
    const pick = { kind: 'enclosure', itemId: probe.id, lfDriverId: probe.lfRefDriverId || null, mfDriverId: probe.mfRefDriverId || null, hfDriverId: probe.hfRefDriverId || null };
    for (const fn of Object.values(G)) {
      if (typeof fn !== 'function' || fn.length !== 2) continue;
      try {
        const r = fn(cat, pick);
        if (r && r.ok === true && r.spec && typeof r.spec.priceCents === 'number' && typeof r.spec.volumeM3 === 'number') {
          return (key) => { try { const q = fn(cat, parseGearKey(key)); return q && q.ok ? q.spec.priceCents : null; } catch (e) { return null; } };
        }
      } catch (e) { /* not this one */ }
    }
    return null;
  }

  /*
   * The level the shop asks for a piece of gear (module gearLevel: the
   * function of (catalogue, pick) that gives a whole number from 1), and the
   * player's level from their xp (garage module: the function of one number
   * whose result has a \`level\`, 1 at 0 xp). Either may be missing: then
   * nothing is said about levels.
   */
  function findLevels(mods, cat) {
    let need = null, mine = null;
    const probe = (cat.amplifiers || []).find((a) => a.priceEur > 0);
    for (const fn of Object.values(mods.GL || {})) {
      if (typeof fn !== 'function' || fn.length !== 2 || !probe) continue;
      try { const r = fn(cat, { kind: 'amplifier', itemId: probe.id, lfDriverId: null, mfDriverId: null, hfDriverId: null }); if (Number.isInteger(r) && r >= 1) { need = fn; break; } } catch (e) { /* not this one */ }
    }
    for (const fn of Object.values(mods.G || {})) {
      if (typeof fn !== 'function' || fn.length !== 1) continue;
      try { const a = fn(0), b = fn(1e6); if (a && a.level === 1 && b && Number.isInteger(b.level) && b.level > 1) { mine = fn; break; } } catch (e) { /* not this one */ }
    }
    return {
      need: need && ((key) => { try { return need(cat, parseGearKey(key)); } catch (e) { return null; } }),
      mine: mine && ((xp) => { try { return mine(xp).level; } catch (e) { return null; } }),
    };
  }

  const gearKey = (kind, id, lf, mf, hf) => `${kind}:${id}:${lf || 0}:${mf || 0}:${hf || 0}`;
  const encKey = (e) => gearKey('enclosure', e.id, e.lfRefDriverId, e.mfRefDriverId, e.hfRefDriverId);

  /*
   * Which drivers go in a box, the game's rule (garage module): a woofer of
   * the box's low size, a woofer of its mid size, a compression driver of its
   * high size; a factory-fitted box takes only its own; a factory-only driver
   * goes only where it is the reference. Nothing else: the plan's list of
   * compatible drivers says only whether the horn is tuned for one.
   */
  const WAYS = ['lf', 'mf', 'hf'];
  function driverFits(enc, way, d) {
    const size = way === 'lf' ? enc.lfSizeIn : way === 'mf' ? enc.mfSizeIn : enc.hfSizeIn;
    const ref = enc[`${way}RefDriverId`];
    if (size == null || d.sizeIn !== size || d.kind !== (way === 'hf' ? 'compression' : 'woofer')) return false;
    return enc.factoryFitted ? d.id === ref : !d.factoryOnly || d.id === ref;
  }
  const wayCount = (enc, way) => (way === 'lf' ? enc.lfCount || 1 : way === 'mf' ? (enc.mfSizeIn == null ? 0 : enc.mfCount || 1) : enc.hfSizeIn == null ? 0 : 1);
  const fitOf = (enc, d) => (enc.factoryFitted ? 'factory' : d.id === enc.lfRefDriverId ? 'reference' : (enc.compatibleDriverIds || []).includes(d.id) ? 'compatible' : 'other');

  /*
   * A box's sheet with other drivers: the game's own function when it is
   * found (garage module: of the box and its low, reference, high and mid
   * drivers, giving a sheet with a \`fit\`), else the same rule written here:
   * the box's sensitivity moves by what the low driver has over the
   * reference one, minus the off-plan loss when the plan doesn't name it;
   * the power is the drivers' added up.
   */
  function findCabSpec(G, cat, offPlanDb) {
    const probe = (cat.enclosures || []).find((e) => !e.factoryFitted && e.lfRefDriverId);
    const ref = probe && (cat.drivers || []).find((d) => d.id === probe.lfRefDriverId);
    if (probe && ref) {
      for (const fn of Object.values(G || {})) {
        if (typeof fn !== 'function' || fn.length !== 3) continue;
        try {
          const r = fn(probe, ref, ref);
          if (r && r.fit === 'reference' && typeof r.sensitivityDb === 'number' && typeof r.powerAesW === 'number' && typeof r.impedanceOhm === 'number') {
            return (enc, lf, lfRef, hf, mf) => { try { return fn(enc, lf, lfRef, hf || null, mf || null); } catch (e) { return null; } };
          }
        } catch (e) { /* not this one */ }
      }
    }
    const loss = Number.isFinite(offPlanDb) ? offPlanDb : 3;
    return (enc, lf, lfRef) => {
      if (!driverFits(enc, 'lf', lf)) return null;
      const n = enc.lfCount || 1, fit = fitOf(enc, lf);
      return {
        impedanceOhm: enc.lfWiring === 'parallel' ? lf.impedanceOhm / n : lf.impedanceOhm * n,
        powerAesW: n * lf.powerAesW,
        sensitivityDb: enc.sensitivityDb + (lf.sensitivityDb - lfRef.sensitivityDb) - (fit === 'other' ? loss : 0),
        // As the game's sheet: the bare box plus its low drivers; a factory
        // box's own figures already hold them.
        priceEur: enc.priceEur == null ? null : enc.priceEur + (enc.factoryFitted ? 0 : n * (lf.priceEur || 0)),
        weightKg: enc.weightKg == null ? null : enc.weightKg + (enc.factoryFitted ? 0 : n * (lf.weightKg || 0)),
        fit,
      };
    };
  }

  // Loudest a sheet can play: sensitivity plus its power in dB (the game's sum).
  const maxSplOf = (s) => s.sensitivityDb + 10 * Math.log10(Math.max(1e-9, s.powerAesW));

  /*
   * Every low driver that goes in a box, its sheet with it, loudest first.
   * The mid and high drivers are left as they are: in a box their
   * sensitivity counts only through the wall's own calculation (a head's
   * high driver), which the wall advisor measures.
   */
  /*
   * The level a purchase asks for. The game counts the low driver mounted in
   * a box: re-equipped louder, the box needs the level of what it becomes
   * (12WO100 in a Planar BR: level 6, the driver alone 1). So a driver swap
   * needs the most of the driver's level and the new box's.
   */
  function purchaseLevel(c, need) {
    if (!need) return null;
    const lv = [c.key, c.box].filter(Boolean).map((k) => need(k)).filter(Number.isFinite);
    return lv.length ? Math.max(...lv) : null;
  }

  function bestDrivers(cat, enc, spec, cur) {
    const drivers = cat.drivers || [];
    const byId = (id) => drivers.find((d) => d.id === id) || null;
    const lfRef = byId(enc.lfRefDriverId);
    if (!lfRef) return [];
    const mf = byId((cur && cur.mfDriverId) || enc.mfRefDriverId), hf = byId((cur && cur.hfDriverId) || enc.hfRefDriverId);
    const curLf = (cur && cur.lfDriverId) || enc.lfRefDriverId;
    const rows = [];
    for (const d of drivers) {
      if (!driverFits(enc, 'lf', d)) continue;
      const s = spec(enc, d, lfRef, hf, mf);
      if (!s) continue;
      rows.push({ driver: d, fit: s.fit, sensitivityDb: s.sensitivityDb, powerAesW: s.powerAesW, impedanceOhm: s.impedanceOhm, maxSpl: maxSplOf(s), cappedDb: Number(s.cappedDb) || 0, current: d.id === curLf, count: wayCount(enc, 'lf') });
    }
    const now = rows.find((r) => r.current);
    for (const r of rows) r.gain = now ? r.maxSpl - now.maxSpl : 0;
    // The game caps what a swapped low driver adds (sound.driverSwapMaxDb),
    // so several reach the same level: the cheaper of them first.
    const tenth = (v) => Math.round(v * 10);
    const eur = (r) => (Number.isFinite(r.driver.priceEur) ? r.driver.priceEur : Infinity);
    return rows.sort((a, b) => tenth(b.maxSpl) - tenth(a.maxSpl) || eur(a) - eur(b) || a.impedanceOhm - b.impedanceOhm);
  }

  /*
   * The ranking: every box of the catalogue with every low driver that goes
   * in it, from the game's own sheet. Beside the loudest it can play, what
   * 1 000 galettes and 100 kg of it would play: two identical boxes are
   * +3 dB, so a big dear box and two small ones compare. Amplifiers,
   * impedance and the wall's balance are not in it; Achats measures those.
   */
  const perOf = (spl, amount, unit) => (amount > 0 ? spl + 10 * Math.log10(unit / amount) : null);
  function rankVariants(cat, spec, need = null) {
    const drivers = cat.drivers || [];
    const byId = (id) => drivers.find((d) => d.id === id) || null;
    const rows = [];
    for (const enc of cat.enclosures || []) {
      const lfRef = byId(enc.lfRefDriverId);
      if (!lfRef) continue;
      const hf = byId(enc.hfRefDriverId), mf = byId(enc.mfRefDriverId);
      const mine = [];
      for (const d of drivers) {
        if (!driverFits(enc, 'lf', d)) continue;
        const sh = spec(enc, d, lfRef, hf, mf);
        if (!sh) continue;
        const maxSpl = maxSplOf(sh), priceEur = Number.isFinite(sh.priceEur) ? sh.priceEur : null, weightKg = Number.isFinite(sh.weightKg) ? sh.weightKg : null;
        const lv = need ? need(gearKey('enclosure', enc.id, d.id, enc.mfRefDriverId, enc.hfRefDriverId)) : null;
        mine.push({ enc, driver: d, fit: sh.fit, origin: d.id === enc.lfRefDriverId, level: Number.isFinite(lv) ? lv : null, sensitivityDb: sh.sensitivityDb, powerAesW: sh.powerAesW, impedanceOhm: sh.impedanceOhm,
          maxSpl, priceEur, weightKg, perK: perOf(maxSpl, priceEur, 1000), perKg: perOf(maxSpl, weightKg, 100) });
      }
      const o = mine.find((r) => r.origin);
      for (const r of mine) r.gain = o ? r.maxSpl - o.maxSpl : 0;
      rows.push(...mine);
    }
    return rows;
  }
  // The rows to show: one family or all, sorted by one measure (no figure
  // last), and with onlyBest each box's origin and its best by that measure.
  function pickVariants(rows, { sort = 'maxSpl', family = null, onlyBest = false } = {}) {
    const val = (r) => (r[sort] == null ? -Infinity : r[sort]);
    let list = rows.filter((r) => !family || r.enc.family === family);
    if (onlyBest) {
      const best = new Map();
      for (const r of list) { const b = best.get(r.enc.id); if (!b || val(r) > val(b)) best.set(r.enc.id, r); }
      list = list.filter((r) => r.origin || best.get(r.enc.id) === r);
    }
    return list.sort((a, b) => val(b) - val(a) || a.enc.model.localeCompare(b.enc.model));
  }

  /*
   * What to buy for a wall: every purchase tried on the wall itself, wired by
   * the game's own « Brancher tout » (prudent), measured by the game's own
   * calculation, and compared with the wall as it is, wired the same way.
   * The same wiring on both sides keeps the comparison fair; Branchement
   * then does better than that on whichever is bought.
   *
   * Tried: one more of each box already there (on top of its shortest
   * column); one box of every model on sale (a new column on the right);
   * every box of one model swapped for another of its family, or the same
   * one with other compatible drivers; one more amplifier of each model, or
   * an amplifier swapped; the processor swapped; one more generator.
   */
  async function adviseWall({ mods, game, plan, cat, crafts, owned, xp, progress, breathe, now, only }) {
    const d = Object.assign({}, cat, { crafts: (crafts || []).filter((c) => c.ready) });
    const B = bindGame(mods, d, plan, game);
    if (!B.forPlan || !B.auto) throw new Error('Le jeu a changé : je ne retrouve plus son « Brancher tout ». Il faut mettre le script à jour.');
    const price = findPricer(mods.G, cat);
    if (!price) throw new Error('Le jeu a changé : je ne retrouve plus ses prix. Il faut mettre le script à jour.');
    const lv = findLevels(mods, cat);
    const myLevel = lv.mine && xp != null ? lv.mine(xp) : null;
    const kindOf = (k) => String(k).split(':')[0];
    const idOf = (k) => Number(String(k).split(':')[1]);
    const lists = { enclosure: cat.enclosures, amplifier: cat.amplifiers, processor: cat.processors, generator: cat.generators, driver: cat.drivers };
    const itemOf = (k) => (lists[kindOf(k)] || []).find((x) => x.id === idOf(k)) || null;
    const nameOf = (k) => {
      const it = itemOf(k);
      if (!it) return k;
      const p = parseGearKey(k);
      if (kindOf(k) !== 'enclosure' || it.factoryFitted) return it.model;
      const drv = [p.lfDriverId, p.mfDriverId, p.hfDriverId].filter(Boolean).map((id) => ((cat.drivers || []).find((x) => x.id === id) || {}).model).filter(Boolean);
      return drv.length ? `${it.model} (${drv.join(' + ')})` : it.model;
    };
    const measure = (p) => {
      const g = B.forPlan(p);
      if (!g) return null;
      try {
        const w = g.auto('safe');
        if (!w) return null;
        const an = g.analyse(w);
        return { db: Number(an.db10) || 0, issues: an.issues || [] };
      } catch (e) { return null; }
    };
    const base = measure(plan);
    if (!base) throw new Error('Le « Brancher tout » du jeu ne sait pas câbler ce mur tel qu\'il est.');

    const pieces = plan.pieces || [], items = plan.items || [];
    const nextUnit = (list, key) => Math.max(-1, ...list.filter((x) => x.key === key).map((x) => Number(x.unit) || 0)) + 1;
    // The width a box takes on the wall: its height when it lies on its side.
    const wide = (p) => { const e = itemOf(p.key); if (!e) return 500; return p.turn === 90 || p.turn === 270 ? e.heightMm : e.widthMm; };
    const rightEdge = pieces.length ? Math.max(...pieces.map((p) => p.x + wide(p))) : 0;
    const withPieces = (ps) => Object.assign({}, plan, { pieces: ps });
    const withItems = (is) => Object.assign({}, plan, { items: is });
    const cands = [];
    // `only` keeps the candidates asked for (Branchement asks for amplifiers).
    const add = (c) => { if (c.cents != null && (c.cents > 0 || (c.kind === 'hp' && c.cents === 0)) && (!only || only(c))) cands.push(c); };

    // Boxes already there: one more, on its shortest column.
    const keysOnWall = [...new Set(pieces.map((p) => p.key))];
    for (const k of keysOnWall) {
      const cols = new Map();
      for (const p of pieces) if (p.key === k) cols.set(p.x, (cols.get(p.x) || []).concat(p));
      const [x, col] = [...cols].sort((a, b) => a[1].length - b[1].length)[0];
      const top = col[col.length - 1];
      add({ kind: 'more', label: `1 ${nameOf(k)} de plus`, key: k, count: 1, cents: price(k), plan: withPieces([...pieces, { key: k, unit: nextUnit(pieces, k), turn: top.turn, back: !!top.back, x }]) });
    }
    // Every model on sale, alone in a new column.
    for (const e of cat.enclosures || []) {
      const k = encKey(e);
      if (keysOnWall.includes(k)) continue;
      add({ kind: 'new', label: `1 ${nameOf(k)}`, key: k, count: 1, cents: price(k), plan: withPieces([...pieces, { key: k, unit: 0, turn: 0, back: false, x: rightEdge + 20 }]) });
    }
    // Every box of one model replaced: another model of its family, or the
    // same box with other drivers.
    for (const k of keysOnWall) {
      const e = itemOf(k);
      if (!e) continue;
      const n = pieces.filter((p) => p.key === k).length;
      const alts = new Set();
      for (const o of cat.enclosures || []) if (o.family === e.family && o.id !== e.id) alts.add(encKey(o));
      for (const a of alts) {
        const c = price(a);
        add({ kind: 'swap', label: `${n} ${nameOf(k)} → ${n} ${nameOf(a)}`, key: a, count: n, cents: c == null ? null : c * n,
          plan: withPieces(pieces.map((p) => (p.key === k ? Object.assign({}, p, { key: a }) : p))) });
      }
      // The same boxes with other drivers: every driver that goes in, the
      // plan's or not (off plan the horn loses some dB, which a stronger
      // driver can win back). Only the drivers are bought: the old ones go
      // back to the garage.
      if (e.factoryFitted) continue;
      const cur = parseGearKey(k);
      for (const way of WAYS) {
        const per = wayCount(e, way), was = cur[`${way}DriverId`];
        if (per <= 0 || !was) continue;
        for (const dv of cat.drivers || []) {
          if (dv.id === was || !driverFits(e, way, dv)) continue;
          const ids = { lfDriverId: cur.lfDriverId, mfDriverId: cur.mfDriverId, hfDriverId: cur.hfDriverId, [`${way}DriverId`]: dv.id };
          const a = gearKey('enclosure', e.id, ids.lfDriverId, ids.mfDriverId, ids.hfDriverId);
          const dk = gearKey('driver', dv.id), each = price(dk), count = n * per;
          const off = way === 'lf' && fitOf(e, dv) === 'other';
          add({ kind: 'hp', from: k, boxes: n, label: `${n} ${nameOf(k)} : ${count} × ${dv.model} à la place${off ? ' (hors plan)' : ''}`, key: dk, box: a, count,
            cents: each == null ? (owned && (owned[dk] || 0) >= count ? 0 : null) : each * count,
            plan: withPieces(pieces.map((p) => (p.key === k ? Object.assign({}, p, { key: a }) : p))) });
        }
      }
    }
    // Rack gear: amplifiers, processor, generators.
    const like = (kind) => items.find((i) => kindOf(i.key) === kind) || items[0] || { x: 0, y: 0, z: 0, turn: 0 };
    const itemsOfKind = (kind) => [...new Set(items.filter((i) => kindOf(i.key) === kind).map((i) => i.key))];
    for (const [kind, label] of [['amplifier', 'ampli'], ['generator', 'groupe']]) {
      for (const it of lists[kind] || []) {
        const k = gearKey(kind, it.id);
        const at = like(kind);
        add({ kind: 'more', label: `1 ${label} ${it.model} de plus`, key: k, count: 1, cents: price(k), plan: withItems([...items, { key: k, unit: nextUnit(items, k), x: at.x, y: at.y, z: at.z, turn: at.turn || 0 }]) });
      }
    }
    for (const kind of ['amplifier', 'processor']) {
      for (const k of itemsOfKind(kind)) {
        const n = items.filter((i) => i.key === k).length;
        for (const it of lists[kind] || []) {
          const a = gearKey(kind, it.id);
          if (a === k) continue;
          const c = price(a);
          add({ kind: 'swap', label: `${n > 1 ? n + ' ' : ''}${nameOf(k)} → ${nameOf(a)}`, key: a, count: n, cents: c == null ? null : c * n,
            plan: withItems(items.map((i) => (i.key === k ? Object.assign({}, i, { key: a, unit: i.unit }) : i))) });
        }
      }
    }

    const out = [];
    let tick = now();
    for (const [i, c] of cands.entries()) {
      const m = measure(c.plan);
      if (m && m.db > base.db + 0.05) {
        const spare = owned ? Math.max(0, (owned[c.key] || 0) - [...pieces, ...items].filter((p) => p.key === c.key).length) : 0;
        const had = new Set(base.issues.map((x) => x.code));
        const need = purchaseLevel(c, lv.need);
        // Spares in the garage are not bought again: only the rest is paid.
        const used = Math.min(spare, c.count), cents = Math.round((c.cents / c.count) * (c.count - used));
        const gain = m.db - base.db;
        out.push({ plan: c.plan, kind: c.kind, label: c.label, key: c.key, from: c.from, box: c.box, boxes: c.boxes, count: c.count, cents, db: m.db, gain, perK: cents > 0 ? gain / (cents / 100000) : Infinity, spare: used,
          level: need, locked: need != null && myLevel != null && need > myLevel, newIssues: m.issues.filter((x) => !had.has(x.code)), issues: m.issues });
      }
      if (now() - tick > 30) { if (progress) progress(`${i + 1} achats essayés sur ${cands.length}…`, ((i + 1) / cands.length) * 100); if (breathe) await breathe(); tick = now(); }
    }
    return { base, tried: cands.length, options: out, myLevel, need: lv.need || null };
  }

  /*
   * adviseWall compares walls wired by the game's « Brancher tout », but a
   * player's wall is tuned (Branchement, or by hand), and the two disagree
   * on what a purchase is worth: on a real wall an amplifier announced at
   * +0.2 dB gave nothing once tuned, 6 low drivers announced at +1.5 gave
   * +0.8, and 12 other boxes announced at +1.6 gave +1.9. So the `limit`
   * best purchases by gain and by dB per galette, and whatever `picks`
   * (the advice card) names, are tuned and measured against the wall tuned
   * the same way; those that gain nothing tuned are dropped. `picks` is
   * asked again after each drop (an amplifier dropped lets the next one in),
   * `extra` more times at most. The rest keep the plain gain as an estimate
   * (tuned stays unset), set against the tuned wall so that its « passerait
   * à » stays on the same scale. tune(plan) → dB | null.
   */
  async function tuneOptions({ plan, options, tune, limit = 6, extra = 8, picks, progress }) {
    const base = await tune(plan);
    if (base == null) return { base: null, options, dropped: 0 };
    let opts = options.map((o) => Object.assign({}, o));
    let dropped = 0, n = 0;
    const tuneOne = async (o) => {
      if (o.tuned != null) return;
      if (progress) progress(++n);
      const t = await tune(o.plan);
      o.tuned = t != null;
      if (t == null) return;
      o.autoGain = o.gain;
      o.gain = t - base;
      o.db = t;
      o.perK = o.cents > 0 ? o.gain / (o.cents / 100000) : Infinity;
    };
    const open = opts.filter((o) => !o.locked);
    const first = new Set([...[...open].sort((a, b) => b.gain - a.gain).slice(0, limit), ...[...open].sort((a, b) => b.perK - a.perK).slice(0, limit)]);
    for (const o of first) await tuneOne(o);
    const prune = () => { const keep = opts.filter((o) => !(o.tuned && o.gain <= 0.05)); dropped += opts.length - keep.length; opts = keep; };
    prune();
    // The advice card's picks, until it names only measured ones.
    for (let left = extra; picks && left > 0;) {
      const todo = picks(opts).filter((o) => o.tuned == null).slice(0, left);
      if (!todo.length) break;
      for (const o of todo) await tuneOne(o);
      left -= todo.length;
      prune();
    }
    for (const o of opts) {
      if (o.tuned === false) delete o.tuned;
      if (!o.tuned) o.db = base + o.gain;
    }
    return { base, options: opts, dropped };
  }

  /*
   * The amplifier purchases that fix « ampli juste » (amp.weak: an amp whose
   * channels give its boxes less than they can take, so the wall plays
   * quieter). From adviseWall's options, amplifiers only and within the
   * player's level: those that leave the fewest weak amps first, then the
   * most dB per galette, one line per model. A purchase that leaves as many as before is louder
   * for another reason and belongs to Achats, not here.
   */
  function ampFixes(options, base) {
    const weakOf = (issues) => (issues || []).filter((i) => i.code === 'amp.weak').length;
    const had = weakOf(base.issues);
    if (!had) return [];
    return options
      .filter((o) => /^amplifier:/.test(o.key) && !o.locked)
      .map((o) => Object.assign({}, o, { weakLeft: weakOf(o.issues) }))
      .filter((o) => o.weakLeft < had)
      .sort((a, b) => a.weakLeft - b.weakLeft || b.perK - a.perK)
      // One line per model: adding it or swapping one in is the same advice.
      .filter((o, i, all) => all.findIndex((x) => x.key === o.key) === i)
      .slice(0, 3);
  }

  /*
   * Meilleur stack: the loudest wall built from nothing with the garage's own
   * gear, for each vehicle the player can take.
   *
   * Licences, trailers and vehicles follow the game's own rules (graphics and
   * the truck recap of the editor, read 17 Dec 2026): B is held by everyone; a
   * licence covers those listed under it; a trailer goes behind a van or a
   * rigid truck no heavier than it, and the pair needs BE, C1E or CE once the
   * trailer is over 750 kg (B stays B up to 3.5 t together).
   */
  const LICENCE_COVERS = { B: ['B'], BE: ['B', 'BE'], C1: ['B', 'C1'], C1E: ['B', 'BE', 'C1', 'C1E'], C: ['B', 'C1', 'C'], CE: ['B', 'BE', 'C1', 'C1E', 'C', 'CE'] };
  const canDrive = (held, code) => ['B', ...(held || [])].some((h) => (LICENCE_COVERS[h] || []).includes(code));
  const canTow = (v, t) => t.category === 'trailer' && (v.category === 'van' || v.category === 'rigid') && t.gvwKg <= v.gvwKg;
  function towLicence(v, t) {
    if (t.gvwKg <= 750) return v.licence;
    const n = v.gvwKg + t.gvwKg;
    switch (v.licence) {
      case 'B': return n <= 3500 ? 'B' : 'BE';
      case 'C1': return n <= 12000 ? 'C1E' : 'CE';
      case 'C': return 'CE';
      default: return v.licence;
    }
  }
  function coupleVehicles(v, t) {
    return Object.assign({}, v, {
      licence: towLicence(v, t), units: (v.units || 1) + (t.units || 1), gvwKg: v.gvwKg + t.gvwKg, weightKg: v.weightKg + t.weightKg,
      lengthMm: (v.lengthMm || 0) + (t.lengthMm || 0), widthMm: Math.max(v.widthMm || 0, t.widthMm || 0), heightMm: Math.max(v.heightMm || 0, t.heightMm || 0),
      cargoM3: v.cargoM3 == null && t.cargoM3 == null ? null : (v.cargoM3 || 0) + (t.cargoM3 || 0), bays: [...(v.bays || []), ...(t.bays || [])],
    });
  }
  /*
   * What the player can load: his own vehicles (not those lent out), those
   * for hire he may drive, and each of them with a trailer, his or hired.
   * `rows` are the garage's vehicle rows ({ vehicleId, lentTo }); `rentEur`
   * is what a day of hire costs for the parts that are not his.
   */
  function vehicleOptions({ vehicles, rows, held }) {
    const mine = new Map((rows || []).filter((r) => !r.lentTo).map((r) => [r.vehicleId, r]));
    const parts = [];
    for (const v of vehicles || []) {
      if (!(v.bays || []).length) continue;
      if (mine.has(v.id)) parts.push({ v, owned: true, rented: mine.get(v.id).mode === 'rented', until: mine.get(v.id).dueAt || null });
      else if (v.rentPerDayEur != null) parts.push({ v, owned: false });
    }
    const out = [];
    const add = (vehicle, label, ps) => {
      if (!canDrive(held, vehicle.licence)) return;
      out.push({ key: ps.map((p) => p.v.id).join('+'), label, vehicle, licence: vehicle.licence, category: vehicle.category,
        owned: ps.every((p) => p.owned), rented: ps.some((p) => p.rented), rentEur: ps.reduce((s, p) => s + (p.owned ? 0 : p.v.rentPerDayEur || 0), 0), parts: ps });
    };
    const bases = parts.filter((p) => p.v.category !== 'trailer'), trailers = parts.filter((p) => p.v.category === 'trailer');
    for (const b of bases) {
      add(b.v, b.v.model, [b]);
      for (const t of trailers) if (canTow(b.v, t.v)) add(coupleVehicles(b.v, t.v), `${b.v.model} + ${t.v.model}`, [b, t]);
    }
    return out;
  }
  /*
   * Where a stack goes: one row per model of box, touching and centred, the
   * low boxes at the bottom (sub, kick, mid, top). The game piles pieces whose
   * place overlaps in the order of the list, so a row wider than 8 m carries
   * on above itself. Laid out so, the boxes of a player's own wall gave the
   * same dB as his wall. The rack sits behind the wall, the generator 27 m
   * away, as in the walls the game builds.
   */
  const STACK_CENTRE = 8464, STACK_ROW_MM = 8000;
  const FAMILY_ORDER = { sub: 0, kick: 1, mid: 2, top: 3 };
  function stackLayout(cnt, encOf) {
    const kindOf = (k) => String(k).split(':')[0], idOf = (k) => Number(String(k).split(':')[1]);
    const keys = Object.keys(cnt).filter((k) => cnt[k] > 0);
    const encs = keys.filter((k) => kindOf(k) === 'enclosure' && encOf(idOf(k)))
      .sort((a, b) => (FAMILY_ORDER[encOf(idOf(a)).family] ?? 9) - (FAMILY_ORDER[encOf(idOf(b)).family] ?? 9) || encOf(idOf(b)).widthMm - encOf(idOf(a)).widthMm || (a < b ? -1 : 1));
    const pieces = [], items = [];
    for (const k of encs) {
      const w = encOf(idOf(k)).widthMm || 500, per = Math.max(1, Math.floor(STACK_ROW_MM / w));
      for (let u = 0; u < cnt[k]; u += per) {
        const n = Math.min(per, cnt[k] - u), x0 = STACK_CENTRE - (n * w) / 2;
        for (let i = 0; i < n; i++) pieces.push({ key: k, unit: u + i, turn: 0, back: false, x: Math.round(x0 + i * w) });
      }
    }
    let rackY = 0;
    for (const k of keys) {
      for (let u = 0; u < cnt[k]; u++) {
        if (kindOf(k) === 'amplifier') { items.push({ key: k, unit: u, x: STACK_CENTRE - 269, z: -1635, y: rackY, turn: 180 }); rackY += 240; }
        else if (kindOf(k) === 'processor') items.push({ key: k, unit: u, x: STACK_CENTRE + 410, z: -1620, y: 0, turn: 180 });
        else if (kindOf(k) === 'generator') items.push({ key: k, unit: u, x: STACK_CENTRE + 24, z: -27000, y: 0, turn: 0 });
      }
    }
    return { v: 2, pieces, items };
  }
  /*
   * The search. Adding gear piece by piece from an empty wall stalls (a sub
   * alone brings nothing until its amp and the processor are there: 129.0 dB
   * against 131.3 for the player's own wall), so it goes the other way: all
   * the gear on one generator and one processor; then, while it does not fit,
   * off with the piece that costs the fewest dB for the room it takes; then
   * off with what plays nothing or costs dB, on with what still fits and adds
   * dB, other generator or processor. Each vehicle keeps the best of every
   * stack found that fits it (a smaller truck's answer can beat the free one).
   * measure(cnt) → { db, wiring } | null; fits(vehicle, cnt) → the game's
   * load check; share(vehicle, key) → the room one piece takes, 0 to 1.
   */
  async function bestStack({ inv, vehicles, measure, fits, share, progress, breathe, now }) {
    const clock = now || (() => Date.now());
    const kindOf = (k) => String(k).split(':')[0];
    const keys = Object.keys(inv).filter((k) => inv[k] > 0);
    const gens = keys.filter((k) => kindOf(k) === 'generator'), procs = keys.filter((k) => kindOf(k) === 'processor');
    const single = (k) => kindOf(k) === 'generator' || kindOf(k) === 'processor';
    const memo = new Map();
    const sig = (c) => Object.keys(c).filter((k) => c[k] > 0).sort().map((k) => k + '=' + c[k]).join(',');
    const m = (c) => { const s = sig(c); if (!memo.has(s)) memo.set(s, measure(c)); return memo.get(s); };
    let tick = clock();
    const pause = async () => { if (breathe && clock() - tick > 30) { await breathe(); tick = clock(); } };
    const ok = (v, c) => !v || fits(v, c).ok;
    const minus = (c, k) => { const r = Object.assign({}, c); r[k] -= 1; if (!r[k]) delete r[k]; return r; };
    const plus = (c, k) => Object.assign({}, c, { [k]: (c[k] || 0) + 1 });

    async function search(v, gen, proc) {
      let cnt = {};
      for (const k of keys) if (!single(k)) cnt[k] = inv[k];
      cnt[gen] = 1;
      if (proc) cnt[proc] = 1;
      let cur = m(cnt);
      // Make it fit: the cheapest dB for the room freed.
      while (!ok(v, cnt)) {
        let pick = null;
        for (const k of Object.keys(cnt)) {
          if (k === gen) continue;
          const c = minus(cnt, k), r = m(c);
          const score = ((r ? r.db : 0) - (cur ? cur.db : 0)) / Math.max(1e-6, share(v, k));
          if (!pick || score > pick.score) pick = { c, r, score };
        }
        await pause();
        if (!pick) return null;
        cnt = pick.c; cur = pick.r;
      }
      if (!cur) return null;
      // Then better: strictly louder first; else lighter for the same dB.
      for (;;) {
        let up = null, same = null;
        const tryC = (c, removal) => {
          if (!ok(v, c)) return;
          const r = m(c);
          if (!r) return;
          if (r.db > cur.db + 0.05 && (!up || r.db > up.r.db)) up = { c, r };
          else if (removal && r.db >= cur.db - 1e-9 && !same) same = { c, r };
        };
        for (const k of Object.keys(cnt)) if (k !== gen) tryC(minus(cnt, k), true);
        for (const k of keys) if (!single(k) && (cnt[k] || 0) < inv[k]) tryC(plus(cnt, k), false);
        for (const k of keys) {
          if (!single(k) || cnt[k]) continue;
          const c = Object.assign({}, cnt);
          for (const o of (kindOf(k) === 'generator' ? gens : procs)) delete c[o];
          c[k] = 1;
          tryC(c, false);
        }
        await pause();
        const next = up || same;
        if (!next) break;
        cnt = next.c; cur = next.r;
      }
      return { cnt, db: cur.db, wiring: cur.wiring };
    }

    async function bestFor(v) {
      let best = null;
      for (const g of gens) for (const p of procs.length ? procs : [null]) {
        const r = await search(v, g, p);
        if (r && (!best || r.db > best.db)) best = r;
      }
      return best;
    }

    const pool = [];
    const free = gens.length ? await bestFor(null) : null;
    if (free) pool.push(free);
    const out = [];
    for (const [i, v] of (vehicles || []).entries()) {
      if (progress) progress(i, vehicles.length, v);
      let best = free && ok(v, free.cnt) ? free : gens.length ? await bestFor(v) : null;
      if (best && !pool.includes(best)) pool.push(best);
      out.push({ vehicle: v, best });
      await pause();
    }
    // Each vehicle: the loudest stack found that fits it.
    for (const o of out) for (const s of pool) if (ok(o.vehicle, s.cnt) && (!o.best || s.db > o.best.db + 1e-9)) o.best = s;
    for (const o of out) if (o.best) o.check = fits(o.vehicle, o.best.cnt);
    return out;
  }
  /*
   * The search compares walls wired by the game's « Brancher tout », which is
   * quick but not what a wall plays once Branchement has tuned it: a processor
   * whose cuts are tuned gains more than one left in auto, so the order can
   * flip (checked on a player's wall: 133.9 dB plain, 135.2 tuned, against
   * 134.3 and 135.0 for the stack found without a processor). So the best
   * stacks found, the gear of the player's own walls (cut down to what the
   * garage holds) and each of them with a processor are tuned the way
   * Branchement does: the `limit` loudest plain ones, and each vehicle's own
   * best; each
   * vehicle then takes the loudest tuned one that fits it. tune(cnt) →
   * { db, wiring } | null.
   */
  async function polishStacks({ out, extras, inv, measure, fits, tune, limit = 6, progress }) {
    const sig = (c) => Object.keys(c).filter((k) => c[k] > 0).sort().map((k) => k + '=' + c[k]).join(',');
    const procs = Object.keys(inv).filter((k) => /^processor:/.test(k) && inv[k] > 0);
    const seen = new Map();
    const offer = (c) => {
      const cnt = {};
      for (const k of Object.keys(c)) { const n = Math.min(c[k] || 0, inv[k] || 0); if (n > 0) cnt[k] = n; }
      if (!Object.keys(cnt).some((k) => /^generator:/.test(k)) || seen.has(sig(cnt))) return;
      const r = measure(cnt);
      if (r) seen.set(sig(cnt), { cnt, auto: r.db });
    };
    for (const c of [...out.filter((o) => o.best).map((o) => o.best.cnt), ...(extras || [])]) {
      offer(c);
      if (!Object.keys(c).some((k) => /^processor:/.test(k))) for (const p of procs) offer(Object.assign({}, c, { [p]: 1 }));
    }
    // The loudest ones, and each vehicle's own best (so every row is tuned).
    const picks = [...seen.values()].sort((a, b) => b.auto - a.auto).slice(0, limit);
    for (const o of out) if (o.best && !picks.some((p) => sig(p.cnt) === sig(o.best.cnt))) picks.push({ cnt: o.best.cnt, auto: o.best.db });
    const done = [];
    for (const [i, p] of picks.entries()) {
      if (progress) progress(i, picks.length);
      const t = await tune(p.cnt);
      if (t) done.push({ cnt: p.cnt, db: t.db, wiring: t.wiring, auto: p.auto, tuned: true });
    }
    for (const o of out) {
      for (const t of done) if (fits(o.vehicle, t.cnt).ok && (!o.best || !o.best.tuned || t.db > o.best.db + 1e-9)) o.best = t;
      if (o.best) o.check = fits(o.vehicle, o.best.cnt);
    }
    return out;
  }

  // The game's save is a compare-and-set: it sends, with the new plan, a
  // fingerprint of the plan it last loaded, so a save made from a stale copy
  // is refused rather than overwriting a change made elsewhere. These are the
  // game's own two functions (fieldWall), rewritten: the text it fingerprints
  // leaves out an absent wiring and an empty item list, and the fingerprint
  // is 32-bit FNV-1a with the text's length.
  function planText(plan) {
    return JSON.stringify(plan.wiring ? [plan.pieces, plan.items, plan.wiring] : (plan.items || []).length ? [plan.pieces, plan.items] : plan.pieces);
  }
  /*
   * The editor of « Ton terrain » keeps the wall being edited in a draft
   * (pts_field_draft_<player>), and says « Enregistré » when the draft's plan
   * is the text it last saved. It writes that draft only while it is open in
   * « Ton terrain »: a party's setup uses the same editor but never writes it,
   * so anywhere else the draft is whatever was left the last time. Such a
   * leftover blocked a save from a party's setup page that the game itself
   * showed as « Enregistré ». So a draft counts only where it is live, and only
   * while it is still about the wall the server holds: once the wall moved on,
   * the editor replaces the draft by itself (« modifié ailleurs ») and keeps
   * the edits in its undo history.
   */
  function draftBlocks(draft, wallId, serverPlan, path) {
    if (!/^\/terrain\/?$/.test(path || '')) return false;
    if (!draft || !draft.current || String(draft.current.id) !== String(wallId) || !draft.plan || typeof draft.saved !== 'string') return false;
    if (serverPlan && planText(serverPlan) !== draft.saved) return false;
    return planText(draft.plan) !== draft.saved;
  }
  // The game's own test of « the same wall »: keys in any order.
  function samePlan(a, b) {
    const t = (p) => JSON.stringify([p.pieces, p.items, p.wiring == null ? null : p.wiring], (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : +(x > y)))) : v));
    return t(a) === t(b);
  }
  function planFingerprint(plan) {
    const t = planText(plan);
    let h = 2166136261;
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
    return `${(h >>> 0).toString(36)}.${t.length.toString(36)}`;
  }
  // Only the wiring changes: the pieces and what is placed stay as saved.
  function withWiring(plan, wiring) {
    return Object.assign({}, plan, { wiring });
  }

  // The twelve tools in four groups: the wall, the party, finding a spot, the watch.
  const GROUPS = [
    { id: 'mur', label: 'Mon mur', tabs: ['cablage', 'stack', 'achats', 'classement', 'devis'] },
    { id: 'teuf', label: 'Ma teuf', tabs: ['styles', 'buvette', 'meteo'] },
    { id: 'spot', label: 'Trouver un spot', tabs: ['spots', 'oasis', 'zones'] },
    { id: 'veille', label: 'Veille', tabs: ['veille'] },
  ];
  const groupOf = (tab) => (GROUPS.find((g) => g.tabs.includes(tab)) || GROUPS[0]).id;

  // Where the toolbox button goes: the box holding the game's phone, which
  // sits top right on the map and during a party alike (the bars differ, the
  // phone is the same). The button goes first inside it: the box is what the
  // bar pushes to the right, so a sibling before it would land on the left.
  // Null: no phone on this page.
  function dockTarget(doc) {
    const ctl = doc.querySelector('.phone-ctl');
    if (ctl) return ctl;
    const b = doc.querySelector('button.phone-btn');
    return b ? b.parentElement : null;
  }
  // A moved panel stays reachable: its header's first 120 px and 40 px of
  // height stay on screen, whatever the window became since.
  function clampPanel(pos, size, view) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
    const c = (v, hi) => Math.max(0, Math.min(Math.max(0, hi), v));
    return { x: c(pos.x, view.w - 120), y: c(pos.y, view.h - 40) };
  }

  /*
   * What Branchement says first, from three levels: the wiring as it is, the
   * best prudent one and the best « à fond » one (null when none). A wall the
   * game wired « à fond » can already beat every prudent wiring: then the
   * answer is never the quieter one, and « à fond » is offered only if it
   * beats what plays now.
   */
  function wiringVerdict(cur, safe, full) {
    const eps = 0.05, top = Math.max(cur, safe);
    const kind = safe > cur + eps ? 'better' : cur > safe + eps ? 'louder' : 'same';
    const hasFull = full != null && full > top + eps;
    return { kind, show: kind === 'better' ? 'opt_safe' : hasFull ? 'opt_full' : 'current', full: hasFull };
  }

  /*
   * What a party brings in. The game keeps only the last three parties in
   * its history, so the script keeps every one it sees. The donations are
   * worked out by the server (a minimum fee a head, then more with the mood
   * and each one's generosity), so the forecast reads them per head off the
   * player's own parties: the average for the middle figure, the lowest and
   * the highest for the range, never under the minimum fee.
   */
  function mergeHistory(kept, items) {
    const byId = new Map((kept || []).map((x) => [x.id, x]));
    for (const p of items || []) {
      const r = p && p.result;
      if (!r || !Number.isFinite(r.visitors)) continue;
      byId.set(p.id, { id: p.id, at: Date.parse(p.liveStartAt) || 0, durationMin: p.durationMin, visitors: r.visitors, donationsCents: r.donationsCents || 0,
        costsCents: r.costsCents || 0, wearCents: r.wearCents || 0, finesCents: r.finesCents || 0, netCents: r.netCents, moodAvg: r.moodAvg });
    }
    return [...byId.values()].sort((a, b) => b.at - a.at).slice(0, 200);
  }
  function donationPerHead(hist, floorCents) {
    const ok = (hist || []).filter((h) => h.visitors > 0);
    if (!ok.length) return null;
    const each = ok.map((h) => Math.max(floorCents, h.donationsCents / h.visitors));
    const avg = Math.max(floorCents, ok.reduce((a, h) => a + h.donationsCents, 0) / ok.reduce((a, h) => a + h.visitors, 0));
    return { n: ok.length, avg, lo: Math.min(...each), hi: Math.max(...each) };
  }
  function forecastGain(expected, costCents, per) {
    const mid = (expected.min + expected.max) / 2;
    return { lo: Math.round(expected.min * per.lo - costCents), mid: Math.round(mid * per.avg - costCents), hi: Math.round(expected.max * per.hi - costCents) };
  }

  /*
   * The advice: the few purchases worth reading first. The best value for
   * money within the budget, and the biggest gain too if it is not among
   * them; loudest first.
   */
  function pickAdvice(options, budgetCents, showLocked, n = 3) {
    const fits = (options || []).filter((o) => o.cents <= budgetCents && (showLocked || !o.locked));
    if (!fits.length) return [];
    const pick = [...fits].sort((a, b) => b.perK - a.perK).slice(0, n);
    const big = fits.reduce((a, b) => (b.gain > a.gain ? b : a));
    if (!pick.includes(big)) pick[pick.length - 1] = big;
    return [...new Set(pick)].sort((a, b) => b.gain - a.gain);
  }

  // One purchase said in words: what to do, and why it plays louder.
  function adviceText(o, ctx) {
    const cat = ctx.cat || {}, loss = Number.isFinite(ctx.offPlanDb) ? ctx.offPlanDb : 3;
    const f1 = (v) => v.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const drv = (id) => (cat.drivers || []).find((d) => d.id === id) || null;
    const why = [`Ton mur passerait à ${f1(o.db)} dB.`];
    let head;
    if (o.kind === 'hp' && o.from) {
      const was = parseGearKey(o.from), now = parseGearKey(o.box || o.from), enc = (cat.enclosures || []).find((e) => e.id === was.itemId) || {};
      const way = WAYS.find((w) => was[`${w}DriverId`] !== now[`${w}DriverId`]) || 'lf';
      const oldD = drv(was[`${way}DriverId`]), newD = drv(now[`${way}DriverId`]) || drv(parseGearKey(o.key).itemId) || {};
      const n = o.boxes || Math.max(1, Math.round(o.count / Math.max(1, wayCount(enc, way))));
      const what = way === 'lf' ? 'les HP' : way === 'mf' ? 'les médiums' : 'les moteurs d\'aigu';
      head = `Change ${what} de tes ${n} ${enc.model || 'caissons'} pour des ${newD.model || '?'}`;
      const more = oldD && newD.powerAesW > oldD.powerAesW ? `il encaisse ${newD.powerAesW} W au lieu de ${oldD.powerAesW} W` : '';
      if (way === 'lf' && enc.id != null && fitOf(enc, newD) === 'other') why.push(`Ce HP n'est pas prévu par le plan (−${String(loss).replace('.', ',')} dB)${more ? `, mais ${more}` : ''}.`);
      else if (more) why.push(more[0].toUpperCase() + more.slice(1) + '.');
      if (oldD && newD.sensitivityDb != null && oldD.sensitivityDb != null && newD.sensitivityDb !== oldD.sensitivityDb) {
        const d = newD.sensitivityDb - oldD.sensitivityDb;
        why.push(`Sa sensibilité : ${d > 0 ? '+' : '−'}${f1(Math.abs(d))} dB.`);
      }
    } else if (o.kind === 'more') {
      head = 'Ajoute ' + String(o.label).replace(/ de plus$/, '');
      if (/^enclosure:/.test(o.key)) why.push('Il va sur la colonne la plus courte de ce modèle.');
      else if (/^amplifier:/.test(o.key)) why.push('Il donne plus de puissance à tes caissons : le « Brancher tout » en alimente davantage, ou les pousse plus fort.');
      else if (/^generator:/.test(o.key)) why.push('Il donne plus de courant à tes amplis.');
    } else if (o.kind === 'new') {
      head = `Ajoute ${o.label} (nouveau modèle)`;
      why.push('Il va dans une nouvelle colonne, à droite du mur.');
    } else {
      head = 'Remplace ' + String(o.label).replace(' → ', ' par ');
    }
    if (o.spare > 0) why.push(`${o.spare} déjà dans ton garage, non payé${o.spare > 1 ? 's' : ''}.`);
    if (o.locked && o.level) why.push(`Il faut le niveau ${o.level}.`);
    if (o.newIssues && o.newIssues.length && ctx.issuesText) why.push(`À surveiller : ${ctx.issuesText({ issues: o.newIssues })}.`);
    return { head, why: why.join(' ') };
  }

  const Lib = { canDrive, canTow, towLicence, coupleVehicles, vehicleOptions, stackLayout, bestStack, polishStacks, tuneOptions, purchaseLevel, GROUPS, groupOf, dockTarget, clampPanel, wiringVerdict, draftBlocks, samePlan, ampFixes, loadGameModulesWith, mergeHistory, donationPerHead, forecastGain, pickAdvice, adviceText, planText, planFingerprint, withWiring, distM, segDistM, villeFactor, verdictOf, subCell, subWindow, wxZone, flatten, diffConfig, makeIndex, GRID, tileOf, tileKey, tileBox, tilesIn, tilePad, accessClass, overpassQuery, joinRings, polyOf, parseOverpass, fillPolys, computeTileSteps, computeTile, encodeTile, decodeTile, tileCell, spotRules, carryM, judgeCell, rankSpots, makeWireLib, makeModuleLoader, gameModuleUrls, bindGame, optimiseWall, findPricer, adviseWall, gearKey, findLevels, driverFits, findCabSpec, bestDrivers, rankVariants, pickVariants };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Lib;
    return;
  }

  // ---------------------------------------------------------------- plumbing

  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  /*
   * Firefox (and Zen) run the script in a sandbox next to the page, behind
   * Xray wrappers: the page's MapLibre may not read an object or call a
   * function the sandbox made. Everything handed to the page goes through
   * toPage / fnToPage, and everything read from it that is more than a
   * string goes through fromPage. In Chrome the script runs in the page
   * itself, these globals do not exist, and all three are the identity.
   *
   * The data crossings are a JSON round trip, written by one side and parsed
   * by the other, rather than cloneInto: cloneInto refuses ("Permission
   * denied to access object") any structure holding a single object of the
   * page's, such as the font array read from the map's style and put back
   * into a layer. A round trip cannot carry anything but fresh data.
   */
  const SANDBOXED = typeof cloneInto === 'function' && typeof exportFunction === 'function';
  const toPage = (o) => (SANDBOXED ? W.JSON.parse(JSON.stringify(o)) : o);
  const fromPage = (o) => (SANDBOXED && o != null ? JSON.parse(W.JSON.stringify(o)) : o);
  const fnToPage = (f) => (SANDBOXED ? exportFunction(f, W) : f);
  const GAP_MS = 500;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // A pause that lets the page breathe without a timer: browsers hold a
  // background tab's timers to one a second, which made a slice of 40 ms
  // cost a second whenever the player looked at another tab.
  const breathe = () => (typeof MessageChannel === 'function'
    ? new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); })
    : sleep(0));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const qs = (o) => '?' + new URLSearchParams(o).toString();
  const euro = (cents) => (cents / 100).toLocaleString('fr-FR', { maximumFractionDigits: 0 });
  const km = (v) => (v == null ? '—' : v.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' km');
  const m = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v).toLocaleString('fr-FR') + ' m');
  const shortWhen = (ms) => new Date(ms).toLocaleString('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const when = (ms) => new Date(ms).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  const store = {
    get: (k, d) => { try { return JSON.parse(GM_getValue(k, 'null')) ?? d; } catch { return d; } },
    set: (k, v) => GM_setValue(k, JSON.stringify(v)),
  };

  let lastCall = 0;
  async function api(path, body, method = 'POST') {
    const wait = Math.max(0, lastCall + GAP_MS - Date.now());
    lastCall = Date.now() + wait;
    if (wait) await sleep(wait);
    // The page's own fetch: in Firefox a sandbox fetch is sent as the
    // extension, not as the logged-in page. The text is parsed here so the
    // script works on its own objects.
    const r = await W.fetch(path, toPage(body === undefined
      ? { credentials: 'same-origin' }
      : { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    if (!r.ok) {
      // The game says why it refused: keep its words, or a 400 is a dead end.
      const t = await r.text().catch(() => '');
      let why = '';
      try {
        const j = JSON.parse(t);
        why = [j.error, j.message, j.key, j.code, j.reason].filter((x) => typeof x === 'string').join(' · ');
        if (!why && Array.isArray(j.problems)) why = j.problems.map((x) => x.key || x).join(', ');
      } catch { why = t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); }
      const err = new Error(`${path.split('?')[0]} : ${r.status}${why ? ' (' + why.slice(0, 200) + ')' : ''}`);
      err.status = r.status;
      err.why = why;
      throw err;
    }
    return JSON.parse(await r.text());
  }

  // The public Overpass servers are often full (502/504/429) or broken (an
  // HTML error page, sometimes with status 200).
  //
  // overpass-api.de answers 406 to a request whose User-Agent is missing or
  // generic, which is what Tampermonkey sends from Firefox-based browsers:
  // it asks clients to name themselves, so the script does. Measured: the
  // same query is refused with no User-Agent and accepted with this one.
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
  const OVERPASS_UA = 'posetonson-tools/0.16.0 (userscript Tampermonkey)';
  class OverpassError extends Error {
    constructor(message, final) { super(message); this.final = final; }
  }
  function overpassOnce(url, query) {
    const host = new URL(url).host;
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'POST',
        url,
        data: 'data=' + encodeURIComponent(query),
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': OVERPASS_UA },
        timeout: 120000,
        onload: (r) => {
          const t = r.responseText || '';
          // A server whose database is missing stays broken for hours: no
          // point asking it again in the next round.
          if (/open64|osm3s_osm_base|Dispatcher_Client/.test(t)) return reject(new OverpassError(`${host} : base de données en panne`, true));
          if (r.status === 406) return reject(new OverpassError(`${host} a refusé la requête (406)`, true));
          if (r.status === 429) return reject(new OverpassError(`${host} : trop de requêtes, il faut attendre`));
          if (r.status === 502 || r.status === 503 || r.status === 504) return reject(new OverpassError(`${host} saturé (${r.status})`));
          if (r.status !== 200) return reject(new OverpassError(`${host} a répondu ${r.status}`));
          if (!t.trimStart().startsWith('{')) return reject(new OverpassError(`${host} : ${(t.match(/Error<\/strong>:\s*([^<]{0,120})/) || [, 'réponse illisible'])[1]}`));
          try { resolve(JSON.parse(t)); } catch (e) { reject(e); }
        },
        onerror: () => reject(new OverpassError(`${host} injoignable`)),
        ontimeout: () => reject(new OverpassError(`${host} a mis trop de temps`)),
      });
    });
  }
  // Four rounds over the servers still worth asking, waiting 10, 20 then 40 s
  // between rounds: the backoff overpass-api.de asks for when it is full.
  // onTry(host, round) before each request, onTry(null, round, seconds)
  // before each wait.
  async function overpass(query, onTry) {
    const last = new Map();
    const dead = new Set();
    for (let round = 0; round < 4; round++) {
      if (round) {
        const wait = 10 * 2 ** (round - 1);
        if (onTry) onTry(null, round, wait);
        await sleep(wait * 1000);
      }
      for (const url of OVERPASS) {
        if (dead.has(url)) continue;
        if (onTry) onTry(new URL(url).host, round);
        try { return await overpassOnce(url, query); } catch (e) {
          last.set(url, e.message);
          if (e.final) dead.add(url);
        }
      }
      if (dead.size === OVERPASS.length) break;
    }
    throw new Error('Aucun serveur OpenStreetMap n\'a répondu. Réessaie dans quelques minutes. (' + [...last.values()].join(' ; ') + ')');
  }

  // The game keeps its MapLibre map in a React ref; there is no global. Walk up
  // the fibers from the map's container until a hook holds it.
  let mapCache = null;
  function getMap() {
    if (mapCache && mapCache.getContainer().isConnected) return mapCache;
    const el = W.document.querySelector('.maplibregl-map');
    if (!el) return null;
    const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
    const isMap = (o) => o && typeof o === 'object' && typeof o.getCanvas === 'function' && typeof o.project === 'function';
    let f = fk && el[fk];
    for (let depth = 0; f && depth < 80; depth++, f = f.return) {
      let h = f.memoizedState;
      for (let i = 0; h && i < 80; i++, h = h.next) {
        const v = h.memoizedState;
        if (isMap(v)) return (mapCache = v);
        if (v && typeof v === 'object' && 'current' in v && isMap(v.current)) return (mapCache = v.current);
      }
      if (isMap(f.stateNode)) return (mapCache = f.stateNode);
    }
    return null;
  }

  // Overlays survive a style reload: each one is a function re-run on
  // `style.load` and on demand.
  const overlays = new Map();
  let overlayHooked = false;
  function setOverlay(name, draw) {
    const map = getMap();
    if (!map) return false;
    if (draw) overlays.set(name, draw); else overlays.delete(name);
    if (!overlayHooked) {
      overlayHooked = true;
      map.on('style.load', fnToPage(() => overlays.forEach((d) => d(map))));
      map.on('moveend', fnToPage(() => overlays.forEach((d, n) => n === 'zones' && d(map))));
    }
    if (draw) draw(map);
    else clearSource(map, 'ptst-' + name);
    return true;
  }
  // `below`: a layer id to slide under when it exists, so the empty-zones
  // fill never covers the numbered points drawn on top of it.
  function putSource(map, id, data, layers, below) {
    const src = map.getSource(id);
    if (src) src.setData(toPage(data)); else map.addSource(id, toPage({ type: 'geojson', data }));
    for (const l of layers) if (!map.getLayer(l.id)) map.addLayer(toPage(Object.assign({ source: id }, l)), below && map.getLayer(below) ? below : undefined);
  }
  function clearSource(map, id) {
    for (const l of fromPage(map.getStyle().layers).reverse()) if (l.source === id) map.removeLayer(l.id);
    if (map.getSource(id)) map.removeSource(id);
  }
  function styleFont(map) {
    const l = fromPage(map.getStyle().layers).find((x) => x.type === 'symbol' && x.layout && Array.isArray(x.layout['text-font']));
    return l ? l.layout['text-font'] : null;
  }
  const rect = (b, props) => ({ type: 'Feature', properties: props || {}, geometry: { type: 'Polygon', coordinates: [[[b.w, b.s], [b.e, b.s], [b.e, b.n], [b.w, b.n], [b.w, b.s]]] } });
  const line = (pts, props) => ({ type: 'Feature', properties: props || {}, geometry: { type: 'LineString', coordinates: pts } });
  const point = (lng, lat, props) => ({ type: 'Feature', properties: props || {}, geometry: { type: 'Point', coordinates: [lng, lat] } });
  function flyTo(lat, lng, zoom) {
    const map = getMap();
    if (map) map.flyTo(toPage({ center: [lng, lat], zoom: zoom || 13 }));
  }

  // Shared game data, loaded once and refreshed on demand.
  const data = { spots: null, shared: null, config: null, phone: null };
  async function loadSpots(force) {
    if (!data.spots || force) {
      const r = await api('/api/spots');
      data.spots = r.spots || [];
      data.shared = r.shared || [];
    }
    return data.spots;
  }
  const spotName = (s) => (s.result && s.result.near ? `${s.result.near.name} (${km(s.result.near.km)})` : `spot ${s.id}`);

  // ---------------------------------------------------------------- UI shell

  const CSS = `
:host{all:initial}
*{box-sizing:border-box;min-width:0}
.btn-open{position:fixed;left:50%;top:44px;transform:translateX(-50%);z-index:2147483000;height:40px;padding:0 14px;touch-action:none;user-select:none;border-radius:22px;border:1px solid #3a2f55;background:#15101f;color:#e9e4f5;font:600 14px/1 system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 16px #0008;display:flex;align-items:center;gap:8px}
.btn-open:hover,.btn-open:focus-visible{border-color:#c4f82a;outline:none}
.btn-open.dragging{cursor:grabbing;border-color:#c4f82a}
.panel header{cursor:grab;touch-action:none;user-select:none}
.panel.moving header{cursor:grabbing}
.badge{background:#c4f82a;color:#15101f;border-radius:10px;padding:2px 7px;font-size:12px}
.panel{position:fixed;left:12px;top:64px;bottom:12px;width:min(700px,calc(100vw - 24px));z-index:2147483001;background:#120d1b;color:#e9e4f5;border:1px solid #3a2f55;border-radius:12px;box-shadow:0 10px 40px #000a;display:flex;flex-direction:column;font:14px/1.45 system-ui,sans-serif}
.panel.wide{width:min(1000px,calc(100vw - 24px))}
.panel[hidden]{display:none}
header{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #2a2140}
header b{font-size:15px;flex:1}
.x{background:none;border:0;color:#b8afcc;font-size:22px;width:40px;height:40px;cursor:pointer;border-radius:8px}
.x:hover,.x:focus-visible{background:#221a33;color:#fff;outline:none}
nav{display:flex;gap:4px;padding:8px 8px 0;overflow-x:auto;border-bottom:1px solid #2a2140}
nav button{flex:none;background:none;border:0;border-bottom:3px solid transparent;color:#b8afcc;font:600 13px system-ui,sans-serif;padding:8px 10px;cursor:pointer}
nav button[aria-selected=true]{color:#fff;border-bottom-color:#c4f82a}
nav button:focus-visible{outline:2px solid #c4f82a}
.body{flex:1;overflow:auto;padding:12px}
h3{margin:0 0 6px;font-size:15px}
p{margin:0 0 10px;color:#cfc8de}
.muted{color:#9d93b3;font-size:13px}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}
label{display:flex;gap:6px;align-items:center;color:#d8d1e6}
select,input[type=number]{background:#1c1529;color:#fff;border:1px solid #3a2f55;border-radius:6px;padding:6px 8px;font:14px system-ui,sans-serif;max-width:100%}
input[type=checkbox]{accent-color:#c4f82a;width:16px;height:16px}
.go{background:#c4f82a;color:#15101f;border:0;border-radius:8px;padding:9px 14px;font:700 14px system-ui,sans-serif;cursor:pointer;min-height:40px}
.go:disabled{opacity:.5;cursor:default}
.ghost{background:#1c1529;color:#e9e4f5;border:1px solid #3a2f55;border-radius:8px;padding:8px 12px;font:600 13px system-ui,sans-serif;cursor:pointer;min-height:36px}
.go:focus-visible,.ghost:focus-visible{outline:2px solid #fff}
.wrap{overflow-x:auto;margin:0 -12px;padding:0 12px}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{padding:5px 5px;border-bottom:1px solid #251d38;text-align:left;white-space:nowrap}
th{color:#9d93b3;font-weight:600;cursor:default}
th.sort{cursor:pointer}
th.sort:hover{color:#fff}
td.num,th.num{text-align:right}
tr.click{cursor:pointer}
tr.click:hover td{background:#1c1529}
tr.best td{background:#24331033}
.good{color:#c4f82a}.warn{color:#ffb547}.bad{color:#ff6b6b}.cool{color:#7cc7ff}
.pill{display:inline-block;border-radius:10px;padding:1px 7px;font-size:12px;background:#251d38}
.msg{padding:8px 10px;border-radius:8px;background:#1c1529;margin-bottom:10px}
.msg.err{background:#3a1520;color:#ffd0d6}
.wx td{text-align:center;padding:4px}
.wx .cell{border-radius:6px;padding:4px 2px;line-height:1.25}
code{background:#1c1529;padding:1px 5px;border-radius:4px}
.sub{display:flex;gap:6px;padding:8px 10px;border-bottom:1px solid #2a2140;flex-wrap:wrap}
.sub[hidden]{display:none}
.sub button{background:#1c1529;border:1px solid #3a2f55;color:#cfc8de;border-radius:16px;padding:5px 12px;font:600 13px system-ui,sans-serif;cursor:pointer}
.sub button[aria-selected=true]{background:#c4f82a;border-color:#c4f82a;color:#15101f}
.sub button:focus-visible{outline:2px solid #fff}
.lead{font-size:14px;color:#e9e4f5;margin:0 0 12px}
.answer{background:#1a1426;border:1px solid #3a2f55;border-left:4px solid #c4f82a;border-radius:10px;padding:12px 14px;margin:0 0 14px}
.answer h4{margin:0 0 8px;font-size:15px;color:#fff}
.answer ol,.answer ul{margin:0;padding:0;list-style:none}
.answer li{padding:8px 0;border-top:1px solid #2a2140}
.answer li:first-child{border-top:0;padding-top:2px}
.answer .head{display:flex;gap:10px;align-items:baseline;justify-content:space-between;font-weight:600;color:#fff}
.answer .value{white-space:nowrap;color:#c4f82a;font-weight:700}
.answer .why{color:#b8afcc;font-size:13px;margin-top:3px}
.answer .note{color:#9d93b3;font-size:12px;margin:8px 0 0}
details.fold{border:1px solid #2a2140;border-radius:10px;margin:0 0 12px;background:#140f1e}
details.fold>summary{cursor:pointer;padding:9px 12px;font-weight:600;color:#d8d1e6;list-style-position:inside}
details.fold>summary:hover{color:#fff}
details.fold[open]>summary{border-bottom:1px solid #2a2140}
details.fold>.in{padding:10px 12px}
details.fold>.in .wrap{margin:0 -12px}
details.how>summary{color:#9d93b3;font-weight:500}
`;

  const TABS = [
    ['devis', 'Devis'],
    ['styles', 'Styles'],
    ['buvette', 'Buvette'],
    ['cablage', 'Branchement'],
    ['stack', 'Meilleur stack'],
    ['achats', 'Achats'],
    ['classement', 'Classement'],
    ['spots', 'Mes spots'],
    ['oasis', 'Oasis'],
    ['zones', 'Zones'],
    ['meteo', 'Météo'],
    ['veille', 'Veille'],
  ];

  const host = document.createElement('div');
  host.id = 'ptst-host';
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${CSS}</style>
<button class="btn-open" id="open" title="Clic : ouvrir. Glisser : déplacer. Double-clic : remettre en haut au centre.">Boîte à outils <span class="badge" id="badge" hidden></span></button>
<section class="panel" id="panel" hidden role="dialog" aria-label="Boîte à outils Pose ton son">
  <header><b>Boîte à outils</b><button class="x" id="wide" aria-label="Élargir le panneau" title="Élargir ou rétrécir">⇔</button><button class="x" id="close" aria-label="Fermer">×</button></header>
  <nav role="tablist">${GROUPS.map((g) => `<button role="tab" data-group="${g.id}" aria-selected="false">${g.label}</button>`).join('')}</nav>
  <div class="sub" id="sub" role="tablist"></div>
  <div class="body" id="body"></div>
</section>`;
  const $ = (sel) => root.querySelector(sel);
  const body = $('#body');
  let current = store.get('tab', 'cablage');
  if (!TABS.some(([id]) => id === current)) current = 'cablage';

  // The game's HUD differs by screen size and changes between versions, so no
  // fixed spot is free everywhere: the button starts at the top centre of the
  // map, can be dragged anywhere, and remembers where it was left.
  const btn = $('#open');
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function placeBtn(p) {
    if (!p) { btn.style.left = btn.style.top = btn.style.transform = ''; return; }
    const x = clamp(p.x, 0, innerWidth - btn.offsetWidth), y = clamp(p.y, 0, innerHeight - btn.offsetHeight);
    Object.assign(btn.style, { left: x + 'px', top: y + 'px', transform: 'none' });
  }
  placeBtn(store.get('btnPos', null));
  addEventListener('resize', () => placeBtn(store.get('btnPos', null)));
  let drag = null, dragged = false;
  btn.addEventListener('pointerdown', (e) => {
    const r = btn.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, x0: e.clientX, y0: e.clientY };
    dragged = false;
    btn.setPointerCapture(e.pointerId);
  });
  btn.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!dragged && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
    dragged = true;
    btn.classList.add('dragging');
    placeBtn({ x: e.clientX - drag.dx, y: e.clientY - drag.dy });
  });
  btn.addEventListener('pointerup', () => {
    if (drag && dragged) store.set('btnPos', { x: parseFloat(btn.style.left), y: parseFloat(btn.style.top) });
    drag = null;
    btn.classList.remove('dragging');
  });
  btn.addEventListener('dblclick', () => { store.set('btnPos', null); placeBtn(null); });
  btn.onclick = () => {
    if (dragged) { dragged = false; return; }
    $('#panel').hidden = false; btn.hidden = true; show(current);
  };
  $('#close').onclick = () => { $('#panel').hidden = true; $('#open').hidden = false; };
  const setWide = (on) => {
    $('#panel').classList.toggle('wide', on);
    $('#wide').setAttribute('aria-label', on ? 'Rétrécir le panneau' : 'Élargir le panneau');
    store.set('wide', on);
  };
  setWide(store.get('wide', false));
  $('#wide').onclick = () => setWide(!$('#panel').classList.contains('wide'));
  root.querySelector('nav').onclick = (e) => {
    const b = e.target.closest('button[data-group]');
    if (!b) return;
    const g = GROUPS.find((x) => x.id === b.dataset.group), last = store.get('group', {})[g.id];
    show(g.tabs.includes(last) ? last : g.tabs[0]);
  };
  $('#sub').onclick = (e) => { const b = e.target.closest('button[data-tab]'); if (b) show(b.dataset.tab); };
  // The panel moves by its header; a double-click puts it back.
  const panel = $('#panel');
  function placePanel(p) {
    const q = clampPanel(p, { w: panel.offsetWidth, h: panel.offsetHeight }, { w: innerWidth, h: innerHeight });
    if (!q) { Object.assign(panel.style, { left: '', top: '', bottom: '', height: '' }); return null; }
    Object.assign(panel.style, { left: q.x + 'px', top: q.y + 'px', bottom: 'auto', height: Math.max(320, Math.min(900, innerHeight - q.y - 12)) + 'px' });
    return q;
  }
  placePanel(store.get('panelPos', null));
  addEventListener('resize', () => placePanel(store.get('panelPos', null)));
  const head = panel.querySelector('header');
  let pdrag = null;
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const r = panel.getBoundingClientRect();
    pdrag = { dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    panel.classList.add('moving');
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener('pointermove', (e) => { if (pdrag) { pdrag.moved = true; placePanel({ x: e.clientX - pdrag.dx, y: e.clientY - pdrag.dy }); } });
  // A click that never moved stores nothing: the panel has no left/top yet.
  const endDrag = () => {
    if (!pdrag) return;
    const moved = pdrag.moved;
    pdrag = null;
    panel.classList.remove('moving');
    if (moved) store.set('panelPos', { x: parseFloat(panel.style.left), y: parseFloat(panel.style.top) });
  };
  head.addEventListener('pointerup', endDrag);
  head.addEventListener('pointercancel', endDrag);
  head.addEventListener('dblclick', (e) => { if (e.target.closest('button')) return; store.set('panelPos', null); placePanel(null); });

  // The button lives next to the game's phone, so it hides no notification.
  // The game redraws its bars: the button is put back whenever the page
  // changes, and the floating one stands in where there is no phone.
  const dockHost = document.createElement('div');
  dockHost.id = 'ptst-dock';
  dockHost.style.cssText = 'display:flex;align-items:center;margin-right:8px';
  const dockRoot = dockHost.attachShadow({ mode: 'open' });
  dockRoot.innerHTML = `<style>
button{position:relative;width:36px;height:36px;border-radius:10px;border:1px solid #3a2f55;background:#15101f;color:#e9e4f5;font-size:18px;line-height:1;cursor:pointer;padding:0}
button:hover,button:focus-visible{border-color:#c4f82a;outline:none}
.badge{position:absolute;top:-6px;right:-6px;background:#c4f82a;color:#15101f;border-radius:10px;padding:1px 5px;font:700 11px system-ui,sans-serif}
.badge[hidden]{display:none}
</style><button id="dock" title="Boîte à outils" aria-label="Boîte à outils">🧰<span class="badge" id="dbadge" hidden></span></button>`;
  // The docked button stays in sight while the panel is open, so it closes
  // it: opening again would redraw the tool and lose a long Branchement run.
  dockRoot.getElementById('dock').onclick = () => {
    if (!$('#panel').hidden) { $('#close').click(); return; }
    $('#panel').hidden = false; btn.hidden = true; show(current);
  };
  let docked = false;
  function dock() {
    const at = dockTarget(document);
    if (at) {
      if (at.firstElementChild !== dockHost) at.insertBefore(dockHost, at.firstChild);
      docked = true;
    } else {
      dockHost.remove();
      docked = false;
    }
    btn.style.display = docked ? 'none' : '';
  }
  let dockQueued = false;
  new MutationObserver(() => {
    if (dockQueued) return;
    dockQueued = true;
    requestAnimationFrame(() => { dockQueued = false; dock(); });
  }).observe(document.body, { childList: true, subtree: true });
  dock();

  // Keys typed in the panel must not reach the game's shortcuts.
  $('#panel').addEventListener('keydown', (e) => e.stopPropagation());

  const views = {};
  // Oasis keeps its pane for the whole visit: a long analysis goes on while
  // the panel is closed or another tab is open, and coming back shows it
  // where it is (and the last results), not a blank form beside a run that
  // can no longer be seen or stopped.
  const KEPT = new Set(['oasis']);
  const panes = {};
  function show(id) {
    current = id;
    store.set('tab', id);
    const gid = groupOf(id), g = GROUPS.find((x) => x.id === gid);
    store.set('group', Object.assign(store.get('group', {}), { [gid]: id }));
    root.querySelectorAll('nav button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.group === gid)));
    const sub = $('#sub');
    sub.hidden = g.tabs.length < 2;
    sub.innerHTML = g.tabs.map((t) => `<button role="tab" data-tab="${t}" aria-selected="${t === id}">${esc(TABS.find(([x]) => x === t)[1])}</button>`).join('');
    if (panes[id]) { body.replaceChildren(panes[id]); if (panes[id].onShow) panes[id].onShow(); return; }
    // Each view gets its own pane: a view still loading when the player
    // switches tab keeps writing into its detached pane, not into the new one.
    const pane = document.createElement('div');
    if (KEPT.has(id)) panes[id] = pane;
    body.replaceChildren(pane);
    Promise.resolve(views[id](pane)).catch((e) => {
      console.error('[boîte à outils]', id, e);
      delete panes[id];
      if (pane.isConnected) pane.insertAdjacentHTML('afterbegin', `<div class="msg err">${esc(e.message)}</div>`);
    });
  }
  // The shared pieces of every answer: the answer first, then the detail folded.
  // answer({ title, lines: [{ head, value, why }], note }): head and why are HTML.
  const answer = ({ title, lines, note }) => `<section class="answer">${title ? `<h4>${title}</h4>` : ''}${lines && lines.length ? `<ol>${lines.map((l) => `<li><div class="head"><span>${l.head}</span>${l.value ? `<span class="value">${l.value}</span>` : ''}</div>${l.why ? `<div class="why">${l.why}</div>` : ''}</li>`).join('')}</ol>` : ''}${note ? `<p class="note">${note}</p>` : ''}</section>`;
  const fold = (summary, html, open = false) => `<details class="fold"${open ? ' open' : ''}><summary>${summary}</summary><div class="in">${html}</div></details>`;
  const howTo = (html) => `<details class="fold how"><summary>Comment ça marche ?</summary><div class="in">${html}</div></details>`;
  const say = (el, text, err) => { el.innerHTML = text ? `<div class="msg${err ? ' err' : ''}">${text}</div>` : ''; };

  // ---------------------------------------------------------------- 1. Devis

  // The quote's problem keys, in the game's words. An unknown key is shown as is.
  const PROBLEM_FR = {
    'party.busy': 'teuf déjà en cours',
    'party.load.weight': 'trop lourd pour le véhicule',
    'party.load.volume': 'trop de volume pour le véhicule',
    'party.load.tooWide': 'une pièce trop large pour le véhicule',
    'party.rental': 'location concernée (voir le jeu)',
  };
  const DUR_LABEL = (min) => (min < 60 ? min + ' min' : min % 60 ? (min / 60).toFixed(1) + ' h' : min / 60 + ' h');

  views.devis = async (el) => {
    el.innerHTML = `<h3>Comparer les variantes d'une teuf</h3>
<p class="lead">Dit quelle teuf te rapportera le plus : quel mur, quelle durée, annoncée ou pas, et combien de galettes nettes.</p>
${howTo('<p>Chaque variante est un vrai devis du jeu, comme sur l\'écran « Compose ta soirée ». Rien n\'est lancé, rien n\'est payé. Le coût compte l\'essence de la route et du groupe, plus l\'usure du matos ; les locations déjà payées n\'y sont pas. « Teuf déjà en cours » veut seulement dire que tu ne peux pas la lancer maintenant : le devis reste juste.</p><p>Le gain prévu, ce sont les dons du public moins le coût. Le jeu calcule les dons de son côté (au moins la PAF minimale par personne, plus selon l\'ambiance et la générosité de chacun) : le script prend donc ce que chaque personne a donné dans tes teufs passées. La moyenne donne le chiffre du milieu, ta teuf la moins et la plus généreuse donnent la fourchette. Le jeu ne montre que tes 3 dernières teufs : le script garde chacune de celles qu\'il voit, et la prévision s\'affine avec le temps. La buvette n\'est pas comptée.</p>')}
<div id="dv-form">Chargement de tes spots…</div><div id="dv-msg"></div><div id="dv-out"></div>`;
    const spots = (await loadSpots()).filter((s) => s.result);
    if (!data.phone) data.phone = await api('/api/phone').catch(() => null);
    const lines = ((data.phone && data.phone.phone && data.phone.phone.infolines) || []).filter((l) => l.mine);
    const form = el.querySelector('#dv-form');
    if (!spots.length) { form.innerHTML = '<p>Aucun spot analysé pour l\'instant.</p>'; return; }
    const saved = store.get('devis', {});
    form.innerHTML = `<div class="row"><label>Spot <select id="dv-spot">${spots.map((s) => `<option value="${esc(s.id)}"${String(s.id) === String(saved.spot) ? ' selected' : ''}>${esc(spotName(s))} · ${esc(verdictFr(s.result.verdict))}</option>`).join('')}</select></label></div>
<div id="dv-opts" class="muted">Chargement du matos…</div>`;
    const sel = form.querySelector('#dv-spot');
    sel.onchange = () => loadPrep(sel.value);
    loadPrep(sel.value);

    async function loadPrep(spotId) {
      const box = form.querySelector('#dv-opts');
      box.textContent = 'Chargement du matos…';
      const prep = await api('/api/parties/prep' + qs({ spotId }));
      const durs = prep.durations || [240, 480, 720];
      const wantDur = saved.durs || [240, 480, 720];
      box.innerHTML = `
<div class="row"><b>Murs</b>${prep.walls.map((w, i) => `<label><input type="checkbox" name="wall" value="${esc(w.id)}"${(saved.walls ? saved.walls.includes(String(w.id)) : i === 0) ? ' checked' : ''}> ${esc(w.name)} <span class="muted">${w.kit ? Math.round(w.kit.effectiveDb) + ' dB' : ''}${w.problems && w.problems.length ? ' ⚠' : ''}</span></label>`).join('')}</div>
<div class="row"><b>Durées</b>${durs.map((d) => `<label><input type="checkbox" name="dur" value="${d}"${wantDur.includes(d) ? ' checked' : ''}> ${DUR_LABEL(d)}</label>`).join('')}</div>
<div class="row"><label>Véhicule <select id="dv-veh">${(prep.vehicles || []).map((v) => `<option value="${esc(v.rowId)}"${String(v.rowId) === String(saved.veh) ? ' selected' : ''}>${esc(v.category)}${v.mode === 'rental' ? ' (location)' : ''} · ${v.payloadKg} kg · ${v.usableM3} m³</option>`).join('') || '<option value="">aucun</option>'}</select></label></div>
<div class="row"><b>Annonce</b>
 <label><input type="radio" name="ann" value="both"${(saved.ann || 'both') === 'both' ? ' checked' : ''}> avec et sans</label>
 <label><input type="radio" name="ann" value="yes"${saved.ann === 'yes' ? ' checked' : ''}> avec</label>
 <label><input type="radio" name="ann" value="no"${saved.ann === 'no' ? ' checked' : ''}> sans</label>
 ${lines.length ? `<span class="muted">sur ${esc(lines[0].name)}</span>` : '<span class="muted">pas d\'infoline : sans annonce seulement</span>'}</div>
<div class="row"><button class="go" id="dv-go">Comparer</button><span class="muted" id="dv-count"></span></div>
<p class="muted">Poids du mur : ${prep.walls.map((w) => `${esc(w.name)} ${Math.round(w.weightKg)} kg / ${(+w.volumeM3).toFixed(1)} m³`).join(' · ')}</p>`;
      const count = () => {
        const n = box.querySelectorAll('input[name=wall]:checked').length * box.querySelectorAll('input[name=dur]:checked').length * (lines.length && annMode() === 'both' ? 2 : 1);
        // With no vehicle the form would send vehicle 0, which the game
        // refuses with a bare 400: say it here instead.
        const noVeh = !(prep.vehicles || []).length;
        box.querySelector('#dv-count').textContent = noVeh
          ? 'aucun véhicule disponible pour ce spot dans le jeu (pris par une teuf, ou location finie ?)'
          : n > 12 ? `${n} variantes : 12 au maximum, décoche-en` : `${n} devis à demander`;
        box.querySelector('#dv-go').disabled = noVeh || !n || n > 12;
      };
      const annMode = () => (box.querySelector('input[name=ann]:checked') || {}).value || 'no';
      box.oninput = count;
      count();
      box.querySelector('#dv-go').onclick = () => run(prep, lines[0], annMode());
    }

    async function run(prep, infoline, ann) {
      const form2 = form.querySelector('#dv-opts');
      const walls = [...form2.querySelectorAll('input[name=wall]:checked')].map((i) => i.value);
      const durs = [...form2.querySelectorAll('input[name=dur]:checked')].map((i) => +i.value);
      const veh = form2.querySelector('#dv-veh').value;
      store.set('devis', { spot: sel.value, walls, durs, veh, ann });
      const anns = !infoline ? [false] : ann === 'both' ? [false, true] : [ann === 'yes'];
      const jobs = [];
      for (const w of walls) for (const d of durs) for (const a of anns) jobs.push({ w, d, a });
      const go = form2.querySelector('#dv-go');
      go.disabled = true;
      const msg = el.querySelector('#dv-msg'), out = el.querySelector('#dv-out');
      const rows = [];
      let done = false;
      // What a head gives, from the parties already played (see donationPerHead).
      const cfg = await loadConfig().catch(() => null);
      const floor = cfgNum(cfg, 'party.donationMinPerHead', 2) * 100;
      await refreshHistory();
      const hist = store.get('partyHist', []);
      const per = donationPerHead(hist, floor) || { n: 0, avg: floor, lo: floor, hi: Math.max(floor, cfgNum(cfg, 'party.donationAvg', 3.5) * 100) };
      try {
        for (const [i, j] of jobs.entries()) {
          say(msg, `Devis ${i + 1} sur ${jobs.length}…`);
          const q = await api('/api/parties/quote', {
            spotId: +sel.value, wallId: +j.w, extras: [], vehicleRowId: +veh, durationMin: j.d, styles: [], startAt: null,
            announce: j.a ? { infolineId: infoline.id, contacts: [], lineLeadMin: 30 } : null,
          });
          rows.push({ j, q, wall: prep.walls.find((w) => String(w.id) === j.w) });
          renderRows();
        }
        say(msg, '');
      } catch (e) {
        say(msg, esc(e.message), true);
      } finally {
        go.disabled = false;
        done = true;
        if (rows.length) renderRows();
      }

      function renderRows() {
        const avg = (r) => (r.q.expected ? (r.q.expected.min + r.q.expected.max) / 2 : 0);
        const gainOf = (r) => forecastGain(r.q.expected || { min: 0, max: 0 }, r.q.costCents || 0, per);
        // A variant the game would refuse (too heavy for the vehicle…) is not advised.
        const blocked = (r) => (r.q.problems || []).length > 0;
        const pickBy = (f) => rows.filter((r) => !blocked(r)).reduce((b, r) => (!b || f(r) > f(b) ? r : b), null);
        const best = pickBy((r) => gainOf(r).mid), most = pickBy(avg);
        const g = (c) => `${c < 0 ? '−' : ''}${euro(Math.abs(c))} g`;
        const say1 = (r) => `${esc(r.wall ? r.wall.name : r.j.w)}, ${DUR_LABEL(r.j.d)}${r.j.a ? ', annoncée' : ''}`;
        const probsOf = (r) => [...(r.q.problems || []), ...(r.q.warnings || [])].map((p) => PROBLEM_FR[p.key || p] || p.key || p).join(', ');
        const perTxt = (c) => (c / 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
        const line = (r, lead) => {
          const e = r.q.expected || { min: 0, max: 0 }, f = gainOf(r);
          return { head: `${lead} : ${say1(r)}`, value: `≈ ${g(f.mid)} nets`,
            why: `Entre ${g(f.lo)} et ${g(f.hi)} : ${e.min} à ${e.max} personnes, à environ ${perTxt(per.avg)} g par personne ${per.n ? `d'après tes ${per.n} teuf${per.n > 1 ? 's' : ''}` : '(la PAF minimale : pas encore de teuf dans ton historique)'}, moins ${g(r.q.costCents || 0)} de frais.${probsOf(r) ? ` <span class="warn">${esc(probsOf(r))}.</span>` : ''}` };
        };
        const lines = best ? [line(best, 'Le plus de gain')].concat(most && most !== best ? [line(most, 'Le plus de monde')] : []) : [];
        const card = !rows.length ? '' : answer({ title: !done ? `Devis ${rows.length} sur ${jobs.length}…` : 'La teuf à lancer',
          lines: lines.length ? lines : [{ head: 'Le jeu refuse toutes ces variantes.', why: esc(probsOf(rows[0])) }],
          note: 'Seuls les dons sont comptés, pas la buvette. Une prévision : l\'ambiance de la teuf fait varier ce que chacun donne.' });
        out.innerHTML = card + fold(`Les ${rows.length} devis`, `<div class="wrap"><table>
<thead><tr><th>Mur</th><th class="num">dB</th><th>Durée</th><th>Annonce</th><th class="num">Public</th><th class="num">Coût</th><th class="num">Gain prévu</th><th>Alertes</th></tr></thead>
<tbody>${rows.map((r) => {
          const e = r.q.expected || { min: 0, max: 0 };
          const cost = r.q.costCents || 0;
          const probs = [...(r.q.problems || []), ...(r.q.warnings || [])].map((p) => PROBLEM_FR[p.key || p] || p.key || p).join(', ');
          return `<tr class="${r === best ? 'best' : ''}"><td>${esc(r.wall ? r.wall.name : r.j.w)}</td><td class="num">${r.q.kit ? Math.round(r.q.kit.effectiveDb) : '—'}</td><td>${DUR_LABEL(r.j.d)}</td><td>${r.j.a ? 'oui' : 'non'}</td><td class="num"><b>${e.min}–${e.max}</b></td><td class="num">${euro(cost)}</td><td class="num">${blocked(r) ? '—' : `<b>${g(gainOf(r).mid)}</b>`}</td><td class="muted">${esc(probs) || '—'}</td></tr>`;
        }).join('')}</tbody></table></div>
<p class="muted">Coût : essence de la route et du groupe, plus l'usure du matos. Gain prévu : public attendu × dons par personne de tes teufs passées, moins le coût.</p>`, rows.length <= 5);
      }
    }
  };

  const verdictFr = (v) => ({ exposed: 'exposé', risky: 'risqué', isolated: 'isolé' })[v] || v || '—';
  const verdictCls = (v) => ({ exposed: 'bad', risky: 'warn', isolated: 'good' })[v] || '';
  const accessFr = (a) => ({ none: 'aucun', track: 'piste', road: 'route' })[a] || a || '—';

  // ---------------------------------------------------------------- shared by Styles and Buvette

  async function loadConfig() {
    if (!data.config) data.config = await api('/api/config');
    return data.config;
  }
  // The game's settings come either flat ("buvette.drinksPerVisitor") or
  // nested; read both, with the value measured on 15 Dec 2026 as fallback.
  function cfgNum(cfg, key, fallback) {
    const g = (cfg && cfg.game) || {};
    let v = g[key];
    if (v === undefined) v = key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), g);
    return typeof v === 'number' && isFinite(v) ? v : fallback;
  }
  const PARTY_DURS = [60, 120, 240, 480, 720, 1440];
  // A spot and a duration, remembered per tool, the spot defaulting to the
  // one last used in Devis.
  function partyForm(spots, saved, extra) {
    const spot = saved.spot ?? store.get('devis', {}).spot;
    const dur = saved.dur || 240;
    return `<div class="row"><label>Spot <select id="pf-spot">${spots.map((s) => `<option value="${esc(s.id)}"${String(s.id) === String(spot) ? ' selected' : ''}>${esc(spotName(s))}</option>`).join('')}</select></label>
<label>Durée <select id="pf-dur">${PARTY_DURS.map((d) => `<option value="${d}"${d === dur ? ' selected' : ''}>${DUR_LABEL(d)}</option>`).join('')}</select></label>${extra || ''}</div>`;
  }
  // The base of a quote for a spot: the first wall with no problem and the
  // first vehicle. Without a vehicle the game refuses any quote
  // (request.invalid), so that is said instead of asked.
  async function quoteBase(spotId, durationMin) {
    const prep = await api('/api/parties/prep' + qs({ spotId }));
    if (!(prep.vehicles || []).length) throw new Error('Aucun véhicule disponible pour ce spot dans le jeu (pris par une teuf, ou location finie ?) : le jeu refuse alors tout devis.');
    const wall = (prep.walls || []).find((w) => !(w.problems || []).length) || (prep.walls || [])[0];
    if (!wall) throw new Error('Aucun mur de son disponible dans le jeu.');
    return { prep, base: { spotId: +spotId, wallId: +wall.id, extras: [], vehicleRowId: +prep.vehicles[0].rowId, durationMin: +durationMin, styles: [], startAt: null, announce: null } };
  }

  // ---------------------------------------------------------------- Styles

  /*
   * The styles of the program are what the quote calls `styles`, and the
   * quote answers with a music forecast: a score, the share of the crowd
   * whose taste is touched, and the share of the set heard twice. Measured on
   * 15 Dec 2026 at Henrichemont, 4 h: nothing chosen 51, Frenchcore alone 85,
   * Hardtek alone 84, Hardtek + Frenchcore 67, three styles 63. One style
   * that suits the place beats a mix, until the night is longer than its
   * tracks: at 12 h Frenchcore fell to 69 while Hardtek held 83. The crowd
   * expected does not move with the styles; the score counts in the party's
   * grade (party.wMusic). So every candidate is asked for, at the duration
   * chosen, instead of guessed.
   */
  views.styles = async (el) => {
    el.innerHTML = `<h3>Quels styles jouer</h3>
<p class="lead">Dit quels styles de musique plairont le plus au public de ton spot.</p>
${howTo('<p>Pour un spot et une durée, le script demande au jeu la note de musique de chaque style seul, puis des meilleures combinaisons. Ce sont des devis : rien n\'est lancé. La note compte dans celle de la teuf ; le public attendu, lui, ne change pas avec les styles. « Public touché » : la part du public dont ces styles plaisent ; « en boucle » : la part du set entendue deux fois, faute de morceaux.</p>')}
<div id="st-form">Chargement de tes spots…</div><div id="st-msg"></div><div id="st-out"></div>`;
    const spots = (await loadSpots()).filter((s) => s.result);
    const form = el.querySelector('#st-form');
    if (!spots.length) { form.innerHTML = '<p>Aucun spot analysé pour l\'instant.</p>'; return; }
    form.innerHTML = partyForm(spots, store.get('styles', {}), '<button class="go" id="st-go">Tester les styles</button>');
    const msg = el.querySelector('#st-msg'), out = el.querySelector('#st-out');
    const go = form.querySelector('#st-go');
    go.onclick = async () => {
      const spot = form.querySelector('#pf-spot').value, dur = +form.querySelector('#pf-dur').value;
      store.set('styles', { spot, dur });
      go.disabled = true;
      out.innerHTML = '';
      const rows = [];
      let minutes = {};
      try {
        say(msg, 'Préparation du devis…');
        const { base } = await quoteBase(spot, dur);
        const ask = async (styles) => {
          const q = await api('/api/parties/quote', Object.assign({}, base, { styles }));
          rows.push({ styles, f: q.musicForecast || {} });
          render();
          return q;
        };
        const q0 = await ask([]);
        // No music the kit can play, no note to give: the game then sends an
        // empty list and says why in its warnings (a silent wall, decks
        // without power after a generator is sold…). Say it rather than
        // stopping on an empty table.
        if (!q0.musicForecast && !((q0.music && q0.music.byStyle) || []).length) {
          const keys = (q0.warnings || []).map((w) => w.key || w);
          const why = [
            keys.includes('party.warn.silent') && 'ton mur ne joue pas',
            keys.includes('party.warn.deckOff') && 'tes platines n\'ont pas de courant',
            q0.music && q0.music.unplayable && `${q0.music.unplayable} morceaux de ton bac sont injouables avec ce matériel`,
          ].filter(Boolean);
          throw new Error(`Le jeu ne compte aucune musique jouable pour ce mur${why.length ? ' : ' + why.join(', ') : ''}. Rebranche-le (« Ton terrain » → « Brancher », ou l'onglet Branchement puis « Appliquer »), puis relance.`);
        }
        // byStyle comes sorted by minutes of music in the crate, longest first.
        const avail = ((q0.music && q0.music.byStyle) || []).filter((s) => s.min >= 15);
        minutes = Object.fromEntries(avail.map((s) => [s.style, s.min]));
        const cands = avail.slice(0, 14);
        for (const [i, s] of cands.entries()) {
          say(msg, `Style ${i + 1} sur ${cands.length} : ${esc(s.style)}…`);
          await ask([s.style]);
        }
        const top = rows.filter((r) => r.styles.length === 1).sort((a, b) => (b.f.score || 0) - (a.f.score || 0)).slice(0, 3).map((r) => r.styles[0]);
        const combos = [];
        for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) combos.push([top[i], top[j]]);
        if (top.length === 3) combos.push(top);
        for (const [i, c] of combos.entries()) {
          say(msg, `Combinaison ${i + 1} sur ${combos.length}…`);
          await ask(c);
        }
        say(msg, '');
      } catch (e) {
        say(msg, esc(e.message), true);
      } finally {
        go.disabled = false;
        if (rows.length) render();
      }

      function render() {
        const sorted = [...rows].sort((a, b) => (b.f.score || 0) - (a.f.score || 0));
        const best = sorted[0];
        const tone = (s) => (s >= 80 ? 'good' : s >= 65 ? '' : s >= 55 ? 'warn' : 'bad');
        const second = sorted[1];
        const mins0 = best && best.styles.length ? best.styles.reduce((a, s) => a + (minutes[s] || 0), 0) : null;
        const card = !best ? '' : answer({ title: best.styles.length ? `Joue ${esc(best.styles.join(' + '))}` : 'Laisse tout ton bac',
          lines: [{ head: `Note de musique ${best.f.score ?? '—'}${second ? `, ${Math.max(0, (best.f.score || 0) - (second.f.score || 0))} point${Math.abs((best.f.score || 0) - (second.f.score || 0)) > 1 ? 's' : ''} devant ${second.styles.length ? esc(second.styles.join(' + ')) : 'tout le bac'}` : ''}`,
            value: `${best.f.touchedPct ?? '—'} % du public`,
            why: `${best.f.loopsPct ? `${best.f.loopsPct} % du set en boucle. ` : ''}${mins0 != null && mins0 < dur ? `<span class="warn">Tu n'as que ${DUR_LABEL(mins0)} de ces styles pour ${DUR_LABEL(dur)} de teuf.</span> ` : ''}Mets-les dans les créneaux de ton programme, dans le jeu.` }],
          note: go.disabled ? 'Les autres styles arrivent…' : '' });
        out.innerHTML = card + fold(`Tous les styles essayés (${sorted.length})`, `<div class="wrap"><table>
<thead><tr><th>Styles</th><th class="num">Note</th><th class="num">Public touché</th><th class="num">En boucle</th><th class="num">Musique dans ton bac</th></tr></thead>
<tbody>${sorted.map((r) => {
          const mins = r.styles.length ? r.styles.reduce((a, s) => a + (minutes[s] || 0), 0) : null;
          const short = mins != null && mins < dur;
          return `<tr class="${r === best ? 'best' : ''}"><td>${r.styles.length ? esc(r.styles.join(' + ')) : '<span class="muted">aucun choix (tout le bac)</span>'}</td><td class="num ${tone(r.f.score || 0)}"><b>${r.f.score ?? '—'}</b></td><td class="num">${r.f.touchedPct ?? '—'} %</td><td class="num${r.f.loopsPct ? ' warn' : ''}">${r.f.loopsPct ?? '—'} %</td><td class="num${short ? ' warn' : ''}">${mins == null ? '—' : DUR_LABEL(mins)}${short ? ' ⚠' : ''}</td></tr>`;
        }).join('')}</tbody></table></div>
<p class="muted">Note et public touché : la prévision du jeu, selon les goûts du public de ce spot. ⚠ : moins de musique de ces styles que la durée de la teuf.</p>`);
      }
    };
  };

  // ---------------------------------------------------------------- Buvette

  /*
   * How the game sells, from its own settings and their descriptions in its
   * bundle (15 Dec 2026): every person present tries to buy
   * buvette.npcHourlyDemand times an hour, at most buvette.drinksPerVisitor
   * drinks in all, every stand at the party together. Non-player visitors buy
   * nothing at five times the wholesale price or more, and "an excessive
   * price loses the sale" below that. The "Tournée générale" products come
   * on top, buvette.extraHourlyDemand an hour up to extrasPerVisitor, and
   * only a Grand Comptoir (kind "saloon") holding them serves them. Which
   * drink a visitor picks is not in the settings, so the shortage is counted
   * on the stand's drinks together, not drink by drink.
   */
  const BASE_DRINKS = ['beer', 'craft', 'soda', 'water'];
  const NPC_PRICE_CEILING = 5;
  views.buvette = async (el) => {
    el.innerHTML = `<h3>Ta buvette suffira-t-elle ?</h3>
<p class="lead">Dit si ton stand a assez à boire pour ta teuf, et si tes prix ne font pas fuir.</p>
${howTo(`<p>Le public attendu vient d'un devis du jeu ; ce qu'il boit, des réglages du jeu. Rien n'est acheté ni modifié.</p><p>Le maximum de boissons par personne vaut pour tous les stands de la teuf ensemble : si d'autres membres du sound posent leur stand, ils se partagent la demande. Les PNJ n'achètent plus rien à ${NPC_PRICE_CEILING} fois le prix de gros, et un prix excessif fait déjà perdre des ventes en dessous : le jeu conseille 2 fois. Le choix de la boisson par chaque visiteur n'est pas connu : la rupture est comptée sur toutes les boissons du stand ensemble.</p>`)}
<div id="bv-form">Chargement de tes spots…</div><div id="bv-msg"></div><div id="bv-out"></div>`;
    const spots = (await loadSpots()).filter((s) => s.result);
    const form = el.querySelector('#bv-form');
    if (!spots.length) { form.innerHTML = '<p>Aucun spot analysé pour l\'instant.</p>'; return; }
    if (!data.phone) data.phone = await api('/api/phone').catch(() => null);
    const line = ((data.phone && data.phone.phone && data.phone.phone.infolines) || []).find((l) => l.mine);
    const saved = store.get('buvette', {});
    form.innerHTML = partyForm(spots, saved, `${line ? `<label><input type="checkbox" id="bv-ann"${saved.ann ? ' checked' : ''}> annoncée sur ${esc(line.name)}</label>` : ''}<button class="go" id="bv-go">Estimer</button>`);
    const msg = el.querySelector('#bv-msg'), out = el.querySelector('#bv-out');
    const go = form.querySelector('#bv-go');
    go.onclick = async () => {
      const spot = form.querySelector('#pf-spot').value, dur = +form.querySelector('#pf-dur').value;
      const ann = !!(line && form.querySelector('#bv-ann') && form.querySelector('#bv-ann').checked);
      store.set('buvette', { spot, dur, ann });
      go.disabled = true;
      try {
        say(msg, 'Devis et buvette…');
        const [cfg, { prep, base }] = await Promise.all([loadConfig(), quoteBase(spot, dur)]);
        const q = await api('/api/parties/quote', Object.assign({}, base, { announce: ann ? { infolineId: line.id, contacts: [], lineLeadMin: 30 } : null }));
        say(msg, '');
        render(cfg, prep, q, dur);
      } catch (e) {
        say(msg, esc(e.message), true);
      } finally {
        go.disabled = false;
      }
    };

    function render(cfg, prep, q, dur) {
      const perHour = cfgNum(cfg, 'buvette.npcHourlyDemand', 1.5), cap = cfgNum(cfg, 'buvette.drinksPerVisitor', 2);
      const xPerHour = cfgNum(cfg, 'buvette.extraHourlyDemand', 0.2), xCap = cfgNum(cfg, 'buvette.extrasPerVisitor', 1);
      const hours = dur / 60;
      const perVisitor = Math.min(cap, perHour * hours), xPerVisitor = Math.min(xCap, xPerHour * hours);
      const pub = q.expected || { min: 0, max: 0 };
      const need = { min: Math.round(pub.min * perVisitor), max: Math.round(pub.max * perVisitor) };
      const catalogue = ((cfg.buvette && cfg.buvette.drinks) || []);
      const nameOf = (id) => { const d = catalogue.find((x) => x.id === id); return d ? (d.name && (d.name.fr || d.name.en)) || id : id; };
      const costOf = (id) => (catalogue.find((x) => x.id === id) || {}).cost;
      const stands = (prep.buvette && prep.buvette.stands) || [];
      const garage = (prep.buvette && prep.buvette.stock) || {};
      const standName = (k) => (((cfg.buvette && cfg.buvette.stands) || []).find((s) => s.id === k) || { name: { fr: k } }).name.fr || k;
      const sum = (o, ids) => ids.reduce((a, id) => a + ((o && o[id]) || 0), 0);
      const extraIds = catalogue.map((d) => d.id).filter((id) => !BASE_DRINKS.includes(id));
      const standDrinks = stands.reduce((a, s) => a + sum(s.stock, BASE_DRINKS), 0);
      const standExtras = stands.reduce((a, s) => a + sum(s.stock, extraIds), 0);
      const saloon = stands.some((s) => s.kind === 'saloon');
      const gal = (c) => (c / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

      let verdict, short;
      if (!stands.length) short = 'Non : tu n\'as pas de stand de buvette';
      else if (standDrinks >= need.max) short = 'Oui, assez à boire';
      else if (standDrinks >= need.min) short = 'Juste';
      else short = `Non : il manque ${need.min - standDrinks} à ${need.max - standDrinks} boissons`;
      if (!stands.length) verdict = `<p class="bad">Tu n'as pas de stand de buvette : les ${need.min}–${need.max} boissons que ce public achèterait partiront chez les autres stands de la teuf, ou nulle part.</p>`;
      else if (standDrinks >= need.max) verdict = `<p class="good">Assez de boissons : ${standDrinks} en stand pour ${need.min}–${need.max} achetées au plus.</p>`;
      else if (standDrinks >= need.min) verdict = `<p class="warn">Juste : ${standDrinks} boissons en stand pour ${need.min}–${need.max} achetées au plus. Avec le haut de la fourchette, rupture vers ${Math.round((standDrinks / need.max) * 100)} % de la demande.</p>`;
      else verdict = `<p class="bad">Rupture probable : ${standDrinks} boissons en stand pour ${need.min}–${need.max} achetées au plus. Il en manquerait ${need.min - standDrinks} à ${need.max - standDrinks}${sum(garage, BASE_DRINKS) ? `, et tu en as ${sum(garage, BASE_DRINKS)} au garage` : ''}.</p>`;

      const ids = catalogue.map((d) => d.id).filter((id) => BASE_DRINKS.includes(id) || stands.some((s) => s.stock && s.stock[id]) || garage[id]);
      const rows = ids.map((id) => {
        const cost = costOf(id);
        const prices = stands.map((s) => s.prices && s.prices[id]).filter((p) => p != null);
        const price = prices.length ? Math.max(...prices) : null;
        const ratio = cost && price != null ? price / cost : null;
        const note = ratio == null ? '' : ratio >= NPC_PRICE_CEILING ? '<span class="bad">trop cher : les PNJ n\'en achètent plus</span>' : ratio > 2 ? '<span class="warn">au-dessus du prix conseillé</span>' : '';
        return `<tr><td>${esc(nameOf(id))}${BASE_DRINKS.includes(id) ? '' : ' <span class="pill">en plus</span>'}</td><td class="num">${stands.reduce((a, s) => a + ((s.stock && s.stock[id]) || 0), 0)}</td><td class="num">${garage[id] || 0}</td><td class="num">${cost != null ? gal(cost) : '—'}</td><td class="num">${price != null ? gal(price) : '—'}</td><td class="num">${ratio != null ? '×' + ratio.toFixed(1) : '—'}</td><td class="num">${cost != null && price != null ? gal(price - cost) : '—'}</td><td>${note}</td></tr>`;
      }).join('');

      const xNeed = { min: Math.round(pub.min * xPerVisitor), max: Math.round(pub.max * xPerVisitor) };
      const extras = !stands.length ? '' : saloon
        ? `<p>Produits en plus : ${xNeed.min}–${xNeed.max} envies au plus, pour ${standExtras} en stand${standExtras < xNeed.min ? ' : <span class="warn">pas assez</span>' : ''}.</p>`
        : `<p class="muted">Produits en plus (bière forte, crêpe, sandwich…) : seul un Grand Comptoir les sert. Ton stand (${esc(stands.map((s) => standName(s.kind)).join(', '))}) n'en vendra pas, même en stock.</p>`;

      const dear = ids.filter((id) => { const c = costOf(id); const ps = stands.map((s) => s.prices && s.prices[id]).filter((x) => x != null); return c && ps.length && Math.max(...ps) / c >= NPC_PRICE_CEILING; }).map(nameOf);
      const card = answer({ title: `Ta buvette pour ${pub.min}–${pub.max} personnes sur ${DUR_LABEL(dur)}`,
        lines: [{ head: short, value: `${standDrinks} en stand · ${need.min}–${need.max} achetées`, why: verdict.replace(/<\/?p[^>]*>/g, '') }]
          .concat(dear.length ? [{ head: 'Baisse tes prix', why: `<span class="bad">${esc(dear.join(', '))} : trop cher, les PNJ n'en achètent plus</span> (${NPC_PRICE_CEILING} fois le prix de gros ou plus ; le jeu conseille 2 fois).` }] : []) });
      out.innerHTML = card + fold('Le détail : boissons, stock et prix', `<p>Public attendu <b>${pub.min}–${pub.max}</b> sur ${DUR_LABEL(dur)} : jusqu'à <b>${perVisitor.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} boisson${perVisitor > 1 ? 's' : ''}</b> par personne (${perHour.toLocaleString('fr-FR')} tentatives d'achat par heure, ${cap} au plus), soit <b>${need.min}–${need.max}</b> boissons.</p>
${verdict}${extras}
<div class="wrap"><table><thead><tr><th>Produit</th><th class="num">Stand</th><th class="num">Garage</th><th class="num">Prix de gros</th><th class="num">Ton prix</th><th class="num">× gros</th><th class="num">Marge</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="muted">Au plus ${cap} boissons par personne, tous les stands de la teuf ensemble.</p>`);
    }
  };

  // ---------------------------------------------------------------- Classement

  const FAMILY_FR = { sub: 'Sub', kick: 'Kick', mid: 'Médium', top: 'Tête', full: 'Complet' };
  views.classement = async (el) => {
    el.innerHTML = `<h3>Le classement des caissons</h3>
<p class="lead">Classe toutes les variantes de caissons du jeu, HP compris, et dit lesquelles tu peux acheter.</p>
${howTo(`<p>Chaque caisson du magasin est essayé avec chaque HP de grave qui s'y monte, avec la fiche que le garage du jeu lui donne : sensibilité (−3 dB « hors plan »), puissance, prix et poids. Trois mesures :</p>
<ul><li><b>Niveau max</b> : sensibilité + puissance en dB, ce que ce caisson peut jouer seul.</li>
<li><b>dB pour 1 000 g</b> : ce que joueraient 1 000 galettes de ce caisson. Deux caissons identiques font +3 dB : c'est ce qui compare un gros caisson cher à deux petits.</li>
<li><b>dB pour 100 kg</b> : la même chose pour le poids dans le camion.</li></ul>
<p>Ces mesures ne comptent ni les amplis, ni l'impédance, ni l'équilibre du mur : « Achats » mesure ce qu'un caisson rapporte vraiment sur ton mur. Le classement est refait à chaque ouverture, depuis le catalogue du jeu : un nouveau caisson ou une fiche modifiée y apparaît tout seul.</p>`)}
<div id="cl-msg">Chargement du catalogue…</div><div id="cl-out"></div>`;
    const msg = el.querySelector('#cl-msg'), out = el.querySelector('#cl-out');
    const [cat, cfg] = await Promise.all([api('/api/catalogue'), loadConfig()]);
    let xp = null;
    try { const p = (await api('/api/player')).player; if (typeof p.xp === 'number') xp = p.xp; } catch (e) { /* level unknown */ }
    const off = Number((cfg.game || {})['sound.offPlanDb']);
    let mods = null;
    try { mods = await loadGameModules(); } catch (e) { /* the sheet's own rule below, levels unknown */ }
    const lv = mods ? findLevels(mods, cat) : {};
    const myLevel = lv.mine && xp != null ? lv.mine(xp) : null;
    const rows = rankVariants(cat, findCabSpec(mods ? mods.G : {}, cat, off), lv.need || null);
    say(msg, mods ? '' : 'Le calcul du jeu n\'a pas pu être chargé : fiches recalculées par le script, niveaux inconnus.', !mods);
    const st = Object.assign({ sort: 'maxSpl', family: null, onlyBest: true }, store.get('classement', {}));
    const fr = (v, d = 1) => (v == null ? '—' : v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }));
    const can = (r) => r.level == null || myLevel == null || r.level <= myLevel;
    const MEAS = { maxSpl: 'niveau max', perK: 'dB pour 1 000 g', perKg: 'dB pour 100 kg' };
    const name = (r) => `${esc(r.enc.model)}${r.origin ? '' : ` avec ${esc(r.driver.model)}`}`;
    const draw = () => {
      store.set('classement', st);
      const list = pickVariants(rows, st);
      const buyable = list.filter(can);
      const sentence = (r) => {
        const o = !r.origin && rows.find((q) => q.enc === r.enc && q.origin);
        return { head: name(r), value: `${fr(r[st.sort])} dB`,
          why: `${fr(r.maxSpl)} dB max, ${r.priceEur != null ? r.priceEur.toLocaleString('fr-FR') + ' g' : 'prix inconnu'}, ${fr(r.weightKg, 0)} kg.${o ? ` ${r.gain >= 0 ? `${fr(r.gain)} dB de plus` : `${fr(-r.gain)} dB de moins`} que d'origine${r.fit === 'other' ? ', même hors plan' : ''}.` : ''}${r.level != null ? ` Niveau ${r.level}.` : ''}` };
      };
      const card = answer({ title: `Les meilleurs caissons, en ${MEAS[st.sort]}${myLevel != null ? ` — ceux que tu peux acheter (niveau ${myLevel})` : ''}`,
        lines: buyable.slice(0, 3).map(sentence),
        note: myLevel != null && list[0] && !can(list[0]) ? `Au-dessus de ton niveau, le premier est ${name(list[0])} (niveau ${list[0].level}) : ${fr(list[0][st.sort])} dB.` : '' });
      const th = (k, t) => `<th class="num sort" data-sort="${k}">${t}${st.sort === k ? ' ▾' : ''}</th>`;
      const pill = (k, t) => `<button class="ghost" data-fam="${k || ''}"${st.family === k ? ' style="border-color:#c4f82a;color:#fff"' : ''}>${t}</button>`;
      out.innerHTML = card + `<div class="row">${pill(null, 'Tout')}${Object.entries(FAMILY_FR).map(([k, t]) => pill(k, t)).join('')}</div>
<div class="row"><label><input type="checkbox" id="cl-best"${st.onlyBest ? ' checked' : ''}> Seulement la meilleure variante et l'origine de chaque caisson</label></div>
<div class="wrap"><table><thead><tr><th>Caisson</th><th>HP de grave</th>${th('maxSpl', 'Niveau max')}${th('perK', 'dB / 1 000 g')}${th('perKg', 'dB / 100 kg')}<th class="num">Prix</th><th class="num">Poids</th><th class="num">Niveau</th></tr></thead><tbody>
${list.map((r) => `<tr${can(r) ? '' : ' style="opacity:.5"'}><td>${esc(r.enc.model)} <span class="muted">${esc(FAMILY_FR[r.enc.family] || r.enc.family || '')}</span></td><td>${esc(r.driver.model)} ${r.origin ? '<span class="pill">origine</span>' : r.fit === 'other' ? '<span class="pill warn">hors plan</span>' : ''}${!r.origin && Math.abs(r.gain) >= 0.05 ? ` <span class="${r.gain > 0 ? 'good' : 'bad'}">${r.gain > 0 ? '+' : '−'}${fr(Math.abs(r.gain))}</span>` : ''}</td><td class="num">${fr(r.maxSpl)}</td><td class="num">${fr(r.perK)}</td><td class="num">${fr(r.perKg)}</td><td class="num">${r.priceEur != null ? r.priceEur.toLocaleString('fr-FR') + ' g' : '—'}</td><td class="num">${fr(r.weightKg, 0)} kg</td><td class="num ${can(r) ? 'good' : 'bad'}">${r.level ?? '—'}</td></tr>`).join('')}
</tbody></table></div>
<p class="muted">${list.length} variantes. ${myLevel != null ? `Niveau en <span class="good">vert</span> : tu peux l'acheter (tu es niveau ${myLevel}) ; les lignes pâles demandent un niveau plus haut. ` : ''}Clique un titre de mesure pour trier. Le chiffre vert ou rouge à côté d'un HP : l'écart de niveau max avec l'origine.</p>`;
      out.querySelectorAll('[data-sort]').forEach((b) => { b.onclick = () => { st.sort = b.dataset.sort; draw(); }; });
      out.querySelectorAll('[data-fam]').forEach((b) => { b.onclick = () => { st.family = b.dataset.fam || null; draw(); }; });
      out.querySelector('#cl-best').onchange = (e) => { st.onlyBest = e.target.checked; draw(); };
    };
    draw();
  };

  // ---------------------------------------------------------------- Branchement

  // The game's modules, loaded once per page into the script's own context.
  let gameMods = null;
  async function loadGameModules() {
    if (gameMods) return gameMods;
    const fetchText = async (u) => {
      const r = await W.fetch(u, toPage({ credentials: 'same-origin' }));
      if (!r.ok) throw new Error(u.split('/').pop() + ' : ' + r.status);
      return String(await r.text());
    };
    let entry = '';
    for (const s of W.document.querySelectorAll('script[type=module][src]')) entry += await fetchText(String(s.src));
    const urls = gameModuleUrls(entry, location.origin);
    try {
      return (gameMods = await loadGameModulesWith(urls, makeModuleLoader(fetchText), (u) => import(u)));
    } catch (e) {
      if (cspRefusal(e) || /dynamically imported module|import\(/i.test(e.message || '')) throw new Error('Ton navigateur refuse que le script exécute le calcul du jeu (politique de sécurité de la page). Dis-le-moi, il faudra une autre approche.');
      throw e;
    }
  }

  const VOIE_FR = { sub: 'sub', kick: 'kick', mid: 'médium', top: 'aigu' };
  const CUT_FR = { low: 'Coupe-bas', subKick: 'Coupure sub / kick', lowHigh: 'Coupure grave / têtes', midTop: 'Coupure médium / aigu' };
  const WIRE_ISSUE = {
    'power.unplugged': () => 'un appareil sans courant',
    'mixer.off': () => 'table de mixage sans courant',
    'deck.unplugged': () => 'platine sans courant',
    'signal.noDeck': () => 'aucune platine branchée à la table',
    'signal.noMixer': () => 'pas de table de mixage vers le processeur',
    'signal.unplugged': () => 'ampli sans signal',
    'power.noGenerator': () => 'pas de groupe',
    'power.lineTripped': () => 'une ligne disjoncte',
    'power.stalled': () => 'un groupe cale',
    'power.overload': () => 'un groupe en surcharge',
    'power.high': (v, i) => `${i.gen ? 'groupe' : 'prise'} chargé${i.gen ? '' : 'e'} à ${v.pct} % (${v.limit} % conseillés : risque de coupure)`,
    'box.unplugged': () => 'caisson débranché',
    'box.ampOff': () => 'caisson sur un ampli éteint',
    'amp.switchedOff': () => 'ampli éteint',
    'box.noSignal': () => 'caisson sans signal',
    'box.overpowered': () => 'caisson sans limiteur au-delà de sa puissance sûre',
    'box.pushed': () => 'caissons poussés : risque de casse',
    'amp.protect': () => 'ampli en protection',
    'amp.weak': (v) => `ampli juste (${v.pct} %)`,
    'voie.swap': () => 'caisson sur la voie d\'un autre',
    'voie.highInLow': () => 'aigu dans un caisson de grave',
    'voie.bassInHigh': () => 'grave dans une tête',
    'balance.trimmed': (v, i) => (v.db >= 0.05 ? `${VOIE_FR[i.voie] || 'une voie'} baissé de ${(+v.db).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} dB pour l'équilibre` : ''),
    'proc.cutHole': () => 'trou entre deux voies',
    'proc.lowCutHigh': () => 'coupe-bas trop haut',
    'proc.off': () => 'processeur éteint',
    'proc.missing': () => 'pas de processeur',
    'wall.noSub': () => 'rien ne joue le grave',
    'wall.noTop': () => 'rien ne joue l\'aigu',
  };
  function issuesText(s) {
    const seen = new Map();
    for (const i of s.issues || []) {
      const f = WIRE_ISSUE[i.code];
      const t = f ? f(i.values || {}, i) : i.code;
      if (!t) continue;
      seen.set(t, (seen.get(t) || 0) + 1);
    }
    return [...seen].map(([t, n]) => (n > 1 ? `${t} ×${n}` : t)).join(' · ');
  }

  // A channel as compared between two wirings: what it plays and what is on it.
  function chanSig(w, amp, ch) {
    const chans = w.channels || [];
    const find = (a, c) => chans.find((x) => x.amp === a && x.ch === c);
    let c = find(amp, ch), n = 0;
    if (!c) return { voie: null, boxes: [], series: [], from: null };
    let r = c;
    while (r && r.link && n++ < 16) r = find(r.link.amp, r.link.ch);
    return {
      voie: r && r.signal ? r.signal.voie : null,
      from: c.signal ? null : c.direct ? 'direct' : null,
      boxes: [...(c.boxes || [])].sort(),
      series: (c.series || []).map((p) => [...p].sort().join('+')).sort(),
    };
  }
  const sameSig = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const ampOutlet = (w, amp) => (w.lines || []).find((l) => l.devices.includes(amp)) || null;

  /*
   * Where a wall can be. Each place is read and saved its own way, the way
   * the game's own page for it does:
   * - your garage: PATCH with the fingerprint of the plan read (refused if
   *   the wall changed since);
   * - a sound's field: PATCH with the whole plan read as the base (same);
   * - a party being set up or playing: POST of the plan, with no base, as
   *   the Montage page does: the check that it did not change since the
   *   search is made here, on a fresh read just before.
   * The analysis takes the crafts of whoever's gear is on the wall: yours,
   * or every garage of the sound or the party's crew.
   */
  const PLACE = { garage: '« Ton terrain »', sound: 'le terrain du sound', party: 'le Montage de la teuf' };
  const craftsOf = (garages) => (garages || []).flatMap((g) => (g && g.crafts) || []);
  async function listTargets() {
    const out = [];
    try {
      const a = (await api('/api/parties')).active;
      if (a && a.link) out.push({ key: 'p:' + a.link, kind: 'party', link: a.link, name: 'ta teuf', group: 'Teuf', label: `Teuf ${a.status === 'live' ? 'en cours' : 'en montage'}${a.spot && a.spot.name ? ' · ' + a.spot.name : ''}` });
    } catch (e) { /* no party readable: the other walls still are */ }
    for (const w of ((await api('/api/garage/walls')).walls || []).filter((x) => x.plan && (x.plan.pieces || []).length)) {
      out.push({ key: 'g:' + w.id, kind: 'garage', id: w.id, name: w.name, group: 'Ton garage', label: `${w.name} · ${w.plan.pieces.length} caissons` });
    }
    try {
      for (const so of (((await api('/api/phone')).phone || {}).sounds || [])) {
        for (const w of (await api(`/api/sounds/${so.id}/walls`)).walls || []) {
          if (w.pieces) out.push({ key: `s:${so.id}:${w.id}`, kind: 'sound', sound: so.id, id: w.id, name: w.name, group: `Sound ${so.name}`, label: `${w.name} · ${w.pieces} caissons` });
        }
      }
    } catch (e) { /* no sound readable */ }
    return out;
  }
  async function loadTarget(t) {
    if (t.kind === 'garage') {
      const [walls, garage] = await Promise.all([api('/api/garage/walls'), api('/api/garage')]);
      const w = (walls.walls || []).find((x) => String(x.id) === String(t.id));
      if (!w) throw new Error('Ce mur n\'est plus dans ton garage.');
      return { plan: w.plan, crafts: (garage.garage || {}).crafts || [] };
    }
    if (t.kind === 'sound') {
      const j = await api(`/api/sounds/${t.sound}/walls/${t.id}`);
      if (!j.wall || !j.wall.plan) throw new Error('Ce mur n\'est plus sur le terrain du sound.');
      return { plan: j.wall.plan, crafts: craftsOf(j.garages) };
    }
    const v = await api(`/api/parties/${encodeURIComponent(t.link)}`);
    if (!v || !v.plan) throw new Error('La teuf n\'est plus là (finie, ou annulée).');
    const crafts = v.crew && v.crew.garages ? craftsOf(v.crew.garages) : (((await api('/api/garage')).garage || {}).crafts || []);
    return { plan: v.plan, crafts, canEdit: v.canEdit !== false, status: v.status };
  }

  // ---------------------------------------------------------------- Meilleur stack

  // A piece of gear by its name, its drivers after a box's model.
  function gearLabel(cat, k) {
    const p = parseGearKey(k);
    const list = { enclosure: cat.enclosures, amplifier: cat.amplifiers, processor: cat.processors, generator: cat.generators }[p.kind] || [];
    const it = list.find((x) => x.id === p.itemId);
    if (!it) return k;
    if (p.kind !== 'enclosure' || it.factoryFitted) return it.model;
    const drv = [p.lfDriverId, p.mfDriverId, p.hfDriverId].filter(Boolean).map((id) => ((cat.drivers || []).find((x) => x.id === id) || {}).model).filter(Boolean);
    return drv.length ? `${it.model} (${drv.join(' + ')})` : it.model;
  }

  views.stack = async (el) => {
    el.innerHTML = `<h3>Le meilleur stack</h3>
<p class="lead">Construit, avec le matériel de ton garage, le mur qui joue le plus fort dans chaque véhicule que tu as ou que tu peux louer avec tes permis.</p>
${howTo(`<p>Le script part de tout ton matériel de son (caissons avec leurs HP, amplis, processeur, un groupe), locations en cours comprises. Tant que ça ne rentre pas dans le véhicule, il retire la pièce qui coûte le moins de dB pour la place qu'elle libère. Ensuite il retire ce qui ne sert à rien et rajoute ce qui fait gagner, tant que ça rentre. Chaque mur essayé est branché par le « Brancher tout » du jeu (prudent) et mesuré par son calcul. Puis les 6 meilleurs, le meilleur de chaque véhicule, le matériel de tes propres murs et chacun avec ton processeur sont réglés comme le fait Branchement (prudent : câblage et coupures du processeur) : c'est ce niveau qui les classe, celui que le jeu affichera une fois le mur câblé ainsi. Un mur réglé gagne souvent 1 dB de plus qu'avec « Brancher tout », surtout avec un processeur.</p>
<p>Les caissons sont posés en rangées collées et centrées, le grave en bas. Le chargement est vérifié par le jeu lui-même : poids, volume utile et taille des soutes. Les véhicules : les tiens (sauf ceux que tu as prêtés), ceux que tu peux louer avec tes permis, et chacun avec une remorque, à toi ou louée.</p>
<p>La place du DJ est gardée : la table de mixage et les deux platines les plus légères de ton garage sont comptées dans le chargement. Elles ne sont pas posées sur le mur : ajoute-les ensuite dans « Ton terrain », avec le stand et les lumières (eux ne sont pas comptés : garde-leur de la place). Rien n'est acheté ni loué. « Créer ce mur » ajoute un nouveau mur à ton garage après ta confirmation, sans toucher aux autres.</p>`)}
<div class="row"><button class="go" id="st-go">Chercher</button></div><div id="st-msg"></div><div id="st-out"></div>`;
    const go = el.querySelector('#st-go'), msg = el.querySelector('#st-msg'), out = el.querySelector('#st-out');
    const fr = (v, dg) => v.toLocaleString('fr-FR', { maximumFractionDigits: dg, minimumFractionDigits: dg });
    const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
    let last = null, openKey = null;

    go.onclick = async () => {
      go.disabled = true;
      out.innerHTML = '';
      try {
        say(msg, 'Chargement du calcul du jeu, de ton garage et des véhicules…');
        const [mods, cfg, cat, g, vj, lic] = await Promise.all([loadGameModules(), loadConfig(), api('/api/catalogue'), api('/api/garage'), api('/api/vehicles'), api('/api/player/licences')]);
        const src = (f) => Function.prototype.toString.call(f);
        const fns = Object.values(mods.GR || {}).filter((f) => typeof f === 'function' && f.length === 2);
        const itemsOf = fns.find((f) => /\[\.\.\.[\w$]+\.pieces,\.\.\.[\w$]+\.items\]/.test(src(f)));
        const fitFn = fns.find((f) => /overWeight/.test(src(f)));
        if (!itemsOf || !fitFn) throw new Error('Le jeu a changé : je ne retrouve plus sa vérification du chargement des camions. Il faut mettre le script à jour.');
        const garage = g.garage || {};
        const inv = {}, hired = new Set();
        for (const x of garage.gear || []) {
          if (!/^(enclosure|amplifier|processor|generator)$/.test(x.kind)) continue;
          const k = gearKey(x.kind, x.itemId, x.lfDriverId, x.mfDriverId, x.hfDriverId);
          inv[k] = (inv[k] || 0) + (x.qty || 0);
          if (x.rental) hired.add(k);
        }
        if (!Object.keys(inv).some((k) => /^generator:/.test(k))) throw new Error('Ton garage n\'a pas de groupe électrogène : sans courant, aucun mur ne joue. Achète ou loue-en un, puis relance.');
        if (!Object.keys(inv).some((k) => /^enclosure:/.test(k))) throw new Error('Ton garage n\'a aucun caisson.');
        const held = lic.licences || [];
        const opts = vehicleOptions({ vehicles: vj.vehicles || [], rows: garage.vehicles || [], held });
        if (!opts.length) throw new Error('Aucun véhicule : ni dans ton garage, ni à louer avec tes permis.');
        const d = Object.assign({}, cat, { crafts: (garage.crafts || []).filter((c) => c.ready) });
        const encOf = (id) => (cat.enclosures || []).find((e) => e.id === id) || null;
        const lay = (c) => stackLayout(c, encOf);
        const B = bindGame(mods, d, lay(inv), cfg.game);
        const measure = (c) => {
          const gg = B.forPlan(lay(c));
          if (!gg) return null;
          try { const w = gg.auto('safe'); if (!w) return null; const an = gg.analyse(w); return { db: Number(an.db10) || 0, wiring: w, issues: an.issues || [] }; } catch (e) { return null; }
        };
        /*
         * Room kept for the DJ: the lightest mixer and two decks of the
         * garage go in the same vehicle, so the load check counts them (they
         * are not put on the wall: the player places them). Not a stand: the
         * game files tarps and stands under the same kind.
         */
        const lightest = (kind, n) => (garage.gear || []).filter((x) => x.kind === kind).map((x) => gearKey(x.kind, x.itemId, x.lfDriverId, x.mfDriverId, x.hfDriverId))
          .flatMap((k) => itemsOf(d, { pieces: [], items: [{ key: k }] }).map((it) => ({ k, it })))
          .sort((a, b) => a.it.weightKg - b.it.weightKg).slice(0, n);
        const kept = [...lightest('mixer', 1), ...lightest('deck', 2)];
        const keptItems = kept.map((x) => x.it);
        const fits = (v, c) => fitFn(v, itemsOf(d, lay(c)).concat(keptItems));
        const one = {};
        for (const k of Object.keys(inv)) one[k] = itemsOf(d, lay({ [k]: 1 }))[0] || null;
        const share = (v, k) => {
          if (!one[k]) return 1e-3;
          const f = fitFn(v, [one[k]].concat(keptItems));
          if (f.tooBig.length) return 1e9;
          const base = fitFn(v, keptItems);
          return Math.max((f.weightKg - base.weightKg) / Math.max(1, f.payloadKg), (f.volumeM3 - base.volumeM3) / Math.max(0.01, f.usableM3));
        };
        const res = await bestStack({ inv, vehicles: opts.map((o) => o.vehicle), measure, fits, share, breathe, now: () => performance.now(),
          progress: (i, n, v) => say(msg, `Véhicule ${i + 1} sur ${n} : ${esc(opts[i].label)}…`) });
        // Your own walls are candidates too: the gear of each, as a stack.
        const extras = [];
        const gearOf = (plan) => { const c = {}; for (const p of [...((plan && plan.pieces) || []), ...((plan && plan.items) || [])]) if (/^(enclosure|amplifier|processor|generator):/.test(p.key)) c[p.key] = (c[p.key] || 0) + 1; return c; };
        try { for (const w of (await api('/api/garage/walls')).walls || []) extras.push(gearOf(w.plan)); } catch (e) { /* no wall readable */ }
        try { const a = (await api('/api/parties')).active; if (a && a.link) extras.push(gearOf((await api(`/api/parties/${encodeURIComponent(a.link)}`)).plan)); } catch (e) { /* no party */ }
        // Then the best ones tuned the way Branchement does (prudent).
        const tune = async (cnt) => {
          const r = await optimiseWall({ mods, game: cfg.game, wall: { id: 'stack', name: 'stack', plan: lay(cnt) }, cat, crafts: garage.crafts || [], budgetMs: 3000, progress: () => {}, breathe, now: () => performance.now() });
          const v = r.variants.opt_safe || r.variants.auto_safe;
          return v && v.s ? { db: v.s.db, wiring: v.wiring } : null;
        };
        await polishStacks({ out: res, extras, inv, measure, fits, tune, limit: 6,
          progress: (i, n) => say(msg, `Réglage des meilleurs murs comme Branchement : ${i + 1} sur ${n} (3 s chacun)…`) });
        say(msg, '');
        last = { cat, held, hired, B, lay, kept: kept.map((x) => x.it.name || gearLabel(cat, x.k)), rows: opts.map((o, i) => Object.assign({}, o, res[i])) };
        openKey = null;
        render();
      } catch (e) {
        say(msg, esc(e.message), true);
      } finally {
        go.disabled = false;
      }
    };

    const what = (o) => (o.owned ? (o.rented ? 'déjà loué' : 'à toi') : `${fr(o.rentEur, 0)} g/jour`);
    const contents = (cnt) => Object.keys(cnt).sort((a, b) => ['enclosure', 'amplifier', 'processor', 'generator'].indexOf(parseGearKey(a).kind) - ['enclosure', 'amplifier', 'processor', 'generator'].indexOf(parseGearKey(b).kind))
      .map((k) => `${cnt[k]} × ${esc(gearLabel(last.cat, k))}${last.hired.has(k) ? ' <span class="pill">loué</span>' : ''}`);
    const load = (c) => `${fr(Math.round(c.weightKg), 0)} kg sur ${fr(Math.floor(c.payloadKg), 0)} · ${fr(c.volumeM3, 1)} m³ sur ${fr(c.usableM3, 1)}`;

    function render() {
      const db10 = (r) => (r.best ? Math.round(r.best.db * 10) : -1);
      const rows = last.rows.slice().sort((a, b) => db10(b) - db10(a) || a.rentEur - b.rentEur || Number(b.owned) - Number(a.owned));
      const ok = rows.filter((r) => r.best);
      const lines = [];
      if (ok.length) {
        const top = ok[0].best.db;
        // The cheapest way to the loudest sound (within 0.1 dB).
        const loud = ok.filter((r) => r.best.db >= top - 0.1).sort((a, b) => a.rentEur - b.rentEur || Number(b.owned) - Number(a.owned))[0];
        const nBox = (c) => Object.keys(c).filter((k) => /^enclosure:/.test(k)).reduce((s, k) => s + c[k], 0);
        lines.push({ head: `Le plus fort : <b>${esc(loud.label)}</b> (${what(loud)})`, value: `${fr(loud.best.db, 1)} dB`, why: `${nBox(loud.best.cnt)} caissons. ${load(loud.check)}.` });
        const mine = ok.filter((r) => r.owned)[0];
        if (mine && mine !== loud) lines.push({ head: `Avec ${mine.rented ? 'ce que tu as déjà' : 'tes véhicules'} : <b>${esc(mine.label)}</b> (${what(mine)})`, value: `${fr(mine.best.db, 1)} dB`, why: `${nBox(mine.best.cnt)} caissons. ${load(mine.check)}.` });
      }
      const card = ok.length
        ? answer({ title: 'Ton meilleur stack', lines, note: 'Niveaux une fois le mur réglé comme Branchement (prudent). Clique un véhicule pour voir le mur et le créer dans ton garage, déjà câblé ainsi.' })
        : answer({ title: 'Aucun mur ne rentre', lines: [{ head: 'Même le groupe et un caisson ne rentrent dans aucun véhicule que tu peux prendre.', why: `Tes permis : ${esc(['B', ...last.held.filter((x) => x !== 'B')].join(', '))}.` }] });
      const tr = (r) => {
        const open = openKey === r.key;
        const row = `<tr class="click" data-k="${esc(r.key)}"${open ? ' style="font-weight:bold"' : ''}><td style="white-space:normal">${esc(r.label)}</td><td>${esc(r.licence)}</td><td class="num">${what(r)}</td><td class="num">${r.best ? `<b>${fr(r.best.db, 1)} dB</b>${r.best.tuned ? '' : ' <span class="pill">non réglé</span>'}` : '—'}</td><td class="num">${r.best ? `${pct(r.check.weightKg, r.check.payloadKg)} %` : ''}</td><td class="num">${r.best ? `${pct(r.check.volumeM3, r.check.usableM3)} %` : ''}</td></tr>`;
        if (!open) return row;
        if (!r.best) return row + '<tr><td colspan="6" class="muted" style="white-space:normal">Même le groupe et un caisson n\'y rentrent pas.</td></tr>';
        const iss = issuesText(r.best);
        return row + `<tr><td colspan="6" style="white-space:normal"><ul>${contents(r.best.cnt).map((x) => `<li>${x}</li>`).join('')}</ul>
<p class="muted">${r.best.tuned ? `Avec le « Brancher tout » du jeu : ${fr(r.best.auto, 1)} dB ; réglé comme Branchement : ${fr(r.best.db, 1)} dB.` : 'Niveau avec le « Brancher tout » du jeu : ce mur n\'a pas été réglé (seuls les meilleurs le sont). Passe-le dans Branchement après l\'avoir créé.'}</p>
<p class="muted">Chargement : ${load(r.check)}. ${last.kept.length ? `Place gardée pour ${esc(last.kept.join(', '))} (comptés dans le chargement). ` : ''}Reste ${fr(Math.max(0, Math.floor(r.check.payloadKg - r.check.weightKg)), 0)} kg pour le reste (stand, lumières…).${r.parts.some((p) => p.rented && p.until) ? ` Location jusqu'au ${new Date(r.parts.find((p) => p.until).until).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}.` : ''}</p>
${iss ? `<p class="muted">Le jeu signale : ${esc(iss)}.</p>` : ''}
<p><button class="go" id="st-make">Créer ce mur dans ton garage</button></p><div id="st-make-msg"></div></td></tr>`;
      };
      out.innerHTML = card + `<div class="wrap"><table><thead><tr><th>Véhicule</th><th>Permis</th><th class="num">Location</th><th class="num">Mur</th><th class="num">Poids</th><th class="num">Volume</th></tr></thead><tbody>${rows.map(tr).join('')}</tbody></table></div>`
        + `<p class="muted">${rows.length} véhicules essayés avec tes permis (${esc(['B', ...last.held.filter((x) => x !== 'B')].join(', '))}). « Poids » et « Volume » : ce que le mur${last.kept.length ? ' et le matériel du DJ remplissent' : ' remplit'} du véhicule.</p>`;
      out.querySelectorAll('tr[data-k]').forEach((t) => { t.onclick = () => { openKey = openKey === t.dataset.k ? null : t.dataset.k; render(); }; });
      const make = out.querySelector('#st-make');
      if (make) {
        const r = rows.find((x) => x.key === openKey), mm = out.querySelector('#st-make-msg');
        const name = `Stack ${r.label}`.slice(0, 40);
        make.onclick = async () => {
          // Two clicks: the first only says what the second will do.
          if (make.dataset.armed !== '1') {
            make.dataset.armed = '1';
            make.textContent = `Confirmer : créer « ${name} » (${fr(r.best.db, 1)} dB)`;
            say(mm, 'Ça ajoute un nouveau mur à ton garage, câblé, sans toucher à tes autres murs. Il n\'a ni platines ni table de mixage : ajoute-les dans « Ton terrain ».');
            return;
          }
          make.disabled = true;
          try {
            say(mm, 'Création…');
            const plan = withWiring(last.lay(r.best.cnt), r.best.wiring);
            const j = await api('/api/garage/walls', { name, plan });
            const walls = (j && j.walls) || ((await api('/api/garage/walls')).walls || []);
            const w = walls.find((x) => String(x.id) === String(j && j.id)) || walls.find((x) => x.name === name);
            let check = '';
            if (w && w.plan) {
              const gg = last.B.forPlan(w.plan);
              const got = gg ? Number(gg.analyse(w.plan.wiring || {}).db10) || 0 : null;
              check = got == null ? '' : Math.abs(got - r.best.db) < 0.05 ? ` Le jeu le calcule à <b>${fr(got, 1)} dB</b>, comme prévu.` : ` <span class="warn">Le jeu le calcule à ${fr(got, 1)} dB au lieu de ${fr(r.best.db, 1)} : ouvre-le dans « Ton terrain » et relance « Branchement » dessus.</span>`;
            }
            make.textContent = 'Créé';
            say(mm, `« ${esc(name)} » est dans ton garage.${check} Ouvre-le dans « Ton terrain » pour y poser platines et table.`);
          } catch (e) {
            make.disabled = false;
            say(mm, esc(e.message), true);
          }
        };
      }
    }
  };

  // What the garage already holds, for a garage wall: a spare costs nothing.
  async function ownedFor(t) {
    if (t.kind !== 'garage') return null;
    const owned = {};
    for (const g of (((await api('/api/garage')).garage || {}).gear || [])) {
      if (g.rental) continue;
      const k = gearKey(g.kind, g.itemId, g.lfDriverId, g.mfDriverId, g.hfDriverId);
      owned[k] = (owned[k] || 0) + (g.qty || 0);
    }
    return owned;
  }

  /*
   * What a wall plays once tuned like Branchement (prudent), or with its own
   * wiring if that is louder. The search is random and short: one run of
   * 2.5 s on a real wall gave 135.8, 136.0 or 136.2 dB for the same plan,
   * and two runs of 1.5 s keeping the best landed on 136.2 nearly every
   * time, for about the same wait. null when the wall cannot be tuned.
   */
  async function tunedDb({ mods, game, cat, crafts }, plan) {
    let best = null;
    for (let run = 0; run < 2; run++) {
      try {
        const r = await optimiseWall({ mods, game, wall: { id: 'tune', name: 'tune', plan }, cat, crafts, budgetMs: 1500, progress: () => {}, breathe, now: () => performance.now() });
        for (const x of [r.variants.opt_safe, r.variants.current]) if (x && x.s && Number.isFinite(x.s.db) && (best == null || x.s.db > best)) best = x.s.db;
      } catch (e) { /* this run failed: the other may not */ }
    }
    return best;
  }

  views.achats = async (el) => {
    el.innerHTML = `<h3>Quoi acheter pour ton mur</h3>
<p class="lead">Trouve ce qui fait jouer ton mur plus fort pour le moins cher.</p>
${howTo(`<p>Le script essaie chaque achat possible sur ton mur : un caisson de plus, un autre modèle, d'autres haut-parleurs (ceux du plan comme les « hors plan »), un ampli, un processeur, un groupe. Chaque variante est d'abord branchée par le « Brancher tout » du jeu (prudent) et mesurée par son calcul, pour trier vite. Puis les meilleures (par gain et par dB pour 1 000 g, et celles du conseil) sont réglées comme le fait Branchement, câblage et coupures du processeur, et comparées à ton mur réglé de la même façon (ou à ton câblage s'il est plus fort) : c'est ce gain-là qui est affiché, celui que tu verras dans le jeu une fois le mur rebranché. Le « Brancher tout » seul se trompe souvent : un ampli de plus y gagne 0,2 dB et rien du tout une fois le mur réglé.</p>
<p>Un gain se mesure seul : deux achats ensemble ne s'additionnent pas forcément (un ampli de plus n'aide que s'il y a des caissons à brancher dessus). Un caisson ajouté va sur sa colonne la plus courte, un nouveau modèle dans une colonne à droite. « Remplacer » compte le prix des neufs, pas la revente des anciens ; « Changer les HP » ne compte que les HP (les anciens retournent au garage, et le garage du jeu fait l'échange). Ce que ton garage a déjà en plus de ce mur n'est pas payé (s'il sert sur un autre mur, il faudra le racheter). Le jeu peut aussi demander un niveau pour certains achats, et de la place dans ton garage.</p>
<p>Rien n'est acheté ni modifié : tu achètes dans le magasin du jeu, puis « Branchement » trouve le meilleur câblage.</p>`)}
<div id="ac-form">Chargement de tes murs…</div><div id="ac-msg"></div><div id="ac-out"></div>`;
    const form = el.querySelector('#ac-form'), msg = el.querySelector('#ac-msg'), out = el.querySelector('#ac-out');
    const targets = await listTargets();
    if (!targets.length) { form.innerHTML = '<p>Aucun mur de son : ni dans ton garage, ni sur le terrain de ton sound, ni de teuf en cours.</p>'; return; }
    const saved = store.get('achats', {});
    let money = null;
    let xp = null;
    try { const p = (await api('/api/player')).player; if (typeof p.moneyCents === 'number') money = p.moneyCents; if (typeof p.xp === 'number') xp = p.xp; } catch (e) { /* unknown: no default budget */ }
    const groups = [...new Set(targets.map((t) => t.group))];
    form.innerHTML = `<div class="row"><label>Mur <select id="ac-wall">${groups.map((g) => `<optgroup label="${esc(g)}">${targets.filter((t) => t.group === g).map((t) => `<option value="${esc(t.key)}"${t.key === saved.wall ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</optgroup>`).join('')}</select></label>
<label>Budget <input id="ac-budget" type="number" min="0" step="100" style="width:7em" value="${saved.budget != null ? saved.budget : money != null ? Math.floor(money / 100) : ''}" placeholder="sans limite"> galettes</label>
<label><input type="checkbox" id="ac-locked"${saved.locked ? ' checked' : ''}> montrer aussi ce qui demande un niveau plus haut</label>
<button class="go" id="ac-go">Chercher</button></div>${money != null ? `<p class="muted">Tu as ${(money / 100).toLocaleString('fr-FR')} galettes.</p>` : ''}`;
    const go = form.querySelector('#ac-go');
    let last = null;
    go.onclick = async () => {
      const key = form.querySelector('#ac-wall').value;
      const t = targets.find((x) => x.key === key);
      store.set('achats', { wall: key, budget: form.querySelector('#ac-budget').value === '' ? null : +form.querySelector('#ac-budget').value });
      go.disabled = true;
      out.innerHTML = '';
      try {
        say(msg, 'Chargement du calcul du jeu…');
        const [mods, cfg, cat, here] = await Promise.all([loadGameModules(), loadConfig(), api('/api/catalogue'), loadTarget(t)]);
        const owned = await ownedFor(t);
        const res = await adviseWall({ mods, game: cfg.game, plan: here.plan, cat, crafts: here.crafts, owned, xp,
          progress: (text, pct) => say(msg, `${esc(text)} <span class="muted">${Math.round(pct)} %</span>`), breathe, now: () => performance.now() });
        // Then the best ones measured as the wall really plays: tuned like
        // Branchement, or the wall's own wiring if that is louder.
        const tune = (p) => tunedDb({ mods, game: cfg.game, cat, crafts: here.crafts }, p);
        const bv = form.querySelector('#ac-budget').value;
        const tuned = await tuneOptions({ plan: here.plan, options: res.options, tune, limit: 6,
          picks: (opts) => pickAdvice(opts, bv === '' ? Infinity : +bv * 100, form.querySelector('#ac-locked').checked),
          progress: (i) => say(msg, `Je règle les meilleurs achats comme Branchement pour mesurer ce qu'ils rapportent vraiment : ${i} réglés (3 s chacun, une minute environ)…`) });
        if (tuned.base != null) Object.assign(res, { options: tuned.options, dropped: tuned.dropped, plainDb: res.base.db, base: Object.assign({}, res.base, { db: tuned.base }), tuned: true });
        // The best low driver for each kind of box on the wall, from its sheet.
        const spec = findCabSpec(mods.G, cat, Number((cfg.game || {})['sound.offPlanDb']));
        const boxes = [];
        for (const k of [...new Set((here.plan.pieces || []).map((p) => p.key))]) {
          const cur = parseGearKey(k), enc = (cat.enclosures || []).find((e) => e.id === cur.itemId);
          if (!enc || enc.factoryFitted) continue;
          const rows = bestDrivers(cat, enc, spec, cur);
          if (rows.length > 1) boxes.push({ enc, cur, n: here.plan.pieces.filter((p) => p.key === k).length, rows });
        }
        const dPrice = findPricer(mods.G, cat);
        say(msg, '');
        last = Object.assign(res, { target: t, boxes, owned, dPrice, cat, offPlanDb: Number((cfg.game || {})['sound.offPlanDb']), swapMaxDb: Number((cfg.game || {})['sound.driverSwapMaxDb']) });
        render();
      } catch (e) {
        say(msg, esc(e.message), true);
      } finally {
        go.disabled = false;
      }
    };
    form.querySelector('#ac-locked').onchange = () => {
      store.set('achats', Object.assign(store.get('achats', {}), { locked: form.querySelector('#ac-locked').checked }));
      if (last) render();
    };
    form.querySelector('#ac-budget').onchange = () => {
      const v = form.querySelector('#ac-budget').value;
      store.set('achats', Object.assign(store.get('achats', {}), { budget: v === '' ? null : +v }));
      if (last) render();
    };

    const fr = (v, dg) => v.toLocaleString('fr-FR', { maximumFractionDigits: dg, minimumFractionDigits: dg });
    const gal = (c) => (c / 100).toLocaleString('fr-FR') + ' g';
    const GROUP_OF = (o) => (o.kind === 'hp' ? 'hp' : /^enclosure:/.test(o.key) ? 'box' : /^amplifier:/.test(o.key) ? 'amp' : 'other');
    const FILTERS = [['all', 'Tout'], ['box', 'Caissons'], ['hp', 'HP'], ['amp', 'Amplis'], ['other', 'Autres']];
    // Branchement's « Voir tous les amplis » opens here on the amplifiers.
    const asked = store.get('achatsAsk', null);
    if (asked) store.set('achatsAsk', null);
    let filter = (asked && asked.filter) || 'all', sortBy = 'perK', openRow = null;
    if (asked) setTimeout(() => go.click(), 0);

    // Per kind of box on the wall: one sentence, then its drivers folded.
    function hpBlock() {
      if (!last.boxes || !last.boxes.length) return '';
      const FIT = { reference: 'celui du plan', compatible: 'prévu par le plan', other: 'hors plan', factory: 'd\'usine' };
      const parts = last.boxes.map((b) => {
        // The level of the box once re-equipped: the game asks for it.
        const lvOf = (r) => (last.need ? last.need(gearKey('enclosure', b.enc.id, r.driver.id, b.cur.mfDriverId, b.cur.hfDriverId)) : null);
        const locked = (r) => !r.current && last.myLevel != null && Number.isFinite(lvOf(r)) && lvOf(r) > last.myLevel;
        const cur = b.rows.find((r) => r.current), best = b.rows[0], mine = b.rows.find((r) => !locked(r));
        const better = (r) => r && cur && !r.current && r.maxSpl - cur.maxSpl >= 0.05;
        let sentence = !cur || !better(best)
          ? `Pour tes ${esc(b.enc.model)}, ton HP actuel${cur ? ` (${esc(cur.driver.model)})` : ''} est déjà le meilleur.`
          : `Pour tes ${esc(b.enc.model)}, le meilleur HP est le <b>${esc(best.driver.model)}</b> : ${fr(best.maxSpl, 1)} dB max, contre ${fr(cur.maxSpl, 1)} avec l'actuel (${esc(cur.driver.model)})${best.fit === 'other' ? ', même hors plan' : ''}.`;
        if (better(best) && locked(best)) {
          sentence += ` Mais tes ${esc(b.enc.model)} ainsi équipés demandent le niveau ${lvOf(best)} (tu es niveau ${last.myLevel}).`
            + (better(mine) ? ` À ton niveau, le meilleur est le <b>${esc(mine.driver.model)}</b> : ${fr(mine.maxSpl, 1)} dB max.` : ' À ton niveau, ton HP actuel reste le meilleur.');
        }
        const tr = (r) => {
          const dk = gearKey('driver', r.driver.id), each = last.dPrice ? last.dPrice(dk) : null, need = b.n * r.count;
          const have = last.owned ? last.owned[dk] || 0 : 0;
          const cost = r.current ? 'monté' : each == null ? (have >= need ? 'déjà à toi' : 'pas en vente') : `${need} × ${(each / 100).toLocaleString('fr-FR')} g${have ? ` <span class="pill">${Math.min(have, need)} au garage</span>` : ''}`;
          return `<tr${r.current ? ' style="font-weight:bold"' : ''}><td>${esc(r.driver.model)}${r.current ? ' <span class="pill">actuel</span>' : ''}${locked(r) ? ` <span class="pill warn">niveau ${lvOf(r)}</span>` : ''}${r.cappedDb > 0.05 ? ' <span class="pill">plafonné</span>' : ''}</td><td class="${r.fit === 'other' ? 'warn' : 'muted'}">${FIT[r.fit] || r.fit}</td><td class="num">${fr(r.sensitivityDb, 1)} dB</td><td class="num">${fr(r.powerAesW, 0)} W</td><td class="num">${fr(r.impedanceOhm, 1)} Ω</td><td class="num"><b>${fr(r.maxSpl, 1)} dB</b></td><td class="num">${r.current ? '' : `${r.gain >= 0 ? '+' : '−'}${fr(Math.abs(r.gain), 1)} dB`}</td><td class="num">${cost}</td></tr>`;
        };
        const table = `<div class="wrap"><table><thead><tr><th>HP de grave</th><th>Plan</th><th class="num">Sensibilité</th><th class="num">Puissance</th><th class="num">Impédance</th><th class="num">Niveau max</th><th class="num">vs actuel</th><th class="num">Pour ce mur</th></tr></thead><tbody>${b.rows.map(tr).join('')}</tbody></table></div>`;
        return `<p>${sentence}</p>${fold(`Voir les ${b.rows.length} HP qui vont dans les ${esc(b.enc.model)}`, table)}`;
      });
      return fold('Le meilleur HP pour chaque caisson', `<p class="muted">Lu sur la fiche de chaque caisson, comme le garage du jeu : la sensibilité bouge de l'écart entre le HP et celui du plan, moins ${fr(Number.isFinite(last.offPlanDb) ? last.offPlanDb : 3, 0)} dB « hors plan » ; la puissance est celle des HP additionnés ; « niveau max » = sensibilité + puissance en dB, et le jeu plafonne ce qu'un HP changé apporte à ${fr(Number.isFinite(last.swapMaxDb) ? last.swapMaxDb : 2.5, 1)} dB au plus (« plafonné ») : plusieurs HP finissent au même niveau, le moins cher passe devant. Un caisson rééquipé plus fort demande le niveau de ce qu'il devient (« niveau N » quand c'est plus que le tien). Ce niveau ne compte pas tes amplis : le conseil plus haut, mesuré sur le mur branché, dit ce que ça rapporte vraiment.</p>${parts.join('')}`);
    }

    function render() {
      const bv = form.querySelector('#ac-budget').value;
      const budget = bv === '' ? Infinity : +bv * 100;
      const showLocked = form.querySelector('#ac-locked').checked;
      const nLocked = last.options.filter((o) => o.locked && o.cents <= budget).length;
      const fits = last.options.filter((o) => o.cents <= budget && (showLocked || !o.locked));
      const ctx = { cat: last.cat, offPlanDb: last.offPlanDb, issuesText };
      const advice = pickAdvice(last.tuned ? last.options.filter((o) => o.tuned) : last.options, budget, showLocked);
      const price = (o) => (o.cents > 0 ? gal(o.cents) : 'déjà à toi');
      let card;
      if (advice.length) {
        card = answer({
          title: `Mon conseil pour « ${esc(last.target.name)} » — il joue ${fr(last.base.db, 1)} dB à 10 m`,
          lines: advice.map((o) => { const t = adviceText(o, ctx); return { head: esc(t.head), value: `+${fr(o.gain, 1)} dB${o.tuned ? '' : ' (estimé)'} · ${price(o)}`, why: esc(t.why) }; }),
          note: (last.tuned ? 'Gains mesurés sur ton mur réglé comme Branchement (ou ton câblage s\'il est plus fort), après avoir réglé le mur avec l\'achat de la même façon. ' : '') + 'Chaque gain est mesuré seul : deux conseils ensemble ne s\'additionnent pas, achète-en un puis relance la recherche.',
        });
      } else {
        // The card cites measured gains only: say why none is left.
        const inBudget = (o) => o.cents <= budget;
        const lockedSure = last.options.filter((o) => inBudget(o) && o.locked).length;
        const guesses = last.options.filter((o) => inBudget(o) && !o.locked && !o.tuned).length;
        const why = !last.options.length ? 'Aucun achat essayé ne le fait jouer plus fort : il est déjà au mieux de ce que le magasin propose.'
          : budget <= 0 ? 'Ton budget est à 0 : mets un montant, ou vide la case pour voir sans limite.'
          : [lockedSure && !showLocked ? `${lockedSure > 1 ? `${lockedSure} achats dans ton budget le font` : 'Un achat dans ton budget le fait'} mais demande${lockedSure > 1 ? 'nt' : ''} un niveau plus haut que ton niveau ${last.myLevel} : coche la case pour ${lockedSure > 1 ? 'les' : 'le'} voir.` : '',
            guesses ? `Il reste ${guesses} achat${guesses > 1 ? 's' : ''} « estimé${guesses > 1 ? 's' : ''} » dans la liste (des amplis surtout) : ceux du même genre que j'ai réglés n'apportaient rien.` : '',
            !lockedSure && !guesses ? 'Ce qui le ferait jouer plus fort coûte plus que ton budget.' : ''].filter(Boolean).join(' ');
        card = answer({ title: `« ${esc(last.target.name)} » joue ${fr(last.base.db, 1)} dB à 10 m`, lines: [{ head: 'Aucun achat dans ce budget ne fait jouer ton mur plus fort.', why }] });
      }
      const list = fits.filter((o) => filter === 'all' || GROUP_OF(o) === filter)
        .sort((x, y) => (sortBy === 'cents' ? x.cents - y.cents : sortBy === 'gain' ? y.gain - x.gain : y.perK - x.perK));
      const th = (k, t) => `<th class="num sort" data-sort="${k}">${t}${sortBy === k ? ' ▾' : ''}</th>`;
      const rows = list.map((o, i) => {
        const t = adviceText(o, ctx);
        const det = openRow === o ? `<tr><td colspan="4" class="muted" style="white-space:normal">${esc(t.why)}</td></tr>` : '';
        return `<tr class="click" data-i="${i}"><td style="white-space:normal">${esc(t.head)}${o.locked ? ` <span class="pill warn">niveau ${o.level}</span>` : ''}</td><td class="num">${price(o)}</td><td class="num"><b>+${fr(o.gain, 1)} dB</b>${last.tuned && !o.tuned ? ' <span class="pill">estimé</span>' : ''}</td><td class="num">${Number.isFinite(o.perK) ? fr(o.perK, 2) : '∞'}</td></tr>${det}`;
      }).join('');
      const all = `<div class="row">${FILTERS.map(([k, t]) => `<button class="ghost${filter === k ? ' on' : ''}" data-filter="${k}"${filter === k ? ' style="border-color:#c4f82a;color:#fff"' : ''}>${t} (${k === 'all' ? fits.length : fits.filter((o) => GROUP_OF(o) === k).length})</button>`).join('')}</div>`
        + (list.length ? `<div class="wrap"><table><thead><tr><th>Achat</th>${th('cents', 'Prix')}${th('gain', 'Gain')}${th('perK', 'dB pour 1 000 g')}</tr></thead><tbody>${rows}</tbody></table></div><p class="muted">Clique une ligne pour savoir pourquoi.${last.tuned ? ' « estimé » : mesuré avec le seul « Brancher tout » du jeu, qui peut se tromper d\'un dB dans les deux sens ; seuls les meilleurs achats sont réglés (c\'est long), les autres le sont si tu les vois dans le conseil en haut.' : ''}</p>` : '<p class="muted">Rien dans cette catégorie.</p>');
      const wasOpen = out.querySelector('details.all') && out.querySelector('details.all').open;
      out.innerHTML = card
        + `<p class="muted">${last.tried} achats essayés, ${last.options.length} font jouer le mur plus fort${last.dropped ? ` (${last.dropped} autres semblaient le faire avec le « Brancher tout » du jeu, mais n'apportent rien une fois le mur réglé)` : ''}${budget < Infinity ? `, ${last.options.filter((o) => o.cents <= budget).length} dans ton budget` : ''}${nLocked && !showLocked ? ` (${nLocked} cachés : il faut un niveau plus haut que ton niveau ${last.myLevel})` : ''}.</p>`
        + fold(`Tous les achats qui font jouer plus fort (${fits.length})`, all, wasOpen).replace('class="fold"', 'class="fold all"')
        + hpBlock();
      out.querySelectorAll('[data-filter]').forEach((b) => { b.onclick = () => { filter = b.dataset.filter; openRow = null; render(); }; });
      out.querySelectorAll('[data-sort]').forEach((b) => { b.onclick = () => { sortBy = b.dataset.sort; render(); }; });
      out.querySelectorAll('tr[data-i]').forEach((r) => { r.onclick = () => { const o = list[+r.dataset.i]; openRow = openRow === o ? null : o; render(); }; });
    }
  };

  views.cablage = async (el) => {
    el.innerHTML = `<h3>Le meilleur branchement de ton mur</h3>
<p class="lead">Trouve le câblage qui fait jouer ton mur le plus fort, et l'applique si tu veux.</p>
${howTo(`<p>Le script cherche le câblage qui joue le plus fort à 10 m, avec le calcul du jeu lui-même : quel caisson sur quel canal, en série ou non, la voie de chaque canal, la prise de chaque ampli et les coupures du processeur.</p><p>Rien n'est enregistré sans que tu le demandes : « Appliquer » sous le résultat l'enregistre sur ton mur, après une confirmation, et garde ton câblage d'avant (« Remettre le câblage d'avant » en haut de l'onglet).</p><p>À fond : des haut-parleurs poussés peuvent griller en teuf (0,4 % de risque par minute si tout le mur l'est, −1,5 dB par casse). Plus fort, c'est plus de public au-delà de 120 dB, mais aussi plus de bruit chez les voisins.</p>`)}
<div id="cb-undo"></div><div id="cb-form">Chargement de tes murs…</div><div id="cb-msg"></div><div id="cb-out"></div>`;
    const form = el.querySelector('#cb-form'), msg = el.querySelector('#cb-msg'), out = el.querySelector('#cb-out');
    const undoEl = el.querySelector('#cb-undo');

    // The editor of « Ton terrain » keeps the wall being edited in a draft.
    // Unsaved changes to this wall there would be pushed into its history by
    // a save made here (the game says « modifié ailleurs »): refuse instead,
    // so nothing the player was doing changes under them.
    function unsavedInEditor(wallId, serverPlan) {
      try {
        const ls = W.localStorage;
        for (let i = 0; i < ls.length; i++) {
          const k = ls.key(i);
          if (/^pts_field_draft_/.test(k) && draftBlocks(JSON.parse(ls.getItem(k) || 'null'), wallId, serverPlan, W.location.pathname)) return true;
        }
      } catch (e) { /* no draft readable: nothing to protect */ }
      return false;
    }

    async function saveTarget(t, plan, before) {
      if (t.kind === 'garage') return api(`/api/garage/walls/${encodeURIComponent(t.id)}`, { plan, base: planFingerprint(before) }, 'PATCH');
      if (t.kind === 'sound') return api(`/api/sounds/${t.sound}/walls/${t.id}`, { plan, base: before }, 'PATCH');
      return api(`/api/parties/${encodeURIComponent(t.link)}/plan`, { plan });
    }

    // One save: the wall read again just before, only its wiring replaced,
    // refused if it changed since the search; then read back.
    async function saveWiring(t, wiring, expectFp) {
      const now = await loadTarget(t);
      if (t.kind === 'garage' && unsavedInEditor(t.id, now.plan)) throw new Error('Tu as des modifications non enregistrées de ce mur dans « Ton terrain ». Enregistre-les ou annule-les là-bas, puis relance « Chercher ».');
      if (now.canEdit === false) throw new Error('Le jeu ne te laisse pas modifier le montage de cette teuf.');
      if (expectFp && planFingerprint(now.plan) !== expectFp) throw new Error(`Le mur a changé depuis (dans ${PLACE[t.kind]} ou ailleurs) : relance « Chercher » avant d'appliquer.`);
      try {
        await saveTarget(t, withWiring(now.plan, wiring), now.plan);
      } catch (e) {
        /*
         * « Changed elsewhere » with a wall that has not changed: the server's
         * fingerprint of a wall saved by another path (a party's setup saved
         * as the wall) need not match the text the game rebuilds from it, so
         * no fingerprint is ever right. Read it again: still the same wall,
         * field by field, then save without the fingerprint, as the game's
         * editor does when it has none. A wall that really changed stops here.
         */
        if (!(t.kind === 'garage' && e.status === 409 && /changedElsewhere/.test(e.why || ''))) throw e;
        const again = await loadTarget(t);
        if (!samePlan(again.plan, now.plan)) throw new Error(`Le mur a changé depuis (dans ${PLACE[t.kind]} ou ailleurs) : relance « Chercher » avant d'appliquer.`);
        await api(`/api/garage/walls/${encodeURIComponent(t.id)}`, { plan: withWiring(again.plan, wiring) }, 'PATCH');
      }
      const back = await loadTarget(t).catch(() => null);
      return { before: now.plan, saved: back && back.plan };
    }

    function showUndo() {
      const u = store.get('cablage-undo', null);
      if (!u) { undoEl.innerHTML = ''; return; }
      // An undo saved before the sounds and parties: a garage wall.
      const t = u.target || { kind: 'garage', id: u.wallId, name: u.name };
      undoEl.innerHTML = `<p class="muted">Dernier câblage appliqué : « ${esc(u.name)} », le ${new Date(u.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}. <button id="cb-undo-go">Remettre le câblage d'avant</button> <button id="cb-undo-forget">Oublier</button></p><div id="cb-undo-msg"></div>`;
      const go = undoEl.querySelector('#cb-undo-go'), m = undoEl.querySelector('#cb-undo-msg');
      undoEl.querySelector('#cb-undo-forget').onclick = () => { store.set('cablage-undo', null); showUndo(); };
      go.onclick = async () => {
        if (go.dataset.armed !== '1') { go.dataset.armed = '1'; go.textContent = `Confirmer : remettre l'ancien câblage sur « ${u.name} »`; go.classList.add('go'); return; }
        go.disabled = true;
        try {
          say(m, 'Enregistrement…');
          await saveWiring(t, u.wiring, u.fp);
          store.set('cablage-undo', null);
          showUndo();
          say(msg, `Ancien câblage remis sur « ${esc(u.name)} ». Si ${PLACE[t.kind]} est ouvert, il se met à jour (le jeu dit « modifié ailleurs »).`);
        } catch (e) { go.disabled = false; say(m, esc(e.message), true); }
      };
    }
    showUndo();
    const targets = await listTargets();
    if (!targets.length) { form.innerHTML = '<p>Aucun mur de son : ni dans ton garage, ni sur le terrain de ton sound, ni de teuf en cours.</p>'; return; }
    const saved = store.get('cablage', {});
    // A choice saved before the sounds and parties is a garage wall's id.
    const savedKey = saved.wall == null ? '' : (/^[gsp]:/.test(String(saved.wall)) ? String(saved.wall) : 'g:' + saved.wall);
    const BUDGETS = [[6000, 'rapide (6 s)'], [15000, 'normale (15 s)'], [40000, 'poussée (40 s)']];
    const groups = [...new Set(targets.map((t) => t.group))];
    form.innerHTML = `<div class="row"><label>Mur <select id="cb-wall">${groups.map((g) => `<optgroup label="${esc(g)}">${targets.filter((t) => t.group === g).map((t) => `<option value="${esc(t.key)}"${t.key === savedKey ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</optgroup>`).join('')}</select></label>
<label>Recherche <select id="cb-budget">${BUDGETS.map(([ms, t]) => `<option value="${ms}"${ms === (saved.budget || 15000) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
<button class="go" id="cb-go">Chercher</button></div>`;
    const go = form.querySelector('#cb-go');
    go.onclick = async () => {
      const key = form.querySelector('#cb-wall').value, budgetMs = +form.querySelector('#cb-budget').value;
      const t = targets.find((x) => x.key === key);
      store.set('cablage', { wall: key, budget: budgetMs });
      go.disabled = true;
      out.innerHTML = '';
      try {
        say(msg, 'Préparation…');
        const progress = (text, pct) => say(msg, `${esc(text)}${pct != null ? ` <span class="muted">${Math.round(pct)} %</span>` : ''}`);
        progress('Chargement du calcul du jeu…');
        const [mods, cfg, cat, here] = await Promise.all([loadGameModules(), loadConfig(), api('/api/catalogue'), loadTarget(t)]);
        const res = await optimiseWall({ mods, game: cfg.game, wall: { id: t.key, name: t.name, plan: here.plan }, cat, crafts: here.crafts, budgetMs, progress, breathe: () => sleep(0), now: () => performance.now() });
        res.target = t;
        res.canEdit = here.canEdit !== false;
        res.ctx = { mods, game: cfg.game, plan: here.plan, cat, crafts: here.crafts };
        say(msg, '');
        render(res);
      } catch (e) {
        say(msg, esc(e.message), true);
      } finally {
        go.disabled = false;
      }
    };

    function render(res) {
      const V = res.variants;
      const cur = V.current;
      // Oasis reads the level of the wall as it is wired now.
      if (cur.s.db > 0) store.set('wallDb', { db: cur.s.db, name: res.wall.name, at: Date.now() });
      const rows = [
        ['current', 'Ton câblage', cur],
        ['auto_safe', '« Brancher tout » prudent (jeu)', V.auto_safe],
        ['auto_full', '« Brancher tout » à fond (jeu)', V.auto_full],
        ['procOnly', 'Ton câblage, processeur réglé', V.procOnly],
        ['opt_safe', 'Optimisé, prudent', V.opt_safe],
        ['opt_full', 'Optimisé, à fond', V.opt_full],
      ].filter((r) => r[2]);
      const dB = (v) => v.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      const gain = (v) => { const g = v.s.db - cur.s.db; return Math.abs(g) < 0.05 ? '—' : `<span class="${g > 0 ? 'good' : 'bad'}">${g > 0 ? '+' : ''}${dB(g)}</span>`; };
      const bestKey = rows.filter((r) => r[0].startsWith('opt')).sort((a, b) => b[2].s.db - a[2].s.db)[0];
      // The answer first: the best prudent wiring, what it brings, how much
      // there is to change; then « à fond » if it plays louder still.
      const safeKey = V.opt_safe ? 'opt_safe' : bestKey && bestKey[0];
      const safe = safeKey && V[safeKey], full = V.opt_full && V.opt_full !== safe ? V.opt_full : null;
      const verdict = wiringVerdict(cur.s.db, safe ? safe.s.db : cur.s.db, full ? full.s.db : null);
      const showKey = verdict.show === 'opt_safe' ? safeKey : verdict.show;
      const changesOf = (v) => {
        let n = 0;
        for (const a of res.amps) for (let ch = 0; ch < a.channels; ch++) if (!sameSig(chanSig(v.wiring, a.id, ch), chanSig(cur.wiring, a.id, ch))) n++;
        return n;
      };
      const lines = [];
      const iss = (v) => (issuesText(v.s) ? ` Le jeu signale : ${esc(issuesText(v.s))}.` : '');
      if (verdict.kind === 'better') {
        const g = safe.s.db - cur.s.db, n = changesOf(safe), pr = Object.keys(safe.wiring.procs || {}).length;
        lines.push({ head: `Recâble ton mur : il passe de ${dB(cur.s.db)} à ${dB(safe.s.db)} dB à 10 m`, value: `+${dB(g)} dB`,
          why: [n ? `${n} cana${n > 1 ? 'ux' : 'l'} d'ampli à changer` : 'Les canaux ne changent pas', pr ? 'le processeur à régler' : '', 'réglage prudent'].filter(Boolean).join(', ') + '.' + iss(safe) });
      } else if (verdict.kind === 'louder') {
        lines.push({ head: 'Ton câblage joue plus fort que le meilleur câblage prudent', value: `${dB(cur.s.db)} dB`,
          why: `Le meilleur prudent fait ${dB(safe.s.db)} dB : ton mur est sans doute réglé à fond, et des caissons poussés peuvent griller en teuf. Garde-le si tu acceptes ce risque.${iss(cur)}` });
      } else {
        lines.push({ head: 'Ton câblage est déjà le meilleur trouvé.', value: `${dB(cur.s.db)} dB`, why: iss(cur).trim() });
      }
      if (verdict.full) lines.push({ head: `Ou à fond : ${dB(full.s.db)} dB`, value: `+${dB(full.s.db - cur.s.db)} dB`, why: `<span class="warn">Des caissons poussés peuvent griller en teuf</span> (${full.s.pushed || 0} poussé${(full.s.pushed || 0) > 1 ? 's' : ''}). Clique « Voir » sur « Optimisé, à fond » plus bas pour le détail.` });
      out.innerHTML = answer({ title: `Le meilleur branchement pour « ${esc(res.wall.name)} »`, lines }) + `<div id="cb-amps"></div><div id="cb-detail"></div>` + fold('Comparer avec les autres câblages', `<div class="wrap"><table>
<thead><tr><th>Câblage</th><th class="num">dB à 10 m</th><th class="num">Gain</th><th class="num">Note</th><th>Ce que le jeu signale</th><th></th></tr></thead>
<tbody>${rows.map(([k, label, v]) => `<tr class="${k === 'opt_safe' ? 'best' : ''}"><td>${label}</td><td class="num"><b>${dB(v.s.db)}</b></td><td class="num">${gain(v)}</td><td class="num">${v.s.quality}</td><td class="muted">${esc(issuesText(v.s)) || '—'}</td><td>${k === 'current' ? '' : `<button data-show="${k}">Voir</button>`}</td></tr>`).join('')}</tbody></table></div>
<p class="muted">Calculé par le jeu pour le mur « ${esc(res.wall.name)} » tel qu'il est enregistré. « Voir » montre le détail d'un câblage au-dessus.</p>`);
      const detail = out.querySelector('#cb-detail');
      out.querySelectorAll('button[data-show]').forEach((b) => { b.onclick = () => { showDetail(b.dataset.show); detail.scrollIntoView({ block: 'start', behavior: 'smooth' }); }; });
      showDetail(showKey);
      ampBlock(out.querySelector('#cb-amps'), safe || cur);

      /*
       * « Ampli juste » in the wiring advised: the amplifier purchases that fix
       * it, from Achats' own trial (amplifiers only, so it takes a moment).
       */
      async function ampBlock(box, v) {
        const weak = ((v && v.s.issues) || []).filter((i) => i.code === 'amp.weak');
        if (!weak.length || !res.ctx) return;
        const byAmp = new Map();
        for (const i of weak) byAmp.set(i.amp, (byAmp.get(i.amp) || []).concat(i.values && i.values.pct));
        const tight = [...byAmp].map(([a, pcts]) => `${esc(res.names[a] || a)} (${pcts.length} cana${pcts.length > 1 ? 'ux' : 'l'} à ${[...new Set(pcts)].join(' et ')} %)`).join(', ');
        box.innerHTML = `<p class="muted">Amplis trop justes : ${tight}. Je cherche quel ampli acheter…</p>`;
        try {
          let xp = null;
          try { const p = (await api('/api/player')).player; if (typeof p.xp === 'number') xp = p.xp; } catch (e) { /* levels unknown */ }
          const owned = await ownedFor(res.target);
          const a = await adviseWall(Object.assign({}, res.ctx, { owned, xp, only: (c) => /^amplifier:/.test(c.key), breathe: () => sleep(0), now: () => performance.now() }));
          const fixes = ampFixes(a.options, a.base);
          // What each one is worth once the wall is tuned: the plain wiring
          // overstates amplifiers (+0.2 dB announced, nothing once tuned).
          if (fixes.length) {
            box.innerHTML = `<p class="muted">Amplis trop justes : ${tight}. Je mesure chaque ampli sur ton mur réglé comme Branchement (quelques secondes chacun)…</p>`;
            const tuneP = (p) => tunedDb(res.ctx, p);
            const b0 = await tuneP(res.ctx.plan);
            if (b0 != null) for (const f of fixes) { const t1 = await tuneP(f.plan); if (t1 != null) { f.gain = t1 - b0; f.tuned = true; } }
          }
          if (!box.isConnected) return;
          const price = (f) => (f.cents > 0 ? `${euro(f.cents)} galettes` : 'déjà dans ton garage') + (f.spare && f.cents > 0 ? ` (dont ${f.spare} déjà dans ton garage)` : '');
          const lines = fixes.map((f) => ({ head: esc(f.label), value: f.gain > 0.05 ? `+${dB(f.gain)} dB${f.tuned ? '' : ' (estimé)'}` : 'pas plus fort',
            why: `${price(f)}, ${f.weakLeft ? `il reste ${f.weakLeft} cana${f.weakLeft > 1 ? 'ux' : 'l'} trop juste${f.weakLeft > 1 ? 's' : ''}` : 'plus aucun ampli trop juste'}.` }));
          box.innerHTML = answer({ title: 'Pour régler les amplis trop justes',
            lines: lines.length ? lines : [{ head: 'Aucun ampli à ton niveau ne règle ça.', why: 'C\'est plutôt le nombre de caissons par canal qui coince : « Achats » dit ce qui fait jouer ton mur plus fort.' }],
            note: `Le jeu signale : ${tight}. Un ampli juste n'abîme rien, mais ses caissons reçoivent moins que ce qu'ils encaissent, donc le mur joue moins fort. Le gain est mesuré mur réglé comme Branchement, avant et après l'achat : « pas plus fort » veut dire que l'ampli fait taire l'alerte sans faire jouer le mur plus fort une fois réglé. Après l'achat, relance « Chercher » ici.` })
            + '<p><button class="ghost" id="cb-amps-all">Voir tous les amplis dans Achats</button></p>';
          box.querySelector('#cb-amps-all').onclick = () => {
            store.set('achats', Object.assign({}, store.get('achats', {}), { wall: res.target.key }));
            store.set('achatsAsk', { filter: 'amp' });
            show('achats');
          };
        } catch (e) {
          if (box.isConnected) box.innerHTML = `<p class="muted">Amplis trop justes : ${tight}. Je n'ai pas pu chercher quel ampli acheter (${esc(e.message)}) : regarde « Achats », filtre « Amplis ».</p>`;
        }
      }

      function showDetail(key) {
        const v = V[key];
        if (!v) { detail.innerHTML = ''; return; }
        const w = v.wiring, cw = cur.wiring;
        const label = rows.find((r) => r[0] === key)[1];
        const nm = (id) => res.names[id] || id;
        const boxText = (ids, series) => {
          if (!ids.length) return '<span class="muted">rien</span>';
          const groups = new Map();
          for (const b of ids) {
            // A head's treble input ("#0~hi") is the box "#0" itself.
            const [main, input] = b.split('~');
            const info = res.boxes[b] || Object.assign({}, res.boxes[main] || { model: main }, { input: input || null });
            const label = info.model + (info.input === 'hi' ? ' (entrée aigu)' : info.input ? ` (entrée ${info.input})` : '');
            const g = groups.get(label) || { n: 0, cols: new Set() };
            g.n++; if (info.col) g.cols.add(info.col);
            groups.set(label, g);
          }
          const pairs = series.length;
          return [...groups].map(([model, g]) => `${g.n} × ${esc(model)} <span class="muted">${g.cols.size ? `(col. ${[...g.cols].sort((a, b) => a - b).join(', ')})` : ''}</span>`).join(' + ')
            + (pairs ? ` · <b>${pairs} paire${pairs > 1 ? 's' : ''} en série</b>` : '');
        };
        const chRows = [];
        for (const a of res.amps) {
          for (let ch = 0; ch < a.channels; ch++) {
            const sig = chanSig(w, a.id, ch), was = chanSig(cw, a.id, ch);
            if (!sig.boxes.length && !was.boxes.length) continue;
            const info = (v.s.channels || []).find((c) => c.amp === a.id && c.ch === ch) || {};
            const changed = !sameSig(sig, was);
            const seriesIds = (w.channels.find((c) => c.amp === a.id && c.ch === ch) || {}).series || [];
            chRows.push(`<tr class="${changed ? 'best' : ''}"><td>${esc(nm(a.id))} · canal ${'ABCDEFGH'[ch]}</td><td>${sig.voie ? esc(VOIE_FR[sig.voie]) : '<span class="muted">—</span>'}</td><td>${boxText(sig.boxes, seriesIds)}</td><td class="num">${info.loadOhm ? (+info.loadOhm).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Ω' : '—'}</td><td>${changed ? '<b class="warn">à changer</b>' : '<span class="muted">pareil</span>'}</td></tr>`);
          }
        }
        // The power, generator by generator: what each outlet carries, its
        // strips, the load against the advised 80 %, and what changes.
        const watts = (x) => Math.round(x).toLocaleString('fr-FR') + ' W';
        const draws = v.s.draws || {};
        const lineOf = (wr, gen, o) => ((wr.lines || []).find((l) => l.gen === gen && l.outlet === o) || { devices: [] }).devices;
        const stripsOf = (wr, gen, o) => ((wr.strips || []).find((x) => x.gen === gen && x.outlet === o) || { count: 0 }).count;
        const outletNos = (gen) => [...new Set([...(w.lines || []), ...(cw.lines || [])].filter((l) => l.gen === gen).map((l) => l.outlet))].sort((a, b) => a - b);
        const genRows = (v.s.gens || []).map((gn) => {
          const pct = gn.continuousW ? Math.round((gn.loadW / gn.continuousW) * 100) : 0;
          const adv = gn.continuousW ? Math.round((gn.usableW / gn.continuousW) * 100) : 80;
          const outs = outletNos(gn.gen).map((o) => {
            const now = lineOf(w, gn.gen, o), before = lineOf(cw, gn.gen, o);
            const changed = now.length !== before.length || now.some((x) => !before.includes(x));
            if (!now.length && !changed) return '';
            const st = stripsOf(w, gn.gen, o);
            const list = now.length ? now.map((x) => `${esc(nm(x))} <span class="muted">${watts(draws[x] || 0)}</span>`).join(', ') : '<span class="muted">rien</span>';
            return `<li>prise ${o + 1}${st ? ` (${st} multiprise${st > 1 ? 's' : ''})` : ''} : ${list}${changed ? ' <b class="warn">à changer</b>' : ''}</li>`;
          }).join('');
          const head = gn.loadW > 0
            ? `<b>${esc(nm(gn.gen))}</b> : ${watts(gn.loadW)}, <span class="${pct > adv ? 'bad' : ''}">${pct} %</span> de ${watts(gn.continuousW)} <span class="muted">(${adv} % conseillés)</span>`
            : `<b>${esc(nm(gn.gen))}</b> : <span class="muted">pas besoin, laisse-le éteint (moins de bruit et d'essence)</span>`;
          return `<li>${head}${outs ? `<ul>${outs}</ul>` : ''}</li>`;
        }).join('');
        const lights = v.s.lights || [];
        const maxCont = Math.max(0, ...(v.s.gens || []).map((gn) => gn.continuousW || 0));
        const ratio = ((v.s.gens || [])[0] && v.s.gens[0].continuousW) ? v.s.gens[0].usableW / v.s.gens[0].continuousW : 0.8;
        const dark = (v.s.unpowered || []).map((u) => {
          const need = (u.wantW || 0) / ratio;
          const why = need > maxCont ? ` : aucun de tes groupes ne la porte sous ${Math.round(ratio * 100)} % ; il faudrait un groupe d'au moins ${watts(need)} en continu` : ' : pas de place sous la charge conseillée avec le reste';
          return `<li><b>${esc(nm(u.id))}</b> (${watts(u.wantW || 0)}) reste débranché${why}.</li>`;
        }).join('');
        const power = `<ul>${genRows}</ul>${lights.length ? `<p>Lumières : <b>${lights.filter((l) => l.on && !l.smoke).length}</b> allumée${lights.filter((l) => l.on && !l.smoke).length > 1 ? 's' : ''} sur ${lights.filter((l) => !l.smoke).length}${lights.some((l) => l.smoke) ? ` · fumée : ${lights.some((l) => l.smoke && l.on) ? 'oui' : 'non'}` : ''}. Elles ne changent pas le son mais comptent dans le confort de la teuf (fumée +0,1, lumières jusqu'à +0,2 selon leur prix).</p>` : ''}${dark ? `<ul>${dark}</ul>` : ''}`;
        const procs = (v.s.procs || []).map((p) => {
          const set = (w.procs && w.procs[p.id]) || null;
          if (!set) return `<li>${esc(nm(p.id))} : réglage auto</li>`;
          return `<li>${esc(nm(p.id))}, « Régler » : ${p.cuts.filter((c) => set[c.key] != null).map((c) => `${CUT_FR[c.key] || c.key} <b>${set[c.key]} Hz</b> <span class="muted">(auto ${Math.round(c.autoHz)}, vert ${Math.round(c.zone.lo)}–${Math.round(c.zone.hi)})</span>`).join(' · ')}. Laisse les niveaux à 0.</li>`;
        }).join('');
        const drive = v.mode || (w.drive === 'full' ? 'full' : 'safe');
        detail.innerHTML = `<h4>Ce qu'il faut faire — ${esc(label)} : ${dB(v.s.db)} dB à 10 m</h4>
<div class="wrap"><table><thead><tr><th>Ampli · canal</th><th>Joue</th><th>Caissons</th><th class="num">Charge</th><th></th></tr></thead><tbody>${chRows.join('')}</tbody></table></div>
<p><b>Courant</b></p>${power}
<p><b>Processeur</b></p><ul>${procs || '<li class="muted">pas de processeur</li>'}</ul>
${(() => {
          // The game's own reading (documentation, "Le bilan"): from 2 dB
          // pulled down, a wall is held back by what it lacks, not too small.
          const t = (v.s.issues || []).find((i) => i.code === 'balance.trimmed' && i.values && i.values.db >= 2);
          if (!t) return '';
          const bass = t.voie === 'sub' || t.voie === 'kick';
          return `<p class="warn">Le processeur baisse ${bass ? 'ton grave' : 'ton aigu'} de ${(+t.values.db).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} dB pour l'équilibrer : ton mur est bridé par ${bass ? 'ses têtes' : 'ses graves'}. ${bass ? 'Des têtes' : 'Des caissons de grave'} en plus rapporteraient plus que n'importe quel branchement.</p>`;
        })()}
<p><b>Réglage du mur</b> : ${drive === 'full' ? '<span class="warn">à fond</span> (des caissons poussés peuvent griller)' : 'prudent'}${v.s.pushed ? ` · ${v.s.pushed} caisson${v.s.pushed > 1 ? 's' : ''} poussé${v.s.pushed > 1 ? 's' : ''}` : ''}.</p>
<p class="muted">Dans le jeu : « Modifier le mur » puis « Brancher ». Les colonnes comptent de gauche à droite sur le plan du mur ; des caissons identiques d'une même colonne sont interchangeables. Les lignes « à changer » diffèrent de ton câblage actuel. Ne clique pas sur « Brancher tout » après : il remettrait le processeur en auto.</p>
${key === 'current' || !res.canEdit ? '' : `<p><button class="go" id="cb-apply">Appliquer ce câblage à « ${esc(res.wall.name)} »</button></p><div id="cb-apply-msg"></div>`}${res.target.kind === 'party' && res.target.label.includes('en cours') ? '<p class="muted">Teuf en cours : le câblage change pendant qu\'elle joue, comme si tu le faisais dans le Montage.</p>' : ''}`;
        const apply = detail.querySelector('#cb-apply');
        if (apply) {
          const am = detail.querySelector('#cb-apply-msg');
          apply.onclick = async () => {
            // Two clicks: the first only says what the second will do.
            if (apply.dataset.armed !== '1') {
              apply.dataset.armed = '1';
              apply.textContent = `Confirmer : enregistrer « ${label} » (${dB(v.s.db)} dB) sur « ${res.wall.name} »`;
              say(am, `Ça remplace le câblage enregistré de ce mur (pas les caissons ni ce qui est posé). Ton câblage actuel est gardé : « Remettre le câblage d'avant » en haut de l'onglet.${(v.mode || (v.wiring.drive === 'full' ? 'full' : 'safe')) === 'full' ? ' <span class="warn">Réglage à fond : des caissons poussés peuvent griller en teuf.</span>' : ''}`);
              return;
            }
            apply.disabled = true;
            try {
              say(am, 'Enregistrement…');
              const { before, saved } = await saveWiring(res.target, v.wiring, planFingerprint(res.plan));
              store.set('cablage-undo', { target: res.target, name: res.wall.name, wiring: before.wiring || null, fp: saved ? planFingerprint(saved) : null, at: Date.now() });
              showUndo();
              // Read back what the game kept, and measure it with its own calculation.
              let check = '';
              if (saved) {
                // The calculation takes a wiring, against the plan as searched.
                const an = res.analyse(saved.wiring || {});
                const got = Number(an.db10) || 0;
                check = Math.abs(got - v.s.db) < 0.05
                  ? ` Le jeu le calcule à <b>${dB(got)} dB</b>, comme prévu.`
                  : ` <span class="warn">Le jeu le calcule à ${dB(got)} dB au lieu de ${dB(v.s.db)} : il a dû modifier une partie du câblage en l'enregistrant. Vérifie dans « Brancher », ou remets l'ancien.</span>`;
              }
              store.set('wallDb', { db: v.s.db, name: res.wall.name, at: Date.now() });
              apply.textContent = 'Appliqué';
              say(am, `Enregistré sur « ${esc(res.wall.name)} ».${check} Si ${PLACE[res.target.kind]} est ouvert, il se met à jour (le jeu dit « modifié ailleurs »). Relance « Chercher » avant d'appliquer un autre résultat.`);
            } catch (e) {
              apply.disabled = false;
              say(am, esc(e.message), true);
            }
          };
        }
      }
    }
  };

  // ---------------------------------------------------------------- 4. Mes spots

  views.spots = async (el) => {
    el.innerHTML = `<div class="row"><h3 style="flex:1;margin:0">Tes spots</h3><p class="lead" style="flex-basis:100%;order:9;margin:0">Range tes spots analysés et dit lequel est le meilleur pour une teuf.</p><label><input type="checkbox" id="sp-shared"> avec ceux de ton sound</label><button class="ghost" id="sp-reload">Recharger</button></div><div id="sp-out">Chargement…</div>`;
    const sort = store.get('spotSort', { k: 'ville', d: -1 });
    const draw = async (force) => {
      await loadSpots(force);
      const withShared = el.querySelector('#sp-shared').checked;
      const now = Date.now();
      const rows = [...data.spots.map((s) => ({ s, mine: true })), ...(withShared ? data.shared.map((s) => ({ s, mine: false })) : [])].map(({ s, mine }) => {
        const r = s.result || {};
        const burnUntil = s.burn && s.burn.until ? Date.parse(s.burn.until) : 0;
        const c = subCell(s.lat, s.lng);
        return {
          s, mine,
          lieu: r.near ? r.near.name : '—',
          vkm: r.near ? r.near.km : null,
          ville: r.near ? villeFactor(r.near.km) : 0,
          // No building inside the game's search radius comes back as null.
          verdict: r.verdict, bati: r.nearestBuildingM ?? (r.limits && r.limits.buildingSearchM) ?? null, batiOpen: r.verdict && r.nearestBuildingM == null,
          acces: r.access, accesM: r.accessM,
          teufs: s.parties || 0, burn: burnUntil > now ? burnUntil : 0, burnLevel: s.burn ? s.burn.level : 0,
          zone: c.y + ':' + c.x, maison: r.homeKm, pending: s.secondsLeft > 0,
        };
      });
      const val = (r) => r[sort.k] ?? -Infinity;
      rows.sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * sort.d);
      const col = (k, t, num) => `<th class="sort${num ? ' num' : ''}" data-k="${k}">${t}${sort.k === k ? (sort.d > 0 ? ' ↑' : ' ↓') : ''}</th>`;
      // The answer: the best spot to play now — not burnt, the most isolated,
      // reachable, then the best crowd.
      const VR = { isolated: 2, risky: 1, exposed: 0 };
      const ok = rows.filter((r) => r.s.result && !r.pending);
      const top = [...ok].sort((a, b) => (!a.burn - !b.burn) * -1 || (VR[b.verdict] ?? -1) - (VR[a.verdict] ?? -1) || (b.acces !== 'none') - (a.acces !== 'none') || b.ville - a.ville)[0];
      const card = !top ? '' : answer({ title: 'Ton meilleur spot pour une teuf', lines: [{
        head: `${esc(top.lieu)}${top.mine ? '' : ' <span class="pill">sound</span>'}`, value: `public ×${top.ville.toFixed(2).replace('.', ',')}`,
        why: `${top.verdict === 'isolated' ? 'Isolé' : top.verdict === 'risky' ? '<span class="warn">Risqué</span>' : '<span class="bad">Exposé</span>'} : premier bâtiment à ${top.batiOpen ? 'plus de ' : ''}${m(top.bati)}. Accès : ${esc(accessFr(top.acces))}${top.acces && top.acces !== 'none' ? ` à ${m(top.accesM)}` : ''}. ${top.burn ? `<span class="warn">Grillé jusqu'au ${esc(shortWhen(top.burn))}</span> (aucun de tes spots ne l'est pas).` : 'Pas grillé.'} Clique sa ligne plus bas pour centrer la carte dessus.` }] });
      el.querySelector('#sp-out').innerHTML = card + `<div class="wrap"><table>
<thead><tr>${col('lieu', 'Village')}${col('ville', 'Public', 1)}${col('bati', 'Bâti', 1)}${col('acces', 'Accès')}${col('teufs', 'Teufs', 1)}${col('burn', 'Grillé')}${col('zone', 'Zone')}${col('maison', 'Maison', 1)}</tr></thead>
<tbody>${rows.map((r) => `<tr class="click" data-lat="${r.s.lat}" data-lng="${r.s.lng}">
<td>${esc(r.lieu)} <span class="muted">${km(r.vkm)}</span>${r.mine ? '' : ' <span class="pill">sound</span>'}${r.pending ? ' <span class="pill">analyse…</span>' : ''}</td>
<td class="num">×${r.ville.toFixed(2)}</td>
<td class="num ${verdictCls(r.verdict)}" title="${esc(verdictFr(r.verdict))}">${r.batiOpen ? '≥ ' : ''}${m(r.bati)}</td>
<td class="${r.acces === 'none' ? 'bad' : ''}">${esc(accessFr(r.acces))} <span class="muted">${r.acces && r.acces !== 'none' ? m(r.accesM) : ''}</span></td>
<td class="num">${r.teufs}</td>
<td>${r.burn ? `<span class="warn">${esc(shortWhen(r.burn))}</span> <span class="muted">${Math.round(r.burnLevel * 100)} %</span>` : '<span class="muted">—</span>'}</td>
<td class="muted">${esc(r.zone)}</td>
<td class="num">${km(r.maison)}</td></tr>`).join('')}</tbody></table></div>
<p class="muted">Clique une ligne pour centrer la carte dessus. Clique un titre de colonne pour trier.</p>${howTo(`<p>« Public » est le facteur village : max(0,15 ; 1 − km/30). « Bâti » est coloré selon le verdict : <span class="good">isolé</span>, <span class="warn">risqué</span>, <span class="bad">exposé</span>. « Grillé » donne la fin et le niveau. « Zone » est la case d'abonnés d'un demi-degré (latitude:longitude).</p>`)}`;
    };
    el.addEventListener('click', (e) => {
      const th = e.target.closest('th[data-k]');
      if (th) { sort.d = sort.k === th.dataset.k ? -sort.d : -1; sort.k = th.dataset.k; store.set('spotSort', sort); draw(); return; }
      const tr = e.target.closest('tr[data-lat]');
      if (tr) flyTo(+tr.dataset.lat, +tr.dataset.lng, 14);
    });
    el.querySelector('#sp-shared').onchange = () => draw();
    el.querySelector('#sp-reload').onclick = () => draw(true);
    await draw();
  };

  // ---------------------------------------------------------------- 2. Oasis

  /*
   * Where tiles of the spot grid come from, best first:
   * 1. the copy kept in Tampermonkey's storage (a tile is the same for
   *    every wall and every player, so it is kept 60 days);
   * 2. the project folder, through serveur-grille.js when it runs: every
   *    tile analysed once, by any browser, kept for good. 404 there only
   *    means "not analysed yet";
   * 3. Overpass, one tile per request, computed here in slices, then kept
   *    in both places.
   */
  // Past OSM_TILES_MAX new tiles, an analysis is a long one: asked first, run
  // nearest first, a pause between tiles, and stoppable. Overpass is shared
  // and free; a tile is a few MB and up to a minute of its time.
  const TILE_KEEP_MS = 60 * 864e5, TILE_CACHE_MAX = 400, OSM_TILES_MAX = 6, TILE_PAUSE_MS = 3000;
  const b64 = {
    enc: (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); },
    dec: (s) => { const t = atob(s); const u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u; },
  };
  // gzip in and out, where the browser has the streams; stored raw otherwise.
  const canZip = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
  const zip = async (u8, how) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(how === 'in' ? new CompressionStream('gzip') : new DecompressionStream('gzip'))).arrayBuffer());
  const isGzip = (u8) => u8[0] === 0x1f && u8[1] === 0x8b;

  const tileCache = {
    async get(key) {
      const e = store.get('grid:' + key, null);
      if (!e || Date.now() - e.at > TILE_KEEP_MS) return null;
      try {
        let u8 = b64.dec(e.b);
        if (isGzip(u8)) u8 = await zip(u8, 'out');
        return Object.assign(decodeTile(u8), { src: e.src });
      } catch { return null; }
    },
    async put(key, tile, src) {
      let u8 = encodeTile(tile);
      if (canZip) u8 = await zip(u8, 'in');
      store.set('grid:' + key, { at: Date.now(), src, b: b64.enc(u8) });
      const idx = store.get('grid-index', []).filter((k) => k !== key);
      idx.push(key);
      // Oldest out first; without gzip a tile is about 270 kB, so fewer.
      const max = canZip ? TILE_CACHE_MAX : 40;
      while (idx.length > max) store.set('grid:' + idx.shift(), null);
      store.set('grid-index', idx);
    },
    clear() {
      for (const k of store.get('grid-index', [])) store.set('grid:' + k, null);
      store.set('grid-index', []);
    },
  };

  // The local server (serveur-grille.js): its meta.json, its tiles.
  function gmGet(url, binary) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET', url, timeout: 30000, headers: gridHeaders(),
        responseType: binary ? 'arraybuffer' : undefined,
        onload: (r) => resolve(r),
        onerror: () => reject(new Error(`${new URL(url).host} injoignable`)),
        ontimeout: () => reject(new Error(`${new URL(url).host} a mis trop de temps`)),
      });
    });
  }
  // 8788: the WikiMasters pool took 8787 on the same PC. An address saved
  // before the move is the old default, not a choice.
  const GRID_LOCAL = 'http://127.0.0.1:8788';
  const gridBase = () => {
    const v = (store.get('gridServer', '') || '').trim().replace(/\/+$/, '');
    return !v || v === 'http://127.0.0.1:8787' ? GRID_LOCAL : v;
  };
  // The group server's key, sent with every request to it (none locally).
  const gridHeaders = () => { const k = (store.get('gridKey', '') || '').trim(); return k ? { 'x-cle': k } : {}; };
  let gridMeta = null;
  async function gridServerMeta(force) {
    const base = gridBase();
    if (gridMeta && gridMeta.base === base && !force) return gridMeta;
    const r = await gmGet(base + '/meta.json');
    if (r.status === 401) throw new Error('le serveur de grille refuse la clé');
    if (r.status !== 200) throw new Error(`serveur de grille : meta.json ${r.status}`);
    const meta = JSON.parse(r.responseText);
    if (meta.version !== GRID.VERSION) throw new Error(`le serveur de grille garde la version ${meta.version}, le script lit la ${GRID.VERSION} : mets à jour le script`);
    return (gridMeta = Object.assign(meta, { base }));
  }
  // null: not analysed yet.
  async function serverTile(meta, ty, tx) {
    const r = await gmGet(`${meta.base}/tiles/${ty}/${tx}.bin`, true);
    if (r.status === 404) return null;
    if (r.status !== 200) throw new Error(`serveur de grille : case ${ty}/${tx} ${r.status}`);
    let u8 = new Uint8Array(r.response);
    if (isGzip(u8)) u8 = await zip(u8, 'out');
    return decodeTile(u8);
  }
  // Outlines of the tiles already analysed, so the player can see where an
  // analysis is instant: solid when kept in the folder, dashed when only in
  // this browser.
  function savedKeys(meta) {
    const folder = new Set((meta && meta.list) || []);
    const all = new Set([...folder, ...store.get('grid-index', [])]);
    return [...all].map((k) => { const [ty, tx] = k.split('_').map(Number); return { ty, tx, folder: folder.has(k) }; })
      .filter((x) => Number.isFinite(x.ty) && Number.isFinite(x.tx));
  }
  function drawSaved(meta) {
    const list = savedKeys(meta);
    setOverlay('saved', list.length ? (mp) => putSource(mp, 'ptst-saved', { type: 'FeatureCollection', features: list.map((x) => rect(tileBox(x.ty, x.tx), { f: x.folder ? 1 : 0 })) }, [
      // Two layers: the dash pattern cannot follow a property.
      { id: 'ptst-saved-l', type: 'line', filter: ['==', ['get', 'f'], 1], paint: { 'line-color': '#3ad6ff', 'line-width': 2, 'line-opacity': 0.85 } },
      { id: 'ptst-saved-d', type: 'line', filter: ['==', ['get', 'f'], 0], paint: { 'line-color': '#3ad6ff', 'line-width': 2, 'line-opacity': 0.85, 'line-dasharray': [2, 2] } },
    ]) : null);
    return list;
  }

  // Sent by Tampermonkey, not the page: a page cannot send the server a PUT
  // without a CORS preflight it never answers.
  async function saveTile(meta, t) {
    {
      let u8 = encodeTile(t);
      if (canZip) u8 = await zip(u8, 'in');
      const body = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
      const r = await new Promise((resolve, reject) => GM_xmlhttpRequest({
        method: 'PUT', url: `${meta.base}/tiles/${t.ty}/${t.tx}.bin`, data: body, timeout: 30000,
        headers: Object.assign({ 'content-type': 'application/octet-stream' }, gridHeaders()),
        onload: resolve, onerror: () => reject(new Error('serveur de grille injoignable')), ontimeout: () => reject(new Error('serveur de grille trop lent')),
      }));
      if (r.status !== 204) throw new Error(`serveur de grille : enregistrement refusé (${r.status} ${String(r.responseText || '').slice(0, 80)})`);
    }
  }

  async function osmTile(ty, tx, say1) {
    const raw = await overpass(overpassQuery(ty, tx), (hostName, round, wait) =>
      say1(hostName ? `téléchargement depuis ${hostName}${round ? ` (essai ${round + 1} sur 4)` : ''}, jusqu'à une minute` : `serveurs OpenStreetMap saturés, nouvel essai dans ${wait} s`));
    const osm = parseOverpass(raw);
    say1(`${osm.buildings.length.toLocaleString('fr-FR')} bâtiments, ${osm.roads.length.toLocaleString('fr-FR')} routes et chemins, ${osm.water.length} plans d'eau, calcul…`);
    // In slices of about 40 ms with a pause between them: one block of a few
    // seconds froze the whole browser, not just this tab.
    const steps = computeTileSteps(osm, ty, tx, {});
    let step, sliceAt = performance.now();
    while (!(step = steps.next()).done) {
      if (performance.now() - sliceAt < 40) continue;
      say1(`calcul ${Math.round(step.value * 100)} %`);
      await breathe();
      sliceAt = performance.now();
    }
    return step.value;
  }

  // Home: the game's own (/api/player), or a point the player set here.
  async function homeOf() {
    const own = store.get('home', null);
    if (own) return own;
    try {
      const h = (await api('/api/player')).player.home;
      if (h && typeof h.lat === 'number' && typeof h.lng === 'number') return { lat: h.lat, lng: h.lng, name: h.name || 'chez toi', game: true };
    } catch { /* no home known */ }
    return null;
  }

  // The layer: one colour per verdict, pale where a complaint can come.
  // The layer's bands: distance to the nearest building, as before 0.8, with
  // the last one split in two (the grid measures up to 2.5 km). Closer than
  // 600 m is left unpainted.
  const SPOT_BANDS = [
    [600, '#ff9f1a', 0.32, '600 m à 1 km (risqué)'],
    [1000, '#4cc21a', 0.5, '1 à 1,5 km (isolé)'],
    [1500, '#0ca678', 0.6, '1,5 à 2 km'],
    [2000, '#1971c2', 0.65, '2 à 2,5 km'],
    [2500, '#3b2bb5', 0.7, 'plus de 2,5 km'],
  ];
  const bandOf = (bm) => { let v = 0; for (let i = 0; i < SPOT_BANDS.length; i++) if (bm >= SPOT_BANDS[i][0]) v = i + 1; return v; };

  views.oasis = async (el) => {
    const opt = Object.assign({ db: null, hide: true, zone: 'view', sort: 'pub', layer: true }, store.get('oasis2Opt', {}));
    const lastWall = store.get('wallDb', null);
    if (opt.db == null) opt.db = lastWall ? Math.round(lastWall.db * 10) / 10 : 130;
    const sel = (id, vals, cur) => `<select id="${id}">${vals.map(([v, t]) => `<option value="${v}"${String(v) === String(cur) ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
    el.innerHTML = `<h3>Chasseur d'oasis et zones vides</h3>
<p class="lead">Trouve sur la carte des endroits isolés où poser un spot, sans voisin qui se plaigne.</p>
${howTo('<p>Le script cherche les spots avec les règles de la fiche du jeu : le premier bâtiment (ou, sans bâtiment à 1,5 km, le village), jusqu\'où ton mur s\'entend, le public gardé selon le village et l\'accès. Données OpenStreetMap, comme celles du jeu : la fiche du spot reste l\'arbitre. Public : ce que le village et l\'accès laissent venir (100 % : village à côté, route ou piste à 400 m). « OSM » : point pas encore vérifié dans le jeu.</p>')}
<div class="row"><label>Ton mur à 10 m <input id="oa-db" type="number" step="0.1" min="60" max="180" value="${opt.db}" style="width:5em"> dB</label><span class="muted">${lastWall ? `dernier calcul de « Branchement » : ${esc(lastWall.name)}, ${String(lastWall.db.toFixed(1)).replace('.', ',')} dB` : 'lance « Branchement » une fois pour le remplir tout seul'}</span></div>
<div class="row"><label><input type="checkbox" id="oa-hide"${opt.hide ? ' checked' : ''}> Écarter les spots où une plainte est possible avec ce mur</label></div>
<div class="row"><label>Zone ${sel('oa-zone', [['view', 'la vue'], ...[5, 10, 20, 30, 50].map((k) => [k, `à ${k} km de chez moi`])], opt.zone)}</label><label>Classer par ${sel('oa-sort', [['pub', 'public gardé'], ['home', 'proximité de chez moi'], ['mix', 'compromis']], opt.sort)}</label></div>
<div class="row"><label><input type="checkbox" id="oa-layer"${opt.layer ? ' checked' : ''}> Calque des zones</label><span class="muted">${SPOT_BANDS.map(([, c, , t]) => `<span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${c};margin:0 4px 0 8px"></span>${t}`).join('')} · plus pâle : plainte possible avec ton mur. Toujours affiché sur les cases déjà analysées.</span></div>
<div class="row"><button class="go" id="oa-go">Analyser</button><button class="ghost" id="oa-stop" style="display:none">Arrêter</button><button class="ghost" id="oa-clear">Effacer de la carte</button><button class="ghost" id="oa-home">Chez moi = centre de la carte</button><span class="muted" id="oa-area"></span></div>
<details id="oa-srv"><summary>Analyses partagées avec le groupe</summary>
<p class="muted">Mets l'adresse et la clé du serveur du groupe : chaque case analysée par l'un sert à tous, et les cases des autres s'affichent sur ta carte, sans repasser par OpenStreetMap. Sans serveur, chaque case de 0,25° (environ 28 × 19 km) est téléchargée depuis OpenStreetMap puis gardée 60 jours. Une case n'est téléchargée qu'une fois.</p>
<div class="row"><label>Adresse <input id="oa-url" placeholder="${GRID_LOCAL}" value="${esc(gridBase())}" style="width:18em"></label><label>Clé <input id="oa-key" type="password" placeholder="clé du groupe" value="${esc(store.get('gridKey', '') || '')}" style="width:10em" autocomplete="off"></label><button class="ghost" id="oa-test">Tester</button><button class="ghost" id="oa-seen">Voir mes cases (spots)</button><button class="ghost" id="oa-flush">Vider le cache du navigateur</button></div><div id="oa-srv-msg"></div></details>
<div id="oa-msg"></div><div id="oa-out"></div>`;
    const $ = (s) => el.querySelector(s);
    const map = getMap();
    const out = $('#oa-out'), msg = $('#oa-msg'), area = $('#oa-area');
    const tiles = new Map(); // key -> tile, for this tab's redraws
    let home = await homeOf();
    let last = null; // { zone box, home used, checks }
    let running = false, stopAsked = false;

    const readOpt = () => {
      opt.db = +$('#oa-db').value || null;
      opt.hide = $('#oa-hide').checked;
      opt.zone = $('#oa-zone').value === 'view' ? 'view' : +$('#oa-zone').value;
      opt.sort = $('#oa-sort').value;
      opt.layer = $('#oa-layer').checked;
      store.set('oasis2Opt', opt);
    };
    const zoneBox = () => {
      if (opt.zone === 'view') {
        if (!map) return null;
        const b = map.getBounds();
        return { s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() };
      }
      if (!home) return null;
      const dLat = (opt.zone * 1000) / M_PER_DEG_LAT, dLng = (opt.zone * 1000) / mPerDegLng(home.lat);
      return { s: home.lat - dLat, n: home.lat + dLat, w: home.lng - dLng, e: home.lng + dLng, r: opt.zone, c: home };
    };
    let updPage = null;
    const upd = () => {
      // Kept for the whole visit (see show()): only updated while on screen.
      if (!el.isConnected) return;
      const b = zoneBox();
      const go = $('#oa-go');
      if (!b) { area.textContent = opt.zone === 'view' ? 'carte du jeu introuvable : ouvre la carte et rouvre cet onglet' : 'domicile inconnu : place-le avec le bouton'; go.disabled = true; return; }
      const n = tilesIn(b).length;
      const kmw = ((b.e - b.w) * mPerDegLng((b.s + b.n) / 2)) / 1000, kmh = ((b.n - b.s) * M_PER_DEG_LAT) / 1000;
      area.textContent = `${Math.round(kmw)} × ${Math.round(kmh)} km, ${n} case${n > 1 ? 's' : ''} de grille` + (n > 200 ? ' : trop grand, zoome' : '');
      go.disabled = running || n > 200;
    };
    if (map) map.on('moveend', (updPage = fnToPage(upd)));
    el.onShow = upd; // the map may have moved while it was away
    gridServerMeta(true).then(drawSaved, () => drawSaved(null)).then(refreshLayer);
    upd();

    // Cells of the zone, judged with the game's rules and this wall.
    function judged(rules) {
      const b = last.box, cells = [];
      const carry = opt.db ? carryM(opt.db, rules) : null;
      for (const { ty, tx } of tilesIn(b)) {
        const t = tiles.get(tileKey(ty, tx));
        if (!t) continue;
        for (let k = 0; k < t.n * t.n; k++) {
          // Cheap filters on the raw layers before building any object:
          // water, and a building closer than « Isolé ».
          if (t.flags[k] & 4) continue;
          if (t.bld[k] !== 255 && t.bld[k] * 10 < rules.aroundM) continue;
          const c = tileCell(t, k);
          if (c.lat < b.s || c.lat > b.n || c.lng < b.w || c.lng > b.e) continue;
          if (b.r && distM(c, b.c) > b.r * 1000) continue;
          cells.push(judgeCell(c, rules, opt.db));
        }
      }
      return { cells, carry };
    }

    async function redraw() {
      if (!last) return;
      const cfg = await loadConfig().catch(() => null);
      const rules = spotRules(cfg && cfg.game);
      const { cells, carry } = judged(rules);
      const { kept, candidates } = rankSpots(cells, { mode: opt.sort, home: last.home, hideComplaint: opt.hide && !!opt.db, aroundM: rules.aroundM });
      for (const f of kept) { const c = last.checks[f.lat.toFixed(5) + ',' + f.lng.toFixed(5)]; if (c) Object.assign(f, c); }
      render(kept, candidates, carry, rules);
      refreshLayer();
      return kept;
    }

    // The layer is the point of keeping tiles: it covers whatever part of
    // the map is on screen, from every tile already analysed (browser or
    // folder), redrawn as the map moves, panel open or not.
    const LAYER_TILES_MAX = 120;
    let layerSeq = 0;
    async function refreshLayer() {
      const seq = ++layerSeq;
      if (!opt.layer || !map) { setOverlay('empty', null); return; }
      const vb = map.getBounds();
      const view = { s: vb.getSouth(), n: vb.getNorth(), w: vb.getWest(), e: vb.getEast() };
      const list = tilesIn(view);
      if (list.length > LAYER_TILES_MAX) { setOverlay('empty', null); return; }
      const folder = new Set((gridMeta && gridMeta.list) || []);
      for (const { ty, tx } of list) {
        const key = tileKey(ty, tx);
        if (tiles.has(key)) continue;
        let t = await tileCache.get(key);
        if (!t && folder.has(key)) { try { t = await serverTile(gridMeta, ty, tx); if (t) await tileCache.put(key, t, 'local'); } catch { /* left out */ } }
        if (t) tiles.set(key, t);
        if (seq !== layerSeq) return; // the map moved again meanwhile
      }
      const cfg = await loadConfig().catch(() => null);
      const rules = spotRules(cfg && cfg.game);
      if (seq !== layerSeq) return;
      drawLayer(rules, opt.db ? carryM(opt.db, rules) : null, view);
    }
    let layerTimer = null;
    if (map) map.on('moveend', fnToPage(() => { clearTimeout(layerTimer); layerTimer = setTimeout(refreshLayer, 300); }));

    function drawLayer(rules, carry, view) {
      if (!opt.layer) { setOverlay('empty', null); return; }
      if (!view) { refreshLayer(); return; }
      const list = tilesIn(view);
      // Zoomed out, blocks of 8 × 8 cells (about 1 km) take their best colour.
      const blk = list.length > 6 ? 8 : 1;
      const feats = [];
      for (const { ty, tx } of list) {
        const t = tiles.get(tileKey(ty, tx));
        if (!t) continue;
        const box = tileBox(ty, tx), N = t.n, C = (box.n - box.s) / N, M = N / blk;
        const cls = new Uint8Array(M * M);
        for (let k = 0; k < N * N; k++) {
          if (t.flags[k] & 4) continue;
          const bm = t.bld[k] === 255 ? Infinity : t.bld[k] * 10;
          const v = bandOf(bm);
          if (!v) continue;
          // Who complains: the building, or past 1.5 km the village.
          const nm = bm <= rules.searchM ? bm : rules.carryVillage && t.vkm[k] !== 255 ? Math.max(rules.searchM, t.vkm[k] * 200) : Infinity;
          const pale = carry != null && nm < carry;
          const code = v * 2 + (pale ? 0 : 1); // a quiet cell beats a pale one of the same colour
          const i = Math.floor(k / N), j = k % N;
          const kk = Math.floor(i / blk) * M + Math.floor(j / blk);
          if (code > cls[kk]) cls[kk] = code;
        }
        // Runs of one colour along a row are one rectangle.
        const D = C * blk;
        for (let i = 0; i < M; i++) {
          for (let j = 0; j < M;) {
            const code = cls[i * M + j];
            let e = j + 1;
            while (e < M && cls[i * M + e] === code) e++;
            if (code) feats.push(rect({ s: box.s + i * D, n: box.s + (i + 1) * D, w: box.w + j * D, e: box.w + e * D }, { v: code >> 1, q: code & 1 }));
            j = e;
          }
        }
      }
      const color = ['match', ['get', 'v'], ...SPOT_BANDS.flatMap(([, col], i) => [i + 1, col]), '#000000'];
      const quiet = ['match', ['get', 'v'], ...SPOT_BANDS.flatMap(([, , op], i) => [i + 1, op]), 0.5];
      setOverlay('empty', (mp) => putSource(mp, 'ptst-empty', { type: 'FeatureCollection', features: feats }, [
        { id: 'ptst-empty-f', type: 'fill', paint: { 'fill-color': color, 'fill-opacity': ['case', ['==', ['get', 'q'], 1], quiet, 0.12], 'fill-outline-color': 'rgba(0,0,0,0)' } },
      ], 'ptst-oasis-c'));
    }

    $('#oa-go').onclick = async () => {
      readOpt();
      const go = $('#oa-go');
      const box = zoneBox();
      if (!box) return;
      go.disabled = true;
      running = true;
      $('#oa-stop').style.display = '';
      stopAsked = false;
      try {
        const list = tilesIn(box);
        let meta = null;
        try { meta = await gridServerMeta(true); } catch { /* not running: the browser keeps them */ }
        const keep = async (t) => {
          if (!meta) return;
          try { await saveTile(meta, t); saved++; } catch (e) { saveErr = e.message; }
        };
        let saved = 0, saveErr = null;
        // What would have to come from Overpass: refused past a few tiles.
        const need = [];
        for (const { ty, tx } of list) {
          const key = tileKey(ty, tx);
          if (tiles.has(key)) continue;
          const c = await tileCache.get(key);
          if (c) {
            tiles.set(key, c);
            // Analysed before the folder was there: it goes in now.
            if (meta && c.src === 'osm') { await keep(c); if (!saveErr) await tileCache.put(key, c, 'local'); }
            continue;
          }
          let t = null;
          if (meta) {
            try { t = await serverTile(meta, ty, tx); } catch { /* read from OSM instead */ }
          }
          if (t) { tiles.set(key, t); await tileCache.put(key, t, 'local'); continue; }
          need.push({ ty, tx, key });
        }
        if (need.length > OSM_TILES_MAX && !confirm(`Grande zone : ${need.length} cases jamais analysées à télécharger depuis OpenStreetMap, environ ${Math.ceil(need.length * 40 / 60)} min (une case n'est téléchargée qu'une fois).\n\nTu peux continuer à jouer pendant ce temps, et arrêter quand tu veux : les cases finies sont gardées et la carte se remplit au fur et à mesure.\n\nLancer ?`)) throw new Error('Analyse annulée. Zoome ou choisis une zone plus petite pour moins de cases à télécharger.');
        // Nearest the middle of the zone first: stopped early, the useful part is done.
        const mid = { lat: (box.s + box.n) / 2, lng: (box.w + box.e) / 2 };
        const midOf = (x) => { const b = tileBox(x.ty, x.tx); return distM(mid, { lat: (b.s + b.n) / 2, lng: (b.w + b.e) / 2 }); };
        need.sort((a, b) => midOf(a) - midOf(b));
        const long = need.length > OSM_TILES_MAX;
        home = await homeOf();
        last = { box, home, checks: store.get('oasisChecks', {}) };
        const t0 = Date.now();
        let done = 0, failed = null;
        for (const [n, x] of need.entries()) {
          if (stopAsked) break;
          const left = done ? ` · reste environ ${Math.max(1, Math.round(((Date.now() - t0) / done) * (need.length - n) / 60000))} min` : '';
          const say1 = (t) => say(msg, `Case ${n + 1} sur ${need.length} (${x.ty}/${x.tx}) : ${esc(t)}${left}`);
          let t;
          try { t = await osmTile(x.ty, x.tx, say1); } catch (e) {
            if (!long) throw e;
            // Overpass down for a while: one more try a minute later, then stop.
            say1('aucun serveur ne répond, nouvel essai dans une minute');
            for (let w = 0; w < 60 && !stopAsked; w++) await sleep(1000);
            if (stopAsked) break;
            try { t = await osmTile(x.ty, x.tx, say1); } catch (e2) { failed = e2.message; break; }
          }
          tiles.set(x.key, t);
          await keep(t);
          await tileCache.put(x.key, t, meta && !saveErr ? 'local' : 'osm');
          done++;
          if (long) {
            // The map fills in as it goes.
            if (done % 3 === 0) await redraw();
            if (n + 1 < need.length) await sleep(TILE_PAUSE_MS);
          }
        }
        const missing = need.length - done;
        if (missing) {
          say(msg, `${failed ? `OpenStreetMap ne répond plus (${esc(failed)}). ` : 'Arrêté. '}${done} case${done > 1 ? 's' : ''} sur ${need.length} téléchargée${done > 1 ? 's' : ''} et gardée${done > 1 ? 's' : ''}, ${missing} manquante${missing > 1 ? 's' : ''} : relance « Analyser » pour reprendre où ça s'est arrêté. Le classement porte sur ce qui est chargé.`, !!failed);
          await sleep(20);
        }
        if (meta) { try { meta = await gridServerMeta(true); } catch { /* stopped meanwhile */ } }
        drawSaved(meta);
        // Inside a closed <details>: opened when something there needs reading.
        if (saveErr || (!meta && need.length)) $('#oa-srv').open = true;
        if (saveErr) say($('#oa-srv-msg'), `Pas enregistré sur le serveur de grille : ${esc(saveErr)}`, true);
        else if (saved) say($('#oa-srv-msg'), `${saved} case${saved > 1 ? 's' : ''} enregistrée${saved > 1 ? 's' : ''} ${meta && meta.local === false ? 'sur le serveur du groupe' : 'dans le dossier du projet'}.`);
        else if (!meta && need.length) say($('#oa-srv-msg'), gridBase() === GRID_LOCAL ? 'Aucun serveur du groupe relié : ces cases restent gardées dans le navigateur seulement.' : 'Serveur du groupe injoignable : ces cases restent gardées dans le navigateur seulement.');
        if (!last || last.box !== box) { home = await homeOf(); last = { box, home, checks: store.get('oasisChecks', {}) }; }
        const stopNote = missing ? msg.innerHTML : '';
        say(msg, 'Classement…');
        await sleep(20);
        const kept = await redraw();
        // The game's own word on the ten best: its nearest village, and water.
        for (const [i, f] of kept.slice(0, 10).entries()) {
          const key = f.lat.toFixed(5) + ',' + f.lng.toFixed(5);
          if (last.checks[key]) continue;
          say(msg, `Vérification dans le jeu : point ${i + 1} sur ${Math.min(10, kept.length)}…`);
          try {
            const c = await api('/api/spots/check' + qs({ lat: f.lat.toFixed(5), lng: f.lng.toFixed(5) }));
            last.checks[key] = Object.assign({ gameWater: !!c.water }, c.near ? { gameVillage: c.near.name, gameKm: c.near.km } : {});
          } catch { /* the OSM figures stand */ }
        }
        const checks = Object.entries(last.checks);
        store.set('oasisChecks', Object.fromEntries(checks.slice(-300)));
        msg.innerHTML = stopNote;
        await redraw();
      } catch (e) {
        say(msg, esc(e.message), true);
      } finally {
        running = false;
        $('#oa-stop').style.display = 'none';
        upd();
      }
    };
    $('#oa-stop').onclick = () => { stopAsked = true; say(msg, 'Arrêt après la case en cours…'); };

    function render(kept, candidates, carry, rules) {
      const fr = (v, d) => v.toLocaleString('fr-FR', { maximumFractionDigits: d });
      const head = `<p class="muted">${opt.db ? `Ton mur (${fr(opt.db, 1)} dB à 10 m) s'entend jusqu'à <b>${m(carry)}</b> : au-delà de ${fr(rules.neighbourDb, 1)} dB chez le voisin, il se plaint. ` : ''}${candidates.toLocaleString('fr-FR')} cases isolées${opt.hide && opt.db ? ' sans plainte possible' : ''} dans la zone.</p>`;
      if (!kept.length) {
        out.innerHTML = head + `<p>Aucun spot isolé${opt.hide && opt.db ? ' sans plainte possible' : ''} ici. ${opt.hide && opt.db ? 'Baisse le niveau du mur, décoche « Écarter… », ou ' : ''}va vers la campagne.</p>`;
        setOverlay('oasis', null);
        return;
      }
      const pct = (f) => Math.round(f * 100) + ' %';
      const neighbour = (f) => !f.neighbour ? '<span class="muted">personne</span>'
        : f.neighbour.kind === 'building' ? `bâtiment à ${m(f.neighbour.m)}` : `village à ${m(f.neighbour.m)}`;
      const f0 = kept[0], pub0 = f0.gameKm != null ? Math.max(rules.townFloor, 1 - f0.gameKm / rules.drawKm) * f0.accessF : f0.publicF;
      const card = answer({ title: 'Le meilleur endroit trouvé', lines: [{
        head: `n° 1 : près de ${esc(f0.gameVillage || f0.village || '—')}`, value: `${pct(pub0)} du public`,
        why: `Premier voisin : ${neighbour(f0)}. Accès : ${f0.access === 'road' ? 'route ou piste' : f0.access === 'path' ? 'sentier seulement' : '<span class="warn">aucun</span>'}. ${f0.complaint ? '<span class="warn">Une plainte est possible avec ton mur.</span>' : 'Pas de plainte avec ton mur.'}${f0.gameWater ? ' <span class="warn">Le jeu y voit de l\'eau.</span>' : ''} Clique sa ligne pour centrer la carte, puis lance l'analyse du spot dans le jeu.` }],
        note: `${kept.length} endroit${kept.length > 1 ? 's' : ''} en tout, numérotés sur la carte.` });
      out.innerHTML = head + card + `<div class="wrap"><table><thead><tr><th>#</th><th>Village</th><th class="num">Public</th><th>Premier voisin</th><th>Accès</th><th>Plainte</th>${last.home ? '<th class="num">Chez moi</th>' : ''}<th>Coordonnées</th></tr></thead>
<tbody>${kept.map((f, i) => {
        const water = f.gameWater ? ' <span class="pill warn">eau dans le jeu</span>' : '';
        const vil = f.gameVillage ? `${esc(f.gameVillage)} <span class="muted">${km(f.gameKm)}</span>` : `${esc(f.village || '—')} <span class="muted">${km(f.villageKm)}</span> <span class="pill">OSM</span>`;
        const pub = f.gameKm != null ? Math.max(rules.townFloor, 1 - f.gameKm / rules.drawKm) * f.accessF : f.publicF;
        return `<tr class="click" data-lat="${f.lat}" data-lng="${f.lng}"><td>${i + 1}</td><td>${vil}${water}</td><td class="num"><b>${pct(pub)}</b></td><td>${neighbour(f)}</td><td>${f.access === 'road' ? 'route ou piste' : f.access === 'path' ? 'sentier seulement' : '<span class="warn">aucun</span>'}</td><td>${f.complaint ? `<span class="warn">possible ×${fr(f.risk, 1)}</span>` : 'non'}</td>${last.home ? `<td class="num">${km(f.homeKm)}</td>` : ''}<td class="muted">${f.lat.toFixed(5)}, ${f.lng.toFixed(5)}</td></tr>`;
      }).join('')}</tbody></table></div>
<p class="muted">Clique une ligne pour y centrer la carte, puis lance l'analyse du spot dans le jeu.</p>`;
      out.onclick = (e) => { const tr = e.target.closest('tr[data-lat]'); if (tr) flyTo(+tr.dataset.lat, +tr.dataset.lng, 15); };
      setOverlay('oasis', (mp) => {
        const font = styleFont(mp);
        putSource(mp, 'ptst-oasis', { type: 'FeatureCollection', features: kept.map((f, i) => point(f.lng, f.lat, { n: String(i + 1) })) }, [
          { id: 'ptst-oasis-c', type: 'circle', paint: { 'circle-radius': 11, 'circle-color': '#c4f82a', 'circle-stroke-color': '#15101f', 'circle-stroke-width': 2 } },
          ...(font ? [{ id: 'ptst-oasis-t', type: 'symbol', layout: { 'text-field': ['get', 'n'], 'text-font': font, 'text-size': 12, 'text-allow-overlap': true }, paint: { 'text-color': '#15101f' } }] : []),
        ]);
      });
    }

    // Changing a setting reranks what is loaded, without downloading again.
    for (const id of ['#oa-db', '#oa-hide', '#oa-sort', '#oa-layer']) $(id).onchange = () => { readOpt(); if (last) redraw(); else refreshLayer(); };
    $('#oa-zone').onchange = () => { readOpt(); upd(); };
    $('#oa-clear').onclick = () => { setOverlay('oasis', null); setOverlay('empty', null); setOverlay('saved', null); $('#oa-layer').checked = false; readOpt(); };
    $('#oa-home').onclick = () => {
      if (!map) return;
      const c = map.getCenter();
      home = { lat: c.lat, lng: c.lng, name: 'point choisi' };
      store.set('home', home);
      say(msg, `Chez toi : ${c.lat.toFixed(4)}, ${c.lng.toFixed(4)}, gardé dans le script.`);
      upd();
    };
    const keepServer = () => { store.set('gridServer', $('#oa-url').value.trim()); store.set('gridKey', $('#oa-key').value.trim()); gridMeta = null; };
    $('#oa-url').onchange = keepServer;
    $('#oa-key').onchange = keepServer;
    $('#oa-test').onclick = async () => {
      keepServer();
      const sm = $('#oa-srv-msg');
      try {
        const meta = await gridServerMeta(true);
        drawSaved(meta);
        say(sm, `Joint : ${(meta.tiles || 0).toLocaleString('fr-FR')} cases gardées${meta.dir ? ` dans ${esc(meta.dir)}` : meta.local === false ? ' sur le serveur du groupe' : ''}, encadrées en bleu sur la carte (pointillés : gardées dans ce navigateur seulement). « Voir mes cases » affiche leurs spots, sans rien télécharger.`);
      } catch (e) { say(sm, `${esc(e.message)}. ${gridBase() === GRID_LOCAL ? 'Mets l\'adresse et la clé du serveur du groupe.' : 'Vérifie l\'adresse et la clé du serveur du groupe.'}`, true); }
    };
    // The spots of every tile analysed so far, straight away: nothing is
    // downloaded, the tiles between them simply count as not loaded.
    $('#oa-seen').onclick = async () => {
      const sm = $('#oa-srv-msg'), go = $('#oa-go');
      if (running) { say(sm, 'Une analyse est en cours : arrête-la d\'abord.', true); return; }
      let meta = null;
      try { meta = await gridServerMeta(true); } catch { /* the browser's alone */ }
      let list = drawSaved(meta);
      if (!list.length) { say(sm, 'Aucune case analysée pour l\'instant.'); return; }
      readOpt();
      go.disabled = true;
      running = true;
      try {
        // Past 200, the nearest to the map's centre.
        const mp = getMap(), c = mp ? fromPage(mp.getCenter()) : null;
        const mid = (x) => { const tb = tileBox(x.ty, x.tx); return { lat: (tb.s + tb.n) / 2, lng: (tb.w + tb.e) / 2 }; };
        if (list.length > 200 && c) list = list.sort((p, q) => distM(c, mid(p)) - distM(c, mid(q))).slice(0, 200);
        for (const [i, x] of list.entries()) {
          const key = tileKey(x.ty, x.tx);
          if (tiles.has(key)) continue;
          say(msg, `Lecture des cases gardées : ${i + 1} sur ${list.length}…`);
          let t = await tileCache.get(key);
          if (!t && meta && x.folder) { try { t = await serverTile(meta, x.ty, x.tx); } catch { /* skipped */ } if (t) await tileCache.put(key, t, 'local'); }
          if (t) tiles.set(key, t);
        }
        const bs = list.map((x) => tileBox(x.ty, x.tx));
        const box = { s: Math.min(...bs.map((v) => v.s)), n: Math.max(...bs.map((v) => v.n)), w: Math.min(...bs.map((v) => v.w)), e: Math.max(...bs.map((v) => v.e)) };
        home = await homeOf();
        last = { box, home, checks: store.get('oasisChecks', {}) };
        say(msg, 'Classement…');
        await sleep(20);
        await redraw();
        say(msg, '');
        if (mp) mp.fitBounds(toPage([[box.w, box.s], [box.e, box.n]]), toPage({ padding: 40, maxZoom: 11 }));
        say(sm, `${list.length} case${list.length > 1 ? 's' : ''} analysée${list.length > 1 ? 's' : ''}, encadrée${list.length > 1 ? 's' : ''} en bleu : leurs meilleurs spots sont dans le tableau et sur la carte.`);
      } catch (e) {
        say(msg, esc(e.message), true);
      } finally {
        running = false;
        upd();
      }
    };
    $('#oa-flush').onclick = () => { tileCache.clear(); tiles.clear(); say($('#oa-srv-msg'), 'Cases gardées dans le navigateur effacées (le serveur de grille garde les siennes).'); };
    if (home && home.game) area.title = `Chez toi d'après le jeu : ${home.name}`;
  };

  // ---------------------------------------------------------------- 5. Zones

  views.zones = async (el) => {
    const st = store.get('zones', { on: false, wx: false, focus: null });
    await loadSpots();
    const posed = data.spots.filter((s) => s.parties > 0);
    el.innerHTML = `<h3>Zones d'abonnés</h3>
<p class="lead">Montre sur la carte quels abonnés de ton infoline un spot peut toucher.</p>
${howTo('<p>Les abonnés d\'une infoline sont rangés par cases d\'un demi-degré de latitude sur un demi-degré de longitude. Un spot voit les abonnés des 9 cases autour de la sienne. Une case fait environ 55 km du nord au sud, et 38 km d\'est en ouest à la latitude de Bourges.</p>')}
<div class="row"><label><input type="checkbox" id="zn-on"${st.on ? ' checked' : ''}> Afficher la grille sur la carte</label><label><input type="checkbox" id="zn-wx"${st.wx ? ' checked' : ''}> et les zones météo</label></div>
<div class="row"><label>Fenêtre de 9 cases autour de <select id="zn-focus"><option value="">aucun spot</option>${data.spots.map((s) => `<option value="${esc(s.id)}"${String(s.id) === String(st.focus) ? ' selected' : ''}>${esc(spotName(s))}</option>`).join('')}</select></label></div>
<div id="zn-out"></div>`;
    const cells = new Map();
    for (const s of posed) { const c = subCell(s.lat, s.lng); const k = cellKey(c); cells.set(k, (cells.get(k) || 0) + s.parties); }
    el.querySelector('#zn-out').innerHTML = posed.length
      ? `<p>Tu as posé dans <b>${cells.size}</b> case${cells.size > 1 ? 's' : ''} : ${[...cells].map(([k, n]) => `<span class="pill">${esc(k)} · ${n} teuf${n > 1 ? 's' : ''}</span>`).join(' ')}</p><p class="muted">En vert clair sur la carte. Un spot dont les 9 cases n'en touchent aucune ne verra aucun de tes abonnés.</p>`
      : '<p>Aucune teuf posée pour l\'instant.</p>';
    const apply = () => {
      const on = el.querySelector('#zn-on').checked, wx = el.querySelector('#zn-wx').checked, focus = el.querySelector('#zn-focus').value;
      store.set('zones', { on, wx, focus });
      const fs = data.spots.find((s) => String(s.id) === focus);
      if (!on) { setOverlay('zones', null); return; }
      const ok = setOverlay('zones', (mp) => {
        const b = mp.getBounds();
        const s = b.getSouth(), n = b.getNorth(), w = b.getWest(), e = b.getEast();
        const feats = [];
        if (n - s < 20 && e - w < 30) {
          for (let x = Math.floor(w * 2) / 2; x <= e; x += 0.5) feats.push(line([[x, s - 1], [x, n + 1]], { k: 'grid' }));
          for (let y = Math.floor(s * 2) / 2; y <= n; y += 0.5) feats.push(line([[w - 1, y], [e + 1, y]], { k: 'grid' }));
        }
        for (const k of cells.keys()) { const [y, x] = k.split(':').map(Number); feats.push(rect({ s: y / 2, n: (y + 1) / 2, w: x / 2, e: (x + 1) / 2 }, { k: 'posed' })); }
        if (fs) feats.push(rect(subWindow(fs.lat, fs.lng), { k: 'focus' }));
        if (wx) {
          for (let lat = Math.ceil(s / 2) * 2; lat <= n; lat += 2) feats.push(line([[w - 1, lat], [e + 1, lat]], { k: 'wx' }));
          for (let lng = Math.ceil((w - 7.5) / 15) * 15 + 7.5; lng <= e; lng += 15) feats.push(line([[lng, s - 1], [lng, n + 1]], { k: 'wx' }));
        }
        putSource(mp, 'ptst-zones', { type: 'FeatureCollection', features: feats }, [
          { id: 'ptst-zones-fill', type: 'fill', filter: ['==', ['get', 'k'], 'posed'], paint: { 'fill-color': '#c4f82a', 'fill-opacity': 0.12 } },
          { id: 'ptst-zones-grid', type: 'line', filter: ['==', ['get', 'k'], 'grid'], paint: { 'line-color': '#7a4dff', 'line-width': 1.2, 'line-opacity': 0.7 } },
          { id: 'ptst-zones-wx', type: 'line', filter: ['==', ['get', 'k'], 'wx'], paint: { 'line-color': '#3aa0ff', 'line-width': 3, 'line-opacity': 0.8 } },
          { id: 'ptst-zones-focus', type: 'line', filter: ['==', ['get', 'k'], 'focus'], paint: { 'line-color': '#ff4fa3', 'line-width': 3, 'line-dasharray': [2, 1.5] } },
        ]);
      });
      if (!ok) say(el.querySelector('#zn-out'), 'Carte du jeu introuvable : ouvre la carte et réessaie.', true);
      if (fs) flyTo(fs.lat, fs.lng, 9);
    };
    el.querySelector('#zn-on').onchange = apply;
    el.querySelector('#zn-wx').onchange = apply;
    el.querySelector('#zn-focus').onchange = () => { el.querySelector('#zn-on').checked = true; apply(); };
    if (st.on) apply();
  };

  // ---------------------------------------------------------------- 6. Météo

  const PERIOD_FR = { night: 'Nuit', morning: 'Matin', afternoon: 'Après-midi', evening: 'Soir' };
  const SEASON_FR = { spring: 'printemps', summer: 'été', autumn: 'automne', winter: 'hiver' };

  views.meteo = async (el) => {
    el.innerHTML = `<h3>Météo de tes spots</h3><p class="lead">Dit quand il fera sec et doux sur tes spots, pour caler ta teuf.</p><div id="mt-out">Chargement…</div>`;
    await loadSpots();
    const zones = new Map();
    for (const s of data.spots) {
      const z = wxZone(s.lat, s.lng);
      if (!zones.has(z.id)) zones.set(z.id, { z, spots: [] });
      zones.get(z.id).spots.push(s);
    }
    if (!zones.size) { el.querySelector('#mt-out').textContent = 'Aucun spot.'; return; }
    let html = '';
    let seasons = null;
    const bestLines = [];
    for (const { spots } of zones.values()) {
      const s0 = spots[0];
      const w = await api('/api/weather' + qs({ lat: s0.lat.toFixed(3), lng: s0.lng.toFixed(3) }));
      if (!w.enabled) { html += '<p>La météo est désactivée dans le jeu.</p>'; break; }
      seasons = seasons || w.seasons;
      const here = w.here;
      const names = [...new Set(spots.map((s) => (s.result && s.result.near ? s.result.near.name : 'spot ' + s.id)))];
      // The first slot to come that is dry and mild; else the driest.
      const slots = [];
      for (const d of here.days) d.parts.forEach((p, i) => { const from = d.fromMs + i * 6 * 3600e3; if (from + 6 * 3600e3 > Date.now()) slots.push({ p, from, period: ['night', 'morning', 'afternoon', 'evening'][i] }); });
      const good = slots.find((x) => x.p.risk <= 10 && x.p.minC >= 15);
      const pick = good || [...slots].sort((a, b) => a.p.risk - b.p.risk || b.p.minC - a.p.minC)[0];
      if (pick) bestLines.push({ head: `${good ? 'Le meilleur créneau' : 'Pas de créneau sec et doux ; le plus sec'} : ${esc(new Date(pick.from).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric' }))}, ${esc(PERIOD_FR[pick.period].toLowerCase())}`,
        value: `${pick.p.minC} à ${pick.p.maxC} °C · ${pick.p.risk} % de pluie`, why: `Zone ${esc(here.zone)} : ${esc(names.slice(0, 4).join(', '))}${names.length > 4 ? '…' : ''}.` });
      html += `<h3 style="margin-top:12px">Zone ${esc(here.zone)} <span class="muted">· ${esc(names.slice(0, 6).join(', '))}${names.length > 6 ? '…' : ''}</span></h3>
<p class="muted">Maintenant : ${here.now.tempC.toFixed(0)} °C${here.now.rain ? ', il pleut' : ''}${here.now.snowing ? ', il neige' : ''}.</p>
<div class="wrap"><table class="wx"><thead><tr><th>Jour</th>${['night', 'morning', 'afternoon', 'evening'].map((p) => `<th>${PERIOD_FR[p]}</th>`).join('')}</tr></thead><tbody>
${here.days.map((d) => `<tr><td style="text-align:left">${esc(new Date(d.fromMs).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }))}<br><span class="muted">${esc(SEASON_FR[d.season] || d.season)}</span></td>${d.parts.map((p) => wxCell(p)).join('')}</tr>`).join('')}
</tbody></table></div>`;
    }
    const now = Date.now();
    const seasonLine = seasons ? seasons.filter((x) => x.toMs > now).map((x) => `${SEASON_FR[x.season] || x.season} ${x.fromMs <= now ? 'jusqu\'au' : 'à partir du'} ${when(x.fromMs <= now ? x.toMs : x.fromMs)}`).join(' · ') : '';
    el.querySelector('#mt-out').innerHTML = `${bestLines.length ? answer({ title: 'Quand faire ta teuf', lines: bestLines }) : ''}${seasonLine ? `<p class="muted">Saisons : ${esc(seasonLine)}</p>` : ''}${fold('Les prévisions jour par jour', html + `<p class="muted">Chaque case : températures mini et maxi, puis le risque de pluie. <span class="good">Vert</span> : sec (risque ≤ 10 %) et doux (mini ≥ 15 °C), le meilleur créneau pour une teuf. <span class="cool">Bleu</span> : pluie probable (≥ 50 %). Une zone météo fait 2° de latitude sur 15° de longitude, donc presque tous tes spots partagent la même.</p>`)}`;
  };
  function wxCell(p) {
    const dry = p.risk <= 10, warm = p.minC >= 15, wet = p.risk >= 50;
    const bg = dry && warm ? '#2e4a0c' : wet ? '#12304d' : p.snow ? '#3a3a55' : '#1c1529';
    return `<td><div class="cell" style="background:${bg}">${p.minC} à ${p.maxC} °C<br><span class="${wet ? 'cool' : dry ? 'good' : 'muted'}">${p.snow ? 'neige ' : ''}${p.risk} %</span>${p.fell ? '<br><span class="cool">a plu</span>' : ''}</div></td>`;
  }

  // ---------------------------------------------------------------- 3. Veille

  // Runs on every visit, without opening the panel: the badge on the button
  // says how many settings moved since the previous visit.
  // The game shows its last three parties only: keep every one seen.
  async function refreshHistory() {
    try {
      const j = await api('/api/parties/history');
      store.set('partyHist', mergeHistory(store.get('partyHist', []), (j && j.items) || []));
    } catch (e) { /* the forecast falls back on what is kept */ }
  }

  async function checkConfig() {
    try {
      const cfg = await api('/api/config');
      data.config = cfg;
      const flat = flatten({ game: cfg.game, buvette: cfg.buvette, invitesOpen: cfg.invitesOpen, signupsClosed: cfg.signupsClosed });
      const snap = store.get('cfgSnap', null);
      const hist = store.get('cfgHist', []);
      if (!snap) {
        store.set('cfgSnap', { at: Date.now(), flat });
      } else {
        const changes = diffConfig(snap.flat, flat);
        if (changes.length) {
          hist.unshift({ at: Date.now(), since: snap.at, changes, seen: false });
          store.set('cfgHist', hist.slice(0, 40));
        }
        store.set('cfgSnap', { at: Date.now(), flat });
      }
      badge();
    } catch (e) {
      console.warn('[boîte à outils] veille :', e);
    }
  }
  function badge() {
    const n = store.get('cfgHist', []).filter((h) => !h.seen).reduce((a, h) => a + h.changes.length, 0);
    for (const b of [$('#badge'), dockRoot.getElementById('dbadge')]) { b.hidden = !n; b.textContent = n; }
  }

  views.veille = async (el) => {
    const hist = store.get('cfgHist', []);
    const snap = store.get('cfgSnap', null);
    const fmt = (v) => (v === undefined ? '<span class="muted">absent</span>' : esc(v.length > 60 ? v.slice(0, 60) + '…' : v));
    el.innerHTML = `<h3>Veille des réglages</h3>
<p class="lead">Dit ce que le jeu a changé dans ses réglages depuis ta dernière visite.</p>
${(() => { const fresh = hist.filter((h) => !h.seen); const n = fresh.reduce((a, h) => a + h.changes.length, 0);
      return answer({ title: n ? `${n} réglage${n > 1 ? 's' : ''} changé${n > 1 ? 's' : ''} depuis ta dernière visite` : 'Rien de nouveau',
        lines: n ? fresh.flatMap((h) => h.changes).slice(0, 3).map((c) => ({ head: esc(c.k), value: `${fmt(c.was)} → ${fmt(c.now)}`, why: '' })) : [{ head: 'Aucun réglage du jeu n\'a changé.', why: snap ? `Dernière comparaison : ${esc(when(snap.at))}.` : '' }],
        note: n > 3 ? 'Le reste est plus bas.' : '' }); })()}
${howTo(`<p>À chaque ouverture du jeu, le script relit les ${snap ? Object.keys(snap.flat).length : 'quelque 900'} réglages du jeu et les compare à ta visite précédente. La documentation garde parfois d'anciens chiffres : ici, ce sont ceux qui comptent vraiment.</p>`)}
${hist.length ? fold(`L'historique des changements (${hist.length})`, hist.map((h) => `<div class="msg"><b>${esc(when(h.at))}</b> <span class="muted">depuis le ${esc(when(h.since))}</span>${h.seen ? '' : ' <span class="pill good">nouveau</span>'}
<div class="wrap"><table><thead><tr><th>Réglage</th><th>Avant</th><th>Après</th></tr></thead><tbody>${h.changes.map((c) => `<tr><td>${esc(c.k)}</td><td>${fmt(c.was)}</td><td class="good">${fmt(c.now)}</td></tr>`).join('')}</tbody></table></div></div>`).join('')
, hist.some((h) => !h.seen)) : ''}
<div class="row"><button class="ghost" id="vl-search">Chercher un réglage</button></div><div id="vl-find"></div>`;
    hist.forEach((h) => (h.seen = true));
    store.set('cfgHist', hist);
    badge();
    el.querySelector('#vl-search').onclick = () => {
      const box = el.querySelector('#vl-find');
      box.innerHTML = `<div class="row"><input id="vl-q" type="search" placeholder="moveCost, burn, weather…" style="flex:1;background:#1c1529;color:#fff;border:1px solid #3a2f55;border-radius:6px;padding:8px;font:14px system-ui"></div><div id="vl-res"></div>`;
      const q = box.querySelector('#vl-q');
      q.focus();
      q.oninput = () => {
        const t = q.value.trim().toLowerCase();
        const flat = (store.get('cfgSnap', {}) || {}).flat || {};
        const hits = t.length < 2 ? [] : Object.entries(flat).filter(([k, v]) => k.toLowerCase().includes(t) || v.toLowerCase().includes(t)).slice(0, 60);
        box.querySelector('#vl-res').innerHTML = hits.length ? `<div class="wrap"><table><tbody>${hits.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${fmt(v)}</td></tr>`).join('')}</tbody></table></div>` : '';
      };
    };
  };

  checkConfig();
  refreshHistory();
})();
