// エディタの描画面：表示・ズーム/パン・ペン入力・描画中ストロークのプレビュー
'use strict';
window.TL = window.TL || {};

TL.CanvasView = class CanvasView {
  constructor(container, host) {
    this.host = host; // { engine, tool(), activeLayer(), commit(ev), pickColor(hex), notify(msg) }
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'stage-canvas';
    container.appendChild(this.canvas);
    this.view = { s: 1, x: 0, y: 0 };
    this.dpr = window.devicePixelRatio || 1;
    this.stroke = null;
    this.pan = null;
    this.touches = new Map();
    this.penSeen = false;
    this.spaceDown = false;
    this.hover = null;
    this.dirty = null;
    this.needsDraw = true;
    this.sel = new TL.Selection(this);
    this.overrides = null;  // 範囲選択のドラッグ中に、レイヤーの代わりに表示するキャンバス
    this.selPointer = null;

    new ResizeObserver(() => this.resize()).observe(container);
    this._bind();
    const loop = () => {
      if (this.stroke && this.dirty) this._flushLive();
      if (this.needsDraw) { this.needsDraw = false; this._draw(); }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  setEngine(engine) {
    this.engine = engine;
    this.live = TL.makeCanvas(engine.width, engine.height, true);    // 単色マスク
    this.preview = TL.makeCanvas(engine.width, engine.height, true); // 紙目適用済み
    this.work = TL.makeCanvas(engine.width, engine.height);    // 消しゴム用のレイヤー作業コピー
    this.tail = TL.makeCanvas(engine.width, engine.height, true);    // 抜きのかかる末尾（毎フレーム描き直す）
    this.sel.ids = []; this.sel.lasso = null; this.sel.drag = null; this.overrides = null; this.sel.ver = -1;
    this.fit();
  }

  resize() {
    this.dpr = window.devicePixelRatio || 1;
    const r = this.container.getBoundingClientRect();
    this.cw = r.width; this.ch = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    if (!this.fitted && this.engine) this.fit();
    this.redraw();
  }

  fit() {
    if (!this.engine || !this.cw) return;
    const m = 32;
    const s = Math.min((this.cw - m * 2) / this.engine.width, (this.ch - m * 2) / this.engine.height);
    this.view.s = s;
    this.view.x = (this.cw - this.engine.width * s) / 2;
    this.view.y = (this.ch - this.engine.height * s) / 2;
    this.fitted = true;
    this.redraw();
    this.host.onZoom?.(this.view.s);
  }

  zoomAt(factor, cx = this.cw / 2, cy = this.ch / 2) {
    const v = this.view;
    const s = Math.min(32, Math.max(0.05, v.s * factor));
    v.x = cx - ((cx - v.x) * s) / v.s;
    v.y = cy - ((cy - v.y) * s) / v.s;
    v.s = s;
    this.redraw();
    this.host.onZoom?.(v.s);
  }

  redraw() { this.needsDraw = true; }

  toDoc(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    return [(clientX - r.left - this.view.x) / this.view.s, (clientY - r.top - this.view.y) / this.view.s];
  }

  _draw() {
    const ctx = this.canvas.getContext('2d');
    const { s, x, y } = this.view, d = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.engine) return;
    const e = this.engine;
    // 紙の影
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.fillStyle = 'rgba(30,45,60,0.10)';
    ctx.fillRect(x + 2, y + 3, e.width * s, e.height * s);
    ctx.fillStyle = 'rgba(30,45,60,0.06)';
    ctx.fillRect(x - 1, y - 1, e.width * s + 2, e.height * s + 2);
    // 絵
    ctx.setTransform(d * s, 0, 0, d * s, d * x, d * y);
    ctx.imageSmoothingEnabled = s < 2;
    ctx.imageSmoothingQuality = 'high';
    e.composite(ctx, { pending: this._pending(), overrides: this.overrides });
    this.sel.sync();
    this.sel.drawInDoc(ctx);
    // ブラシの大きさの輪郭
    if (this.hover && !this.pan && this.host.tool().brush) {
      const t = this.host.tool();
      const r = Math.max(1.5 / s, t.size / 2);
      ctx.setTransform(d, 0, 0, d, 0, 0);
      const hx = x + this.hover[0] * s, hy = y + this.hover[1] * s;
      ctx.beginPath(); ctx.arc(hx, hy, r * s, 0, Math.PI * 2);
      ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(hx, hy, r * s + 1, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(35,39,43,0.55)'; ctx.stroke();
    }
    ctx.setTransform(d, 0, 0, d, 0, 0);
    this.sel.drawOnScreen(ctx);
    this.host.placeSelectionBar?.(this.sel.active && !this.sel.drag ? this.sel.screenBox() : null);
  }

  _pending() {
    const st = this.stroke;
    if (!st || !st.started) return null;
    if (st.erase) return { layerId: st.layer, work: this.work };
    return { layerId: st.layer, canvas: this.preview, opacity: st.brush.soft ? 1 : st.opacity }; // ふんわりは濃さを丸ごとに掛け済み
  }

  // ---- 入力 ----
  _bind() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this._down(e));
    c.addEventListener('pointermove', (e) => this._move(e));
    c.addEventListener('pointerup', (e) => this._up(e));
    c.addEventListener('pointercancel', (e) => this._up(e, true));
    c.addEventListener('pointerleave', () => {
      if (this.stroke?.byKey) this._endKeyStroke();
      this.hover = null; this.redraw();
    });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) this.zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else { this.view.x -= e.deltaX; this.view.y -= e.deltaY; this.redraw(); }
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !e.repeat && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) {
        this.spaceDown = true; c.style.cursor = 'grab'; e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') { this.spaceDown = false; c.style.cursor = ''; } });
    // Shift を押している間は、ボタンを押さずにカーソルを動かすだけで描ける（タッチパッドで押しながら動かすのはつらいため）
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Shift' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const a = document.activeElement;
      if (/INPUT|TEXTAREA|SELECT/.test(a?.tagName) && a.type !== 'range') return;
      if (document.getElementById('timelapse')?.hidden === false) return;
      const p = this.lastPtr;
      if (this.stroke || this.pan || this.spaceDown || !this.hover || !p || p.pointerType !== 'mouse') return;
      if (!this.host.tool().brush) return;
      const [x, y] = this.toDoc(p.clientX, p.clientY);
      this._startStroke({ ...p, byKey: true, timeStamp: performance.now() }, x, y);
      if (this.stroke) { this.stroke.byKey = true; this.redraw(); }
    });
    window.addEventListener('keyup', (e) => { if (e.key === 'Shift' && this.stroke?.byKey) this._endKeyStroke(); });
    window.addEventListener('blur', () => { if (this.stroke?.byKey) this._endKeyStroke(); });
  }

  // Shift で描いた線を終える。押してすぐ離しただけ（動かしていない）なら点を残さない
  _endKeyStroke() {
    const st = this.stroke, p = this.lastPtr;
    if (!st?.byKey) return;
    if (st.pts.length <= 4) { this._cancelStroke(); this.redraw(); return; }
    this._endStroke({ clientX: p.clientX, clientY: p.clientY, timeStamp: performance.now() });
  }

  _down(e) {
    if (this.stroke?.byKey) return; // Shift で描いている途中のクリックは無視する
    if (e.pointerType === 'pen') this.penSeen = true;
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.touches.size === 2) {
        if (this.stroke) this._cancelStroke();
        this._startPinch();
        return;
      }
      if (this.penSeen) { this._startPan(e); return; } // ペンを使っている間は指はパン専用
    }
    if (e.button === 1 || e.button === 2 || this.spaceDown || this.host.tool().id === 'hand') { this._startPan(e); return; }
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const [x, y] = this.toDoc(e.clientX, e.clientY);
    if (e.altKey) { this._pick(x, y); return; }
    if (this.host.tool().id === 'select') {
      const r = this.canvas.getBoundingClientRect();
      this.canvas.setPointerCapture(e.pointerId);
      this.selPointer = e.pointerId;
      this.sel.down(x, y, e.clientX - r.left, e.clientY - r.top);
      return;
    }
    this._startStroke(e, x, y);
  }

  _move(e) {
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.pinch) { this._updatePinch(); return; }
    }
    if (this.pan && this.pan.id === e.pointerId) {
      this.view.x = this.pan.vx + (e.clientX - this.pan.x);
      this.view.y = this.pan.vy + (e.clientY - this.pan.y);
      this.redraw();
      return;
    }
    this.hover = e.pointerType === 'touch' ? null : this.toDoc(e.clientX, e.clientY);
    this.lastPtr = { pointerId: e.pointerId, pointerType: e.pointerType, clientX: e.clientX, clientY: e.clientY };
    if (this.selPointer === e.pointerId) { this.sel.move(...this.hover || this.toDoc(e.clientX, e.clientY), e.shiftKey); return; }
    if (this.host.tool().id === 'select' && !this.spaceDown) {
      const r = this.canvas.getBoundingClientRect();
      this.canvas.style.cursor = this.sel.cursorAt(e.clientX - r.left, e.clientY - r.top);
    }
    if (this.stroke && this.stroke.id === e.pointerId) {
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ce of (evs.length ? evs : [e])) {
        const [x, y] = this.toDoc(ce.clientX, ce.clientY);
        this._addPoint(x, y, this._pressure(ce), ce.timeStamp);
      }
    }
    this.redraw();
  }

  _up(e, cancelled = false) {
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId);
      if (this.pinch && this.touches.size < 2) { this.pinch = null; return; }
    }
    if (this.pan && this.pan.id === e.pointerId) { this.pan = null; this.canvas.style.cursor = this.spaceDown ? 'grab' : ''; return; }
    if (this.selPointer === e.pointerId) {
      this.selPointer = null;
      if (cancelled) this.sel.cancel(); else this.sel.up();
      return;
    }
    if (this.stroke && this.stroke.id === e.pointerId) {
      if (this.stroke.byKey) return; // Shift を離すまで続ける
      if (cancelled) this._cancelStroke();
      else this._endStroke(e);
    }
  }

  _pressure(e) {
    if (e.pointerType === 'pen') return e.pressure || 0.01;
    if (e.pointerType === 'touch' && e.pressure > 0 && e.pressure !== 1 && e.pressure !== 0.5) return e.pressure;
    return 1; // マウス・トラックパッドは筆圧なし：設定した太さそのままで描く
  }

  _startPan(e) {
    this.pan = { id: e.pointerId, x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y };
    this.canvas.setPointerCapture(e.pointerId);
    this.canvas.style.cursor = 'grabbing';
  }

  _startPinch() {
    const [a, b] = [...this.touches.values()];
    this.pan = null;
    this.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, v: { ...this.view } };
  }

  _updatePinch() {
    const [a, b] = [...this.touches.values()];
    const p = this.pinch, r = this.canvas.getBoundingClientRect();
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
    const s = Math.min(32, Math.max(0.05, p.v.s * (d / p.d)));
    const ox = p.cx - r.left, oy = p.cy - r.top;
    this.view.s = s;
    this.view.x = cx - r.left - ((ox - p.v.x) * s) / p.v.s;
    this.view.y = cy - r.top - ((oy - p.v.y) * s) / p.v.s;
    this.redraw();
    this.host.onZoom?.(s);
  }

  _pick(x, y) {
    const c = TL.makeCanvas(1, 1), ctx = c.getContext('2d');
    ctx.translate(-Math.floor(x), -Math.floor(y));
    this.engine.composite(ctx);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    this.host.pickColor('#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join(''));
  }

  // ---- ストローク ----
  _startStroke(e, x, y) {
    const tool = this.host.tool();
    if (!tool.brush) return;
    const layer = this.host.activeLayer();
    if (!layer) return;
    if (!layer.visible) { this.host.notify('非表示のレイヤーには描けません。目のアイコンで表示してから描いてください。'); return; }
    const brush = TL.brushes.BRUSHES[tool.brush];
    if (!e.byKey) try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* ボタンを押していないカーソルは捕まえられない */ }
    // 入り・抜きの長さは太さと同じく絵の上の px。拡大して描いても縮小して描いても、仕上がりの線の形は同じになる
    // （以前は画面上の px にしていたため、拡大して描くと太さに対して入り・抜きが短くなっていた）
    const tp = !brush.erase && tool.taper ? tool.taper.map((v) => Math.round(v * 10) / 10) : null;
    const taper = tp && (tp[0] > 0 || tp[1] > 0) ? tp : null;
    this.stroke = {
      id: e.pointerId, layer: layer.id, brushId: tool.brush, brush, erase: !!brush.erase,
      color: tool.color, size: tool.size, opacity: tool.opacity,
      t0: Date.now(), ts0: e.timeStamp, pts: [], stamper: TL.brushes.Stamper.for(brush),
      sx: x, sy: y, sp: this._pressure(e), started: false, box: null,
      taper, cum: [], committed: 0, tailBox: null,
    };
    if (this.stroke.erase) {
      const w = this.work.getContext('2d');
      w.globalCompositeOperation = 'copy';
      w.drawImage(layer.canvas, 0, 0);
      w.globalCompositeOperation = 'source-over';
    }
    this._addPoint(x, y, this.stroke.sp, e.timeStamp, true);
  }

  // 手ぶれ補正（設定なし・常時有効）。動きの速さで補正の強さを自動で変える（One Euro Filter）。
  // ゆっくり描くとき：ガタつきが目立つので強く均す。速く描くとき：線は自然になめらかなので弱めて遅れを減らす。
  // 速さは画面上の px/s で測るので、拡大・縮小しても効き方は同じ。
  _stabilize(st, rx, ry, ts) {
    const { FMIN, BETA, DCUT } = TL.CanvasView.STABILIZER;
    const dt = Math.max(1, ts - st.ft) / 1000;
    st.ft = ts;
    const alpha = (fc) => 1 / (1 + 1 / (2 * Math.PI * fc * dt));
    const aD = alpha(DCUT);
    st.fdx += aD * ((rx - st.sx) / dt - st.fdx);
    st.fdy += aD * ((ry - st.sy) / dt - st.fdy);
    const speed = Math.hypot(st.fdx, st.fdy) * this.view.s;
    const a = alpha(FMIN + BETA * speed);
    st.sx += a * (rx - st.sx);
    st.sy += a * (ry - st.sy);
  }

  _addPoint(rx, ry, rp, ts, first = false, last = false) {
    const st = this.stroke;
    if (first || last) { st.sx = rx; st.sy = ry; } else this._stabilize(st, rx, ry, ts);
    if (first) { st.fdx = st.fdy = 0; st.ft = ts; }
    st.sp += (rp - st.sp) * (first ? 1 : 0.5);
    const n = st.pts.length;
    if (!first && !last && n >= 4) {
      const dx = st.sx - st.pts[n - 4], dy = st.sy - st.pts[n - 3];
      if (dx * dx + dy * dy < 0.25) return;
    }
    // 保存時と同じ Float32 に丸めてから使うと、ライブ描画と再生の結果が一致する
    const x = Math.fround(st.sx), y = Math.fround(st.sy), p = Math.fround(st.sp), dt = Math.max(0, ts - st.ts0);
    st.pts.push(x, y, p, dt);
    const np = st.pts.length / 4;
    st.cum.push(np > 1 ? st.cum[np - 2] + Math.hypot(x - st.pts[np * 4 - 8], y - st.pts[np * 4 - 7]) : 0);
    // 終点からの距離が抜きの長さ以上になった点は、もう太さが変わらないので確定させる
    const outLen = st.taper ? st.taper[1] : 0, total = st.cum[np - 1];
    const seg = st.brush.soft ? [] : new Path2D();
    let fed = false;
    while (st.committed < np && total - st.cum[st.committed] >= outLen) {
      const i = st.committed++;
      const r = TL.brushes.tailRadius(TL.brushes.baseRadius(st.brush, st, st.pts[i * 4 + 2], st.cum[i]), st, total - st.cum[i]);
      st.stamper.feed(seg, st.pts[i * 4], st.pts[i * 4 + 1], r);
      fed = true;
    }
    if (fed) {
      const ctx = this.live.getContext('2d');
      if (st.brush.soft) TL.brushes.stampDabs(ctx, seg, st.color, st.opacity);
      else { ctx.fillStyle = st.erase ? '#000' : st.color; ctx.fill(seg); }
    }
    const px = st.started ? st.lastX : x, py = st.started ? st.lastY : y;
    st.started = true; st.lastX = x; st.lastY = y;
    const m = st.size / 2 + 3;
    const box = [Math.min(px, x) - m, Math.min(py, y) - m, Math.max(px, x) + m, Math.max(py, y) + m];
    this.dirty = this.dirty ? [Math.min(this.dirty[0], box[0]), Math.min(this.dirty[1], box[1]), Math.max(this.dirty[2], box[2]), Math.max(this.dirty[3], box[3])] : box;
    st.box = st.box ? [Math.min(st.box[0], box[0]), Math.min(st.box[1], box[1]), Math.max(st.box[2], box[2]), Math.max(st.box[3], box[3])] : box;
  }

  // 抜きのかかる末尾（未確定の点）を、いまの終点を基準に描き直す
  _rebuildTail() {
    const st = this.stroke;
    const old = st.tailBox && TL.brushes.clampBox(st.tailBox, this.engine.width, this.engine.height);
    if (old) this.tail.getContext('2d').clearRect(...old);
    st.tailBox = null;
    const n = st.pts.length / 4;
    if (st.committed >= n) return { box: null, path: null };
    const total = st.cum[n - 1], stp = st.stamper.clone(), path = st.brush.soft ? [] : new Path2D();
    stp.bbox = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = st.committed; i < n; i++) {
      const r = TL.brushes.tailRadius(TL.brushes.baseRadius(st.brush, st, st.pts[i * 4 + 2], st.cum[i]), st, total - st.cum[i]);
      stp.feed(path, st.pts[i * 4], st.pts[i * 4 + 1], r);
    }
    // 直前に確定した点から末尾の最初の点までの区間も末尾側で描かれるので、その範囲も含める
    const b = stp.bbox;
    if (st.committed > 0) {
      const j = st.committed - 1, m = st.size / 2 + 2;
      b[0] = Math.min(b[0], st.pts[j * 4] - m); b[1] = Math.min(b[1], st.pts[j * 4 + 1] - m);
      b[2] = Math.max(b[2], st.pts[j * 4] + m); b[3] = Math.max(b[3], st.pts[j * 4 + 1] + m);
    }
    st.tailBox = b;
    return { box: b, path };
  }

  _flushLive() {
    const st = this.stroke;
    let tb = null, tailPath = null;
    if (!st.erase && st.taper && st.taper[1] > 0) {
      const prev = st.tailBox && st.tailBox.slice();
      const r = this._rebuildTail();
      tb = r.box; tailPath = r.path;
      for (const bx of [prev, tb]) if (bx && isFinite(bx[0])) {
        this.dirty = this.dirty ? [Math.min(this.dirty[0], bx[0]), Math.min(this.dirty[1], bx[1]), Math.max(this.dirty[2], bx[2]), Math.max(this.dirty[3], bx[3])] : bx.slice();
        st.box = st.box ? [Math.min(st.box[0], bx[0]), Math.min(st.box[1], bx[1]), Math.max(st.box[2], bx[2]), Math.max(st.box[3], bx[3])] : bx.slice();
      }
      if (!tailPath) tb = null;
    }
    const b = TL.brushes.clampBox(this.dirty, this.engine.width, this.engine.height);
    this.dirty = null;
    if (!b) return;
    if (st.erase) {
      const L = this.engine.layers.get(st.layer);
      const w = this.work.getContext('2d');
      w.save();
      w.globalCompositeOperation = 'copy';
      w.beginPath(); w.rect(...b); w.clip();
      w.drawImage(L.canvas, 0, 0);
      w.globalCompositeOperation = 'destination-out';
      w.drawImage(this.live, 0, 0);
      w.restore();
    } else {
      const p = this.preview.getContext('2d');
      if (tb) {
        const t = this.tail.getContext('2d');
        if (st.brush.soft) TL.brushes.stampDabs(t, tailPath, st.color, st.opacity);
        else { t.fillStyle = st.color; t.fill(tailPath); }
      }
      p.save();
      // destination-in は描画範囲外を全部消すので、更新矩形にクリップする
      p.beginPath(); p.rect(...b); p.clip();
      p.clearRect(...b);
      p.drawImage(this.live, b[0], b[1], b[2], b[3], b[0], b[1], b[2], b[3]);
      p.drawImage(this.tail, b[0], b[1], b[2], b[3], b[0], b[1], b[2], b[3]);
      if (st.brush.grain) {
        p.globalCompositeOperation = 'destination-in';
        p.fillStyle = TL.brushes.grainPattern(p, st.brush.grain);
        p.fillRect(...b);
      }
      p.restore();
    }
    this.redraw();
  }

  _clearLive() {
    const st = this.stroke;
    const b = st && st.box && TL.brushes.clampBox(st.box, this.engine.width, this.engine.height);
    if (b) {
      this.live.getContext('2d').clearRect(...b);
      this.preview.getContext('2d').clearRect(...b);
      this.tail.getContext('2d').clearRect(...b);
    }
    this.dirty = null;
  }

  _endStroke(e) {
    const st = this.stroke;
    const [x, y] = this.toDoc(e.clientX, e.clientY);
    if (st.pts.length >= 4) this._addPoint(x, y, st.sp, e.timeStamp, false, true);
    const ev = {
      type: 'stroke', id: TL.uid(), t: st.t0, layer: st.layer, brush: st.brushId,
      color: st.color, size: st.size, opacity: st.opacity, pts: new Float32Array(st.pts),
    };
    if (st.taper) ev.taper = st.taper;
    this._clearLive();
    this.stroke = null;
    this.host.commit(ev);
    this.redraw();
  }

  _cancelStroke() {
    this._clearLive();
    this.stroke = null;
    this.redraw();
  }
};
TL.CanvasView.STABILIZER = { FMIN: 0.7, BETA: 0.02, DCUT: 1.0 }; // tests/stabilizer-check.mjs で比較して決めた値
