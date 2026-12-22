// 選択：クリックした線、または囲んだ線を選んで、移動・拡大縮小・回転・削除する。
//   ・線をクリック → その1本だけを選ぶ（カーソルを近づけると、選ばれる線に色が付く）。同じ場所をもう一度クリックすると、下に重なった線に替わる
//   ・ぐるっと囲む → 線の半分以上が囲みの中にある線を選ぶ（表示中の全レイヤーが対象）
//   ・左の「いまのレイヤーだけ塗る・選ぶ」がオンなら、クリックでも囲んでも、いまのレイヤーの線だけを選ぶ
//   ・枠の中をドラッグ → 移動 / 四隅のつまみ → 縦横比を保って拡大縮小（Shift で自由に）/ 辺のつまみ → 縦か横だけ
//   ・枠の上の丸い矢印のつまみ → まん中を軸に回す（ほぼ 90° ごとにそろえる。Shift で 15° ごと）
//   ・「線の太さを変えない」がオンなら座標だけを動かす。オフなら太さも一緒に拡大縮小する
//   ・「消す」か Delete キー → 選んだ線を消す（delete 操作として記録する）
//   ・「複製」か ⌘D → 選んだ線の写しを少しずらして貼る。⌘C でコピーして ⌘V で描く先のレイヤーに貼ることもできる
//     （paste 操作として記録する。main.js の copy・paste）
//   ・「別のレイヤーへ」→ 選んだ線を、選んだレイヤーへ移す（relayer 操作として記録する）
//   ・選んでいる間は、左の質感・色・太さ・濃さ・入り抜きに選んだ線の描き方が出て、変えるとその場で選んだ線に当たる
//     （restyle 操作として記録する。main.js の applyStyle）。何本も選んだときは、みな同じ描き方の線のときだけ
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
    this.ring = null;       // 選んだ線を囲む縁取り（画面の画素の大きさ）。ringKey が変わったら作り直す
    this.ver = -1;
    this.press = null;      // 押している間 { x, y, px, py, moved }。ほとんど動かさずに離したらクリックとみなす
    this.hoverId = null;    // いまクリックしたら選ばれる線
    this.lastPick = null;   // 最後にクリックで選んだ場所と時刻 { px, py, t }
    this.pivot = null;      // 最後に回したときの軸 { rev, x, y }。続けて回すときは同じ軸を使う（枠のまん中は回すたびに少し動くので、戻しても元の場所に戻らなくなる）
  }

  get engine() { return this.view.engine; }
  get active() { return this.ids.length > 0; }
  get busy() { return !!(this.lasso || this.drag); }

  clear() {
    this.ids = [];
    this.hoverId = null;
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

  // 選べる線のあるレイヤー（下から順）。「いまのレイヤーだけ」がオンなら、いまのレイヤーだけ
  _scope() {
    const e = this.engine;
    if (!this.view.host.layerOnly?.()) return e.order;
    const L = this.view.host.activeLayer?.();
    return L ? [L.id] : [];
  }

  _layerShown(id) {
    const L = this.engine.layers.get(id);
    return !!L && L.visible && this.engine.order.includes(id);
  }

  // 取り消し・やり直しで状態が変わったら、選択とマスクを合わせ直す
  sync() {
    const e = this.engine;
    if (!e || this.ver === e.rev) return; // 表示を動かしたときの画面の記録では合わせ直さない
    this.ver = e.rev;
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
    for (const id of this._scope()) {
      const L = e.layers.get(id);
      if (!L.visible) continue;
      for (const o of TL.Engine.liveItems(L)) {
        const v = TL.Engine.shown(o);
        const b = Selection.geomBounds(v, 0);
        if (b[2] < pb[0] || b[0] > pb[2] || b[3] < pb[1] || b[1] > pb[3]) continue;
        // 点（メッシュは三角形の重心）の半分以上が囲みの中なら選ぶ
        let inside = 0, n = 0;
        Selection.forEachPoint(v, (x, y) => { n++; if (Selection.inPoly(poly, x, y)) inside++; }, 160);
        if (n && inside / n >= 0.5) ids.push(o.ev.id);
      }
    }
    this._setIds(ids);
    return ids.length;
  }

  _setIds(ids) {
    this.ids = ids;
    this.pivot = null;
    this.ver = this.engine.rev;
    this._buildMask();
    this.view.host.onSelection?.(this);
    // 枠が表示されてから、ドラッグ用の下ごしらえを済ませておく
    if (ids.length) setTimeout(() => { if (this.active && !this.drag) this._prepare(); }, 30);
  }

  // ---- クリックで1本選ぶ ----
  // 絵の座標 (x, y) の近くにある線を、選びたい順に返す。
  //   ・画面で 8px 以内なら、少し外れていても拾う
  //   ・近い線・細い線を先にする（太い線や塗りは、ほかの場所でもクリックできるため）。塗りつぶしは線のあと
  //   ・消しゴムで消えたところは拾わない。上から塗られて見えないところは後回し
  // firstOnly なら先頭の1本だけを返す（カーソルを動かすたびに呼ぶので軽くする）
  candidates(x, y, firstOnly = false) {
    const e = this.engine, s = this.view.view.s, tol = 8 / s;
    const found = [], above = [];  // above = すぐ近くにある、下を隠す線。上から順に調べて積む
    for (const id of [...this._scope()].reverse()) {
      const L = e.layers.get(id);
      if (!L.visible) continue;
      const erasers = [];
      for (const o of TL.Engine.liveItems(L).reverse()) {
        const v = TL.Engine.shown(o), b = Selection.cachedBounds(v);
        if (x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol) continue;
        const brush = TL.brushes.BRUSHES[v.brush];
        const h = Selection.nearest(v, x, y);
        if (!h || h.gap > tol) continue;
        if (brush?.erase) { erasers.push(v); continue; }
        // 線の内側を押したならその場所、外れていれば線の縁のいちばん近い場所が、見えているかを調べる
        const k = h.gap > 0 ? (h.gap + Math.min(h.r, 0.5)) / (h.gap + h.r) : 0;
        const q = [x + (h.x - x) * k, y + (h.y - y) * k];
        if (!erasers.some((w) => Selection.covers(w, q))) found.push({ id: o.ev.id, q, above: above.length, score: v.poly ? 1000 : h.gap * s + h.r * s * 0.5 });
        if (!brush?.soft && !brush?.grain && !v.tris && v.opacity >= 0.9 && L.opacity >= 0.9) above.push(v);
      }
    }
    found.sort((a, b) => a.score - b.score); // 同点なら上にある線が先
    const hidden = (f) => { for (let i = 0; i < f.above; i++) if (Selection.covers(above[i], f.q)) return true; return false; };
    if (firstOnly) { const f = found.find((f) => !hidden(f)) || found[0]; return f ? [f.id] : []; }
    const back = new Set(found.filter(hidden));
    return [...found.filter((f) => !back.has(f)), ...back].map((f) => f.id);
  }

  static covers(v, [x, y]) { return Selection.nearest(v, x, y)?.gap === 0; }

  static _bounds = new WeakMap(); // 線の記録は書き換えないので、外接矩形を覚えておける
  static cachedBounds(v) {
    let b = Selection._bounds.get(v);
    if (!b) Selection._bounds.set(v, b = Selection.geomBounds(v));
    return b;
  }

  // (x, y) からいちばん近い線の場所。{ x, y, r: そこでの太さの半分, gap: 線の縁までの距離（内側なら 0） }
  static nearest(v, x, y) {
    if (v.poly) return Selection.inFill(v, x, y) ? { x, y, r: 0, gap: 0 } : null;
    const best = { d: Infinity, x: 0, y: 0, p: 1 };
    const seg = (ax, ay, bx, by, pa, pb) => {
      const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
      const qx = ax + dx * t, qy = ay + dy * t, d = (x - qx) * (x - qx) + (y - qy) * (y - qy); // 2乗のまま比べる
      if (d < best.d) { best.d = d; best.x = qx; best.y = qy; best.p = pa + (pb - pa) * t; }
    };
    if (v.tris) {
      const t = v.tris;
      for (let i = 0; i + 5 < t.length; i += 6) {
        const c = (a, b) => (t[i + b] - t[i + a]) * (y - t[i + a + 1]) - (t[i + b + 1] - t[i + a + 1]) * (x - t[i + a]);
        const c1 = c(0, 2), c2 = c(2, 4), c3 = c(4, 0);
        if ((c1 > 0 && c2 > 0 && c3 > 0) || (c1 < 0 && c2 < 0 && c3 < 0)) return { x, y, r: 2, gap: 0 };
        seg(t[i], t[i + 1], t[i + 2], t[i + 3], 1, 1); seg(t[i + 2], t[i + 3], t[i + 4], t[i + 5], 1, 1); seg(t[i + 4], t[i + 5], t[i], t[i + 1], 1, 1);
      }
      return isFinite(best.d) ? { x: best.x, y: best.y, r: 2, gap: Math.sqrt(best.d) } : null;
    }
    const p = v.pts;
    if (p.length < 4) return null;
    if (p.length < 8) seg(p[0], p[1], p[0], p[1], p[2], p[2]);
    // 点の間隔は細かいので、まずいちばん近い点を探し、その前後だけを線として正確に測る（間隔の広い所は必ず測る）
    let near = 0, nd = Infinity;
    for (let i = 0, n = p.length; i < n; i += 4) {
      const dx = p[i] - x, dy = p[i + 1] - y, d = dx * dx + dy * dy;
      if (d < nd) { nd = d; near = i; }
    }
    const link = (i) => { if (i >= 4 && i + 3 < p.length) seg(p[i - 4], p[i - 3], p[i], p[i + 1], p[i - 2], p[i + 2]); };
    link(near); link(near + 4);
    for (const i of Selection.longLinks(v)) link(i);
    const brush = TL.brushes.BRUSHES[v.brush] || TL.brushes.BRUSHES.pen;
    const r = TL.brushes.radius(brush, v.size, best.p) * (brush.soft ? Selection.SOFT_CORE : 1);
    return { x: best.x, y: best.y, r, gap: Math.max(0, Math.sqrt(best.d) - r) };
  }

  // 点の間隔が広い（6px を超える）所の番号。速く引いた線や、まっすぐな線にある
  static _long = new WeakMap();
  static longLinks(v) {
    let l = Selection._long.get(v);
    if (!l) {
      const p = v.pts; l = [];
      for (let i = 4; i + 3 < p.length; i += 4) if (Math.hypot(p[i] - p[i - 4], p[i + 1] - p[i - 3]) > 6) l.push(i);
      Selection._long.set(v, l);
    }
    return l;
  }

  static SOFT_CORE = 0.6; // ふんわりは縁が透明なので、見えている太さは設定のおよそ 6 割

  // 塗りつぶしの表側（線の下へ広げた分を除く）の中か
  static inFill(v, x, y) {
    const p = v.poly;
    let k = 2, inside = false;
    for (let r = 0; r < v.front; r++) {
      const n = v.rings[r];
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = p[k + i * 2], yi = p[k + i * 2 + 1], xj = p[k + j * 2], yj = p[k + j * 2 + 1];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      k += n * 2;
    }
    return inside;
  }

  _nearLastPick(px, py) { return !!this.lastPick && Math.hypot(px - this.lastPick.px, py - this.lastPick.py) < 6; }

  _pickAt({ x, y, px, py }) {
    const list = this.candidates(x, y), now = performance.now();
    let i = 0;
    // 同じ場所をもう一度クリックしたら、下に重なっている線に替える（ダブルクリックでは替えない）
    if (this.ids.length === 1 && this._nearLastPick(px, py)) {
      const at = list.indexOf(this.ids[0]);
      if (at >= 0) i = now - this.lastPick.t > 400 ? (at + 1) % list.length : at;
    }
    this.hoverId = null;
    if (!list.length) return false;
    this.lastPick = { px, py, t: now };
    if (this.ids.length !== 1 || this.ids[0] !== list[i]) this._setIds([list[i]]);
    return true;
  }

  // ボタンを押さずにカーソルを動かしたとき：いまクリックしたら選ばれる線を覚えておき、色を付けて見せる
  hover(x, y, px, py) {
    const h = this.active ? this.hit(px, py) : null;
    const id = (h && h !== 'move' && h !== 'rotate') || (this.active && this._nearLastPick(px, py)) ? null : this.candidates(x, y, true)[0] ?? null;
    this.hoverId = (h === 'rotate' ? this.ids.includes(id) : this.ids.length === 1 && this.ids[0] === id) ? null : id;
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

  // 選んだ線が変わったら、縁取りを作り直す（描くときに作る）
  _buildMask() {
    this.ringKey = null;
    this.prep = null;
  }

  // 選んだ線を囲む縁取り。線の上に色を重ねると線の色がわからなくなるので、線の外側だけを囲む。
  // 線の形を画面の画素で塗り、少しずつずらして重ねて太らせ、元の形をくり抜く（線・ふんわり・塗りつぶしで同じ作り方）
  _ringCanvas() {
    const v = this.view, d = v.dpr, { s, x, y } = v.view, W = v.canvas.width, H = v.canvas.height;
    const key = `${this.engine.rev}|${this.ids.join(',')}|${s}|${x}|${y}|${W}|${H}`;
    if (this.ring && this.ringKey === key) return this.ring;
    this.ringKey = key;
    const mk = (c) => (c && c.width === W && c.height === H ? c : TL.makeCanvas(W, H));
    this.ring = mk(this.ring); this.ringShape = mk(this.ringShape);
    const sh = this.ringShape.getContext('2d');
    sh.setTransform(1, 0, 0, 1, 0, 0); sh.clearRect(0, 0, W, H);
    sh.setTransform(d * s, 0, 0, d * s, d * x, d * y);
    sh.fillStyle = '#000';
    for (const o of this.ops()) Selection.paintShape(sh, TL.Engine.shown(o));
    const r = this.ring.getContext('2d'), R = Selection.RING * d;
    r.setTransform(1, 0, 0, 1, 0, 0); r.clearRect(0, 0, W, H);
    r.globalCompositeOperation = 'source-over';
    for (const k of [1, 0.5]) for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; r.drawImage(this.ringShape, Math.cos(a) * R * k, Math.sin(a) * R * k); }
    r.globalCompositeOperation = 'source-in';
    r.fillStyle = Selection.MARK; r.fillRect(0, 0, W, H);
    // 元の形より少し大きくくり抜いて、線と縁取りの間にすき間を空ける（水色に近い色の線でも見分けられるように）
    r.globalCompositeOperation = 'destination-out';
    const G = Selection.RING_GAP * d;
    r.drawImage(this.ringShape, 0, 0);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; r.drawImage(this.ringShape, Math.cos(a) * G, Math.sin(a) * G); }
    r.globalCompositeOperation = 'source-over';
    return this.ring;
  }

  static RING = 3.5;            // 縁取りの外側までの幅（画面の px）
  static RING_GAP = 1.2;        // 線と縁取りの間のすき間（画面の px）
  static MARK = '#2ea8ee';      // 選んだ線の縁取りと、カーソルを近づけた線に重ねる色。黒い線の上でもはっきり水色に見える明るさにする
  static MARK_ALPHA = 0.65;

  // 線の形を1色で塗る（色は ctx.fillStyle）。grow を渡すと、その分だけ外側へ太らせる
  static paintShape(ctx, v, grow = 0) {
    const brush = TL.brushes.BRUSHES[v.brush];
    if (brush?.erase) return;
    // ふんわりは輪郭の形を持たないので、見えている太さの線で代える。太らせるときも、線の道すじを太くなぞれば済む
    if (brush?.soft || (grow && v.pts)) {
      const p = v.pts;
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + 0.01, p[1]);
      for (let i = 4; i < p.length; i += 4) ctx.lineTo(p[i], p[i + 1]);
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.lineWidth = v.size * (brush?.soft ? Selection.SOFT_CORE : 1) + grow * 2;
      ctx.strokeStyle = ctx.fillStyle; ctx.stroke();
      return;
    }
    const sp = TL.brushes.strokePath(v);
    if (sp) ctx.fill(sp.path, v.poly ? 'evenodd' : 'nonzero');
  }

  // ---- 画面上の枠とつまみ ----
  // 画面座標（キャンバス要素の左上基準・CSS px）の枠
  screenBox() {
    const b = this.box();
    if (!b) return null;
    const m = this.drag?.kind === 'rotate' ? null : this.drag?.m; // 回している間は元の枠を返し、描くときに枠ごと回す
    const tp = (x, y) => (m ? [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] : [x, y]);
    const [x0, y0] = tp(b[0], b[1]), [x1, y1] = tp(b[2], b[3]);
    const { s, x, y } = this.view.view;
    // 小さな線では枠を広めに取り、つまみに埋もれずに中をつかめるようにする
    const pad = (a, b) => Math.max(6, (48 - Math.abs(b - a) * s) / 2), X = pad(x0, x1), Y = pad(y0, y1);
    return [Math.min(x0, x1) * s + x - X, Math.min(y0, y1) * s + y - Y, Math.max(x0, x1) * s + x + X, Math.max(y0, y1) * s + y + Y];
  }

  static HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

  handlePos(sb, h) {
    const cx = (sb[0] + sb[2]) / 2, cy = (sb[1] + sb[3]) / 2;
    const x = h.includes('w') ? sb[0] : h.includes('e') ? sb[2] : cx;
    const y = h.includes('n') ? sb[1] : h.includes('s') ? sb[3] : cy;
    return [x, y];
  }

  static ROT_GAP = 28;   // 枠から回すつまみのまん中までの距離（画面の px）
  static ROT_R = 11;     // 回すつまみの半径（画面の px）

  // 回すつまみの位置。ふだんは枠の上。上が画面の外になるときは、枠が大きければ枠の内側の上、小さければ枠の下に出す
  rotatePos(sb) {
    const { ROT_GAP: G, ROT_R: R } = Selection, x = (sb[0] + sb[2]) / 2;
    if (sb[1] - G - R < 4) {
      if (sb[3] - sb[1] >= 140 && sb[1] + G - R >= 4) return [x, sb[1] + G];
      if (sb[3] + G + R <= this.view.ch - 4) return [x, sb[3] + G];
    }
    return [x, sb[1] - G];
  }

  // 操作バーを置くときに避ける範囲（枠と回すつまみ）
  outerBox(sb) {
    const y = this.rotatePos(sb)[1], R = Selection.ROT_R;
    return [sb[0], Math.min(sb[1], y - R), sb[2], Math.max(sb[3], y + R)];
  }

  // 画面座標 (px, py) に何があるか：つまみ名 / 'rotate' / 'move' / null
  hit(px, py) {
    const sb = this.screenBox();
    if (!sb) return null;
    for (const h of Selection.HANDLES) {
      const [hx, hy] = this.handlePos(sb, h);
      if (Math.abs(px - hx) <= 9 && Math.abs(py - hy) <= 9) return h;
    }
    const [rx, ry] = this.rotatePos(sb);
    if (Math.hypot(px - rx, py - ry) <= Selection.ROT_R + 3) return 'rotate';
    if (px >= sb[0] && px <= sb[2] && py >= sb[1] && py <= sb[3]) return 'move';
    return null;
  }

  static CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', move: 'move', rotate: 'grab' };

  cursorAt(px, py) {
    const h = this.active ? this.hit(px, py) : null;
    return h ? Selection.CURSORS[h] : this.hoverId ? 'pointer' : 'crosshair';
  }

  // ---- ポインタ操作（x, y は絵の座標、px, py は画面座標） ----
  down(x, y, px, py) {
    this.press = { x, y, px, py, moved: false };
    this.hoverId = null;
    const h = this.active ? this.hit(px, py) : null;
    if (h) { this._startDrag(h, x, y); return; }
    if (this.active) this.clear();
    this.lasso = [[x, y]];
    this.view.redraw();
  }

  move(x, y, shift) {
    const pr = this.press;
    if (pr && !pr.moved) {
      // クリックのつもりの小さなぶれでは動かさない
      if (Math.hypot(x - pr.x, y - pr.y) * this.view.view.s < 4) return;
      pr.moved = true;
    }
    if (this.lasso) {
      const [lx, ly] = this.lasso.at(-1);
      if (Math.hypot(x - lx, y - ly) * this.view.view.s >= 2) this.lasso.push([x, y]);
    } else if (this.drag) {
      this.drag.m = this._matrix(x, y, shift).map((v) => Math.round(v * 1e7) / 1e7); // 動かしている間も、記録するのと同じ値で描く
      this._renderPreview();
    }
    this.view.redraw();
  }

  up() {
    const pr = this.press;
    this.press = null;
    if (pr && !pr.moved) {
      const kind = this.drag?.kind;
      this.lasso = null;
      this._endDrag();
      // 回すつまみは枠の外にもあるので、下に隠れた別の線をクリックで選べるようにする（選んでいる線の上なら、選択を崩さない）
      const under = kind === 'rotate' ? this.candidates(pr.x, pr.y, true)[0] : null;
      if (!kind || kind === 'move' || (under && !this.ids.includes(under))) this._pickAt(pr);
      this.view.redraw();
      return;
    }
    if (this.lasso) {
      const poly = this.lasso;
      this.lasso = null;
      if (poly.length >= 3) {
        const n = this._select(poly);
        if (!n) this.view.host.notify(this.view.host.layerOnly?.()
          ? '囲んだ中に、いまのレイヤーの線がありません。ほかのレイヤーの線も選ぶには、左の「いまのレイヤーだけ塗る・選ぶ」を外してください。'
          : '囲んだ中に線がありません。線をクリックするか、ぐるっと囲んでください。');
      }
      this.view.redraw();
      return;
    }
    if (this.drag) {
      const { m, kind, pivot } = this.drag, ids = this.ops().map((o) => o.ev.id);
      this._endDrag();
      const identity = Math.abs(m[0] - 1) < 1e-6 && Math.abs(m[3] - 1) < 1e-6 && Math.abs(m[1]) < 1e-6 && Math.abs(m[2]) < 1e-6 && Math.abs(m[4]) < 1e-3 && Math.abs(m[5]) < 1e-3;
      if (!identity && ids.length) {
        this.view.host.commit({ type: 'transform', id: TL.uid(), t: Date.now(), targets: ids, m, keepWidth: kind === 'rotate' || this.keepWidth });
        if (kind === 'rotate') this.pivot = { rev: this.engine.rev, x: pivot[0], y: pivot[1] };
      }
      this.sync();
      this.view.redraw();
    }
  }

  // 選んだ線を消す。消しゴムの跡は残す（なくすと、ほかの線の消したはずの部分が出てきてしまう）
  remove() {
    if (!this.active || this.busy) return false;
    const targets = this.ops().filter((o) => !TL.brushes.BRUSHES[o.ev.brush]?.erase).map((o) => o.ev.id);
    this.clear();
    if (targets.length) this.view.host.commit({ type: 'delete', id: TL.uid(), t: Date.now(), targets });
    return true;
  }

  // コピーする線（いまの見た目）。消しゴムの跡は写さない（貼った先の絵まで消してしまうため）
  clipItems() { return this.ops().filter((o) => !TL.brushes.BRUSHES[o.ev.brush]?.erase).map(TL.Engine.shown); }

  // 選んだ線を、レイヤー to へ移す。移したあとも、移した線を選んだままにする。
  // 元のレイヤーでその線に掛かっていた消しゴムは、写しを一緒に移す（消した部分が出てこないように）
  moveTo(to) {
    if (!this.active || this.busy) return false;
    const e = this.engine, erase = (o) => !!TL.brushes.BRUSHES[o.ev.brush]?.erase;
    const sel = new Set(this.ops().filter((o) => o.ev.layer !== to && !erase(o)));
    if (!sel.size || !e.layers.has(to)) return false;
    const moves = [], ids = [];
    for (const lid of e.order) { // 下のレイヤーから順に
      const L = e.layers.get(lid), live = TL.Engine.liveItems(L);
      const first = live.findIndex((o) => sel.has(o));
      if (first < 0) continue;
      const boxes = [];
      for (let i = first; i < live.length; i++) {
        const o = live[i], b = Selection.cachedBounds(TL.Engine.shown(o));
        if (sel.has(o)) { const nid = TL.uid(); moves.push([o.ev.id, nid]); ids.push(nid); boxes.push(b); }
        else if (erase(o) && boxes.some((a) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3])) moves.push([o.ev.id, TL.uid()]);
      }
    }
    this.clear();
    this.view.host.commit({ type: 'relayer', id: TL.uid(), t: Date.now(), to, moves });
    this._setIds(ids);
    this.view.redraw();
    return true;
  }

  // ---- 描き方（質感・色・太さ・濃さ）を変える ----
  // 描き方を比べるための文字列。塗りつぶしと取り込んだ線は色と濃さだけを持つ。消しゴムは null
  static styleKey(v) {
    if (TL.brushes.BRUSHES[v.brush]?.erase) return null;
    const c = String(v.color || '').toLowerCase(), o = Math.round((v.opacity ?? 1) * 100);
    if (v.poly) return `fill|${c}|${o}`;
    if (v.tris) return `mesh|${c}|${o}`;
    // 入り・抜きは拡大縮小で長さが変わるので、見た目の段階（短め・ふつう…）が同じなら同じ描き方とみなす
    const tp = (v.taper || [0, 0]).map((l) => TL.ui.taperLabel(l)).join('/');
    return `stroke|${v.brush}|${c}|${Math.round(v.size * 10)}|${o}|${tp}`;
  }

  // 選んだ線（消しゴムを除く）の描き方。みな同じならその見た目（線の記録の形）、混ざっていれば 'mixed'、なければ null
  selStyle() {
    const vs = this.ops().map(TL.Engine.shown).filter((v) => Selection.styleKey(v));
    if (!vs.length) return null;
    const key = Selection.styleKey(vs[0]);
    return vs.every((v) => Selection.styleKey(v) === key) ? vs[0] : 'mixed';
  }

  // 描き方を変える対象（消しゴムの跡は変えない）
  styleTargets() { return this.ops().filter((o) => Selection.styleKey(TL.Engine.shown(o))).map((o) => o.ev.id); }

  // 選んだ線があるレイヤー（移す先の候補から外す・目印を付ける用）
  layers() { return new Set(this.ops().map((o) => o.ev.layer)); }

  cancel() {
    this.press = null;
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
    if (this.prep && this.prep.ver === e.rev) return this.prep;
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
    this.prep = { ver: e.rev, layers, cost };
    return this.prep;
  }

  _startDrag(kind, x, y) {
    const box = this.box();
    if (!box) return;
    const prep = this._prepare();
    const pv = this.pivot?.rev === this.engine.rev ? this.pivot : null;
    const pivot = pv ? [pv.x, pv.y] : [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    this.drag = { kind, sx: x, sy: y, box, pivot, angle: 0, m: [1, 0, 0, 1, 0, 0], layers: prep.layers, exact: prep.cost < 24 };
    this._renderPreview();
  }

  _endDrag() {
    this.drag = null;
    this.view.overrides = null;
  }

  _matrix(x, y, shift) {
    const { kind, sx, sy, box } = this.drag;
    if (kind === 'move') return [1, 0, 0, 1, x - sx, y - sy];
    if (kind === 'rotate') {
      const [cx, cy] = this.drag.pivot, step = shift ? Math.PI / 12 : Math.PI / 2;
      let a = Math.atan2(y - cy, x - cx) - Math.atan2(sy - cy, sx - cx);
      a = Math.atan2(Math.sin(a), Math.cos(a)); // −180°〜180° に直す
      const near = Math.round(a / step) * step;
      // ほぼ 90°・180° は直線と同じくそろえる。0° のまわりはそろえない（ほんの少しだけ傾けたいことがあるため）
      if (shift || (near && Math.abs(a - near) <= (TL.shapes.SNAP_DEG * Math.PI) / 180)) a = near;
      this.drag.angle = a;
      const c = Math.cos(a), s = Math.sin(a);
      return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
    }
    // つまみは線の端より少し外にあるので、その分を引く（引かないと、つかんだ瞬間に大きさが飛ぶ）
    // 反対側の辺・角を固定して伸び縮みさせる
    const ax = kind.includes('w') ? box[2] : kind.includes('e') ? box[0] : (box[0] + box[2]) / 2;
    const ay = kind.includes('n') ? box[3] : kind.includes('s') ? box[1] : (box[1] + box[3]) / 2;
    const hx = kind.includes('w') ? box[0] : kind.includes('e') ? box[2] : ax;
    const hy = kind.includes('n') ? box[1] : kind.includes('s') ? box[3] : ay;
    x -= sx - hx; y -= sy - hy;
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
    // 移動だけなら画像をずらすだけで正確。拡大縮小や回転で線が多いときは画像を伸び縮みさせて（回して）近似する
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
  // 絵の座標系で：カーソルを近づけた線の色付けと、選んだ線の縁取り
  drawInDoc(ctx) {
    const hov = !this.busy && this.hoverId && this.engine.ops.get(this.hoverId);
    if (hov?.active && this._layerShown(hov.ev.layer)) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, this.engine.width, this.engine.height); ctx.clip();
      ctx.globalAlpha = Selection.MARK_ALPHA; ctx.fillStyle = Selection.MARK;
      Selection.paintShape(ctx, TL.Engine.shown(hov), 3 / this.view.view.s); // 細い線でも気づけるよう、画面で 3px ずつ太らせる
      ctx.restore();
    }
    if (!this.active || !this.engine?.width || !this.view.canvas.width) return;
    const ring = this._ringCanvas();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.drag) { // 動かしている間は、絵の上の変換を画面の画素の変換に直して掛ける
      const m = this.drag.m, d = this.view.dpr, { s, x, y } = this.view.view, S = d * s, X = d * x, Y = d * y;
      ctx.transform(m[0], m[1], m[2], m[3], S * m[4] + X - (m[0] * X + m[2] * Y), S * m[5] + Y - (m[1] * X + m[3] * Y));
    }
    ctx.globalAlpha = 0.95;
    ctx.drawImage(ring, 0, 0);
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
    ctx.save();
    if (this.drag?.kind === 'rotate') { // 枠とつまみも一緒に回して見せる
      const [cx, cy] = this.drag.pivot, X = cx * s + x, Y = cy * s + y;
      ctx.translate(X, Y); ctx.rotate(this.drag.angle); ctx.translate(-X, -Y);
    }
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
    this._drawRotateHandle(ctx, sb);
    ctx.restore();
  }

  // 回すつまみ：枠とつないだ白い丸の中に、丸い矢印を描く
  _drawRotateHandle(ctx, sb) {
    const [x, y] = this.rotatePos(sb), R = Selection.ROT_R, below = y > sb[3];
    ctx.lineWidth = 1.5; ctx.strokeStyle = '#2f7fa8';
    ctx.beginPath();
    if (below) { ctx.moveTo(x, sb[3] + 5); ctx.lineTo(x, y - R); }
    else if (y < sb[1]) { ctx.moveTo(x, sb[1] - 5); ctx.lineTo(x, y + R); }
    else { ctx.moveTo(x, sb[1] + 5); ctx.lineTo(x, y - R); }
    ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
    // 右上が開いた円弧と、その先の矢じり
    const r = 5, a = -Math.PI * 0.1, hx = x + r * Math.cos(a), hy = y + r * Math.sin(a);
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.arc(x, y, r, Math.PI * 0.35, a + Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(hx - 3.6, hy - 0.6); ctx.lineTo(hx + 0.3, hy + 0.6); ctx.lineTo(hx + 1.6, hy - 3.4); ctx.stroke();
  }
};
