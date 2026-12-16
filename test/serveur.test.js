// node --test test/serveur.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const L = require('../pose-ton-son-tools.user.js');

process.env.GRILLE = fs.mkdtempSync(path.join(os.tmpdir(), 'grille-'));
const { server, makeServer, envoyer, DIR } = require('../serveur-grille.js');

function sampleTile(ty, tx) {
  const b = L.tileBox(ty, tx);
  const buildings = [];
  for (let i = 0; i < 5; i++) buildings.push({ lat: b.s + 0.02 + i * 1e-4, lng: b.w + 0.02 });
  const roads = [{ type: 'track', pts: [{ lat: b.s + 0.01, lng: b.w - 0.01 }, { lat: b.s + 0.01, lng: b.e + 0.01 }] }];
  const places = [{ name: 'Est', place: 'village', lat: b.s + 0.1, lng: b.e + 0.05 }];
  return L.computeTile({ buildings, roads, places, water: [] }, ty, tx, { at: 1765899960000 });
}

test('the folder keeps what the script sends, and gives it back', async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    let meta = await (await fetch(base + '/meta.json')).json();
    assert.equal(meta.version, L.GRID.VERSION);
    assert.equal(meta.tiles, 0);
    assert.equal((await fetch(base + '/tiles/176/25.bin')).status, 404); // not analysed yet

    const t = sampleTile(176, 25);
    // The browser sends it gzipped.
    const put = await fetch(base + '/tiles/176/25.bin', { method: 'PUT', body: zlib.gzipSync(L.encodeTile(t)) });
    assert.equal(put.status, 204);
    assert.ok(fs.existsSync(path.join(DIR, '176', '25.bin')));

    const r = await fetch(base + '/tiles/176/25.bin');
    const back = L.decodeTile(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())));
    for (const k of ['bld', 'flags', 'vkm', 'vil']) assert.deepEqual(back[k], t[k], k);
    assert.deepEqual(back.places, t.places);
    meta = await (await fetch(base + '/meta.json')).json();
    assert.equal(meta.tiles, 1);
    assert.deepEqual(meta.list, ['176_25']);

    // Refused: a tile under another tile's name, anything that is not a tile, other methods.
    assert.equal((await fetch(base + '/tiles/176/26.bin', { method: 'PUT', body: L.encodeTile(t) })).status, 400);
    assert.equal((await fetch(base + '/tiles/176/27.bin', { method: 'PUT', body: 'bonjour' })).status, 400);
    assert.ok(!fs.existsSync(path.join(DIR, '176', '26.bin')) && !fs.existsSync(path.join(DIR, '176', '27.bin')));
    assert.equal((await fetch(base + '/tiles/176/25.bin', { method: 'DELETE' })).status, 405);
    assert.equal((await fetch(base + '/tiles/../meta.json', { method: 'PUT', body: 'x' })).status, 404);
  } finally {
    server.close();
  }
});

test('the group server wants its key, hides its folder, and takes the PC\'s tiles', async () => {
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'grille-nas-'));
  const nas = makeServer({ dir: shared, key: 'cle-du-groupe', maxTiles: 2 });
  await new Promise((r) => nas.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${nas.address().port}`;
  const k = { 'x-cle': 'cle-du-groupe' };
  try {
    assert.equal((await fetch(base + '/health')).status, 200);
    assert.equal((await fetch(base + '/meta.json')).status, 401);
    assert.equal((await fetch(base + '/meta.json', { headers: { 'x-cle': 'autre' } })).status, 401);
    assert.equal((await fetch(base + '/tiles/176/25.bin', { method: 'PUT', body: zlib.gzipSync(L.encodeTile(sampleTile(176, 25))) })).status, 401);
    let meta = await (await fetch(base + '/meta.json', { headers: k })).json();
    assert.equal(meta.local, false);
    assert.equal(meta.dir, undefined);

    // The PC's folder (one tile from the first test, plus two) goes up; the
    // server's maximum of 2 stops the third.
    const local = fs.mkdtempSync(path.join(os.tmpdir(), 'grille-pc-'));
    for (const [ty, tx] of [[176, 25], [176, 26]]) {
      fs.mkdirSync(path.join(local, String(ty)), { recursive: true });
      fs.writeFileSync(path.join(local, String(ty), tx + '.bin'), zlib.gzipSync(L.encodeTile(sampleTile(ty, tx))));
    }
    assert.deepEqual(await envoyer(base, 'cle-du-groupe', local, () => {}), { sent: 2, already: 0 });
    assert.deepEqual(await envoyer(base, 'cle-du-groupe', local, () => {}), { sent: 0, already: 2 });
    await assert.rejects(envoyer(base, 'faux', local, () => {}), /refuse la clé/);
    assert.equal((await fetch(base + '/tiles/177/25.bin', { method: 'PUT', headers: k, body: zlib.gzipSync(L.encodeTile(sampleTile(177, 25))) })).status, 507);
    meta = await (await fetch(base + '/meta.json', { headers: k })).json();
    assert.deepEqual(meta.list.sort(), ['176_25', '176_26']);
  } finally {
    nas.close();
  }
});
