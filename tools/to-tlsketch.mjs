// Chrome Canvas から抜き出した strokes.json を、「俺のスケブ」のプロジェクトファイルに変換する。
//   node tools/to-tlsketch.mjs out/strokes.json out/作品名.tlsketch [作品名]
//
// 各ストロークは三角形メッシュ（mesh イベント）として取り込む。
// 時刻は「消しゴムで分割された断片」を補正したもの（render.mjs と同じ方法）を使う。
import fs from 'fs';
import zlib from 'zlib';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const draco3d = require('draco3d');

const [src, dst, nameArg] = process.argv.slice(2);
if (!src || !dst) { console.error('usage: node tools/to-tlsketch.mjs strokes.json out.tlsketch [name]'); process.exit(1); }
const doc = JSON.parse(fs.readFileSync(src));
const B = doc.bounds;
const W = Math.round(B.right - B.left), H = Math.round(B.top - B.bottom);

const M = await draco3d.createDecoderModule({});
const dec = new M.Decoder();
function decode(b64) {
  const buf = Buffer.from(b64, 'base64');
  const db = new M.DecoderBuffer(); db.Init(new Int8Array(buf), buf.length);
  const mesh = new M.Mesh();
  const st = dec.DecodeBufferToMesh(db, mesh);
  if (!st.ok()) throw new Error(st.error_msg());
  const attr = (type) => {
    const id = dec.GetAttributeId(mesh, type);
    if (id < 0) return null;
    const a = dec.GetAttribute(mesh, id), arr = new M.DracoFloat32Array();
    dec.GetAttributeFloatForAllPoints(mesh, a, arr);
    const out = new Float32Array(arr.size());
    for (let i = 0; i < out.length; i++) out[i] = arr.GetValue(i);
    M.destroy(arr);
    return out;
  };
  const pos = attr(M.POSITION), col = attr(M.COLOR);
  const nf = mesh.num_faces(), faces = new Uint32Array(nf * 3), fa = new M.DracoInt32Array();
  for (let f = 0; f < nf; f++) { dec.GetFaceFromMesh(mesh, f, fa); for (let k = 0; k < 3; k++) faces[f * 3 + k] = fa.GetValue(k); }
  M.destroy(fa); M.destroy(mesh); M.destroy(db);
  return { pos, col, faces };
}

// 描画順（レイヤー順 → レイヤー内の順）と、補正済みの時刻
const layerIdx = new Map(doc.layers.map((l, i) => [l.uuid, i]));
const strokes = [...doc.strokes].sort((a, b) => (layerIdx.get(a.parent) ?? 0) - (layerIdx.get(b.parent) ?? 0) || a.z - b.z);
strokes.forEach((s, i) => (s.rank = i));
const byLayer = new Map();
for (const s of strokes) { if (!byLayer.has(s.parent)) byLayer.set(s.parent, []); byLayer.get(s.parent).push(s); }
for (const list of byLayer.values()) {
  let min = Infinity;
  for (let i = list.length - 1; i >= 0; i--) { list[i].etime = Math.min(list[i].time, min); min = Math.min(min, list[i].time); }
}
const timeOrder = [...strokes].sort((a, b) => a.etime - b.etime || a.rank - b.rank);

const hex = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
const b64 = (f32) => Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength).toString('base64');

const events = [];
const t0 = timeOrder[0].etime;
const ids = doc.layers.map((l, i) => ({ id: 'cc-' + l.uuid.slice(0, 8), name: `レイヤー ${i + 1}` }));
const layerId = (uuid) => ids[layerIdx.get(uuid) ?? 0].id;
events.push({ type: 'init', t: t0 - 1000, width: W, height: H, bg: '#fafafa', layer: ids[0] });
ids.slice(1).forEach((l, i) => events.push({ type: 'layer-add', id: 'cc-add-' + i, t: t0 - 999 + i, layer: l.id, name: l.name, index: i + 1 }));

let n = 0;
for (const s of timeOrder) {
  const m = decode(s.draco);
  const t = s.transform, tx = t['1'] || 0, ty = t['2'] || 0, sx = t['3'] ?? 1, sy = t['4'] ?? 1;
  const tris = new Float32Array(m.faces.length * 2);
  for (let i = 0; i < m.faces.length; i++) {
    const v = m.faces[i];
    tris[i * 2] = tx + m.pos[v * 2] * sx - B.left;
    tris[i * 2 + 1] = B.top - (ty + m.pos[v * 2 + 1] * sy);
  }
  // 頂点色はアルファ乗算済み → 元の色と不透明度に戻す
  const [r, g, b, a] = m.col ? [m.col[0], m.col[1], m.col[2], m.col[3]] : [0, 0, 0, 1];
  const color = a > 0 ? `#${hex(r / a)}${hex(g / a)}${hex(b / a)}` : '#000000';
  const brush = /charcoal/.test(s.texture || '') ? 'charcoal' : 'pencil';
  events.push({
    type: 'mesh', id: 'cc-' + s.uuid, t: Math.round(s.etime), layer: layerId(s.parent), brush,
    color, opacity: +a.toFixed(4), tris: { f32: b64(tris) }, dur: Math.min(1500, Math.max(150, (m.faces.length) * 6)),
  });
  n++;
}

const name = nameArg || 'Chrome Canvasから取り込んだ絵';
const json = JSON.stringify({ format: 'timelapse-sketch', version: 1, doc: { name, width: W, height: H, created: t0, updated: Date.now() }, events });
fs.writeFileSync(dst, zlib.gzipSync(json));
console.log(`wrote ${dst}: ${n} strokes, ${ids.length} layers, ${W}x${H}, ${(fs.statSync(dst).size / 1024).toFixed(0)} KB`);
