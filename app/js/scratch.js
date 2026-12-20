// 試し書き：道具欄の「線の見本」を押すと開く小さな紙。いまの道具と設定で描いて確かめられる。
// ペン・消しゴムのほか、直線・円（キャンバスと同じく、押したまま動かすか2か所のクリック）と塗りつぶしも使える。
// 描いた線は作品には残らない（開いている間だけのもの。リロードすると消える）。
// タイムラプスの「画面全体」で見せるため、開け閉めと線は操作ログに記録する（host.record）。
// 線の大きさは、いまの表示倍率でキャンバスに描いたときと同じにする。
'use strict';
window.TL = window.TL || {};

TL.Scratch = class Scratch {
  constructor(host) {
    this.host = host; // { tool(), scale(), bg(), pressure(e), smoothing(), pickColor(hex), beforeOpen() }
    this.el = document.getElementById('scratch');
    this.canvas = document.getElementById('scratch-canvas');
    this.strokes = [];
    this.undoStack = [];
    this.redoStack = [];
    this.cur = null;   // ペン・消しゴムで描いている線
    this.shape = null; // 直線・円を引いている間 { kind, id, down, byKey, moved, px, py, x0, y0, x1, y1, shift, t0 }
    this.fill = null;  // 塗りつぶしで押している間 { id, f, x0, cx, cy, gap, gap0, color, opacity, ev, stale }
    this.hover = null;
    this.needsDraw = false;
    this._bind();
  }

  get isOpen() { return !this.el.hidden; }

  toggle(anchor) { if (this.isOpen) this.close(); else this.open(anchor); }

  open(anchor) {
    this.host.beforeOpen?.();
    this.el.hidden = false;
    const a = anchor.getBoundingClientRect();
    const rail = anchor.closest('.rail')?.getBoundingClientRect() || a;
    const left = rail.right + 8;
    const w = Math.max(200, Math.min(360, window.innerWidth - left - 12));
    const h = 240;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.el.style.left = `${left}px`;
    this.el.style.top = `${Math.max(8, Math.min(a.top - 8, window.innerHeight - this.el.offsetHeight - 8))}px`;
    this._resize(w, h);
    this.render();
    const p = this.el.getBoundingClientRect(), c = this.canvas.getBoundingClientRect(), r = (v) => Math.round(v * 10) / 10;
    this.host.record?.({ op: 'open', x: r(c.left), y: r(c.top), w, h, px: r(p.left), py: r(p.top), pw: r(p.width), ph: r(p.height) });
  }

  close() {
    if (!this.isOpen) return;
    this._cancel();
    this.el.hidden = true;
    this.hover = null;
    this.host.record?.({ op: 'close' });
  }

  clear() {
    if (!this.strokes.length) return;
    this.host.record?.({ op: 'clear' });
    this.undoStack.push(this.strokes);
    this.redoStack = [];
    this.strokes = [];
    this._rebuildInk();
    this.render();
  }

  undo() {
    if (!this.undoStack.length) return;
    this.host.record?.({ op: 'undo' });
    this.redoStack.push(this.strokes);
    this.strokes = this.undoStack.pop();
    this._rebuildInk();
    this.render();
  }

  redo() {
    if (!this.redoStack.length) return;
    this.host.record?.({ op: 'redo' });
    this.undoStack.push(this.strokes);
    this.strokes = this.redoStack.pop();
    this._rebuildInk();
    this.render();
  }

  // ---- 描画 ----
  _resize(w, h) {
    const dpr = window.devicePixelRatio || 1, W = Math.round(w * dpr), H = Math.round(h * dpr);
    this.dpr = dpr;
    if (this.canvas.width === W && this.canvas.height === H) return;
    this.canvas.width = W; this.canvas.height = H;
    this.ink = TL.makeCanvas(W, H);
    this.tmp = TL.makeCanvas(W, H);
    this.buf = TL.makeCanvas(W, H, true);
    this._rebuildInk();
  }

  _rebuildInk() {
    if (!this.ink) return;
    this.ink.getContext('2d').clearRect(0, 0, this.ink.width, this.ink.height);
    for (const st of this.strokes) TL.brushes.drawStroke(this.ink, this.buf, st);
  }

  render() {
    this.needsDraw = false;
    if (!this.isOpen) return;
    const c = this.canvas, ctx = c.getContext('2d');
    ctx.fillStyle = this.host.bg();
    ctx.fillRect(0, 0, c.width, c.height);
    if (this.fill) { this._renderFill(ctx); return; }
    const S = this.shape;
    const cur = this.cur && this.cur.pts.length >= 4 ? this._strokeOf(this.cur)
      : S && (S.moved || !S.byKey) ? this._shapeStroke(S) : null;
    let src = this.ink;
    if (cur && this.cur?.erase) {
      const t = this.tmp.getContext('2d');
      t.clearRect(0, 0, c.width, c.height);
      t.drawImage(this.ink, 0, 0);
      TL.brushes.drawStroke(this.tmp, this.buf, cur);
      src = this.tmp;
    }
    ctx.drawImage(src, 0, 0);
    if (cur && !this.cur?.erase) TL.brushes.drawStroke(c, this.buf, cur);
  }

  // 塗った姿を、いまの線の写しに重ねて見せる（線の下にも少し敷くので、写しの上で描く）
  _renderFill(ctx) {
    const F = this.fill, c = this.canvas, t = this.tmp.getContext('2d');
    if (F.stale) {
      F.stale = false;
      F.ev = { color: F.color, opacity: F.opacity, ...F.f.shape(F.gap), dur: TL.Fill.DUR };
    }
    t.clearRect(0, 0, c.width, c.height);
    t.drawImage(this.ink, 0, 0);
    TL.brushes.drawStroke(this.tmp, this.buf, F.ev);
    ctx.drawImage(this.tmp, 0, 0);
    // 閉じているとみなすすき間の大きさを、押したところに丸で見せる（キャンバスと同じ）
    const b = c.getBoundingClientRect(), x = F.cx - b.left, y = F.cy - b.top, r = F.gap / 2 / this.dpr; // ここからは画面 px
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    if (r >= 1) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#2f7fa8'; ctx.stroke();
    }
    const text = r >= 1 ? '丸より小さいすき間は閉じる' : 'すき間は閉じない';
    ctx.font = '12px system-ui, sans-serif'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width, bx = Math.max(6, Math.min(b.width - tw - 22, x - tw / 2 - 8));
    let by = y - r - 34;
    if (by < 6) by = y + r + 14;
    ctx.fillStyle = 'rgba(34,38,42,0.85)';
    ctx.beginPath(); ctx.roundRect(bx, by, tw + 16, 22, 4); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(text, bx + 8, by + 11.5);
    ctx.restore();
  }

  _requestRender() {
    if (this.needsDraw) return;
    this.needsDraw = true;
    requestAnimationFrame(() => this.render());
  }

  // 引いている直線・円を、試し書きの紙の上の線にする（太さと入り抜きは、いまの表示倍率でキャンバスに引いたときと同じ）
  _shapeStroke(S) {
    const tool = this.host.tool(), k = this.host.scale() * this.dpr;
    S.g = TL.shapes.geom(S.kind, S.x0, S.y0, S.x1, S.y1, S.shift);
    const ev = TL.shapes.stroke(S.g, { brush: tool.brush, color: tool.color, size: tool.size * k, opacity: tool.opacity, taper: tool.taper?.map((v) => v * k) }, null, 0);
    const st = { brush: ev.brush, color: ev.color, size: ev.size, opacity: ev.opacity, pts: ev.pts };
    if (ev.taper) st.taper = ev.taper;
    return st;
  }

  _strokeOf(cur) {
    const st = { brush: cur.brush, color: cur.color, size: cur.size, opacity: cur.opacity, pts: new Float32Array(cur.pts) };
    if (cur.taper) st.taper = cur.taper;
    return st;
  }

  // ---- 入力 ----
  _pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * this.dpr, (e.clientY - r.top) * this.dpr];
  }

  _bind() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (this.cur?.byKey || this.shape?.byKey) return;
      if (e.button !== 0) return;
      e.preventDefault();
      if (this.shape) { this._moveShape(e); this._endShape(); return; } // 2か所目のクリック
      if (e.altKey) { this._pick(e); return; }
      c.setPointerCapture(e.pointerId);
      this._start(e, false);
    });
    c.addEventListener('pointermove', (e) => {
      this.hover = { clientX: e.clientX, clientY: e.clientY, pointerType: e.pointerType };
      if (this.shape) { this._moveShape(e); return; }
      if (this.fill) { if (this.fill.id === e.pointerId) this._dragFill(e); return; }
      if (!this.cur || (!this.cur.byKey && this.cur.id !== e.pointerId)) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      for (const ce of (evs.length ? evs : [e])) this.cur.stab.add(...this._pos(ce), this.host.pressure(ce), ce.timeStamp);
      this.cur.stab.settle();
      this._requestRender();
    });
    const up = (e, cancelled) => {
      const S = this.shape;
      if (S) {
        if (S.byKey || !S.down || S.id !== e.pointerId) return;
        if (cancelled) { this._cancel(); return; }
        S.down = false;
        if (S.moved) this._endShape(); // 動かさずに離したときは、2か所目のクリックを待つ
        else this._requestRender();
        return;
      }
      if (this.fill) { if (this.fill.id === e.pointerId) { if (cancelled) this._cancel(); else this._endFill(); } return; }
      if (!this.cur || this.cur.byKey || this.cur.id !== e.pointerId) return;
      if (cancelled) this._cancel(); else this._end(e);
    };
    c.addEventListener('pointerup', (e) => up(e, false));
    c.addEventListener('pointercancel', (e) => up(e, true));
    c.addEventListener('pointerleave', () => {
      if (this.cur?.byKey || this.shape?.byKey) this._endKey();
      this.hover = null;
    });
    document.getElementById('scratch-clear').addEventListener('click', () => this.clear());
    document.getElementById('scratch-close').addEventListener('click', () => this.close());

    // 開いている間は Esc で閉じ、⌘Z は試し書きの取り消しにする（作品の取り消しと混ざらないように）
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      if (e.key === 'Escape') { if (this.shape || this.fill) this._cancel(); else this.close(); }
      else if (mod && k === 'z') { e.shiftKey ? this.redo() : this.undo(); }
      else if (mod && k === 'y') { this.redo(); }
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
    // Shift を押している間は、クリックしなくても描ける（キャンバスと同じ）
    window.addEventListener('keydown', (e) => {
      // Shift で引いている直線・円は、ほかのキーを押したら（まだ動かしていなければ）やめる
      if (e.key !== 'Shift' && this.shape?.byKey && !this.shape.moved) { this._cancel(); return; }
      if (e.key !== 'Shift' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!this.isOpen || this.cur || this.shape || this.fill || !this.hover || this.hover.pointerType !== 'mouse') return;
      if (this.host.tool().id === 'fill') return;
      this._start({ ...this.hover, pointerId: -1, timeStamp: performance.now(), pointerType: 'mouse' }, true);
    });
    window.addEventListener('keyup', (e) => { if (e.key === 'Shift' && (this.cur?.byKey || this.shape?.byKey)) this._endKey(); });
    window.addEventListener('blur', () => { if (this.cur?.byKey || this.shape?.byKey) this._endKey(); });
    // 道具欄（太さや色を変える）と試し書き自身以外を押したら閉じる
    document.addEventListener('pointerdown', (e) => {
      if (!this.isOpen) return;
      if (this.el.contains(e.target) || e.target.closest?.('.rail')) return;
      if (e.altKey && e.target.closest?.('#stage')) return; // 絵から色を拾うときは開いたままにして、すぐ試せるようにする
      this.close();
      // 閉じるためにキャンバスを押したときは、そこに点を描かない
      if (e.target.closest?.('#stage')) { e.stopPropagation(); e.preventDefault(); }
    }, true);
  }

  // Option を押しながらクリックした所の色を拾う（キャンバスと同じ）
  _pick(e) {
    this.render();
    const [x, y] = this._pos(e), c = this.canvas;
    const d = c.getContext('2d').getImageData(Math.min(c.width - 1, Math.max(0, Math.floor(x))), Math.min(c.height - 1, Math.max(0, Math.floor(y))), 1, 1).data;
    this.host.pickColor('#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join(''));
  }

  _start(e, byKey) {
    const tool = this.host.tool();
    if (tool.id === 'fill') { if (!byKey) this._startFill(e); return; }
    if (!tool.brush) return;
    if (tool.id === 'line' || tool.id === 'ellipse') {
      const [x, y] = this._pos(e);
      this.shape = { kind: tool.id, id: e.pointerId, down: true, byKey, moved: false, px: e.clientX, py: e.clientY, x0: x, y0: y, x1: x, y1: y, shift: false, t0: Date.now() };
      this._requestRender();
      return;
    }
    const brush = TL.brushes.BRUSHES[tool.brush];
    const k = this.host.scale() * this.dpr; // 絵の上の px → 試し書きの px
    const tp = !brush.erase && tool.taper ? tool.taper.map((v) => v * k) : null;
    const [x, y] = this._pos(e);
    this.cur = {
      id: e.pointerId, byKey, brush: tool.brush, erase: !!brush.erase, t0: Date.now(),
      color: tool.color, size: tool.size * k, opacity: tool.opacity,
      taper: tp && (tp[0] > 0 || tp[1] > 0) ? tp : null,
      stab: new TL.Stabilizer(this.dpr, this.host.smoothing?.() ?? 0, 0.5 * k),
    };
    this.cur.pts = this.cur.stab.pts;
    this.cur.stab.add(x, y, this.host.pressure(e), e.timeStamp, true);
    this.cur.stab.settle();
    this._requestRender();
  }

  _end(e) {
    const st = this.cur;
    st.stab.add(...this._pos(e), st.stab.sp, e.timeStamp, false, true);
    st.stab.settle(true);
    this.cur = null;
    this._commit(this._strokeOf(st), st.t0);
  }

  // 描き終えた線・塗りを紙に残し、記録する。記録は紙の上の画面 px で（画面の細かさによらないように）
  _commit(stroke, t) {
    this.undoStack.push(this.strokes);
    this.redoStack = [];
    this.strokes = [...this.strokes, stroke];
    TL.brushes.drawStroke(this.ink, this.buf, stroke);
    this.render();
    const d = this.dpr;
    if (stroke.poly) {
      const { color, opacity, rings, front, dur } = stroke;
      this.host.record?.({ op: 'fill', t, color, opacity, poly: stroke.poly.map((v) => v / d), rings, front, dur });
      return;
    }
    const pts = new Float32Array(stroke.pts);
    for (let i = 0; i < pts.length; i += 4) { pts[i] /= d; pts[i + 1] /= d; }
    const rec = { op: 'stroke', t, brush: stroke.brush, color: stroke.color, size: stroke.size / d, opacity: stroke.opacity, pts };
    if (stroke.taper) rec.taper = stroke.taper.map((v) => v / d);
    this.host.record?.(rec);
  }

  // Shift で描いた線・図形を終える。押してすぐ離しただけなら残さない
  _endKey() {
    if (this.shape) { if (this.shape.moved && this.hover) { this._moveShape(this.hover); this._endShape(); } else this._cancel(); return; }
    if (this.cur.pts.length <= 4 || !this.hover) { this._cancel(); return; }
    this._end({ ...this.hover, timeStamp: performance.now() });
  }

  _cancel() {
    this.cur = null;
    this.shape = null;
    this.fill = null;
    this.render();
  }

  // ---- 直線・円 ----
  _moveShape(e) {
    const S = this.shape;
    [S.x1, S.y1] = this._pos(e);
    if (Math.hypot(e.clientX - S.px, e.clientY - S.py) >= 4) S.moved = true;
    S.shift = !!e.shiftKey && !S.byKey; // Shift で引いているときは、Shift でそろえない
    this._requestRender();
  }

  _endShape() {
    const S = this.shape, st = this._shapeStroke(S);
    this.shape = null;
    // 同じところを2回クリックしただけのときは、何も描かない
    if (S.g.len / this.dpr >= 3) this._commit(st, S.t0);
    else this.render();
  }

  // ---- 塗りつぶし ----
  // キャンバスと同じく、押すと外へ漏れない大きさを自動で選んで塗る。押したまま左右に動かすと、すき間の大きさが変わる
  _startFill(e) {
    const tool = this.host.tool(), [x, y] = this._pos(e), c = this.canvas;
    if (x < 0 || y < 0 || x >= c.width || y >= c.height) return;
    const paper = { width: c.width, height: c.height, bg: this.host.bg(), order: ['s'], layers: new Map([['s', { visible: true, opacity: 1, canvas: this.ink }]]) };
    const f = new TL.Fill(paper, 's', x, y);
    this.fill = { id: e.pointerId, f, x0: e.clientX, cx: e.clientX, cy: e.clientY, gap: f.autoGap, gap0: f.autoGap, color: tool.color, opacity: tool.opacity, ev: null, stale: true, t0: Date.now() };
    this.render();
  }

  _dragFill(e) {
    const F = this.fill;
    F.cx = e.clientX; F.cy = e.clientY;
    const dx = e.clientX - F.x0, move = Math.sign(dx) * Math.max(0, Math.abs(dx) - 4); // 押したときの手の揺れでは変えない
    const gap = F.f.clampGap(F.gap0 + move * this.dpr);
    if (Math.abs(gap - F.gap) >= 0.5 || (gap !== F.gap && (gap === 0 || gap === F.gap0))) { F.gap = gap; F.stale = true; }
    this._requestRender();
  }

  _endFill() {
    const F = this.fill;
    if (F.stale || !F.ev) this.render();
    this.fill = null;
    if (F.ev?.front) this._commit(F.ev, F.t0);
    else this.render();
  }
};
