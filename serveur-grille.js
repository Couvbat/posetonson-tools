/*
 * Keeps the analyses of the Oasis tab: every tile of the spot grid the
 * script computes is sent here and written to grille/, and read back from
 * here the next time, by any browser that knows the address.
 *
 *   node serveur-grille.js
 *     On your PC: listens on 127.0.0.1:8788 only, no key.
 *
 *   CLE=… HOST=0.0.0.0 node serveur-grille.js
 *     For the group (the NAS, behind a Cloudflare tunnel): every request but
 *     /health must carry the key in the x-cle header. It refuses to listen
 *     beyond this machine without one, so a forgotten variable never opens
 *     the folder to anyone.
 *
 *   node serveur-grille.js envoyer https://grille.example.fr CLE
 *     Sends every tile of the local folder that the server lacks.
 *
 * Port 8788, not 8787: the WikiMasters pool already takes that one.
 *
 * It only takes what reads as a tile of the grid: the script's own decoder
 * checks every file before it is written, and the tile must be the one its
 * address names. Whoever has the key can still replace a tile with another
 * valid one: the key keeps strangers out, it does not referee the group.
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const L = require('./pose-ton-son-tools.user.js');

const DIR = process.env.GRILLE || path.join(__dirname, 'grille');
const PORT = +(process.env.PORT || 8788);
const HOST = process.env.HOST || '127.0.0.1';
const KEY = process.env.CLE || '';
// About 50 kB a tile: 20 000 tiles is 1 GB, France several times over.
const MAX_TILES = +(process.env.MAX_CASES || 20000);
const MAX_BYTES = 1024 * 1024;
const TILE = /^\/tiles\/(-?\d{1,3})\/(-?\d{1,4})\.bin$/;
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

// "ty_tx" of every tile kept: the script outlines them on the map.
function listTiles(dir = DIR) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const d of fs.readdirSync(dir)) {
    const p = path.join(dir, d);
    if (!/^-?\d+$/.test(d) || !fs.statSync(p).isDirectory()) continue;
    for (const f of fs.readdirSync(p)) if (/^-?\d+\.bin$/.test(f)) out.push(d + '_' + f.slice(0, -4));
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BYTES) { reject(new Error('trop gros')); req.destroy(); return; }
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

function keyOk(req, key) {
  if (!key) return true;
  const got = crypto.createHash('sha256').update(String(req.headers['x-cle'] || '')).digest();
  const want = crypto.createHash('sha256').update(key).digest();
  return crypto.timingSafeEqual(got, want);
}

function makeServer({ dir = DIR, key = KEY, maxTiles = MAX_TILES } = {}) {
  const fileOf = (ty, tx) => path.join(dir, String(ty), tx + '.bin');
  return http.createServer(async (req, res) => {
    const send = (code, body, type) => { res.writeHead(code, { 'content-type': type || 'text/plain; charset=utf-8' }); res.end(body); };
    const url = new URL(req.url, 'http://x');
    try {
      if (req.method === 'GET' && url.pathname === '/health') return send(200, 'ok');
      if (!keyOk(req, key)) return send(401, 'clé manquante ou fausse');
      if (req.method === 'GET' && url.pathname === '/meta.json') {
        const list = listTiles(dir);
        // The folder's path only to the PC that runs it.
        return send(200, JSON.stringify(Object.assign({ version: L.GRID.VERSION, local: !key, tiles: list.length, list }, key ? {} : { dir })), 'application/json');
      }
      const m = TILE.exec(url.pathname);
      if (!m) return send(404, '');
      const ty = +m[1], tx = +m[2], file = fileOf(ty, tx);
      if (req.method === 'GET') {
        if (!fs.existsSync(file)) return send(404, '');
        // Stored gzipped, sent as is: the script unpacks it.
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        return res.end(fs.readFileSync(file));
      }
      if (req.method === 'PUT') {
        if (!fs.existsSync(file) && listTiles(dir).length >= maxTiles) return send(507, `le serveur garde déjà ${maxTiles} cases, son maximum`);
        let raw = await readBody(req);
        if (raw[0] === 0x1f && raw[1] === 0x8b) raw = zlib.gunzipSync(raw, { maxOutputLength: 4 * MAX_BYTES });
        const t = L.decodeTile(new Uint8Array(raw));
        if (t.ty !== ty || t.tx !== tx || t.n !== L.GRID.N) return send(400, 'la case ne correspond pas à son adresse');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file + '.part', zlib.gzipSync(L.encodeTile(t), { level: 9 }));
        fs.renameSync(file + '.part', file);
        return send(204, '');
      }
      return send(405, '');
    } catch (e) {
      return send(400, String(e.message || e));
    }
  });
}

// Every local tile the server at `base` lacks, sent one by one.
async function envoyer(base, key, dir = DIR, log = console.log) {
  base = String(base).replace(/\/+$/, '');
  const headers = { 'x-cle': key || '' };
  const r = await fetch(base + '/meta.json', { headers });
  if (r.status === 401) throw new Error('le serveur refuse la clé');
  if (!r.ok) throw new Error(`meta.json : ${r.status}`);
  const meta = await r.json();
  if (meta.version !== L.GRID.VERSION) throw new Error(`le serveur garde la version ${meta.version}, ce dossier la ${L.GRID.VERSION}`);
  const have = new Set(meta.list || []);
  const all = listTiles(dir), mine = all.filter((k) => !have.has(k));
  let sent = 0;
  for (const k of mine) {
    const [ty, tx] = k.split('_');
    const p = await fetch(`${base}/tiles/${ty}/${tx}.bin`, { method: 'PUT', headers: Object.assign({ 'content-type': 'application/octet-stream' }, headers), body: fs.readFileSync(path.join(dir, ty, tx + '.bin')) });
    if (p.status !== 204) throw new Error(`case ${k} refusée : ${p.status} ${await p.text()}`);
    log(`${++sent} / ${mine.length} : case ${k} envoyée`);
  }
  return { sent, already: all.length - mine.length };
}

const server = makeServer();

if (require.main === module) {
  const [cmd, base, key] = process.argv.slice(2);
  if (cmd === 'envoyer') {
    if (!base) { console.error('Usage : node serveur-grille.js envoyer https://adresse-du-serveur CLE'); process.exit(2); }
    envoyer(base, key).then(({ sent, already }) => console.log(`Fini : ${sent} case(s) envoyée(s), ${already} déjà sur le serveur.`), (e) => { console.error('Échec : ' + e.message); process.exit(1); });
  } else {
    if (!KEY && !LOOPBACK.has(HOST)) { console.error(`Refusé : écouter sur ${HOST} sans clé ouvrirait le dossier à tout le monde. Donne une clé avec CLE=…`); process.exit(2); }
    server.listen(PORT, HOST, () => console.log(`Grille de Pose ton son : http://${HOST}:${PORT}${KEY ? ' (clé exigée)' : ''}, cases dans ${DIR} (${listTiles().length} gardées). Ctrl+C pour arrêter.`));
  }
}

module.exports = { server, makeServer, envoyer, listTiles, DIR };
