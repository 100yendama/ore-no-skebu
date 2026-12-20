// タイムラプス：操作ログ → 時間軸 → 任意時刻のフレーム → MP4
'use strict';
window.TL = window.TL || {};

TL.timelapse = (() => {
  const SESSION_GAP = 10 * 60 * 1000; // これ以上手が止まったら別セッション扱い

  // 別のレイヤーへ移した線は、移した先の写し（さらに移したならその先）が残っていれば残ったとみなす
  const lives = (op) => { while (op && !op.active && op.movedTo) op = op.movedTo; return !!op?.active; };

  // 最終的に残った操作の id 集合（undo されたままの操作を除く）
  function finalState(events) {
    const e = TL.Engine.replay(events, { render: false });
    const ids = new Set();
    for (const [id, op] of e.ops) if (lives(op)) ids.add(id);
    return { ids, engine: e };
  }

  // mode: 'all'   = 描いて消した過程も含めて全部
  //       'final' = 最終的に残ったものだけ（undo された操作と undo/redo 自体を除く）。
  //                 移動・拡大縮小した線は、最初から最終的な位置・大きさで描く（描き方を変えた線も、最初から変えたあとの描き方で）
  // gapCap: 手が止まっていた時間をこの ms までに詰める
  // screen: 画面の様子の記録（ズーム・道具・試し書き）も時間軸に入れる（「画面全体」用）
  function build(events, { mode = 'all', gapCap = 600, screen = false } = {}) {
    const { ids: alive, engine: fin } = finalState(events);
    let src = screen ? events : events.filter((ev) => ev.type !== 'screen');
    if (mode === 'final') {
      src = src.filter((ev) => {
        if (ev.type === 'undo' || ev.type === 'redo' || ev.type === 'transform' || ev.type === 'restyle' || ev.type === 'delete') return false;
        if (ev.id && !alive.has(ev.id)) return false;
        return true;
      }).map((ev) => {
        // 移した線は、元のレイヤーに描いてから移す。写しは最終的な見た目にしておく（移したあとの移動は省くため）
        if (ev.type === 'relayer') {
          const moves = ev.moves.filter(([, nid]) => lives(fin.ops.get(nid)));
          return { ...ev, moves, views: moves.map(([, nid]) => TL.Engine.shown(fin.ops.get(nid))) };
        }
        // 貼った線も、残ったものだけを最終的な見た目で貼る
        if (ev.type === 'paste') return { ...ev, items: ev.items.filter((it) => lives(fin.ops.get(it.id))).map((it) => fin.ops.get(it.id).view || it) };
        return fin.ops.get(ev.id)?.view || ev;
      });
    }
    // 移動・拡大縮小後の位置も、描かれた範囲に含める
    const moved = [];
    for (const op of fin.ops.values()) if (op.view) moved.push(op.view);
    const items = [];
    const sessions = [];
    let tau = 0, prevEnd = null;
    for (const ev of src) {
      const gap = prevEnd == null ? 0 : ev.t - prevEnd;
      if (prevEnd == null || gap > SESSION_GAP) sessions.push({ start: tau + (prevEnd == null ? 0 : Math.min(gap, gapCap)), real: ev.t });
      tau += Math.max(0, Math.min(gap, gapCap));
      const dur = TL.isMark(ev) || (ev.type === 'screen' && (ev.pts || ev.poly)) ? TL.brushes.duration(ev) : 0; // 試し書きの線も引いた速さで見せる
      items.push({ ev, start: tau, dur, alive: !ev.id || alive.has(ev.id) });
      tau += dur;
      prevEnd = (ev.t || 0) + dur;
    }
    return { items, total: tau, sessions, events: src, moved, from: events.length };
  }

  // 時間軸の位置 T を、実際に描いていた時刻（ms）に直す。線を引いている間はその線の中の時刻、
  // 手が止まっていた間（詰めてある）は前後の操作の時刻の間を割合で埋める。範囲や内容を切り替えても同じ場面を見せるのに使う
  // ---- 作業時間 ----
  // 記録の時刻から、手を止めていた時間を除いて数える。操作と操作のあいだが 1 分未満なら作業していたとみなし、
  // 1 分以上空いたところは休憩として数えない。拡大や表示の移動（画面の記録）も作業に入れる。
  // 作品を開いた直後の記録（full）の前は、閉じていたあいだなので数えない
  const IDLE = 60 * 1000;
  // 記録ごとの、その記録の始まりまでの作業時間。workAt で好きな時刻の作業時間を引く
  function workTimes(events) {
    const t = [], w = [], d = [];
    let sum = 0, prevEnd = null;
    for (const ev of events) {
      if (!(ev.t > 0)) continue;
      const dur = TL.isMark(ev) || (ev.type === 'screen' && (ev.pts || ev.poly)) ? TL.brushes.duration(ev) : 0;
      if (prevEnd != null && !ev.full) { const gap = ev.t - prevEnd; if (gap > 0 && gap < IDLE) sum += gap; }
      t.push(ev.t); w.push(sum); d.push(dur);
      sum += dur;
      prevEnd = Math.max(prevEnd ?? 0, ev.t + dur);
    }
    return { t, w, d, total: sum };
  }
  // real（記録の時刻）までの作業時間
  function workAt(wt, real) {
    let lo = 0, hi = wt.t.length - 1, i = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (wt.t[m] <= real) { i = m; lo = m + 1; } else hi = m - 1; }
    if (i < 0) return 0;
    return wt.w[i] + Math.max(0, Math.min(real - wt.t[i], wt.d[i]));
  }
  const workTime = (events) => workTimes(events).total;

  function realAt(tl, T) {
    const its = tl.items;
    if (!its.length) return 0;
    let lo = 0, hi = its.length - 1, i = 0; // start が T 以下の最後の項目（画面全体の書き出しでは毎コマ呼ぶので二分探索）
    while (lo <= hi) { const m = (lo + hi) >> 1; if (its[m].start <= T) { i = m; lo = m + 1; } else hi = m - 1; }
    const a = its[i], at = a.ev.t || 0;
    if (T < a.start) return at;
    if (T <= a.start + a.dur) return at + (T - a.start);
    const b = its[i + 1];
    if (!b) return at + a.dur;
    const ta = a.start + a.dur, ra = at + a.dur, rb = Math.max(ra, b.ev.t || ra);
    return b.start > ta ? ra + ((T - ta) / (b.start - ta)) * (rb - ra) : ra;
  }

  // realAt の逆：実際の時刻 real の場面が来る、時間軸の位置
  function timeAt(tl, real) {
    const its = tl.items;
    if (!its.length) return 0;
    let i = -1;
    while (i + 1 < its.length && (its[i + 1].ev.t || 0) <= real) i++;
    if (i < 0) return 0;
    const a = its[i], at = a.ev.t || 0;
    if (real <= at + a.dur) return a.start + (real - at);
    const b = its[i + 1];
    if (!b) return Math.min(tl.total, a.start + a.dur);
    const ta = a.start + a.dur, ra = at + a.dur, rb = b.ev.t || ra;
    return rb > ra ? ta + ((real - ra) / (rb - ra)) * (b.start - ta) : ta;
  }

  // 描かれた範囲（消したものも含めて全ストロークの外接矩形）
  function contentRect(timeline, width, height, padRatio = 0.05) {
    let b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ev of [...timeline.items.flatMap((it) => (it.ev.type === 'paste' ? it.ev.items : [it.ev])), ...(timeline.moved || [])]) {
      if (!TL.isMark(ev)) continue;
      const s = TL.brushes.strokeBounds(ev);
      if (!s) continue;
      b = [Math.min(b[0], s[0]), Math.min(b[1], s[1]), Math.max(b[2], s[2]), Math.max(b[3], s[3])];
    }
    if (!isFinite(b[0])) return { x: 0, y: 0, w: width, h: height };
    const pad = Math.max(b[2] - b[0], b[3] - b[1]) * padRatio;
    const x0 = Math.max(0, b[0] - pad), y0 = Math.max(0, b[1] - pad);
    const x1 = Math.min(width, b[2] + pad), y1 = Math.min(height, b[3] + pad);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  // 任意の時刻の絵を作るレンダラ。前に進むときは差分だけ適用、戻るときは最初から再生し直す。
  // done：時間軸を作ったときの作品のエンジン。最後の場面は、全部描き直す代わりにその絵を写して作る
  //       （線の多い作品だと、描き直しには何秒もかかる）
  class Renderer {
    constructor(timeline, { done = null } = {}) {
      this.tl = timeline;
      this.done = done;
      this.keep = TL.Engine.undoTargets(timeline.items.map((it) => it.ev));
      this.reset();
    }
    reset() {
      this.engine = new TL.Engine({ keep: this.keep });
      this.idx = 0;
      this.paint = null;
      this.pending = null;
      this.cur = null;
      this.lastBox = null;
    }
    // deadline：この時刻（performance.now()）を過ぎたら途中でやめて false を返す。続きは次に呼んだときに描く
    seek(T, deadline = Infinity) {
      const items = this.tl.items;
      if (this.idx > 0) {
        const last = items[this.idx - 1];
        if (last.start + last.dur > T && this.idx > 1) this.reset();
      }
      if (T >= this.tl.total && this.idx < items.length - 1 && this._adopt()) return true;
      // 先が長いとき（前に戻して最初からやり直すときなど）は、記録だけ先に進めて、
      // 絵はあとでレイヤーごとに一度だけ描く。取り消しや移動のたびに全部描き直さずに済む
      let j = this.idx;
      while (j < items.length && items[j].start + items[j].dur <= T) j++;
      if (j - this.idx > 30) {
        const e = this.engine;
        e.render = false;
        for (; this.idx < j; this.idx++) e.apply(items[this.idx].ev);
        e.startRender();
        this.paint = { layers: [...e.layers.values()], li: 0, list: null, i: 0 };
      }
      if (this.paint && !this._paint(deadline)) { this.pending = null; this.cur = null; return false; }
      while (this.idx < items.length && items[this.idx].start + items[this.idx].dur <= T) {
        this.engine.apply(items[this.idx].ev);
        this.idx++;
        if (performance.now() > deadline) { this.pending = null; this.cur = null; return false; }
      }
      this.pending = null;
      this.cur = null;
      const cur = items[this.idx];
      if (this.idx === 0 && cur && cur.ev.type === 'init') { this.engine.apply(cur.ev); this.idx++; }
      const it = items[this.idx];
      if (it && TL.isMark(it.ev) && it.start <= T && this.engine.width) {
        this._preparePending(it.ev, TL.brushes.progress(it.ev, T - it.start));
      }
      return true;
    }
    // 記録だけ進めたあとの絵を、レイヤーごとに描く。deadline を過ぎたら途中でやめて false（続きは次に）
    _paint(deadline) {
      const p = this.paint, e = this.engine;
      while (p.li < p.layers.length) {
        const L = p.layers[p.li];
        if (!p.list) {
          e._dropSnaps(L);
          L.canvas.getContext('2d').clearRect(0, 0, e.width, e.height);
          p.list = TL.Engine.liveItems(L).map(TL.Engine.shown);
          p.i = 0;
        }
        while (p.i < p.list.length) {
          TL.brushes.drawStroke(L.canvas, e.scratch, p.list[p.i++]);
          if (performance.now() > deadline) return false;
        }
        p.list = null;
        p.li++;
      }
      this.paint = null;
      return true;
    }
    // 最後の場面を、作品のいまの絵を写して作る。時間軸を作ったあとに描き足されていたら使えない
    _adopt() {
      const src = this.done;
      if (!src || src.events.length !== this.tl.from || !src.width) return false;
      const e = TL.Engine.replay(this.tl.items.map((it) => it.ev), { render: false });
      if (e.width !== src.width || e.height !== src.height) return false;
      e.render = true;
      e.scratch = TL.makeCanvas(e.width, e.height, true);
      for (const L of e.layers.values()) {
        L.canvas = TL.makeCanvas(e.width, e.height);
        const S = src.layers.get(L.id);
        if (S?.canvas) L.canvas.getContext('2d').drawImage(S.canvas, 0, 0);
      }
      this.reset();
      this.engine = e;
      this.idx = this.tl.items.length;
      return true;
    }
    // 描いている途中の線を、記録と同じ形の線として返す（拡大して描き直すとき用）
    partial() {
      const c = this.cur;
      if (!c) return null;
      if (!c.obj) {
        const { ev, upto } = c;
        if (ev.poly) c.obj = { layerId: ev.layer, stroke: ev, upto, key: `${ev.id}:${upto}` };
        else {
          const part = { ...ev };
          if (ev.pts) part.pts = ev.pts.subarray(0, upto * 4); else part.tris = ev.tris.subarray(0, upto * 6);
          c.obj = { layerId: ev.layer, stroke: part, key: `${ev.id}:${upto}` };
        }
        Object.assign(c.obj, this.pending); // 描き直しが間に合わないときに代わりに見せる画像
      }
      return c.obj;
    }
    _preparePending(ev, upto) {
      const e = this.engine;
      this.cur = { ev, upto };
      if (!this.pcanvas) { this.pcanvas = TL.makeCanvas(e.width, e.height); this.work = TL.makeCanvas(e.width, e.height); }
      if (ev.poly) { // 塗りつぶしは線の下にも敷くので、レイヤーの写しに描いて見せる
        const L = e.layers.get(ev.layer), w = this.work.getContext('2d');
        if (!L) return;
        w.globalCompositeOperation = 'copy';
        w.drawImage(L.canvas, 0, 0);
        w.globalCompositeOperation = 'source-over';
        TL.brushes.drawStroke(this.work, e.scratch, ev, upto);
        this.pending = { layerId: L.id, work: this.work };
        return;
      }
      const pctx = this.pcanvas.getContext('2d');
      if (this.lastBox) pctx.clearRect(...this.lastBox);
      const box = TL.brushes.buildStroke(this.pcanvas, ev, upto);
      this.lastBox = box;
      if (!box) return;
      const L = e.layers.get(ev.layer);
      if (!L) return;
      if (TL.brushes.BRUSHES[ev.brush]?.erase) {
        const w = this.work.getContext('2d');
        w.globalCompositeOperation = 'copy';
        w.drawImage(L.canvas, 0, 0);
        w.globalCompositeOperation = 'destination-out';
        w.drawImage(this.pcanvas, box[0], box[1], box[2], box[3], box[0], box[1], box[2], box[3]);
        w.globalCompositeOperation = 'source-over';
        this.pending = { layerId: L.id, work: this.work };
      } else {
        this.pending = { layerId: L.id, canvas: this.pcanvas, opacity: ev.opacity };
      }
    }
    // rect（キャンバス座標）を out の大きさに合わせて描く
    draw(out, rect) {
      const ctx = out.getContext('2d');
      const s = out.width / rect.w;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = this.engine.bg || '#fff';
      ctx.fillRect(0, 0, out.width, out.height);
      if (!this.engine.width) return;
      ctx.setTransform(s, 0, 0, s, -rect.x * s, -rect.y * s);
      ctx.imageSmoothingQuality = 'high';
      this.engine.composite(ctx, { pending: this.pending });
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }

  // 再生時刻 f(0..1) → 時間軸上の時刻
  function frameTimes(timeline, seconds, fps, hold) {
    const n = Math.max(2, Math.round(seconds * fps));
    const times = [];
    for (let i = 0; i < n; i++) times.push((i / (n - 1)) * timeline.total);
    for (let i = 0; i < Math.round(hold * fps); i++) times.push(timeline.total);
    return times;
  }

  const AVC_CODECS = ['avc1.640033', 'avc1.640028', 'avc1.4d0033', 'avc1.42003e', 'avc1.42001f'];

  async function pickEncoderConfig(width, height, fps) {
    if (typeof VideoEncoder === 'undefined') return null;
    for (const codec of AVC_CODECS) {
      const config = { codec, width, height, framerate: fps, bitrate: Math.round(width * height * fps * 0.12), avc: { format: 'avc' } };
      try {
        const r = await VideoEncoder.isConfigSupported(config);
        if (r.supported) return config;
      } catch (_) { /* 次を試す */ }
    }
    return null;
  }

  // MP4 書き出し。onProgress(0..1)、signal で中断
  // frame(out, T) を渡すと、各コマをそれで描く（「画面全体」用）。なければ rect の範囲の絵を描く
  async function exportVideo(timeline, { rect, width, height, frame, seconds = 30, fps = 30, hold = 2.5, onProgress, signal }) {
    const w = Math.round(width / 2) * 2;
    const h = height ? Math.round(height / 2) * 2 : Math.round((w * rect.h) / rect.w / 2) * 2;
    const out = TL.makeCanvas(w, h);
    if (!frame) {
      const r = new Renderer(timeline);
      frame = (c, T) => { r.seek(T); r.draw(c, rect); };
    }
    const times = frameTimes(timeline, seconds, fps, hold);
    const config = await pickEncoderConfig(w, h, fps);
    if (!config) return exportWebm({ frame, out, times, fps, onProgress, signal });

    const muxer = new Mp4Muxer.Muxer({
      target: new Mp4Muxer.ArrayBufferTarget(),
      video: { codec: 'avc', width: w, height: h, frameRate: fps },
      fastStart: 'in-memory',
    });
    let failure = null;
    const enc = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => { failure = e; },
    });
    enc.configure(config);
    for (let i = 0; i < times.length; i++) {
      if (signal?.aborted) { enc.close(); throw new DOMException('中断しました', 'AbortError'); }
      if (failure) throw failure;
      frame(out, times[i]);
      const vf = new VideoFrame(out, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      enc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
      vf.close();
      if (enc.encodeQueueSize > 8) await new Promise((res) => enc.addEventListener('dequeue', res, { once: true }));
      if (i % 5 === 0) { onProgress?.(i / times.length); await new Promise((res) => setTimeout(res, 0)); }
    }
    await enc.flush();
    if (failure) throw failure;
    muxer.finalize();
    onProgress?.(1);
    return { blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }), ext: 'mp4', width: w, height: h };
  }

  // WebCodecs が使えない環境向け：実時間で録画する
  async function exportWebm({ frame, out, times, fps, onProgress, signal }) {
    const stream = out.captureStream(0);
    const track = stream.getVideoTracks()[0];
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm', videoBitsPerSecond: 8e6 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((res) => (rec.onstop = res));
    rec.start();
    for (let i = 0; i < times.length; i++) {
      if (signal?.aborted) { rec.stop(); throw new DOMException('中断しました', 'AbortError'); }
      frame(out, times[i]);
      track.requestFrame();
      onProgress?.(i / times.length);
      await new Promise((res) => setTimeout(res, 1000 / fps));
    }
    rec.stop();
    await done;
    return { blob: new Blob(chunks, { type: 'video/webm' }), ext: 'webm', width: out.width, height: out.height };
  }

  // ---- 制作過程のリボン ----
  // canvas に時間軸を描く。stroke はその色の目盛り、undo で消えた操作は薄く、消しゴムは灰色の短い目盛り。
  // into: { ctx, x, y, w, h, k } を渡すと、その ctx の中の四角に描く（「画面全体」の下のバー用）。upto: この時刻までの分だけ描く
  function drawRibbon(canvas, timeline, { playhead = null, compact = false, into = null, upto = null } = {}) {
    let ctx, cw, ch;
    if (into) {
      ({ ctx, w: cw, h: ch } = into);
      ctx.save();
      ctx.setTransform(into.k, 0, 0, into.k, into.x * into.k + (into.ox || 0), into.y * into.k + (into.oy || 0));
      ctx.beginPath(); ctx.rect(0, 0, cw, ch); ctx.clip();
    } else {
      const dpr = window.devicePixelRatio || 1;
      cw = canvas.clientWidth; ch = canvas.clientHeight;
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
      }
      ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
    }
    const total = Math.max(1, upto ?? timeline.total);
    const top = compact ? 3 : 14, bottom = ch - (compact ? 3 : 6);
    const X = (t) => (t / total) * cw;

    // セッションの区切り
    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    timeline.sessions.forEach((s, i) => {
      const x = X(s.start);
      if (i > 0) {
        ctx.fillStyle = 'rgba(35,39,43,0.35)';
        ctx.fillRect(Math.round(x) - 1, 0, 1, ch);
      }
      if (!compact) {
        const d = new Date(s.real);
        ctx.fillStyle = 'rgba(35,39,43,0.6)';
        ctx.fillText(`${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, x + 4, 1);
      }
    });

    for (const it of timeline.items) {
      const ev = it.ev;
      if (upto != null && it.start > upto) break;
      if (TL.isMark(ev)) {
        const x = X(it.start), w = Math.max(1, X(it.start + it.dur) - x);
        const erase = TL.brushes.BRUSHES[ev.brush]?.erase;
        if (erase) {
          ctx.fillStyle = it.alive ? 'rgba(107,115,123,0.75)' : 'rgba(107,115,123,0.25)';
          ctx.fillRect(x, bottom - (bottom - top) * 0.35, w, (bottom - top) * 0.35);
        } else {
          ctx.globalAlpha = it.alive ? 1 : 0.22;
          ctx.fillStyle = ev.color;
          ctx.fillRect(x, top, w, bottom - top);
          ctx.globalAlpha = 1;
        }
      } else if (ev.type === 'undo' && !compact) {
        const x = X(it.start);
        ctx.fillStyle = '#23272b';
        ctx.beginPath(); ctx.moveTo(x - 3, top - 5); ctx.lineTo(x + 3, top - 5); ctx.lineTo(x, top - 1); ctx.fill();
      }
    }

    if (playhead != null) {
      const x = Math.round(X(playhead));
      ctx.fillStyle = '#2f7fa8';
      ctx.fillRect(x - 1, 0, 2, ch);
    }
    if (into) ctx.restore();
  }

  function formatMs(ms) {
    const s = Math.round(ms / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  }

  return { build, contentRect, realAt, timeAt, workTimes, workAt, workTime, Renderer, frameTimes, exportVideo, drawRibbon, formatMs, finalState };
})();
