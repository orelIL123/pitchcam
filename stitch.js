#!/usr/bin/env node
// Usage: node stitch.js <gameId> [outDir]
// Joins each camera's segments into one MP4 (re-encodes so mixed/odd segments don't break the join).
const fs = require('fs'); const path = require('path'); const { spawnSync } = require('child_process');
const DATA = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const gid = process.argv[2]; if (!gid) { console.error('usage: node stitch.js <gameId> [outDir]'); process.exit(1); }
const out = path.resolve(process.argv[3] || path.join(DATA, gid, 'out')); fs.mkdirSync(out, { recursive: true });
const game = JSON.parse(fs.readFileSync(path.join(DATA, gid, 'game.json'), 'utf8'));
for (const cam of game.cams) {
  const dir = path.join(DATA, gid, cam.id);
  const sp = path.join(dir, 'segs.json');
  const segs = fs.existsSync(sp) ? JSON.parse(fs.readFileSync(sp, 'utf8')) : [];
  if (!segs.length) { console.log(`cam ${cam.label} (${cam.id}): no segments, skipped`); continue; }
  const norm = [];
  segs.forEach((s, k) => { // normalize every segment to same codec/size/fps, then concat copy
    const o = path.join(dir, `n_${String(s.i).padStart(6, '0')}.ts`);
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', path.join(dir, s.file), '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,fps=30',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-f', 'mpegts', o]);
    if (r.status === 0) norm.push(o); else console.warn(`skip bad segment ${s.file}`);
  });
  const list = path.join(dir, 'list.txt'); fs.writeFileSync(list, norm.map((f) => `file '${f}'`).join('\n'));
  const dest = path.join(out, `cam_${cam.label}_${cam.id}.mp4`);
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', dest], { stdio: 'inherit' });
  norm.forEach((f) => fs.unlinkSync(f)); fs.unlinkSync(list);
  console.log(r.status === 0 ? `OK ${dest} (${norm.length}/${segs.length} segments)` : `FAILED cam ${cam.label}`);
}
