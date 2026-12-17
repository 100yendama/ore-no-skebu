// 試し書き：道具欄の「線の見本」を押すと開く小さな紙。いまのペンの設定で描いて確かめられる。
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
    this.cur = null;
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
    const cur = this.cur && this.cur.pts.length >= 4 ? this._strokeOf(this.cur) : null;
    let src = this.ink;
    if (cur && this.cur.erase) {
      const t = this.tmp.getContext('2d');
      t.clearRect(0, 0, c.width, c.height);
      t.drawImage(this.ink, 0, 0);
      TL.brushes.drawStroke(this.tmp, this.buf, cur);
      src = this.tmp;
    }
    ctx.drawImage(src, 0, 0);
    if (cur && !this.cur.erase) TL.brushes.drawStroke(c, this.buf, cur);
  }

  _requestRender() {
    if (this.needsDraw) return;
    this.needsDraw = true;
    requestAnimationFrame(() => this.render());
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
      if (this.cur?.byKey) return;
      if (e.button !== 0) return;
      e.preventDefault();
      if (e.altKey) { this._pick(e); return; }
      c.setPointerCapture(e.pointerId);
      this._start(e, false);
    });
    c.addEventListener('pointermove', (e) => {
      this.hover = { clientX: e.clientX, clientY: e.clientY, pointerType: e.pointerType };
      if (!this.cur || (!this.cur.byKey && this.cur.id !== e.pointerId)) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      for (const ce of (evs.length ? evs : [e])) this.cur.stab.add(...this._pos(ce), this.host.pressure(ce), ce.timeStamp);
      this.cur.stab.settle();
      this._requestRender();
    });
    const up = (e, cancelled) => {
      if (!this.cur || this.cur.byKey || this.cur.id !== e.pointerId) return;
      if (cancelled) this._cancel(); else this._end(e);
    };
    c.addEventListener('pointerup', (e) => up(e, false));
    c.addEventListener('pointercancel', (e) => up(e, true));
    c.addEventListener('pointerleave', () => {
      if (this.cur?.byKey) this._endKey();
      this.hover = null;
    });
    document.getElementById('scratch-clear').addEventListener('click', () => this.clear());
    document.getElementById('scratch-close').addEventListener('click', () => this.close());

    // 開いている間は Esc で閉じ、⌘Z は試し書きの取り消しにする（作品の取り消しと混ざらないように）
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      if (e.key === 'Escape') { this.close(); }
      else if (mod && k === 'z') { e.shiftKey ? this.redo() : this.undo(); }
      else if (mod && k === 'y') { this.redo(); }
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
    // Shift を押している間は、クリックしなくても描ける（キャンバスと同じ）
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Shift' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!this.isOpen || this.cur || !this.hover || this.hover.pointerType !== 'mouse') return;
      this._start({ ...this.hover, pointerId: -1, timeStamp: performance.now(), pointerType: 'mouse' }, true);
    });
    window.addEventListener('keyup', (e) => { if (e.key === 'Shift' && this.cur?.byKey) this._endKey(); });
    window.addEventListener('blur', () => { if (this.cur?.byKey) this._endKey(); });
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
    if (!tool.brush) return;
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
    const stroke = this._strokeOf(st);
    this.cur = null;
    this.undoStack.push(this.strokes);
    this.redoStack = [];
    this.strokes = [...this.strokes, stroke];
    TL.brushes.drawStroke(this.ink, this.buf, stroke);
    this.render();
    // 記録は紙の上の画面 px で（画面の細かさによらないように）
    const d = this.dpr, pts = new Float32Array(stroke.pts);
    for (let i = 0; i < pts.length; i += 4) { pts[i] /= d; pts[i + 1] /= d; }
    const rec = { op: 'stroke', t: st.t0, brush: stroke.brush, color: stroke.color, size: stroke.size / d, opacity: stroke.opacity, pts };
    if (stroke.taper) rec.taper = stroke.taper.map((v) => v / d);
    this.host.record?.(rec);
  }

  // Shift で描いた線を終える。押してすぐ離しただけなら残さない
  _endKey() {
    if (this.cur.pts.length <= 4 || !this.hover) { this._cancel(); return; }
    this._end({ ...this.hover, timeStamp: performance.now() });
  }

  _cancel() {
    this.cur = null;
    this.render();
  }
};
