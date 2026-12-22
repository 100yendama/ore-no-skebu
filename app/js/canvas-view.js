// エディタの描画面：表示・ズーム/パン・ペン入力・描画中ストロークのプレビュー
'use strict';
window.TL = window.TL || {};

// ⌘（Ctrl）＋ホイールの拡大縮小の量。トラックパッドのピンチは小さな値が細かく届くので、そのまま滑らかに伸び縮みさせる。
// マウスのホイールは1目盛りで大きな値（Windows では 100 前後）が届くので、そのままだと1目盛りで何倍にも飛ぶ。
// 大きな値が届いたら1目盛りとみなし、1目盛りあたり 1.2 倍にする
const wheelZoom = {
  factor(e) {
    const d = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 800 : e.deltaY;
    if (Math.abs(d) < 40) return Math.exp(-d * 0.01);
    const notches = Math.max(1, Math.round(Math.abs(d) / 100));
    return Math.pow(1.2, -Math.sign(d) * notches);
  },
};

// 図形（直線・円）を、ふつうの線の記録にする。手で引いた線と同じように選んだり、描き方を変えたりできる。
// 点はほぼ等間隔に置き、時刻はほどよい速さで引いたことにする（タイムラプスで、始まりから伸びていくように見える）
TL.shapes = {
  SNAP_DEG: 3,       // 横・縦からこの角度以内の直線は、まっすぐ横・縦にそろえる
  ROUND: 0.06,       // 縦と横の長さの差がこの割合以内の円は、まん丸にそろえる
  SPEED: 0.8,        // 引いたことにする速さ（絵の上の px / ms）
  // 押したところ (x0, y0) と今のところ (x1, y1) から、そろえたあとの形を返す
  geom(kind, x0, y0, x1, y1, shift) {
    const dx = x1 - x0, dy = y1 - y0;
    if (kind === 'line') {
      const len = Math.hypot(dx, dy);
      let a = Math.atan2(dy, dx);
      const step = shift ? Math.PI / 4 : Math.PI / 2, snapped = Math.round(a / step) * step;
      if (shift || Math.abs(a - snapped) <= (TL.shapes.SNAP_DEG * Math.PI) / 180) a = snapped;
      return { kind, x0, y0, x1: x0 + Math.cos(a) * len, y1: y0 + Math.sin(a) * len, len };
    }
    let w = Math.abs(dx), h = Math.abs(dy);
    const big = Math.max(w, h);
    if (shift) w = h = big;
    else if (big > 0 && Math.abs(w - h) <= big * TL.shapes.ROUND) w = h = (w + h) / 2;
    const sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1;
    return { kind, cx: x0 + (sx * w) / 2, cy: y0 + (sy * h) / 2, rx: w / 2, ry: h / 2, len: big };
  },
  // 形 g を、tool の描き方の線の記録にする
  stroke(g, tool, layer, t) {
    const step = Math.max(0.5, Math.min(2, tool.size / 4)), pts = [];
    let dur;
    if (g.kind === 'line') {
      const n = Math.max(1, Math.ceil(g.len / step));
      dur = g.len > 0 ? Math.min(900, Math.max(120, g.len / TL.shapes.SPEED)) : 0;
      for (let i = 0; i <= n; i++) { const k = i / n; pts.push(g.x0 + (g.x1 - g.x0) * k, g.y0 + (g.y1 - g.y0) * k, 1, dur * k); }
    } else {
      const a = g.rx, b = g.ry, C = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b))); // まわりの長さ（近似）
      const n = Math.max(16, Math.ceil(C / step));
      dur = Math.min(1500, Math.max(250, C / TL.shapes.SPEED));
      // てっぺんから時計回りに一周する。最後の点は最初の点に重ねて閉じる
      for (let i = 0; i <= n; i++) { const th = -Math.PI / 2 + (i / n) * Math.PI * 2; pts.push(g.cx + Math.cos(th) * a, g.cy + Math.sin(th) * b, 1, dur * (i / n)); }
    }
    const ev = { type: 'stroke', id: TL.uid(), t, layer, brush: tool.brush, color: tool.color, size: tool.size, opacity: tool.opacity, pts: new Float32Array(pts), shape: g.kind };
    // 入り・抜きは直線にだけ付ける（円には始まりと終わりがないので、付けると継ぎ目が細くなる）
    const tp = g.kind === 'line' && tool.taper ? tool.taper.map((v) => Math.round(v * 10) / 10) : null;
    if (tp && (tp[0] > 0 || tp[1] > 0)) ev.taper = tp;
    return ev;
  },
};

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
    this.sharp = new TL.SharpLayers(); // 拡大したときに線の記録から細かく描き直したレイヤー
    this.overrides = null;  // 範囲選択のドラッグ中に、レイヤーの代わりに表示するキャンバス
    this.selPointer = null;
    this.fill = null;       // 塗りつぶしで押している間 { id, layer, f, x0, gap0, gap, ev, stale }
    this.shape = null;      // 図形を引いている間 { kind, layer, id, down, moved, x0, y0, x1, y1, shift, ev, stale }

    new ResizeObserver(() => this.resize()).observe(container);
    this._bind();
    const loop = () => {
      if (this.stroke?.tailStale) this._flushLive();
      if (this.fill?.stale) this._renderFill();
      if (this.shape?.stale) this._renderShape();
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
    this.sharp.reset();
    this.sel.ids = []; this.sel.lasso = null; this.sel.drag = null; this.sel.press = null; this.sel.hoverId = null; this.sel.lastPick = null; this.sel.pivot = null; this.overrides = null; this.sel.ver = -1; this.sel.prep = null;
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
    this.host.onZoom?.(this.view.s); // 描くところの大きさが変わると、100%（ちょうど収まる大きさ）も変わる
  }

  static MARGIN = 10; // 全体を表示したときの、紙のまわりの余白（画面 px）。「画面にぴったり」の紙もこの余白で収まる大きさにする

  // 紙が描くところにちょうど収まる表示倍率（表示の大きさの 100%）
  fitScale() {
    const m = TL.CanvasView.MARGIN;
    return this.engine && this.cw ? Math.min((this.cw - m * 2) / this.engine.width, (this.ch - m * 2) / this.engine.height) : 1;
  }

  fit() {
    if (!this.engine || !this.cw) return;
    const s = this.fitScale();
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
    if (!this.engine || !this.canvas.width || !this.canvas.height) return; // 作品一覧に戻って隠れているとき
    const e = this.engine;
    // 紙の影
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.fillStyle = 'rgba(30,45,60,0.10)';
    ctx.fillRect(x + 2, y + 3, e.width * s, e.height * s);
    ctx.fillStyle = 'rgba(30,45,60,0.06)';
    ctx.fillRect(x - 1, y - 1, e.width * s + 2, e.height * s + 2);
    // 絵。拡大しているときは、レイヤーの画像を引き伸ばさず線の記録から画面の細かさで描く（角ばったりぼやけたりしない）
    const k = s * d;
    if (TL.SharpLayers.wanted(k)) {
      this.sharp.setView({ k, ox: -x * d, oy: -y * d, w: this.canvas.width, h: this.canvas.height });
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.beginPath(); ctx.rect(x * d, y * d, e.width * k, e.height * k); ctx.clip(); // 紙の外にはみ出た線は見せない
      const incomplete = this.sharp.composite(ctx, e, { deadline: performance.now() + 12, pending: this._sharpPending(), overrides: this.overrides });
      ctx.restore();
      if (incomplete) this.needsDraw = true; // 描き直しの続きは次の画面更新で
      ctx.setTransform(d * s, 0, 0, d * s, d * x, d * y);
    } else {
      ctx.setTransform(d * s, 0, 0, d * s, d * x, d * y);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      e.composite(ctx, { pending: this._pending(), overrides: this.overrides });
    }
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
    if (this.fill) this._drawFillGuide(ctx);
    const sb = this.sel.active && !this.sel.drag ? this.sel.screenBox() : null;
    this.host.placeSelectionBar?.(sb, sb && this.sel.outerBox(sb));
    // 表示位置が変わったら知らせる（タイムラプスの「画面全体」のための記録）
    const vk = `${s}|${x}|${y}|${this.cw}|${this.ch}`;
    if (vk !== this._viewKey) { this._viewKey = vk; this.host.onView?.(); }
  }

  // 拡大表示用：描いている途中の線を、記録と同じ形の線として渡す（細かく描き直せるように）
  _sharpPending() {
    const p = this._pending();
    if (!p) return null;
    if (this.fill) return { ...p, stroke: this.fill.ev, key: this.fill.ev };
    if (this.shape) return { ...p, stroke: this.shape.ev, key: this.shape.ev };
    const st = this.stroke;
    if (st.snapVer !== st.ver) {
      st.snapVer = st.ver;
      st.snap = { type: 'stroke', brush: st.brushId, color: st.color, size: st.size, opacity: st.opacity, pts: new Float32Array(st.pts) };
      if (st.taper) st.snap.taper = st.taper;
    }
    return { ...p, stroke: st.snap, key: st.snap };
  }

  _pending() {
    if (this.fill) return { layerId: this.fill.layer, work: this.work };
    if (this.shape) return this.shape.ev && (this.shape.moved || !this.shape.byKey) ? { layerId: this.shape.layer, work: this.work } : null;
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
    // 押している間に捕まえていたカーソルを放された（離したことが届かないまま、ほかへ持っていかれた）ときも、離したのと同じにする
    c.addEventListener('lostpointercapture', (e) => { if (this._pressing(e.pointerId)) this._release(e.pointerId, e.pointerType); });
    c.addEventListener('pointerleave', () => {
      if (this.stroke?.byKey) this._endKeyStroke();
      if (this.shape?.byKey) this._endKeyShape();
      this.hover = null; this.sel.hoverId = null; this.redraw();
    });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) this.zoomAt(wheelZoom.factor(e), e.clientX - r.left, e.clientY - r.top);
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
      if (this.stroke || this.shape || this.pan || this.spaceDown || !this.hover || !p || p.pointerType !== 'mouse') return;
      // 選択も同じように、押さずに囲んだり、枠やつまみを動かしたりできる。
      // 押しただけでは始めず、少し動かしてから始める（⇧⌘Z のように Shift を先に押すキーで、選んだ線が外れないように）
      if (this.host.tool().id === 'select') {
        if (this.selPointer != null || this.fill) return;
        const r = this.canvas.getBoundingClientRect();
        this.selKey = { id: p.pointerId, x: p.clientX, y: p.clientY, doc: this.toDoc(p.clientX, p.clientY), px: p.clientX - r.left, py: p.clientY - r.top, started: false };
        return;
      }
      // 図形も同じように、Shift を押したところから、Shift を離したところまで引く。選択と同じく、少し動かしてから見せる
      // （Shift を押している代わりなので、このときの Shift ではそろえない）
      if (CanvasView.isShape(this.host.tool().id)) {
        const [x, y] = this.toDoc(p.clientX, p.clientY);
        this._startShape({ pointerId: p.pointerId, clientX: p.clientX, clientY: p.clientY, shiftKey: false, byKey: true }, x, y);
        return;
      }
      if (!this.host.tool().brush) return;
      const [x, y] = this.toDoc(p.clientX, p.clientY);
      this._startStroke({ ...p, byKey: true, timeStamp: performance.now() }, x, y);
      if (this.stroke) { this.stroke.byKey = true; this.redraw(); }
    });
    window.addEventListener('keyup', (e) => {
      if (e.key !== 'Shift') return;
      if (this.stroke?.byKey) this._endKeyStroke();
      if (this.shape?.byKey) this._endKeyShape();
      if (this.selKey) this._endKeySelect(false);
    });
    // Shift を押したままほかのキーを押したら（⇧⌘Z など）、まだ動かしていない選択は始めない
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') return;
      if (this.selKey && !this.selKey.started) this.selKey = null;
      if (this.shape?.byKey && !this.shape.moved) this.cancelShape();
    });
    window.addEventListener('blur', () => { if (this.stroke?.byKey) this._endKeyStroke(); if (this.shape?.byKey) this.cancelShape(); if (this.selKey) this._endKeySelect(true); });
  }

  // Shift で描いた線を終える。押してすぐ離しただけ（動かしていない）なら点を残さない
  _endKeyStroke() {
    const st = this.stroke, p = this.lastPtr;
    if (!st?.byKey) return;
    if (st.pts.length <= 4) { this._cancelStroke(); this.redraw(); return; }
    this._endStroke({ clientX: p.clientX, clientY: p.clientY, timeStamp: performance.now() });
  }

  // Shift で引いた図形を終える。動かさずに離しただけなら何も描かない
  _endKeyShape() {
    if (this.shape?.moved) this._endShape(); else this.cancelShape();
  }

  // Shift で始めた選択を終える（離したところで、ボタンを離したのと同じにする）
  _endKeySelect(cancelled) {
    const k = this.selKey;
    this.selKey = null;
    if (!k?.started) return;
    this.selPointer = null;
    if (cancelled) this.sel.cancel(); else this.sel.up();
  }

  // ボタンを押して始めた操作（線・図形・塗りつぶし・選択・表示の移動）を、そのカーソルで続けているところか。
  // Shift で始めた操作はボタンを押していないので含めない
  _pressing(id) {
    return (!!this.stroke && this.stroke.id === id && !this.stroke.byKey) || (!!this.pan && this.pan.id === id) || this.fill?.id === id
      || (this.selPointer === id && !this.selKey?.started) || (!!this.shape?.down && this.shape.id === id && !this.shape.byKey);
  }

  // 離したことが届かなかった操作を、最後にボタンを押していたところで離したことにして終える。
  // タッチパッドで描いたまま画面の外へ出て戻ったときなどに、押していないのに線が伸び続けないように
  _release(id, pointerType) {
    const p = this.lastPressed || {};
    this._up({ pointerId: id, pointerType, clientX: p.clientX ?? 0, clientY: p.clientY ?? 0, timeStamp: p.timeStamp ?? performance.now() });
    // 捕まえたままにしておくと、あとでブラウザが放したときに、カーソルが出ていったことになって Shift で描く線が切れる
    try { if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id); } catch (_) { /* もう放れている */ }
  }

  _down(e) {
    if (this.stroke?.byKey || this.shape?.byKey || this.selKey?.started) return; // Shift で描いて（選んで）いる途中のクリックは無視する
    // 前に押したまま離したことが届いていなければ、先に終えておく（描きかけの画が次の線に混ざらないように）
    for (const id of new Set([this.stroke?.id, this.pan?.id, this.fill?.id, this.selPointer, this.shape?.down ? this.shape.id : undefined])) {
      if (id != null && this._pressing(id) && !(e.pointerType === 'touch' && this.touches.has(id))) this._release(id, 'mouse');
    }
    if (e.pointerType !== 'touch') this.lastPressed = { clientX: e.clientX, clientY: e.clientY, timeStamp: e.timeStamp };
    if (e.pointerType === 'pen') this.penSeen = true;
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.touches.size === 2) {
        if (this.stroke) this._cancelStroke();
        this.cancelFill();
        this.cancelShape();
        this._startPinch();
        return;
      }
      if (this.penSeen) { this._startPan(e); return; } // ペンを使っている間は指はパン専用
    }
    if (e.button === 1 || e.button === 2 || this.spaceDown || this.host.tool().id === 'hand') { this._startPan(e); return; }
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const [x, y] = this.toDoc(e.clientX, e.clientY);
    if (e.altKey) { this._pick(x, y); return; }
    if (this.shape) { this._moveShape(x, y, e.shiftKey); this._endShape(); return; } // 2か所クリックで引いている途中：ここで終える
    if (CanvasView.isShape(this.host.tool().id)) { this._startShape(e, x, y); return; }
    if (this.host.tool().id === 'select') {
      const r = this.canvas.getBoundingClientRect();
      this.canvas.setPointerCapture(e.pointerId);
      this.selPointer = e.pointerId;
      this.sel.down(x, y, e.clientX - r.left, e.clientY - r.top);
      return;
    }
    if (this.host.tool().id === 'fill') { this._startFill(e, x, y); return; }
    this._startStroke(e, x, y);
  }

  _move(e) {
    if (e.pointerType !== 'touch') {
      // ボタンを押していない動きが来たのに、押して始めた操作が続いていたら、離したことが届かなかったので終える
      if (e.buttons === 0 && this._pressing(e.pointerId)) this._release(e.pointerId, e.pointerType);
      else if (e.buttons) this.lastPressed = { clientX: e.clientX, clientY: e.clientY, timeStamp: e.timeStamp };
    }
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
    if (this.fill?.id === e.pointerId) { this._dragFill(e); return; }
    if (this.shape) {
      const S = this.shape;
      if (S.down && S.id === e.pointerId && Math.hypot(e.clientX - S.px, e.clientY - S.py) >= 4) S.moved = true;
      this._moveShape(...this.hover || this.toDoc(e.clientX, e.clientY), e.shiftKey && !S.byKey);
      return;
    }
    const k = this.selKey;
    if (k && !k.started && k.id === e.pointerId && Math.hypot(e.clientX - k.x, e.clientY - k.y) >= 4) {
      k.started = true; // 押した位置でボタンを押したことにする
      this.selPointer = e.pointerId;
      this.sel.down(...k.doc, k.px, k.py);
    }
    // Shift で選んでいる間の Shift は「押している」の代わりなので、つまみの縦横比の解除や、角度をそろえるのには使わない
    if (this.selPointer === e.pointerId) { this.sel.move(...this.hover || this.toDoc(e.clientX, e.clientY), e.shiftKey && !k?.started); return; }
    if (this.host.tool().id === 'fill' && !this.spaceDown) this.canvas.style.cursor = 'crosshair';
    if (this.host.tool().id === 'select' && !this.spaceDown) {
      const r = this.canvas.getBoundingClientRect();
      if (this.hover) this.sel.hover(...this.hover, e.clientX - r.left, e.clientY - r.top);
      this.canvas.style.cursor = this.sel.cursorAt(e.clientX - r.left, e.clientY - r.top);
    }
    if (this.stroke && this.stroke.id === e.pointerId) {
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ce of (evs.length ? evs : [e])) {
        const [x, y] = this.toDoc(ce.clientX, ce.clientY);
        this._addPoint(x, y, this._pressure(ce), ce.timeStamp);
      }
      this._settle();
    }
    this.redraw();
  }

  _up(e, cancelled = false) {
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId);
      if (this.pinch && this.touches.size < 2) { this.pinch = null; return; }
    }
    if (this.pan && this.pan.id === e.pointerId) { this.pan = null; this.canvas.style.cursor = this.spaceDown ? 'grab' : ''; return; }
    if (this.fill?.id === e.pointerId) { if (cancelled) this.cancelFill(); else this._endFill(); return; }
    if (this.shape?.down && this.shape.id === e.pointerId) {
      if (this.shape.byKey) return; // Shift を離すまで続ける
      if (cancelled) { this.cancelShape(); return; }
      this.shape.down = false;
      if (this.shape.moved) this._endShape(); // 押したまま動かして離した。動かさずに離したら、次のクリックで終える
      return;
    }
    if (this.selPointer === e.pointerId) {
      if (this.selKey?.started) return; // Shift を離すまで続ける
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
    if (x < 0 || y < 0 || x >= this.engine.width || y >= this.engine.height) return; // 紙の外には色がない
    const c = TL.makeCanvas(1, 1), ctx = c.getContext('2d');
    ctx.translate(-Math.floor(x), -Math.floor(y));
    this.engine.composite(ctx);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    this.host.pickColor('#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join(''));
  }

  // ---- 塗りつぶし ----
  // 押すと、外へ漏れない大きさを自動で選んで塗った姿を見せる。押したまま左右に動かすと、閉じているとみなすすき間の大きさが変わる。離すと決まる
  _startFill(e, x, y) {
    const layer = this.host.activeLayer();
    if (!layer || x < 0 || y < 0 || x >= this.engine.width || y >= this.engine.height) return;
    if (!layer.visible) { this.host.notify('非表示のレイヤーには塗れません。目のアイコンで表示してから塗ってください。'); return; }
    this.canvas.setPointerCapture(e.pointerId);
    const f = new TL.Fill(this.engine, layer.id, x, y, !!this.host.layerOnly?.()), tool = this.host.tool();
    this.fill = { id: e.pointerId, layer: layer.id, f, x0: e.clientX, cx: e.clientX, cy: e.clientY, gap: f.autoGap, gap0: f.autoGap, color: tool.color, opacity: tool.opacity, ev: null, stale: true };
    this._renderFill();
  }

  _dragFill(e) {
    const F = this.fill;
    F.cx = e.clientX; F.cy = e.clientY;
    const dx = e.clientX - F.x0, move = Math.sign(dx) * Math.max(0, Math.abs(dx) - 4); // 押したときの手の揺れでは変えない
    const gap = F.f.clampGap(F.gap0 + move / this.view.s);
    if (Math.abs(gap - F.gap) >= 0.5 || (gap !== F.gap && (gap === 0 || gap === F.gap0))) { F.gap = gap; F.stale = true; }
    this.redraw();
  }

  _renderFill() {
    const F = this.fill, w = this.work.getContext('2d');
    F.stale = false;
    F.ev = {
      type: 'fill', id: TL.uid(), t: Date.now(), layer: F.layer, color: F.color, opacity: F.opacity,
      ...F.f.shape(F.gap), dur: TL.Fill.DUR,
    };
    w.globalCompositeOperation = 'copy';
    w.drawImage(this.engine.layers.get(F.layer).canvas, 0, 0);
    w.globalCompositeOperation = 'source-over';
    TL.brushes.drawStroke(this.work, this.engine.scratch, F.ev);
    this.redraw();
  }

  _endFill() {
    const F = this.fill;
    if (F.stale) this._renderFill();
    this.fill = null;
    if (F.ev.front) this.host.commit(F.ev);
    this.redraw();
  }

  cancelFill() {
    if (!this.fill) return false;
    this.fill = null;
    this.redraw();
    return true;
  }

  // いま閉じているとみなすすき間の大きさを、カーソルの位置に実物大の丸で見せる
  _drawFillGuide(ctx) {
    const F = this.fill, b = this.canvas.getBoundingClientRect(), x = F.cx - b.left, y = F.cy - b.top, r = (F.gap * this.view.s) / 2;
    if (r >= 1) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#2f7fa8'; ctx.stroke();
    }
    const text = r >= 1 ? '丸より小さいすき間は閉じる' : 'すき間は閉じない';
    ctx.font = '12px system-ui, sans-serif'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width, bx = Math.max(6, Math.min(this.cw - tw - 22, x - tw / 2 - 8));
    let by = y - r - 34;
    if (by < 6) by = y + r + 14;
    ctx.fillStyle = 'rgba(34,38,42,0.85)';
    ctx.beginPath(); ctx.roundRect(bx, by, tw + 16, 22, 4); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(text, bx + 8, by + 11.5);
  }

  // ---- 図形（直線・円） ----
  // 押したまま動かして離すか、始まりと終わりの2か所をクリックして引く（長いドラッグをしなくて済むように）。
  // 引いている間は、仕上がりと同じ線をレイヤーの写しに描いて見せる
  static isShape(id) { return id === 'line' || id === 'ellipse'; }

  _startShape(e, x, y) {
    const layer = this.host.activeLayer();
    if (!layer) return;
    if (!layer.visible) { this.host.notify('非表示のレイヤーには描けません。目のアイコンで表示してから描いてください。'); return; }
    if (!e.byKey) try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* 捕まえられなくても描ける */ }
    this.shape = { kind: this.host.tool().id, layer: layer.id, id: e.pointerId, down: true, byKey: !!e.byKey, moved: false, px: e.clientX, py: e.clientY, x0: x, y0: y, x1: x, y1: y, shift: e.shiftKey, t0: Date.now(), ev: null, stale: true };
    this.redraw();
  }

  _moveShape(x, y, shift) {
    const S = this.shape;
    S.x1 = x; S.y1 = y; S.shift = shift; S.stale = true;
  }

  _renderShape() {
    const S = this.shape, w = this.work.getContext('2d'), L = this.engine.layers.get(S.layer);
    S.stale = false;
    if (!L) return;
    S.g = TL.shapes.geom(S.kind, S.x0, S.y0, S.x1, S.y1, S.shift);
    S.ev = TL.shapes.stroke(S.g, this.host.tool(), S.layer, S.t0);
    w.globalCompositeOperation = 'copy';
    w.drawImage(L.canvas, 0, 0);
    w.globalCompositeOperation = 'source-over';
    TL.brushes.drawStroke(this.work, this.engine.scratch, S.ev);
    this.redraw();
  }

  _endShape() {
    const S = this.shape;
    if (S.stale || !S.ev) this._renderShape();
    this.shape = null;
    // 同じところを2回クリックしただけのときは、何も描かない
    if (S.ev && S.g.len * this.view.s >= 3) this.host.commit({ ...S.ev, t: S.t0 });
    this.redraw();
  }

  cancelShape() {
    if (!this.shape) return false;
    this.shape = null;
    this.redraw();
    return true;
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
      t0: Date.now(), stamper: TL.brushes.Stamper.for(brush),
      started: false, box: null, taper, cum: [], committed: 0, tailBox: null, tailStale: false,
      stab: new TL.Stabilizer(1 / this.view.s, this.host.smoothing?.() ?? 0, 0.5),
    };
    this.stroke.pts = this.stroke.stab.pts;
    if (this.stroke.erase) {
      const w = this.work.getContext('2d');
      w.globalCompositeOperation = 'copy';
      w.drawImage(layer.canvas, 0, 0);
      w.globalCompositeOperation = 'source-over';
    }
    this._addPoint(x, y, this._pressure(e), e.timeStamp, true);
    this._settle();
  }

  _addPoint(rx, ry, rp, ts, first = false, last = false) {
    this.stroke.stab.add(rx, ry, rp, ts, first, last);
  }

  // 追加した点を手ぶれ補正でならし、もう形も太さも変わらない部分を live に描く。残りは _rebuildTail が毎フレーム描く
  _settle(end = false) {
    const st = this.stroke, from = st.stab.frozen;
    st.stab.settle(end);
    st.ver = (st.ver || 0) + 1;
    const pts = st.pts, np = pts.length / 4;
    st.cum.length = Math.min(st.cum.length, from);
    for (let i = st.cum.length; i < np; i++) {
      st.cum.push(i ? st.cum[i - 1] + Math.hypot(pts[i * 4] - pts[i * 4 - 4], pts[i * 4 + 1] - pts[i * 4 - 3]) : 0);
    }
    // 形が決まった点のうち、その先にも抜きの長さ以上の決まった線がある点は、もう太さも変わらないので確定させる
    const outLen = st.taper ? st.taper[1] : 0, fz = st.stab.frozen, total = fz ? st.cum[fz - 1] : 0;
    const seg = st.brush.soft ? [] : new Path2D(), c0 = st.committed;
    while (st.committed < fz && total - st.cum[st.committed] >= outLen) {
      const i = st.committed++;
      st.stamper.feed(seg, pts[i * 4], pts[i * 4 + 1], TL.brushes.baseRadius(st.brush, st, pts[i * 4 + 2], st.cum[i]));
    }
    st.started = true;
    if (st.committed > c0) {
      const ctx = this.live.getContext('2d');
      if (st.brush.soft) TL.brushes.stampDabs(ctx, seg, st.color, st.opacity);
      else { ctx.fillStyle = st.erase ? '#000' : st.color; ctx.fill(seg); }
      const m = st.size / 2 + 3, box = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = Math.max(0, c0 - 1); i < st.committed; i++) {
        box[0] = Math.min(box[0], pts[i * 4] - m); box[1] = Math.min(box[1], pts[i * 4 + 1] - m);
        box[2] = Math.max(box[2], pts[i * 4] + m); box[3] = Math.max(box[3], pts[i * 4 + 1] + m);
      }
      this._markDirty(box);
    }
    st.tailStale = true;
  }

  _markDirty(b) {
    const u = (a) => (a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b.slice());
    this.dirty = u(this.dirty);
    this.stroke.box = u(this.stroke.box);
  }

  // まだ形か太さが変わりうる末尾（手ぶれ補正の途中・抜きのかかる部分）を、いまの終点を基準に描き直す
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
    st.tailStale = false;
    const prev = st.tailBox && st.tailBox.slice();
    const { box: tb, path: tailPath } = this._rebuildTail();
    for (const bx of [prev, tb]) if (bx && isFinite(bx[0])) this._markDirty(bx);
    if (tb) {
      const t = this.tail.getContext('2d');
      if (st.brush.soft) TL.brushes.stampDabs(t, tailPath, st.color, st.opacity);
      else { t.fillStyle = st.erase ? '#000' : st.color; t.fill(tailPath); }
    }
    if (!this.dirty) return;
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
      w.drawImage(this.tail, 0, 0);
      w.restore();
    } else {
      const p = this.preview.getContext('2d');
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
    this._addPoint(x, y, st.stab.sp, e.timeStamp, false, true);
    st.stab.settle(true);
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
