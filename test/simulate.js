// Simulates 2 phones: generates real mp4 segments with ffmpeg, uploads them (one with a gap + retry), then stitches.
const { spawnSync, spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const http = require('http');
const PORT = 8099, DATA = path.join(__dirname, '..', 'tmp-data'); fs.rmSync(DATA, { recursive: true, force: true });
const srv = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT, DATA_DIR: DATA }, stdio: 'inherit' });
const base = `http://localhost:${PORT}`;
const j = async (p, o) => { const r = await fetch(base + p, o); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function mkSeg(f, color) { const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=30:duration=3`, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+frag_keyframe+empty_moov', f]); if (r.status) throw new Error('ffmpeg'); }
(async () => {
  await sleep(600); const fail = (m) => { console.error('FAIL:', m); srv.kill(); process.exit(1); };
  const g = (await j('/api/games', { method: 'POST', body: JSON.stringify({ name: 'test' }) })).j.id; console.log('game', g);
  const A = (await j(`/api/g/${g}/cam`, { method: 'POST', body: '{}' })).j, B = (await j(`/api/g/${g}/cam`, { method: 'POST', body: '{}' })).j;
  console.log('cams', A.label, B.label); if (A.label !== 'A' || B.label !== 'B') fail('labels');
  const f = path.join(DATA, 'seg.mp4'); fs.mkdirSync(DATA, { recursive: true }); mkSeg(f);
  const body = fs.readFileSync(f); const t = Date.now();
  for (let i = 0; i < 3; i++) { const r = await fetch(`${base}/api/g/${g}/cam/${A.camId}/seg?i=${i}&t=${t + i * 3000}&d=3000&ext=mp4`, { method: 'PUT', body }); if (!r.ok) fail('upload A' + i); }
  for (const i of [0, 2]) { const r = await fetch(`${base}/api/g/${g}/cam/${B.camId}/seg?i=${i}&t=${t + i * 3000}&d=3000&ext=mp4`, { method: 'PUT', body }); if (!r.ok) fail('upload B' + i); } // B missed segment 1 (gap)
  const bad = await fetch(`${base}/api/g/${g}/cam/${B.camId}/seg?i=5&ext=mp4`, { method: 'PUT', body: Buffer.from('x') }); if (bad.status !== 400) fail('tiny segment should be rejected');
  const man = (await j(`/api/g/${g}`)).j; console.log('segments A/B', man.cams[0].segs.length, man.cams[1].segs.length); if (man.cams[0].segs.length !== 3 || man.cams[1].segs.length !== 2) fail('manifest');
  const rg = await fetch(`${base}/api/g/${g}/seg/${A.camId}/000001.mp4`, { headers: { Range: 'bytes=0-99' } }); if (rg.status !== 206) fail('range ' + rg.status);
  const cal = await j(`/api/g/${g}/calib`, { method: 'POST', body: JSON.stringify({ cam: A.camId, mode: "full", img: [[0.1, 0.4], [0.9, 0.4], [1, 0.9], [0, 0.9]], pitch: [[0,0],[0,1],[1,1],[1,0]], H: [1,0,0,0,1,0,0,0,1], w: 1280, h: 720 }) }); if (cal.s !== 200) fail('calib');
  const rep = (await j(`/api/g/${g}/cam`, { method: 'POST', body: JSON.stringify({ replace: A.camId }) })).j; console.log('replacement label', rep.label); if (rep.label !== 'A') fail('replace keeps label');
  const st = spawnSync('node', ['stitch.js', g], { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: DATA }, encoding: 'utf8' }); console.log(st.stdout, st.stderr);
  const outA = path.join(DATA, g, 'out', `cam_A_${A.camId}.mp4`); const dur = parseFloat(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', outA], { encoding: 'utf8' }).stdout);
  console.log('stitched A duration', dur); if (!(dur > 8.5 && dur < 9.8)) fail('duration');
  console.log('ALL OK'); srv.kill(); process.exit(0);
})().catch((e) => { console.error(e); srv.kill(); process.exit(1); });
