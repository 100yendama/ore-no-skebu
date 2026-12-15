// Chrome Canvas のストローク（strokes.json）をソフトウェアラスタライズしてタイムラプス化する。
//
//   node tools/render.mjs out/strokes.json --final out/final.png        # 完成図を1枚
//   node tools/render.mjs out/strokes.json --video out/timelapse.mp4     # 動画
//
// オプション:
//   --scale N        内部解像度の倍率（キャンバス座標 1 = N px）。既定 2
//   --out-width W    出力動画の幅（高さは比率維持）。既定 1080
//   --per-frame K    1フレームで追加するストローク数。既定 1
//   --fps F          既定 30
//   --hold S         最後に完成図を表示し続ける秒数。既定 3
//   --crop on|off    描かれた範囲（+余白）に切り抜く。既定 on
//   --layer-order normal|reverse  レイヤーの重ね順。既定 normal
import fs from 'fs';
import { spawn } from 'child_process';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const draco3d = require('draco3d');
const { PNG } = require('pngjs');
const FFMPEG = require('ffmpeg-static');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : def;
};
const src = args[0];
const SCALE = +opt('scale', 2);
const OUT_W = +opt('out-width', 1080);
const PER_FRAME = +opt('per-frame', 1);
const FPS = +opt('fps', 30);
const HOLD = +opt('hold', 3);
const CROP = opt('crop', 'on') === 'on';
const LAYER_ORDER = opt('layer-order', 'normal');
const BG = [250, 250, 250];

const doc = JSON.parse(fs.readFileSync(src));
const B = doc.bounds;

// ---- テクスチャ（白 + アルファ）を読み込み、アルファだけ持つ ----
const texCache = {};
function loadTex(uri) {
  if (texCache[uri]) return texCache[uri];
  const name = uri.replace('inkbrush:', '');
  const png = PNG.sync.read(fs.readFileSync(new URL('../assets/' + name, import.meta.url)));
  const a = new Float32Array(png.width * png.height);
  for (let i = 0; i < a.length; i++) a[i] = png.data[i * 4 + 3] / 255;
  return (texCache[uri] = { w: png.width, h: png.height, a });
}
function sampleTex(t, u, v) {
  // repeat + bilinear
  let x = (u - Math.floor(u)) * t.w - 0.5, y = (v - Math.floor(v)) * t.h - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const W = t.w, H = t.h;
  const xa = ((x0 % W) + W) % W, xb = (xa + 1) % W, ya = ((y0 % H) + H) % H, yb = (ya + 1) % H;
  const a = t.a;
  return (a[ya * W + xa] * (1 - fx) + a[ya * W + xb] * fx) * (1 - fy) + (a[yb * W + xa] * (1 - fx) + a[yb * W + xb] * fx) * fy;
}

// ---- Draco 展開 ----
const M = await draco3d.createDecoderModule({});
const dec = new M.Decoder();
function decodeMesh(b64) {
  const buf = Buffer.from(b64, 'base64');
  const db = new M.DecoderBuffer();
  db.Init(new Int8Array(buf), buf.length);
  const mesh = new M.Mesh();
  const st = dec.DecodeBufferToMesh(db, mesh);
  if (!st.ok()) throw new Error(st.error_msg());
  const attrs = {};
  for (let a = 0; a < mesh.num_attributes(); a++) {
    const at = dec.GetAttribute(mesh, a);
    const arr = new M.DracoFloat32Array();
    dec.GetAttributeFloatForAllPoints(mesh, at, arr);
    const out = new Float32Array(arr.size());
    for (let i = 0; i < out.length; i++) out[i] = arr.GetValue(i);
    attrs[at.attribute_type()] = out; // 0=POSITION 2=COLOR 3=TEX_COORD
    M.destroy(arr);
  }
  const nf = mesh.num_faces();
  const faces = new Uint32Array(nf * 3);
  const fa = new M.DracoInt32Array();
  for (let f = 0; f < nf; f++) {
    dec.GetFaceFromMesh(mesh, f, fa);
    faces[f * 3] = fa.GetValue(0); faces[f * 3 + 1] = fa.GetValue(1); faces[f * 3 + 2] = fa.GetValue(2);
  }
  M.destroy(fa); M.destroy(mesh); M.destroy(db);
  return { pos: attrs[0], uv: attrs[3], col: attrs[2], faces };
}

// ---- ストローク準備（キャンバス座標→ピクセル座標） ----
const layerIndex = {};
doc.layers.forEach((l, i) => (layerIndex[l.uuid] = LAYER_ORDER === 'reverse' ? -i : i));
const strokes = doc.strokes.map((s) => {
  const m = decodeMesh(s.draco);
  const t = s.transform;
  const tx = t['1'] || 0, ty = t['2'] || 0, sx = t['3'] ?? 1, sy = t['4'] ?? 1;
  const n = m.pos.length / 2;
  const px = new Float32Array(n), py = new Float32Array(n);
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (let i = 0; i < n; i++) {
    const wx = tx + m.pos[i * 2] * sx, wy = ty + m.pos[i * 2 + 1] * sy;
    px[i] = (wx - B.left);
    py[i] = (B.top - wy); // y 上向き → 画面下向き
    minx = Math.min(minx, px[i]); maxx = Math.max(maxx, px[i]);
    miny = Math.min(miny, py[i]); maxy = Math.max(maxy, py[i]);
  }
  return {
    ...s, mesh: m, px, py, bbox: [minx, miny, maxx, maxy],
    tex: s.texture ? loadTex(s.texture) : null,
    order: [layerIndex[s.parent] ?? 0, s.z],
  };
});
// 描画順（重ね順）
const drawOrder = [...strokes].sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1]);
drawOrder.forEach((s, i) => (s.rank = i));
// 出現順（時刻）
// UUID の時刻は「その要素が作られた時刻」。消しゴムで部分的に消されたストロークは
// 断片が新しい UUID で作り直され、重ね順だけ元の位置を引き継ぐ。
// 新規ストロークは常にレイヤー最上部に追加されるので、
// 「同レイヤーで自分より上にある全ストロークより前から存在した」とみなして時刻を補正する。
const ORDER = opt('order', 'corrected'); // corrected | uuid
const byLayer = {};
for (const s of drawOrder) (byLayer[s.parent] ??= []).push(s);
for (const list of Object.values(byLayer)) {
  let min = Infinity;
  for (let i = list.length - 1; i >= 0; i--) {
    const s = list[i];
    s.etime = ORDER === 'uuid' ? s.time : Math.min(s.time, min);
    min = Math.min(min, s.time);
  }
}
const timeOrder = [...strokes].sort((a, b) => a.etime - b.etime || a.rank - b.rank);
const moved = strokes.filter((s) => s.etime < s.time);
console.error(`order=${ORDER}: retimed ${moved.length} strokes`);

// ---- 出力範囲 ----
let view;
if (CROP) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) { x0 = Math.min(x0, s.bbox[0]); y0 = Math.min(y0, s.bbox[1]); x1 = Math.max(x1, s.bbox[2]); y1 = Math.max(y1, s.bbox[3]); }
  const pad = Math.max(x1 - x0, y1 - y0) * 0.06;
  view = { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
} else {
  view = { x: 0, y: 0, w: B.right - B.left, h: B.top - B.bottom };
}
const W = Math.ceil(view.w * SCALE / 2) * 2, H = Math.ceil(view.h * SCALE / 2) * 2;

// ---- ラスタライズ：1ストローク → 疎なプレマルチ RGBA パッチ ----
function rasterize(s) {
  const { mesh, px, py, tex } = s;
  const bx0 = Math.max(0, Math.floor((s.bbox[0] - view.x) * SCALE));
  const by0 = Math.max(0, Math.floor((s.bbox[1] - view.y) * SCALE));
  const bx1 = Math.min(W, Math.ceil((s.bbox[2] - view.x) * SCALE) + 1);
  const by1 = Math.min(H, Math.ceil((s.bbox[3] - view.y) * SCALE) + 1);
  const pw = bx1 - bx0, ph = by1 - by0;
  if (pw <= 0 || ph <= 0) return null;
  const buf = new Float32Array(pw * ph * 4);
  const f = mesh.faces, uv = mesh.uv, col = mesh.col;
  const X = (i) => (px[i] - view.x) * SCALE - bx0, Y = (i) => (py[i] - view.y) * SCALE - by0;
  for (let k = 0; k < f.length; k += 3) {
    const i0 = f[k], i1 = f[k + 1], i2 = f[k + 2];
    const x0 = X(i0), y0 = Y(i0), x1 = X(i1), y1 = Y(i1), x2 = X(i2), y2 = Y(i2);
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-12) continue;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(pw - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(ph - 1, Math.ceil(Math.max(y0, y1, y2)));
    for (let y = minY; y <= maxY; y++) {
      const cy = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const cx = x + 0.5;
        const w0 = ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) / area;
        const w1 = ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        let r = col[i0 * 4] * w0 + col[i1 * 4] * w1 + col[i2 * 4] * w2;
        let g = col[i0 * 4 + 1] * w0 + col[i1 * 4 + 1] * w1 + col[i2 * 4 + 1] * w2;
        let b = col[i0 * 4 + 2] * w0 + col[i1 * 4 + 2] * w1 + col[i2 * 4 + 2] * w2;
        let a = col[i0 * 4 + 3] * w0 + col[i1 * 4 + 3] * w1 + col[i2 * 4 + 3] * w2;
        if (tex && uv) {
          const u = uv[i0 * 2] * w0 + uv[i1 * 2] * w1 + uv[i2 * 2] * w2;
          const v = uv[i0 * 2 + 1] * w0 + uv[i1 * 2 + 1] * w1 + uv[i2 * 2 + 1] * w2;
          const ta = sampleTex(tex, u, v);
          r *= ta; g *= ta; b *= ta; a *= ta;
        }
        // 同一ストローク内の重なりは src-over で合成
        const o = (y * pw + x) * 4, ia = 1 - a;
        buf[o] = r + buf[o] * ia; buf[o + 1] = g + buf[o + 1] * ia;
        buf[o + 2] = b + buf[o + 2] * ia; buf[o + 3] = a + buf[o + 3] * ia;
      }
    }
  }
  return { x: bx0, y: by0, w: pw, h: ph, buf };
}

console.error(`canvas ${W}x${H} (scale ${SCALE}), strokes ${strokes.length}`);
for (const s of strokes) s.patch = rasterize(s);

// ---- 合成 ----
const acc = new Float32Array(W * H * 4); // プレマルチ RGBA（背景なし）
function blendPatch(p) {
  if (!p) return;
  for (let y = 0; y < p.h; y++) {
    let o = ((p.y + y) * W + p.x) * 4, q = y * p.w * 4;
    for (let x = 0; x < p.w; x++, o += 4, q += 4) {
      const a = p.buf[q + 3];
      if (a === 0) continue;
      const ia = 1 - a;
      acc[o] = p.buf[q] + acc[o] * ia; acc[o + 1] = p.buf[q + 1] + acc[o + 1] * ia;
      acc[o + 2] = p.buf[q + 2] + acc[o + 2] * ia; acc[o + 3] = a + acc[o + 3] * ia;
    }
  }
}
function toRGB() {
  const out = Buffer.alloc(W * H * 3);
  for (let i = 0, j = 0; i < acc.length; i += 4, j += 3) {
    const ia = 1 - acc[i + 3];
    out[j] = Math.min(255, (acc[i] + BG[0] / 255 * ia) * 255 + 0.5);
    out[j + 1] = Math.min(255, (acc[i + 1] + BG[1] / 255 * ia) * 255 + 0.5);
    out[j + 2] = Math.min(255, (acc[i + 2] + BG[2] / 255 * ia) * 255 + 0.5);
  }
  return out;
}

if (opt('final')) {
  for (const s of drawOrder) blendPatch(s.patch);
  const rgb = toRGB();
  const png = new PNG({ width: W, height: H });
  for (let i = 0; i < W * H; i++) {
    png.data[i * 4] = rgb[i * 3]; png.data[i * 4 + 1] = rgb[i * 3 + 1]; png.data[i * 4 + 2] = rgb[i * 3 + 2]; png.data[i * 4 + 3] = 255;
  }
  fs.writeFileSync(opt('final'), PNG.sync.write(png));
  console.error('wrote', opt('final'));
}

if (opt('video')) {
  const outH = Math.round(OUT_W * H / W / 2) * 2;
  const ff = spawn(FFMPEG, [
    '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-',
    '-vf', `scale=${OUT_W}:${outH}:flags=lanczos`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-movflags', '+faststart',
    opt('video'),
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  const write = (buf) => new Promise((res) => (ff.stdin.write(buf) ? res() : ff.stdin.once('drain', res)));

  const visible = new Uint8Array(strokes.length); // rank → 表示済み
  let maxRank = -1, recomposites = 0;
  await write(toRGB()); // 白紙から開始
  for (let i = 0; i < timeOrder.length; i += PER_FRAME) {
    const batch = timeOrder.slice(i, i + PER_FRAME).sort((a, b) => a.rank - b.rank);
    let needFull = false;
    for (const s of batch) { visible[s.rank] = 1; if (s.rank < maxRank) needFull = true; maxRank = Math.max(maxRank, s.rank); }
    if (needFull) {
      // 下の層に追加された → 重ね順どおりに全再合成
      acc.fill(0);
      for (const s of drawOrder) if (visible[s.rank]) blendPatch(s.patch);
      recomposites++;
    } else {
      for (const s of batch) blendPatch(s.patch);
    }
    await write(toRGB());
    if ((i / PER_FRAME) % 50 === 0) console.error(`frame ${i / PER_FRAME} / ${Math.ceil(timeOrder.length / PER_FRAME)}`);
  }
  const last = toRGB();
  for (let k = 0; k < HOLD * FPS; k++) await write(last);
  ff.stdin.end();
  await new Promise((res) => ff.on('close', res));
  console.error(`wrote ${opt('video')} (recomposites: ${recomposites})`);
}
