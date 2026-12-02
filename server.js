// PitchCam server - zero dependencies (Node 18+).
// Phones POST self-contained ~10s video segments; server stores them per game/camera.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 8080;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC = path.join(__dirname, 'public');
const MAX_SEG_BYTES = 60 * 1024 * 1024;
const MAX_CAMS = 4;

fs.mkdirSync(DATA, { recursive: true });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.mp4': 'video/mp4', '.webm': 'video/webm', '.png': 'image/png' };

const id = (n = 6) => crypto.randomBytes(n).toString('base64url').replace(/[-_]/g, 'x').slice(0, n).toLowerCase();
const gdir = (g) => path.join(DATA, g);
const safe = (s) => /^[a-z0-9]{3,20}$/.test(s || '');
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const writeJson = (p, o) => { const t = p + '.tmp'; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, p); };
const readBody = (req, limit) => new Promise((ok, no) => {
  const chunks = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > limit) { no(new Error('too_large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => ok(Buffer.concat(chunks)));
  req.on('error', no);
});

function loadGame(g) { return safe(g) ? readJson(path.join(gdir(g), 'game.json'), null) : null; }
function saveGame(game) { writeJson(path.join(gdir(game.id), 'game.json'), game); }

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // api, ...
  const m = req.method;

  // POST /api/games {name?} -> create game
  if (parts[1] === 'games' && m === 'POST' && parts.length === 2) {
    const body = JSON.parse((await readBody(req, 4096)).toString() || '{}');
    const game = { id: id(6), name: String(body.name || 'משחק').slice(0, 60), created: Date.now(), cams: [], closed: false, calibration: {} };
    fs.mkdirSync(gdir(game.id), { recursive: true });
    saveGame(game);
    return send(res, 200, { id: game.id });
  }

  const game = loadGame(parts[2]);
  if (parts[1] !== 'g' || !game) return send(res, 404, { error: 'no_game' });

  // GET /api/g/:id -> manifest
  if (parts.length === 3 && m === 'GET') {
    const out = { ...game, serverTime: Date.now(), cams: game.cams.map((c) => {
      const segs = readJson(path.join(gdir(game.id), c.id, 'segs.json'), []);
      return { ...c, segs };
    }) };
    return send(res, 200, out);
  }

  // POST /api/g/:id/cam {replace?, label?} -> register a camera (optionally replacing another one)
  if (parts[3] === 'cam' && parts.length === 4 && m === 'POST') {
    const body = JSON.parse((await readBody(req, 4096)).toString() || '{}');
    let cam;
    if (body.replace) {
      const old = game.cams.find((c) => c.id === body.replace);
      if (old) { old.retired = Date.now(); }
    }
    const active = game.cams.filter((c) => !c.retired).length;
    if (active >= MAX_CAMS) return send(res, 409, { error: 'too_many_cams' });
    const label = body.replace ? (game.cams.find((c) => c.id === body.replace) || {}).label : 'ABCD'[game.cams.filter((c) => !c.retired).length];
    cam = { id: id(5), label: label || 'ABCD'[game.cams.length % 4], joined: Date.now(), last: Date.now(), retired: null };
    game.cams.push(cam);
    fs.mkdirSync(path.join(gdir(game.id), cam.id), { recursive: true });
    saveGame(game);
    return send(res, 200, { camId: cam.id, label: cam.label, serverTime: Date.now() });
  }

  // PUT /api/g/:id/cam/:cid/seg?i=N&t=<aligned start ms>&d=<dur ms>&ext=mp4|webm  (binary body)
  if (parts[3] === 'cam' && parts[5] === 'seg' && (m === 'PUT' || m === 'POST')) {
    const cam = game.cams.find((c) => c.id === parts[4]);
    if (!cam) return send(res, 404, { error: 'no_cam' });
    const i = parseInt(url.searchParams.get('i'), 10);
    const ext = url.searchParams.get('ext') === 'webm' ? 'webm' : 'mp4';
    if (!Number.isInteger(i) || i < 0) return send(res, 400, { error: 'bad_index' });
    let buf;
    try { buf = await readBody(req, MAX_SEG_BYTES); } catch { return send(res, 413, { error: 'too_large' }); }
    if (buf.length < 1000) return send(res, 400, { error: 'empty' });
    const dir = path.join(gdir(game.id), cam.id);
    const file = `${String(i).padStart(6, '0')}.${ext}`;
    fs.writeFileSync(path.join(dir, file), buf);
    const sp = path.join(dir, 'segs.json');
    const segs = readJson(sp, []).filter((s) => s.i !== i);
    segs.push({ i, file, t: Number(url.searchParams.get('t')) || Date.now(), d: Number(url.searchParams.get('d')) || 10000, bytes: buf.length });
    segs.sort((a, b) => a.i - b.i);
    writeJson(sp, segs);
    cam.last = Date.now();
    saveGame(game);
    return send(res, 200, { ok: true, serverTime: Date.now() });
  }

  // GET /api/g/:id/seg/:cid/:file
  if (parts[3] === 'seg' && parts.length === 6 && m === 'GET') {
    const cid = parts[4]; const file = parts[5];
    if (!safe(cid) || !/^\d{6}\.(mp4|webm)$/.test(file)) return send(res, 400, { error: 'bad' });
    return serveFile(req, res, path.join(gdir(game.id), cid, file));
  }

  // POST /api/g/:id/calib {cam, mode: full|half1|half2, img:[[x,y]x4] (frame-normalized), pitch:[[u,v]x4], H:[9], w, h}
  // H maps normalized pitch coords (u along length, 0=goal 1, 1=goal 2; v across width) to frame-normalized image coords.
  if (parts[3] === 'calib' && m === 'POST') {
    const b = JSON.parse((await readBody(req, 16384)).toString() || '{}');
    const num = (a, n, k) => Array.isArray(a) && a.length === n && a.every((p) => (k ? Array.isArray(p) && p.length === k && p.every(Number.isFinite) : Number.isFinite(p)));
    if (!game.cams.some((c) => c.id === b.cam) || !['full', 'half1', 'half2'].includes(b.mode) || !num(b.img, 4, 2) || !num(b.pitch, 4, 2) || !num(b.H, 9)) return send(res, 400, { error: 'bad' });
    game.calibration[b.cam] = { mode: b.mode, img: b.img, pitch: b.pitch, H: b.H, w: b.w, h: b.h, at: Date.now() };
    saveGame(game);
    return send(res, 200, { ok: true });
  }

  // POST /api/g/:id/close
  if (parts[3] === 'close' && m === 'POST') {
    game.closed = true; saveGame(game);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'not_found' });
}

function serveFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    const range = req.headers.range;
    if (range) {
      const mm = /bytes=(\d*)-(\d*)/.exec(range);
      const start = mm[1] ? parseInt(mm[1], 10) : 0;
      const end = mm[2] ? Math.min(parseInt(mm[2], 10), st.size - 1) : st.size - 1;
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=3600' });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.normalize(path.join(PUBLIC, p));
    if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
    return serveFile(req, res, file);
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'server' });
  }
});
server.listen(PORT, () => console.log(`PitchCam on :${PORT}  data=${DATA}`));
