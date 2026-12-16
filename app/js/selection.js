// 範囲選択：囲んだ線を選んで、移動・拡大縮小する。
//   ・ぐるっと囲む → 線の半分以上が囲みの中にある線を選ぶ（表示中の全レイヤーが対象）
//   ・枠の中をドラッグ → 移動 / 四隅のつまみ → 縦横比を保って拡大縮小（Shift で自由に）/ 辺のつまみ → 縦か横だけ
//   ・「線の太さを変えない」がオンなら座標だけを動かす。オフなら太さも一緒に拡大縮小する
//   ・ドラッグを離すたびに transform 操作として記録する（取り消せる・タイムラプスに残る）
'use strict';
window.TL = window.TL || {};

TL.Selection = class Selection {
  constructor(view) {
    this.view = view;       // TL.CanvasView
    this.ids = [];          // 選んでいる線の id
    this.lasso = null;      // 囲み中の点（絵の座標）
    this.drag = null;       // { kind, sx, sy, box, m, layers: Map<layerId, {base, tmp}> }
    this.keepWidth = true;
    this.mask = null;       // 選んだ線を色付けして重ねるためのマスク
    this.ver = -1;
  }

  get engine() { return this.view.engine; }
  get active() { return this.ids.length > 0; }
  get busy() { return !!(this.lasso || this.drag); }

  clear() {
    this.ids = [];
    this.prep = null;
    this.lasso = null;
    this._endDrag();
    this.view.redraw();
    this.view.host.onSelection?.(this);
  }

  // 有効な（取り消されていない・表示中のレイヤーにある）選択中の線
  ops() {
    const e = this.engine;
    return this.ids.map((id) => e.ops.get(id)).filter((o) => o && o.active && this._layerShown(o.ev.layer));
  }

  _layerShown(id) {
    const L = this.engine.layers.get(id);
    return !!L && L.visible && this.engine.order.includes(id);
  }

  // 取り消し・やり直しで状態が変わったら、選択とマスクを合わせ直す
  sync() {
    const e = this.engine;
    if (!e || this.ver === e.events.length) return;
    this.ver = e.events.length;
    this.ids = this.ops().map((o) => o.ev.id);
    this._buildMask();
    this.view.host.onSelection?.(this);
    if (this.active) setTimeout(() => { if (this.active && !this.drag) this._prepare(); }, 30);
  }

  // ---- 選ぶ ----
  _select(poly) {
    const e = this.engine;
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const pb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const ids = [];
    for (const id of e.order) {
      const L = e.layers.get(id);
      if (!L.visible) continue;
      let start = 0;
      for (let i = L.items.length - 1; i >= 0; i--) if (L.items[i].active && L.items[i].ev.type === 'layer-clear') { start = i + 1; break; }
      for (let i = start; i < L.items.length; i++) {
        const o = L.items[i];
        if (!o.active || o.ev.type === 'layer-clear') continue;
        const v = TL.Engine.shown(o);
        const b = Selection.geomBounds(v, 0);
        if (b[2] < pb[0] || b[0] > pb[2] || b[3] < pb[1] || b[1] > pb[3]) continue;
        // 点（メッシュは三角形の重心）の半分以上が囲みの中なら選ぶ
        let inside = 0, n = 0;
        Selection.forEachPoint(v, (x, y) => { n++; if (Selection.inPoly(poly, x, y)) inside++; }, 160);
        if (n && inside / n >= 0.5) ids.push(o.ev.id);
      }
    }
    this.ids = ids;
    this.ver = e.events.length;
    this._buildMask();
    this.view.host.onSelection?.(this);
    // 枠が表示されてから、ドラッグ用の下ごしらえを済ませておく
    if (ids.length) setTimeout(() => { if (this.active && !this.drag) this._prepare(); }, 30);
    return ids.length;
  }

  // 線の点（メッシュは三角形の重心）を順に渡す。max を超える分は等間隔に間引く
  static forEachPoint(v, fn, max = Infinity) {
    if (v.tris) {
      const t = v.tris, n = Math.floor(t.length / 6), step = Math.max(1, Math.floor(n / max));
      for (let k = 0; k < n; k += step) { const i = k * 6; fn((t[i] + t[i + 2] + t[i + 4]) / 3, (t[i + 1] + t[i + 3] + t[i + 5]) / 3); }
    } else if (v.poly) {
      const p = v.poly, n = p.length / 2, step = Math.max(1, Math.floor(n / max));
      for (let k = 0; k < n; k += step) fn(p[k * 2], p[k * 2 + 1]);
    } else {
      const p = v.pts, n = p.length / 4, step = Math.max(1, Math.floor(n / max));
      for (let k = 0; k < n; k += step) fn(p[k * 4], p[k * 4 + 1]);
    }
  }

  static inPoly(poly, x, y) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  // 線の外接矩形（太さの半分 + pad を含む）
  static geomBounds(v, pad = 0) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    const src = v.tris || v.poly || v.pts, stride = v.pts ? 4 : 2;
    for (let i = 0; i < src.length; i += stride) {
      if (src[i] < b[0]) b[0] = src[i]; if (src[i + 1] < b[1]) b[1] = src[i + 1];
      if (src[i] > b[2]) b[2] = src[i]; if (src[i + 1] > b[3]) b[3] = src[i + 1];
    }
    const r = (v.pts ? (v.size || 0) / 2 : 0) + pad;
    return [b[0] - r, b[1] - r, b[2] + r, b[3] + r];
  }

  // 選択中の線全体の外接矩形（絵の座標）
  box() {
    let b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const o of this.ops()) {
      const g = Selection.geomBounds(TL.Engine.shown(o));
      b = [Math.min(b[0], g[0]), Math.min(b[1], g[1]), Math.max(b[2], g[2]), Math.max(b[3], g[3])];
    }
    return isFinite(b[0]) ? b : null;
  }

  // 選んだ線を水色で塗ったマスク。表示のときに半透明で重ね、どの線を選んだか分かるようにする
  _buildMask() {
    const e = this.engine;
    if (!e || !e.width) return;
    if (!this.mask || this.mask.width !== e.width || this.mask.height !== e.height) {
      this.mask = TL.makeCanvas(e.width, e.height);
      this.maskScratch = TL.makeCanvas(e.width, e.height);
    }
    // 紙目や合成なしで形だけを塗る（軽い）
    const ctx = this.mask.getContext('2d');
    ctx.clearRect(0, 0, e.width, e.height);
    ctx.fillStyle = '#2f7fa8';
    for (const o of this.ops()) {
      const v = TL.Engine.shown(o);
      if (TL.brushes.BRUSHES[v.brush]?.erase) continue;
      const sp = TL.brushes.strokePath(v);
      if (sp) ctx.fill(sp.path, v.poly ? 'evenodd' : 'nonzero');
    }
    this.prep = null;
  }

  // ---- 画面上の枠とつまみ ----
  // 画面座標（キャンバス要素の左上基準・CSS px）の枠
  screenBox() {
    const b = this.box();
    if (!b) return null;
    const m = this.drag?.m;
    const tp = (x, y) => (m ? [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] : [x, y]);
    const [x0, y0] = tp(b[0], b[1]), [x1, y1] = tp(b[2], b[3]);
    const { s, x, y } = this.view.view;
    const P = 6;
    return [Math.min(x0, x1) * s + x - P, Math.min(y0, y1) * s + y - P, Math.max(x0, x1) * s + x + P, Math.max(y0, y1) * s + y + P];
  }

  static HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

  handlePos(sb, h) {
    const cx = (sb[0] + sb[2]) / 2, cy = (sb[1] + sb[3]) / 2;
    const x = h.includes('w') ? sb[0] : h.includes('e') ? sb[2] : cx;
    const y = h.includes('n') ? sb[1] : h.includes('s') ? sb[3] : cy;
    return [x, y];
  }

  // 画面座標 (px, py) に何があるか：つまみ名 / 'move' / null
  hit(px, py) {
    const sb = this.screenBox();
    if (!sb) return null;
    for (const h of Selection.HANDLES) {
      const [hx, hy] = this.handlePos(sb, h);
      if (Math.abs(px - hx) <= 9 && Math.abs(py - hy) <= 9) return h;
    }
    if (px >= sb[0] && px <= sb[2] && py >= sb[1] && py <= sb[3]) return 'move';
    return null;
  }

  static CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', move: 'move' };

  cursorAt(px, py) {
    const h = this.active ? this.hit(px, py) : null;
    return h ? Selection.CURSORS[h] : 'crosshair';
  }

  // ---- ポインタ操作（x, y は絵の座標、px, py は画面座標） ----
  down(x, y, px, py) {
    const h = this.active ? this.hit(px, py) : null;
    if (h) { this._startDrag(h, x, y); return; }
    if (this.active) this.clear();
    this.lasso = [[x, y]];
    this.view.redraw();
  }

  move(x, y, shift) {
    if (this.lasso) {
      const [lx, ly] = this.lasso.at(-1);
      if (Math.hypot(x - lx, y - ly) * this.view.view.s >= 2) this.lasso.push([x, y]);
    } else if (this.drag) {
      this.drag.m = this._matrix(x, y, shift);
      this._renderPreview();
    }
    this.view.redraw();
  }

  up() {
    if (this.lasso) {
      const poly = this.lasso;
      this.lasso = null;
      if (poly.length >= 3) {
        const n = this._select(poly);
        if (!n) this.view.host.notify('囲んだ中に線がありません。線をぐるっと囲んでください。');
      }
      this.view.redraw();
      return;
    }
    if (this.drag) {
      const m = this.drag.m, ids = this.ops().map((o) => o.ev.id);
      this._endDrag();
      const identity = Math.abs(m[0] - 1) < 1e-6 && Math.abs(m[3] - 1) < 1e-6 && Math.abs(m[4]) < 1e-3 && Math.abs(m[5]) < 1e-3;
      if (!identity && ids.length) {
        this.view.host.commit({ type: 'transform', id: TL.uid(), t: Date.now(), targets: ids, m: m.map((v) => Math.round(v * 1e5) / 1e5), keepWidth: this.keepWidth });
      }
      this.sync();
      this.view.redraw();
    }
  }

  cancel() {
    if (this.lasso) { this.lasso = null; this.view.redraw(); return true; }
    if (this.drag) { this._endDrag(); this.view.redraw(); return true; }
    if (this.active) { this.clear(); return true; }
    return false;
  }

  // ドラッグ中の表示に使う下ごしらえ（レイヤーごと）：
  //   base = 動かす線を除いたレイヤー、selc = 動かす線だけを描いた画像、mine = 動かす線
  // cost = 動かす線を描くのにかかった時間。軽ければドラッグ中も毎回正確に描き直し、
  // 重ければ selc を伸び縮みさせて見せ、離したときに正確に描き直す。
  _prepare() {
    const e = this.engine;
    if (this.prep && this.prep.ver === e.events.length) return this.prep;
    const layers = new Map(), sel = new Set(this.ops());
    let cost = 0;
    for (const o of sel) {
      if (layers.has(o.ev.layer)) continue;
      const L = e.layers.get(o.ev.layer);
      const base = TL.makeCanvas(e.width, e.height), selc = TL.makeCanvas(e.width, e.height), tmp = TL.makeCanvas(e.width, e.height);
      let start = 0;
      for (let i = L.items.length - 1; i >= 0; i--) if (L.items[i].active && L.items[i].ev.type === 'layer-clear') { start = i + 1; break; }
      const mine = [];
      for (let i = start; i < L.items.length; i++) {
        const it = L.items[i];
        if (!it.active || it.ev.type === 'layer-clear') continue;
        if (sel.has(it)) {
          mine.push(it);
          const t0 = performance.now();
          TL.brushes.drawStroke(selc, e.scratch, TL.Engine.shown(it));
          cost += performance.now() - t0;
        } else TL.brushes.drawStroke(base, e.scratch, TL.Engine.shown(it));
      }
      layers.set(L.id, { base, selc, tmp, mine });
    }
    this.prep = { ver: e.events.length, layers, cost };
    return this.prep;
  }

  _startDrag(kind, x, y) {
    const box = this.box();
    if (!box) return;
    const prep = this._prepare();
    this.drag = { kind, sx: x, sy: y, box, m: [1, 0, 0, 1, 0, 0], layers: prep.layers, exact: prep.cost < 24 };
    this._renderPreview();
  }

  _endDrag() {
    this.drag = null;
    this.view.overrides = null;
  }

  _matrix(x, y, shift) {
    const { kind, sx, sy, box } = this.drag;
    if (kind === 'move') return [1, 0, 0, 1, x - sx, y - sy];
    // 反対側の辺・角を固定して伸び縮みさせる
    const ax = kind.includes('w') ? box[2] : kind.includes('e') ? box[0] : (box[0] + box[2]) / 2;
    const ay = kind.includes('n') ? box[3] : kind.includes('s') ? box[1] : (box[1] + box[3]) / 2;
    const hx = kind.includes('w') ? box[0] : kind.includes('e') ? box[2] : ax;
    const hy = kind.includes('n') ? box[1] : kind.includes('s') ? box[3] : ay;
    const MIN = 0.05;
    let kx = 1, ky = 1;
    if (hx !== ax) kx = Math.max(MIN, (x - ax) / (hx - ax));
    if (hy !== ay) ky = Math.max(MIN, (y - ay) / (hy - ay));
    if (kind.length === 2 && !shift) {
      // 四隅は縦横比を保つ：つまみの動きを対角線方向に投影する
      const dx = hx - ax, dy = hy - ay;
      const k = Math.max(MIN, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy));
      kx = ky = k;
    }
    return [kx, 0, 0, ky, ax - kx * ax, ay - ky * ay];
  }

  _renderPreview() {
    const d = this.drag, e = this.engine, m = d.m;
    const overrides = new Map();
    const x = [{ m, keepWidth: this.keepWidth }];
    // 移動だけなら画像をずらすだけで正確。拡大縮小で線が多いときは画像を伸び縮みさせて近似する
    const exact = d.exact && d.kind !== 'move';
    for (const [id, { base, selc, tmp, mine }] of d.layers) {
      const ctx = tmp.getContext('2d');
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(base, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      if (exact) {
        for (const o of mine) TL.brushes.drawStroke(tmp, e.scratch, TL.Engine.transformed(TL.Engine.shown(o), x));
      } else {
        ctx.save();
        ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
        ctx.drawImage(selc, 0, 0);
        ctx.restore();
      }
      overrides.set(id, tmp);
    }
    this.view.overrides = overrides;
  }

  // ---- 表示（CanvasView._draw から呼ぶ） ----
  // 絵の座標系で：選んだ線の色付け
  drawInDoc(ctx) {
    if (!this.active || !this.mask) return;
    ctx.save();
    if (this.drag) { const m = this.drag.m; ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]); }
    ctx.globalAlpha = 0.45;
    ctx.drawImage(this.mask, 0, 0);
    ctx.restore();
  }

  // 画面座標系で：囲みの線、枠、つまみ
  drawOnScreen(ctx) {
    const { s, x, y } = this.view.view;
    if (this.lasso && this.lasso.length > 1) {
      ctx.beginPath();
      this.lasso.forEach(([lx, ly], i) => (i ? ctx.lineTo(lx * s + x, ly * s + y) : ctx.moveTo(lx * s + x, ly * s + y)));
      ctx.closePath();
      ctx.fillStyle = 'rgba(47,127,168,0.08)'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
      ctx.strokeStyle = '#2f7fa8'; ctx.stroke();
      ctx.setLineDash([]);
    }
    const sb = this.active && this.screenBox();
    if (!sb) return;
    ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
    ctx.strokeStyle = '#2f7fa8';
    ctx.strokeRect(sb[0] + 0.5, sb[1] + 0.5, sb[2] - sb[0], sb[3] - sb[1]);
    ctx.setLineDash([]);
    for (const h of Selection.HANDLES) {
      const [hx, hy] = this.handlePos(sb, h);
      ctx.beginPath();
      if (h.length === 2) ctx.rect(hx - 5, hy - 5, 10, 10); else ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#2f7fa8'; ctx.stroke();
    }
  }
};
