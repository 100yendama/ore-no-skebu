// 拡大表示用のレイヤー。レイヤーの画像（紙の大きさ）を引き伸ばすと拡大したときにぼやけたり角ばったりするので、
// 線の記録から画面の細かさで描き直したものをレイヤーごとに持っておく。
// 描き足した線だけを追加で描き、取り消しなどで中身が変わったときや表示位置が変わったときは描き直す。
// 描き直しは1回あたりの時間を区切って少しずつ進め、終わるまでは前の表示（またはレイヤーの画像）で代わりに見せる。
// エディタの表示とタイムラプスの「画面全体」で共用する。
'use strict';
window.TL = window.TL || {};

TL.SharpLayers = class SharpLayers {
  constructor() {
    this.m = null;          // { k, ox, oy, w, h }：絵の (x, y) → 画素 (x·k − ox, y·k − oy)。w, h は描く先の大きさ
    this.entries = new Map();
    this.scratch = null;
  }

  // 絵の上の 1px が画面の何画素になるとき、描き直したほうがきれいか
  static wanted(k) { return k > 1.01; }

  setView(m) {
    const o = this.m;
    if (o && o.k === m.k && o.ox === m.ox && o.oy === m.oy && o.w === m.w && o.h === m.h) return;
    this.m = { ...m };
    if (!this.scratch || this.scratch.width !== m.w || this.scratch.height !== m.h) this.scratch = TL.makeCanvas(m.w, m.h, true);
  }

  get v() { const m = this.m; return { kx: m.k, ky: m.k, ox: m.ox, oy: m.oy }; }

  reset() { this.entries.clear(); this.m = null; }

  // 表示しているレイヤーの id 以外は捨てる
  keep(ids) { for (const id of [...this.entries.keys()]) if (!ids.includes(id)) this.entries.delete(id); }

  // レイヤー L を画面の細かさで描いた画像。deadline（performance.now() の値）までに描き終わらなければ null
  layer(L, deadline = Infinity) {
    const m = this.m, cur = TL.Engine.liveItems(L).map(TL.Engine.shown);
    let e = this.entries.get(L.id);
    if (!e) { e = { canvas: TL.makeCanvas(m.w, m.h), items: [], m: null, done: false, prev: null, spare: null }; this.entries.set(L.id, e); }
    const prefix = (a) => a.length <= cur.length && a.every((s, i) => s === cur[i]);
    const same = (a) => a.length === cur.length && prefix(a);
    if (e.m !== m && e.done && same(e.items) && this._shift(e, m, cur)) return e.canvas;
    if (e.m !== m || !prefix(e.items)) {
      if (e.m !== m && e.done && same(e.items)) {
        // 表示位置が変わっただけ：描き終わっていた画像を、描き直しが終わるまでの代わりに取っておく
        e.spare = e.prev?.canvas || e.spare;
        e.prev = { canvas: e.canvas, m: e.m, items: e.items };
        e.canvas = e.spare && e.spare.width === m.w && e.spare.height === m.h ? e.spare : TL.makeCanvas(m.w, m.h);
        e.spare = null;
      } else if (!e.prev || !same(e.prev.items)) e.prev = null; // 中身が変わったら、前の画像は代わりにならない
      if (e.canvas.width !== m.w || e.canvas.height !== m.h) e.canvas = TL.makeCanvas(m.w, m.h);
      e.canvas.getContext('2d').clearRect(0, 0, m.w, m.h);
      e.items = []; e.m = m; e.done = false;
    }
    const v = this.v;
    while (e.items.length < cur.length) {
      if (performance.now() > deadline) return null;
      const s = cur[e.items.length];
      TL.brushes.drawStroke(e.canvas, this.scratch, s, undefined, v);
      e.items.push(s);
    }
    e.done = true;
    if (e.prev) { e.spare = e.prev.canvas; e.prev = null; }
    return e.canvas;
  }

  // 表示をずらしただけ（倍率と大きさが同じで、ずれが画素の整数倍）のとき：描き終わっていた画像をずらして使い、
  // 新しく見えた端の帯だけを描く。帯は、全体を描き直すときと同じ描き方で（描く先の原点を帯の左上にずらして）描くので、
  // 全体を描き直したものと同じ画になる（線の縁のぼかしは、全体を描き直すときも表示位置によって少し揺れる。その程度の差）。
  // 拡大中に表示を動かすたびに全部描き直していたのを避ける
  _shift(e, m, cur) {
    const o = e.m;
    if (!o || o.k !== m.k || o.w !== m.w || o.h !== m.h) return false;
    const fx = m.ox - o.ox, fy = m.oy - o.oy, dx = Math.round(fx), dy = Math.round(fy);
    if (Math.abs(fx - dx) > 1e-6 || Math.abs(fy - dy) > 1e-6 || Math.abs(dx) >= m.w || Math.abs(dy) >= m.h) return false;
    const { w, h } = m;
    let canvas = e.spare && e.spare.width === w && e.spare.height === h ? e.spare : TL.makeCanvas(w, h);
    const ctx = canvas.getContext('2d');
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(e.canvas, -dx, -dy);
    ctx.globalCompositeOperation = 'source-over';
    // 新しく見えた帯：横にずれた分の縦の帯と、縦にずれた分の横の帯（重なる角は縦の帯に含める）
    const strips = [];
    if (dx > 0) strips.push([w - dx, 0, dx, h]); else if (dx < 0) strips.push([0, 0, -dx, h]);
    const x0 = dx < 0 ? -dx : 0, x1 = dx > 0 ? w - dx : w;
    if (dy > 0) strips.push([x0, h - dy, x1 - x0, dy]); else if (dy < 0) strips.push([x0, 0, x1 - x0, -dy]);
    for (const [sx, sy, sw, sh] of strips) {
      if (sw <= 0 || sh <= 0) continue;
      const strip = TL.makeCanvas(sw, sh), scr = TL.makeCanvas(sw, sh, true);
      const v = { kx: m.k, ky: m.k, ox: m.ox + sx, oy: m.oy + sy };
      for (const s of cur) TL.brushes.drawStroke(strip, scr, s, undefined, v);
      ctx.clearRect(sx, sy, sw, sh);
      ctx.drawImage(strip, sx, sy);
    }
    e.spare = e.canvas; e.canvas = canvas; e.m = m; e.prev = null;
    return true;
  }

  // 描き直しの間に代わりに見せる、前の表示位置で描き終わっていた画像と、今の表示へ合わせる変換
  stand(L) {
    const p = this.entries.get(L.id)?.prev;
    if (!p) return null;
    const r = this.m.k / p.m.k;
    return { canvas: p.canvas, m: [r, 0, 0, r, p.m.ox * r - this.m.ox, p.m.oy * r - this.m.oy] };
  }

  // 1枚のレイヤー画像（いまの表示の細かさ）に、描いている途中の線を足したもの。key が同じなら描き直さない
  withStroke(L, base, stroke, key, upto) {
    const m = this.m;
    if (!this.work || this.work.width !== m.w || this.work.height !== m.h) { this.work = TL.makeCanvas(m.w, m.h); this.workKey = null; }
    if (this.workKey === key && this.workBase === base && this.workLayer === L.id) return this.work;
    const w = this.work.getContext('2d');
    w.globalCompositeOperation = 'copy';
    w.drawImage(base, 0, 0);
    w.globalCompositeOperation = 'source-over';
    if (stroke) TL.brushes.drawStroke(this.work, this.scratch, stroke, upto, this.v);
    this.workKey = key; this.workBase = base; this.workLayer = L.id;
    return this.work;
  }

  // 全レイヤーを ctx（画素の座標）に重ねる。描き終わっていないレイヤーはレイヤーの画像を引き伸ばして代わりに見せる。
  // pending: { layerId, stroke, key } 描いている途中の線（stroke が null なら pendingCanvas をそのまま）
  // fallback(L): 代わりに見せる絵の座標の画像（ドラッグ中の選択など）。返り値 true なら描き終わっていない
  composite(ctx, engine, { deadline = Infinity, pending = null, overrides = null, background = true } = {}) {
    const m = this.m, docT = [m.k, 0, 0, m.k, -m.ox, -m.oy];
    let incomplete = false;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (background) {
      ctx.fillStyle = engine.bg;
      ctx.fillRect(-m.ox, -m.oy, engine.width * m.k, engine.height * m.k);
    }
    const shown = [];
    for (const id of engine.order) {
      const L = engine.layers.get(id);
      if (!L.visible) continue;
      shown.push(id);
      ctx.globalAlpha = L.opacity;
      const ov = overrides?.get(id);
      if (ov) { this._docImage(ctx, ov, docT); continue; }
      const base = this.layer(L, deadline);
      const p = pending && pending.layerId === id ? pending : null;
      if (base) {
        if (p && p.stroke) ctx.drawImage(this.withStroke(L, base, p.stroke, p.key, p.upto), 0, 0);
        else if (p && p.canvas) { ctx.drawImage(base, 0, 0); ctx.globalAlpha = L.opacity * p.opacity; this._docImage(ctx, p.canvas, docT); }
        else if (p && p.work) this._docImage(ctx, p.work, docT);
        else ctx.drawImage(base, 0, 0);
        continue;
      }
      incomplete = true;
      if (p && (p.work || p.canvas)) { // 描いている途中は、いつもの紙の大きさの画像で見せる
        if (p.work) this._docImage(ctx, p.work, docT);
        else { this._docImage(ctx, L.canvas, docT); ctx.globalAlpha = L.opacity * p.opacity; this._docImage(ctx, p.canvas, docT); }
        continue;
      }
      const st = this.stand(L);
      if (st) {
        // 前の位置の画像が届く範囲はそれで、届かない範囲はレイヤーの画像で
        const [r, , , , tx, ty] = st.m, rx = tx, ry = ty, rw = st.canvas.width * r, rh = st.canvas.height * r;
        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, m.w, m.h); ctx.rect(rx, ry, rw, rh); ctx.clip('evenodd');
        this._docImage(ctx, L.canvas, docT);
        ctx.restore();
        ctx.save();
        ctx.beginPath(); ctx.rect(rx, ry, rw, rh); ctx.clip();
        ctx.setTransform(...st.m);
        ctx.drawImage(st.canvas, 0, 0);
        ctx.restore();
      } else this._docImage(ctx, L.canvas, docT);
    }
    this.keep(shown);
    ctx.restore();
    return incomplete;
  }

  _docImage(ctx, img, t) {
    ctx.save();
    ctx.setTransform(...t);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  }
};
