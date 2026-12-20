// 操作ログを再生して絵の状態を組み立てるエンジン。エディタとタイムラプスで共用する。
//
// イベントの種類（すべて t = 発生時刻 ms を持つ）:
//   init         { width, height, bg, layer: {id, name} }
//   stroke       { id, layer, brush, color, size, opacity, pts: Float32Array[x,y,pressure,dt]... }
//   mesh         { id, layer, brush, color, opacity, tris: Float32Array[x,y]*3..., dur }  ※取り込み用
//   fill         { id, layer, color, opacity, poly: Float32Array[x,y]..., rings, front, dur }  ※塗りつぶし。形は fill.js
//   layer-add    { id, layer, name, index }
//   layer-delete { id, layer }
//   layer-move   { id, layer, to }
//   layer-clear  { id, layer }
//   layer-props  { layer, props: {name?, visible?, opacity?} }   ※undo 対象外
//   transform    { id, targets: [stroke/mesh id], m: [a,b,c,d,e,f], keepWidth }
//                 選んだ線の座標を x' = a x + c y + e, y' = b x + d y + f で動かす。
//                 keepWidth なら線の太さはそのまま、そうでなければ太さも面積比の平方根で拡大縮小する。
//                 元の線の記録は書き換えず、有効な transform を順に掛けた「見た目」（op.view）を描く。
//   restyle      { id, targets: [stroke/mesh/fill id], style: {brush?, color?, size?, opacity?, taper?} }
//                 選んだ線の描き方（質感・色・太さ・濃さ・入り抜き）のうち、style にある項目だけを変える。
//                 transform と同じく元の記録は書き換えず、見た目に掛ける。塗りつぶし・取り込んだ線は色と濃さだけを変える。
//                 太さと入り抜き（[入り, 抜き] の長さ）は、それより前の拡大縮小に関係なくこの値にする
//   delete       { id, targets: [stroke/mesh/fill id] }   選んだ線を消す。元の線の記録は残る
//   paste        { id, layer, items: [stroke/mesh/fill] }   コピーした線（またはその場の複製）を、レイヤーのいちばん上に貼る。
//                 items はそれぞれが線の記録そのもの（新しい id と layer を持つ）で、貼ったあとはふつうの線と同じに選んだり
//                 動かしたり消したりできる。1回の取り消しでまとめて消える
//   relayer      { id, to, moves: [[元の id, 新しい id], ...], views? }   選んだ線を別のレイヤーへ移す。
//                 元の線は消し、いまの見た目の写しを新しい id で移す先のいちばん下（レイヤーの消去より後）に入れる。
//                 元のレイヤーでその線に掛かっていた消しゴムも、写しを一緒に入れる（元の消しゴムは残す）。
//                 下に入れるのは、消しゴムの写しが移す先の絵を削らないようにするため。
//                 views はタイムラプスの「残ったものだけ」用で、写しの最終的な見た目
//   paper        { id, color }   紙の色を変える。変える前の色は op.prev に覚えておき、取り消すとその色に戻す
//   undo         { target }
//   redo         { target }
//   screen       { k: 'view' | 'ui' | 'scratch', ... }  画面の様子の記録（表示位置・道具・試し書き）。絵には影響しない。
//                 タイムラプスの「画面全体」で使う。中身は screen.js の冒頭を参照
'use strict';
window.TL = window.TL || {};

TL.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// 絵に跡を残す操作（線・取り込んだ線・塗りつぶし）か
TL.isMark = (ev) => ev.type === 'stroke' || ev.type === 'mesh' || ev.type === 'fill';
// 記録1つが残した跡の数（貼り付けは貼った線の数）
// 絵を最後に変えた時刻（画面の様子の記録は除く。開いただけ・表示を動かしただけ・題名を変えただけでは変わらない）
TL.lastEdit = (events) => { for (let i = events.length - 1; i >= 0; i--) if (events[i].type !== 'screen' && events[i].t > 0) return events[i].t; return 0; };
TL.marksIn = (ev) => (ev.type === 'paste' ? ev.items.length : TL.isMark(ev) ? 1 : 0);

TL.Engine = class Engine {
  static KEEP = 4;
  // keep：取り消されることがわかっている線の id の Set（true なら全部の線）。その線を描く直前のレイヤーの絵を
  //       取っておき、取り消したときに全部描き直さずにその絵へ戻す（線の多い作品だと描き直しは重い）。
  //       続けて取り消せるよう、レイヤーごとに新しいほうから KEEP 枚まで積んでおく
  constructor({ render = true, keep = null } = {}) {
    this.render = render;
    this.keep = keep;
    this.width = 0; this.height = 0; this.bg = '#ffffff';
    this.layers = new Map();
    this.order = [];
    this.ops = new Map();
    this.undoStack = [];
    this.redoStack = [];
    this.events = [];
    this.rev = 0;           // 絵に関わる操作の数（画面の様子の記録では増えない）。中身が変わったかどうかの目印
    this.scratch = null;
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }

  _newLayer(id, name) {
    const L = { id, name, visible: true, opacity: 1, items: [], canvas: null, snaps: [], spare: [] };
    if (this.render) L.canvas = TL.makeCanvas(this.width, this.height);
    this.layers.set(id, L);
    return L;
  }

  apply(ev) {
    this.events.push(ev);
    if (ev.type !== 'screen') this.rev++;
    switch (ev.type) {
      case 'init': {
        this.width = ev.width; this.height = ev.height; this.bg = ev.bg || '#ffffff';
        if (this.render) this.scratch = TL.makeCanvas(this.width, this.height, true);
        this._newLayer(ev.layer.id, ev.layer.name);
        this.order.push(ev.layer.id);
        return { layers: [ev.layer.id], structure: true };
      }
      case 'screen': return {};
      case 'layer-props': {
        const L = this.layers.get(ev.layer);
        if (L) Object.assign(L, ev.props);
        return { layers: [ev.layer], structure: true };
      }
      case 'undo': {
        const op = this.ops.get(ev.target);
        if (!op) return {};
        const i = this.undoStack.lastIndexOf(ev.target);
        if (i >= 0) this.undoStack.splice(i, 1);
        this.redoStack.push(ev.target);
        return this._revert(op);
      }
      case 'redo': {
        const op = this.ops.get(ev.target);
        if (!op) return {};
        const i = this.redoStack.lastIndexOf(ev.target);
        if (i >= 0) this.redoStack.splice(i, 1);
        this.undoStack.push(ev.target);
        return this._do(op, true);
      }
      default: {
        // undo 可能な操作
        const op = { ev, active: false };
        this.ops.set(ev.id, op);
        if (ev.type === 'layer-add') this._newLayer(ev.layer, ev.name);
        const L = this.layers.get(ev.layer);
        if (L && (TL.isMark(ev) || ev.type === 'layer-clear')) L.items.push(op);
        if (ev.type === 'paste') op.kids = (L ? ev.items : []).map((it) => { const k = { ev: it, active: false }; this.ops.set(it.id, k); L.items.push(k); return k; });
        if (ev.type === 'layer-delete' || ev.type === 'layer-move') op.from = this.order.indexOf(ev.layer);
        if (ev.type === 'transform' || ev.type === 'restyle') for (const tid of ev.targets) { const t = this.ops.get(tid); if (t) (t.xforms ||= []).push(op); }
        this.undoStack.push(ev.id);
        this.redoStack.length = 0;
        return this._do(op, false);
      }
    }
  }

  _do(op, isRedo) {
    const ev = op.ev;
    op.active = true;
    switch (ev.type) {
      case 'stroke':
      case 'mesh':
      case 'fill': {
        const L = this.layers.get(ev.layer);
        if (!L) return {};
        // 自分より後ろに有効な項目がなければ追記描画、あれば全再描画
        const idx = L.items.indexOf(op);
        const tailActive = L.items.slice(idx + 1).some((o) => o.active);
        if (this.render) {
          if (tailActive) this.rerender(L);
          else {
            this._keepBefore(L, op);
            TL.brushes.drawStroke(L.canvas, this.scratch, Engine.shown(op));
          }
        }
        return { layers: [L.id] };
      }
      case 'layer-clear': {
        const L = this.layers.get(ev.layer);
        if (L && this.render) this.rerender(L);
        return { layers: [ev.layer] };
      }
      case 'transform':
      case 'restyle': return this._retransform(ev);
      case 'delete': return this._setTargets(ev, false);
      case 'paste': return this._paste(op, true);
      case 'relayer': return this._relayer(op, true);
      case 'paper': op.prev = this.bg; this.bg = ev.color; return { paper: true };
      case 'layer-add': {
        const at = Math.max(0, Math.min(this.order.length, ev.index ?? this.order.length));
        this.order.splice(at, 0, ev.layer);
        return { layers: [ev.layer], structure: true };
      }
      case 'layer-delete': {
        const i = this.order.indexOf(ev.layer);
        if (i >= 0) { op.from = i; this.order.splice(i, 1); }
        return { structure: true };
      }
      case 'layer-move': {
        const i = this.order.indexOf(ev.layer);
        if (i >= 0) {
          op.from = i;
          this.order.splice(i, 1);
          this.order.splice(Math.max(0, Math.min(this.order.length, ev.to)), 0, ev.layer);
        }
        return { structure: true };
      }
    }
    return {};
  }

  _revert(op) {
    const ev = op.ev;
    op.active = false;
    switch (ev.type) {
      case 'stroke':
      case 'mesh':
      case 'fill':
      case 'layer-clear': {
        const L = this.layers.get(ev.layer);
        if (L && this.render) {
          if (L.snaps.at(-1)?.op === op) { // 描く直前の絵が取ってあり、そのあとレイヤーは変わっていない
            const { canvas } = L.snaps.pop();
            const ctx = L.canvas.getContext('2d');
            ctx.globalCompositeOperation = 'copy';
            ctx.drawImage(canvas, 0, 0);
            ctx.globalCompositeOperation = 'source-over';
            L.spare.push(canvas);
          } else this.rerender(L);
        }
        return { layers: [ev.layer] };
      }
      case 'transform':
      case 'restyle': return this._retransform(ev);
      case 'delete': return this._setTargets(ev, true);
      case 'paste': return this._paste(op, false);
      case 'relayer': return this._relayer(op, false);
      case 'paper': this.bg = op.prev; return { paper: true }; // 取り消しは新しいほうから順なので、前の色に戻せばよい
      case 'layer-add': {
        const i = this.order.indexOf(ev.layer);
        if (i >= 0) this.order.splice(i, 1);
        return { structure: true };
      }
      case 'layer-delete': {
        this.order.splice(Math.min(op.from, this.order.length), 0, ev.layer);
        return { structure: true, layers: [ev.layer] };
      }
      case 'layer-move': {
        const i = this.order.indexOf(ev.layer);
        if (i >= 0) { this.order.splice(i, 1); this.order.splice(op.from, 0, ev.layer); }
        return { structure: true };
      }
    }
    return {};
  }

  // まだ記録していない restyle（スライダーを動かしている間の仮の見た目）を、なかったことにする。
  // 取り消しと違って操作ログにも undo を残さない。記録するときは、あらためて同じ操作を apply する
  retract(ev) {
    const i = this.events.lastIndexOf(ev);
    if (i < 0) return {};
    this.events.splice(i, 1);
    this.rev++; // 中身が戻ったことを、選択などに知らせる（数を戻すと「変わっていない」と見なされる）
    const op = this.ops.get(ev.id);
    this.ops.delete(ev.id);
    const k = this.undoStack.lastIndexOf(ev.id);
    if (k >= 0) this.undoStack.splice(k, 1);
    if (!op) return {};
    for (const tid of ev.targets || []) { const t = this.ops.get(tid); if (t?.xforms) t.xforms = t.xforms.filter((x) => x !== op); }
    op.active = false;
    return this._retransform(ev);
  }

  // 対象の線を消す・戻す。取り消しは必ず後の操作から順に戻るので、有効・無効を切り替えるだけで矛盾しない
  _setTargets(ev, active) {
    const layers = new Set();
    for (const tid of ev.targets) {
      const t = this.ops.get(tid);
      if (!t) continue;
      t.active = active;
      layers.add(t.ev.layer);
    }
    if (this.render) for (const id of layers) { const L = this.layers.get(id); if (L) this.rerender(L); }
    return { layers: [...layers] };
  }

  // 貼った線を出す・消す（on = false で消す）。上に有効な線がなければ描き足すだけで済む
  _paste(op, on) {
    const L = this.layers.get(op.ev.layer);
    if (!L || !op.kids.length) return {};
    for (const k of op.kids) k.active = on;
    if (this.render) {
      const last = L.items.indexOf(op.kids.at(-1));
      if (!on || L.items.slice(last + 1).some((o) => o.active)) this.rerender(L);
      else { this._dropSnaps(L); for (const k of op.kids) TL.brushes.drawStroke(L.canvas, this.scratch, Engine.shown(k)); }
    }
    return { layers: [L.id] };
  }

  // 線を別のレイヤーへ移す（on = false で元に戻す）。写しは最初に1回だけ作り、取り消し・やり直しでは有効・無効を切り替える
  _relayer(op, on) {
    const ev = op.ev, D = this.layers.get(ev.to);
    if (!D) return {};
    if (!op.made) {
      op.made = [];
      ev.moves.forEach(([src, nid], i) => {
        const t = this.ops.get(src);
        if (!t || !t.active) return;
        const d = { ev: { ...(ev.views?.[i] || Engine.shown(t)), id: nid, layer: ev.to }, active: false, from: t, copy: !!TL.brushes.BRUSHES[t.ev.brush]?.erase };
        this.ops.set(nid, d);
        op.made.push(d);
      });
      let at = 0;
      for (let i = D.items.length - 1; i >= 0; i--) if (D.items[i].active && D.items[i].ev.type === 'layer-clear') { at = i + 1; break; }
      D.items.splice(at, 0, ...op.made);
    }
    const layers = new Set([ev.to]);
    for (const d of op.made) {
      d.active = on;
      if (d.copy) continue; // 消しゴムは写すだけで、元も残す
      d.from.active = !on;
      d.from.movedTo = on ? d : null;
      layers.add(d.from.ev.layer);
    }
    if (this.render) for (const id of layers) { const L = this.layers.get(id); if (L) this.rerender(L); }
    return { layers: [...layers] };
  }

  // transform・restyle の有効・無効が変わったので、対象の線の見た目を作り直して再描画する
  _retransform(ev) {
    const layers = new Set();
    for (const tid of ev.targets) {
      const t = this.ops.get(tid);
      if (!t) continue;
      t.view = Engine.viewOf(t);
      layers.add(t.ev.layer);
    }
    if (this.render) for (const id of layers) { const L = this.layers.get(id); if (L) this.rerender(L); }
    return { layers: [...layers] };
  }

  // 有効な transform・restyle を記録順に掛けた線（なければ元の線そのもの）
  static viewOf(op) {
    const xs = (op.xforms || []).filter((x) => x.active);
    if (!xs.length) return null;
    return Engine.transformed(op.ev, xs.map((x) => x.ev));
  }

  static transformed(ev, xevs) {
    const v = { ...ev };
    const src = ev.tris || ev.poly || ev.pts, stride = ev.pts ? 4 : 2;
    const out = new Float32Array(src);
    let size = ev.size, taper = ev.taper || null;
    for (const x of xevs) {
      if (x.style) {
        Engine.restyled(v, x.style);
        if (ev.pts && x.style.size != null) size = x.style.size;
        if (ev.pts && x.style.taper) taper = x.style.taper;
        continue;
      }
      const [a, b, c, d, e, f] = x.m;
      for (let i = 0; i < out.length; i += stride) {
        const px = out[i], py = out[i + 1];
        out[i] = a * px + c * py + e;
        out[i + 1] = b * px + d * py + f;
      }
      const k = Math.sqrt(Math.abs(a * d - b * c));
      if (taper) taper = taper.map((l) => l * k); // 入り・抜きは線に沿った長さなので座標と一緒に伸び縮みする
      if (!x.keepWidth && size != null) size *= k;
    }
    if (ev.tris) v.tris = out; else if (ev.poly) v.poly = out; else v.pts = out;
    if (size != null) v.size = size;
    if (taper && (taper[0] > 0 || taper[1] > 0)) v.taper = taper; else delete v.taper;
    return v;
  }

  // 描き方を変える（太さと入り抜きは transformed で扱う）。質感は手で引いた線だけ、色と濃さはどれも
  static restyled(v, style) {
    if (style.color) v.color = style.color;
    if (style.opacity != null) v.opacity = style.opacity;
    if (v.pts && style.brush) v.brush = style.brush;
    return v;
  }

  // 描くときに使う線（transform 済みの見た目があればそちら）
  static shown(op) { return op.view || op.ev; }

  // 線を描き足す直前に、取り消しに備えてレイヤーの絵を取っておく。
  // 取っておかない線を描いたら、それより前の絵には戻れないので捨てる（取り消しは新しい順にしか起きない）
  _keepBefore(L, op) {
    if (!(this.keep === true || this.keep?.has(op.ev.id))) { this._dropSnaps(L); return; }
    let canvas = L.spare.pop();
    if (!canvas || canvas.width !== this.width || canvas.height !== this.height) canvas = TL.makeCanvas(this.width, this.height);
    const ctx = canvas.getContext('2d');
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(L.canvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    L.snaps.push({ op, canvas });
    if (L.snaps.length > Engine.KEEP) L.spare.push(L.snaps.shift().canvas);
  }

  _dropSnaps(L) {
    for (const s of L.snaps) L.spare.push(s.canvas);
    L.snaps.length = 0;
    L.spare.length = Math.min(L.spare.length, Engine.KEEP);
  }

  // 取り消される線（undo の対象）の id。keep に渡す
  static undoTargets(events) {
    const ids = new Set();
    for (const ev of events) if (ev.type === 'undo') ids.add(ev.target);
    return ids;
  }

  rerender(L) {
    this._dropSnaps(L);
    const ctx = L.canvas.getContext('2d');
    ctx.clearRect(0, 0, this.width, this.height);
    for (const o of Engine.liveItems(L)) TL.brushes.drawStroke(L.canvas, this.scratch, Engine.shown(o));
  }

  // レイヤーにいま見えている線（取り消し・削除・レイヤーの消去で消えたものを除く）。下から順
  static liveItems(L) {
    let start = 0;
    for (let i = L.items.length - 1; i >= 0; i--) if (L.items[i].active && L.items[i].ev.type === 'layer-clear') { start = i + 1; break; }
    return L.items.slice(start).filter((o) => o.active && o.ev.type !== 'layer-clear');
  }

  // いまの絵を w × h の画像にする。元より大きいときは、線の記録からその大きさで描き直すのでぼやけない。
  // 大きな画像でもメモリーを使いすぎないよう、小さな四角に分けて描く。onProgress(0〜1)
  async renderAt(w, h, { background = true, onProgress } = {}) {
    const out = TL.makeCanvas(w, h), ctx = out.getContext('2d');
    if (w <= this.width && h <= this.height) {
      ctx.imageSmoothingQuality = 'high';
      if (w === this.width && h === this.height) this.composite(ctx, { background });
      else { // いったん元の大きさで重ねてから縮める
        const c = TL.makeCanvas(this.width, this.height);
        this.composite(c.getContext('2d'), { background });
        ctx.drawImage(c, 0, 0, w, h);
      }
      return out;
    }
    // 途中で描き足されても混ざらないよう、始めた時点の線を控える
    const layers = this.order.map((id) => this.layers.get(id)).filter((L) => L.visible && L.opacity > 0)
      .map((L) => ({ opacity: L.opacity, strokes: Engine.liveItems(L).map(Engine.shown) }));
    if (background) { ctx.fillStyle = this.bg; ctx.fillRect(0, 0, w, h); }
    const T = 1024, kx = w / this.width, ky = h / this.height;
    const tile = TL.makeCanvas(T, T), scratch = TL.makeCanvas(T, T, true), tc = tile.getContext('2d');
    const total = Math.ceil(w / T) * Math.ceil(h / T);
    let done = 0, rest = performance.now();
    for (let oy = 0; oy < h; oy += T) for (let ox = 0; ox < w; ox += T) {
      for (const L of layers) {
        tc.clearRect(0, 0, T, T);
        for (const s of L.strokes) {
          TL.brushes.drawStroke(tile, scratch, s, undefined, { kx, ky, ox, oy });
          if (performance.now() - rest > 60) { // 画面が固まらないよう、ときどき手を止める
            onProgress?.(done / total);
            await new Promise((r) => setTimeout(r));
            rest = performance.now();
          }
        }
        ctx.globalAlpha = L.opacity;
        ctx.drawImage(tile, ox, oy);
      }
      done++;
    }
    onProgress?.(1);
    return out;
  }

  // 全レイヤーを ctx に合成する（ctx の変換は呼び出し側で設定）。
  // pending: 描画途中のストローク { layerId, canvas, opacity } / 消しゴムなら { layerId, work }
  // overrides: レイヤー id → 代わりに表示するキャンバス（範囲選択のドラッグ中の見た目）
  composite(ctx, { pending = null, background = true, overrides = null } = {}) {
    if (background) {
      ctx.fillStyle = this.bg;
      ctx.fillRect(0, 0, this.width, this.height);
    }
    for (const id of this.order) {
      const L = this.layers.get(id);
      if (!L.visible) continue;
      ctx.globalAlpha = L.opacity;
      if (pending && pending.layerId === id) {
        if (pending.work) ctx.drawImage(pending.work, 0, 0);
        else {
          ctx.drawImage(L.canvas, 0, 0);
          ctx.globalAlpha = L.opacity * pending.opacity;
          ctx.drawImage(pending.canvas, 0, 0);
        }
      } else {
        ctx.drawImage(overrides?.get(id) || L.canvas, 0, 0);
      }
    }
    ctx.globalAlpha = 1;
  }

  activeStrokeCount() {
    let n = 0;
    for (const o of this.ops.values()) if (o.active && TL.isMark(o.ev)) n++;
    return n;
  }

  // 描きながら1つずつ進めると、取り消しや移動のたびにレイヤーを全部描き直すことになり、線の多い作品では
  // 開くのに何秒もかかる。先に記録だけ最後まで進め、残った線をレイヤーごとに一度だけ描く
  static replay(events, opts = {}) {
    const e = new Engine({ ...opts, render: false });
    for (const ev of events) e.apply(ev);
    if (opts.render !== false) {
      e.startRender();
      for (const L of e.layers.values()) e.rerender(L);
    }
    return e;
  }

  // 記録だけ進めたエンジンに描く先を用意する（中身は呼んだ側が rerender などで描く）
  startRender() {
    this.render = true;
    if (!this.width) return;
    if (!this.scratch) this.scratch = TL.makeCanvas(this.width, this.height, true);
    for (const L of this.layers.values()) if (!L.canvas) L.canvas = TL.makeCanvas(this.width, this.height);
  }
};
