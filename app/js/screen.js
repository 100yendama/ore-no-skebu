// タイムラプスの「画面全体」：記録しておいた画面の様子から、編集画面をそれらしく描き直して動画にする。
// 本物の画面を録画するのではなく、部品の位置をいまの編集画面から測り、そのときの道具・色・表示位置で描き直す。
//
// 記録（操作ログの screen イベント。main.js と scratch.js が追記する。位置と大きさは画面 px）:
//   { k: 'view', s, x, y, w, h, l, top, W, H }  表示倍率と位置、描くところの大きさ（w, h）と位置（l, top）、窓の大きさ（W, H）
//   { k: 'ui', full?, tool?, sel?, tex?, color?, size?, opacity?, ti?, to?, stab?, active?, layers?, recent?, name?, pz?, pzOn? }
//        pz はよく使う線のタイル（'質感|色|太さ|濃さ|入り|抜き' を ; でつなぐ。先頭が「元」）、pzOn は光っているタイルの番号
//        道具欄・レイヤー・題名のうち変わった項目だけ。full は作品を開いたときの全部入り（カーソルは動かさない）
//   { k: 'scratch', op: 'open', x, y, w, h, px, py, pw, ph }  試し書きを開いた（紙の位置と大きさ、枠の位置と大きさ）
//   { k: 'scratch', op: 'close' | 'clear' | 'undo' | 'redo' }
//   { k: 'scratch', op: 'stroke', brush, color, size, opacity, taper?, pts }  試し書きの線（紙の左上からの画面 px。直線・円もこの形）
//   { k: 'scratch', op: 'fill', color, opacity, poly, rings, front, dur }  試し書きの塗りつぶし（形は fill.js、紙の左上からの画面 px）
//
// 記録より前に描いた作品でも、線の記録から道具・色・太さを読み取って道具欄に反映する（ズームと試し書きは出せない）。
'use strict';
window.TL = window.TL || {};

TL.screen = (() => {
  const UI0 = { tool: 'pen', sel: 0, tex: 'pencil', color: '#1d1f22', size: 4, opacity: 0.9, ti: 0, to: 0, stab: 50, active: null, layers: true, lo: false, recent: '', name: '', pz: '', pzOn: -1 };
  const TEX_OF = { pen: 'pen', pencil: 'pencil', soft: 'soft', marker: 'pen', charcoal: 'pencil' }; // 昔のブラシはいまの質感に読み替える
  const same = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-6);
  const lerp = (a, b, u) => a + (b - a) * u;
  const ease = (u) => u * u * (3 - 2 * u);
  // start が T 以下の最後の要素の番号（なければ -1）
  function lastIndex(arr, T) {
    let lo = 0, hi = arr.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m].start <= T) { r = m; lo = m + 1; } else hi = m - 1; }
    return r;
  }

  // ---------------------------------------------------------------- 線の見本（道具欄の「試し書き」の枠の中）
  // いまの設定で引いた線を、表示倍率 s で描いたときと同じ太さで描く。dpr：画面 1px あたりの画素数
  function paintSample(c, tool, s, bg, dpr) {
    const W = c.width, H = c.height, ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    if (tool.id === 'fill') { ctx.globalAlpha = tool.opacity; ctx.fillStyle = tool.color; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; return; }
    const brushId = tool.brush;
    if (!brushId || !W || !H) return;
    const erase = brushId === 'eraser', k = s * dpr; // 絵の上の px → 見本の画素
    const width = Math.max(1.5 * dpr, tool.size * k);
    const pad = Math.min(width / 2 + 4 * dpr, W / 4), amp = Math.max(0, H / 2 - width / 2 - 4 * dpr);
    const x0 = pad, x1 = W - pad, n = Math.max(2, Math.ceil((x1 - x0) / (0.75 * dpr)));
    const pts = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      pts[i * 4] = x0 + (x1 - x0) * t;
      pts[i * 4 + 1] = H / 2 - amp * 0.7 * Math.sin(t * Math.PI * 2);
      pts[i * 4 + 2] = 1;
      pts[i * 4 + 3] = i * 8;
    }
    const stroke = {
      brush: erase ? 'pen' : brushId, color: erase ? '#b4bcc4' : tool.color,
      size: width, opacity: erase ? 1 : tool.opacity, pts,
      taper: erase ? null : [tool.taper[0] * k, tool.taper[1] * k],
    };
    if (!c._scratch || c._scratch.width !== W || c._scratch.height !== H) c._scratch = TL.makeCanvas(W, H, true);
    TL.brushes.drawStroke(c, c._scratch, stroke);
  }

  // ---------------------------------------------------------------- 部品の位置を測る
  // いまの編集画面から、道具欄・上のバー・レイヤー一覧・下のバー・試し書きの部品の位置と大きさを測る。
  // 隠れている部品は一瞬だけ表示して測る（画面が描き変わる前に戻すので、見た目は変わらない）
  function measure() {
    const q = (s) => document.querySelector(s), R = (e) => e.getBoundingClientRect();
    const reveal = [];
    for (const sel of ['#layers-panel', '#scratch']) { const n = q(sel); if (n.hidden) { n.hidden = false; reveal.push(n); } }
    const sc = q('#scratch');
    if (reveal.includes(sc)) { sc.style.left = '0px'; sc.style.top = '0px'; }
    try {
      const css = getComputedStyle(document.documentElement), v = (n) => css.getPropertyValue(n).trim();
      const rail = R(q('.rail')), bar = R(q('.topbar')), panel = R(q('#layers-panel')), proc = R(q('.process')), pop = R(sc);
      const rel = (e, o) => { const r = R(e); return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height }; };
      const fromRight = (e, o) => { const r = R(e); return { x: r.left - o.right, y: r.top - o.top, w: r.width, h: r.height }; };
      const fromBottom = (e, o) => { const r = R(e); return { x: r.left - o.left, y: r.top - o.bottom, w: r.width, h: r.height }; };
      const row = q('#layer-list .layer-row');
      const custom = q('.custom-color'), recentHead = q('#recent-head'), recentFirst = q('#recent-colors .swatch');
      const recentShown = !q('#recent-block').hidden && recentFirst;
      const sw = [...document.querySelectorAll('#swatches .swatch')].map((b) => ({ c: b.dataset.color, ...rel(b, rail) }));
      const cr = rel(custom, rail);
      const hint = [...document.querySelectorAll('.rail .hint')].at(-1), pz = q('#presets');
      const g = {
        font: getComputedStyle(document.body).fontFamily,
        nameFont: getComputedStyle(q('.topbar .app-name')).fontFamily,
        c: {
          desk: v('--desk'), deskDeep: v('--desk-deep'), panel: v('--panel'), ink: v('--ink'), muted: v('--muted'),
          line: v('--line'), accent: v('--accent'), accentSoft: v('--accent-soft'), danger: v('--danger'),
        },
        barH: bar.height, railW: rail.width, panelW: panel.width || 248, procH: proc.height,
        bar: {
          back: rel(q('#btn-back'), bar), title: rel(q('#doc-title'), bar), name: rel(q('.topbar .app-name'), bar),
          undo: rel(q('#btn-undo'), bar), redo: rel(q('#btn-redo'), bar), // 取り消し・やり直しは題名の右（左から）
          png: fromRight(q('#btn-export-png'), bar), tl: fromRight(q('#btn-timelapse'), bar), help: fromRight(q('#btn-help'), bar),
          undoIcon: q('#btn-undo svg').innerHTML, redoIcon: q('#btn-redo svg').innerHTML,
          pngIcon: q('#btn-export-png svg').innerHTML, tlIcon: q('#btn-timelapse svg').innerHTML,
        },
        rail: {
          tools: [...document.querySelectorAll('.tool')].map((b) => ({ id: b.dataset.tool, label: b.textContent.trim(), ...rel(b, rail) })),
          layerOnly: { box: rel(q('#layer-only'), rail), label: rel(q('.layer-only span'), rail), text: q('.layer-only span').textContent },
          preview: rel(q('#btn-scratch'), rail),
          textures: [...document.querySelectorAll('.texture-btn')].map((b) => ({ id: b.dataset.texture, label: b.textContent, ...rel(b, rail) })),
          sliders: Object.fromEntries(['size', 'opacity', 'taper-in', 'taper-out', 'stabilizer'].map((id) => {
            const input = q('#' + id), head = input.closest('.slider').querySelector('.slider-head');
            return [id, { label: head.firstElementChild.textContent, name: rel(head.firstElementChild, rail), input: rel(input, rail), value: rel(head.lastElementChild, rail) }];
          })),
          blocks: [...document.querySelectorAll('.rail .rail-block:not(.presets)')].map((b) => rel(b, rail).y),
          swatches: sw,
          custom: rel(q('#current-color'), rail), customLabel: rel(custom.querySelector('span:not(.current-color)'), rail),
          // 最近使った色：見出しと1つ目の色の位置（ほかの色を選ぶ行からの距離）。いま出ていなければ CSS の値から
          recentHead: recentShown ? rel(recentHead, rail).y - (cr.y + cr.h) : 7,
          recentTop: recentShown ? rel(recentFirst, rail).y - (cr.y + cr.h) : 7 + 16 + 3,
          pitch: sw.length > 8 ? sw[8].y - sw[0].y : 28, colPitch: sw.length > 1 ? sw[1].x - sw[0].x : 25.5,
          hint: hint.textContent, hintGap: 7, hintH: R(hint).height,
          // よく使う線（色の案内の下。最近使った色の行数で上下する）：案内の下端からの区切り線、見出し・登録ボタン・1つ目のタイルは区切り線から
          presets: (() => {
            const blk = R(pz), top = blk.top, rr = (e) => { const r = R(e); return { x: r.left - rail.left, y: r.top - top, w: r.width, h: r.height }; };
            const t0 = q('#preset-list .preset'), lab = rr(q('#presets-label')), add = rr(q('#preset-add'));
            const iw = blk.width - parseFloat(getComputedStyle(pz).paddingLeft || 0) - parseFloat(getComputedStyle(pz).paddingRight || 0);
            const tile = t0 ? rr(t0) : { x: lab.x, y: add.y + add.h + 6, w: (iw - 15) / 4, h: 40 };
            return { gap: top - R(hint).bottom, label: lab, add, addText: q('#preset-add').textContent, tile, colPitch: tile.w + 5, rowPitch: tile.h + 5, labelText: q('#presets-label').textContent };
          })(),
        },
        panel: {
          row: row ? rel(row, panel) : { x: 10, y: 8, w: 230, h: 40 },
          eye: row ? rel(row.querySelector('.layer-eye'), R(row)) : { x: 2, y: 8, w: 26, h: 24 },
          thumb: row ? rel(row.querySelector('.layer-thumb'), R(row)) : { x: 35, y: 4, w: 56, h: 32 },
          lname: row ? rel(row.querySelector('.layer-name'), R(row)) : { x: 98, y: 10, w: 110, h: 20 },
          mark: row ? rel(row.querySelector('.layer-mark'), R(row)) : { x: 215, y: 12, w: 16, h: 16 },
          // 上：紙の色・レイヤーの濃さ・操作ボタン（上端から） / 中：一覧 / 下：縮小図（下端から。大きさは絵の縦横比で決まる）
          head: { title: rel(q('#layers-title'), panel), close: rel(q('#layers-close'), panel), line: (() => { const r = rel(q('.layers-head'), panel); return r.y + r.h - 1; })(), closeText: q('#layers-close').textContent },
          // 閉じたときに右端に残る帯（隠れているので CSS の幅から）
          stripW: parseFloat(getComputedStyle(q('#layers-strip')).width) || 30, stripIcon: q('#layers-strip svg').innerHTML, stripText: q('.layers-strip-label').textContent,
          paperLabel: rel(q('#paper-label'), panel),
          papers: [...document.querySelectorAll('#paper-colors .paper-btn')].map((b) => ({ c: b.dataset.color, pen: !!b.dataset.pen, ...rel(b, panel) })),
          paperSep: q('#paper-colors .paper-sep') ? rel(q('#paper-colors .paper-sep'), panel) : null,
          paperLine: (() => { const r = rel(q('.paper-row'), panel); return r.y + r.h - 1; })(),
          opLabel: rel(q('#layer-opacity-label'), panel), opInput: rel(q('#layer-opacity'), panel),
          actions: ['layer-add', 'layer-up', 'layer-down', 'layer-clear', 'layer-del'].map((id) => ({ id, label: q('#' + id).textContent, ...rel(q('#' + id), panel) })),
          listTop: (() => { const r = rel(q('.layer-actions'), panel); return r.y + r.h - 1; })(),
          previewPad: 8, previewMaxH: 176,
        },
        // 下のバー：左に線の本数と作業時間、右に表示の大きさ（右から）
        proc: {
          meta: rel(q('#process-meta'), proc),
          zout: fromRight(q('#zoom-out'), proc), zin: fromRight(q('#zoom-in'), proc), slider: fromRight(q('#zoom-slider'), proc),
          zlabel: fromRight(q('#zoom-label'), proc), zfit: fromRight(q('#zoom-fit'), proc),
          zoutIcon: q('#zoom-out svg').innerHTML, zinIcon: q('#zoom-in svg').innerHTML, zfitIcon: q('#zoom-fit svg').innerHTML,
        },
        scratch: {
          title: rel(q('.scratch-title'), pop), note: rel(q('.scratch-note'), pop),
          clear: fromRight(q('#scratch-clear'), pop), close: fromRight(q('#scratch-close'), pop),
          labels: [q('.scratch-title').textContent, q('.scratch-note').textContent, q('#scratch-clear').textContent, q('#scratch-close').textContent],
        },
        // 窓が狭いときは CSS でアプリ名を出さない
        nameHideW: 1080,
        win: { W: window.innerWidth, H: window.innerHeight, stage: R(q('#stage')) },
      };
      return g;
    } finally {
      for (const n of reveal) n.hidden = true;
    }
  }

  // ---------------------------------------------------------------- 記録を時刻ごとの状態にまとめる
  class Script {
    // timeline: build(…, { screen: true }) の結果。engine：いまの作品（紙の大きさと最初のレイヤーを知るため）
    constructor(timeline, { engine, doc, geo }) {
      this.tl = timeline; this.geo = geo;
      this.views = []; this.uis = []; this.scr = []; this.targets = [];
      const marks = new Map();
      let ui = { ...UI0, name: doc?.name || '' }, sc = { open: false, strokes: [], undo: [], redo: [] }, lastT = 0;
      this.uis.push({ start: 0, ui });
      this.scr.push({ start: 0, sc });
      const setUI = (start, d, click = true) => {
        const ch = Object.keys(d).filter((k) => k in UI0 && d[k] !== undefined && !same(d[k], ui[k]));
        if (!ch.length) return;
        const next = { ...ui };
        for (const k of ch) next[k] = d[k];
        ui = next;
        this.uis.push({ start, ui });
        if (!click) return;
        const tg = uiTarget(ch, ui);
        if (tg) this.targets.push({ start, kind: 'ui', ...tg, st: ui });
      };
      const setSC = (start, d) => { sc = { ...sc, ...d }; this.scr.push({ start, sc }); };
      for (const it of timeline.items) {
        const ev = it.ev, start = it.start;
        if (ev.type === 'init') { ui = { ...ui, active: ev.layer.id }; this.uis[0].ui = ui; continue; }
        if (ev.type === 'screen') {
          if (ev.k === 'view') this.views.push({ start, v: ev });
          else if (ev.k === 'ui') setUI(start, ev, !ev.full);
          else if (ev.k === 'scratch') {
            const op = ev.op;
            if (op === 'open') {
              setSC(start, { open: true, x: ev.x, y: ev.y, w: ev.w, h: ev.h, px: ev.px, py: ev.py, pw: ev.pw, ph: ev.ph, cur: null });
              this.targets.push({ start, kind: 'ui', ui: 'preview' });
            } else if (op === 'close') {
              this.targets.push({ start, kind: 'ui', ui: 'scratch-close', sc });
              setSC(start, { open: false, cur: null });
            } else if (op === 'clear' && sc.strokes.length) {
              this.targets.push({ start, kind: 'ui', ui: 'scratch-clear', sc });
              setSC(start, { undo: [...sc.undo, sc.strokes], redo: [], strokes: [], cur: null });
            } else if (op === 'undo' && sc.undo.length) {
              setSC(start, { redo: [...sc.redo, sc.strokes], strokes: sc.undo.at(-1), undo: sc.undo.slice(0, -1), cur: null });
            } else if (op === 'redo' && sc.redo.length) {
              setSC(start, { undo: [...sc.undo, sc.strokes], strokes: sc.redo.at(-1), redo: sc.redo.slice(0, -1), cur: null });
            } else if (op === 'stroke' || op === 'fill') {
              const s = op === 'fill' ? { color: ev.color, opacity: ev.opacity, poly: ev.poly, rings: ev.rings, front: ev.front, dur: ev.dur }
                : { brush: ev.brush, color: ev.color, size: ev.size, opacity: ev.opacity, pts: ev.pts };
              if (ev.taper) s.taper = ev.taper;
              setSC(start, { cur: s, curStart: start, curDur: it.dur, after: [...sc.strokes, s] });
              this.targets.push({ start, end: start + it.dur, kind: 'sdraw', s, sc });
              setSC(start + it.dur, { undo: [...sc.undo, sc.strokes], redo: [], strokes: sc.after, cur: null });
            }
          }
          lastT = Math.max(lastT, start + it.dur);
          continue;
        }
        // 線の記録から、そのときの道具・色・太さを読み取る（記録がある作品では、すでに同じ値になっている）
        if (TL.isMark(ev)) {
          marks.set(ev.id, ev);
          let d = null;
          if (ev.type === 'stroke') {
            d = TL.brushes.BRUSHES[ev.brush]?.erase ? { tool: 'eraser', size: ev.size }
              : { tool: ev.shape || 'pen', tex: TEX_OF[ev.brush] || 'pen', color: ev.color, size: ev.size, opacity: ev.opacity };
          } else if (ev.type === 'fill') d = { tool: 'fill', color: ev.color, opacity: ev.opacity };
          if (d) {
            d.active = ev.layer;
            setUI(Math.max(lastT, start - 300), d); // 持ち替えたところが見えるよう、描き始める少し前に
          }
          if (ev.type === 'stroke') this.targets.push({ start, end: start + it.dur, kind: 'draw', ev });
          else if (ev.type === 'fill') this.targets.push({ start, kind: 'stage', p: [ev.poly[0], ev.poly[1]] });
        } else if (ev.type === 'paste') { // 貼った線のまん中へ
          let b = [Infinity, Infinity, -Infinity, -Infinity];
          for (const it of ev.items) {
            marks.set(it.id, it);
            const s = TL.brushes.strokeBounds(it);
            if (s) b = [Math.min(b[0], s[0]), Math.min(b[1], s[1]), Math.max(b[2], s[2]), Math.max(b[3], s[3])];
          }
          if (isFinite(b[0])) this.targets.push({ start, kind: 'stage', p: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] });
        } else if (ev.type === 'undo' || ev.type === 'redo') {
          this.targets.push({ start, kind: 'ui', ui: ev.type });
        } else if (ev.type === 'transform' || ev.type === 'restyle' || ev.type === 'delete') {
          let b = [Infinity, Infinity, -Infinity, -Infinity];
          for (const id of ev.targets) {
            const m = marks.get(id), s = m && TL.brushes.strokeBounds(m);
            if (s) b = [Math.min(b[0], s[0]), Math.min(b[1], s[1]), Math.max(b[2], s[2]), Math.max(b[3], s[3])];
          }
          if (isFinite(b[0])) {
            const turned = ev.m && (ev.m[1] !== 0 || ev.m[0] < 0); // 回したときは、枠の上のつまみを動かしたように見せる
            let p = [(b[0] + b[2]) / 2, turned ? b[1] : (b[1] + b[3]) / 2];
            if (ev.m) p = [ev.m[0] * p[0] + ev.m[2] * p[1] + ev.m[4], ev.m[1] * p[0] + ev.m[3] * p[1] + ev.m[5]];
            this.targets.push({ start, kind: 'stage', p });
          }
        } else if (ev.type === 'layer-add') {
          setUI(start, { active: ev.layer }, false);
          this.targets.push({ start, kind: 'ui', ui: 'layer-add' });
        } else if (ev.type === 'layer-delete') this.targets.push({ start, kind: 'ui', ui: 'layer-del' });
        else if (ev.type === 'layer-clear') this.targets.push({ start, kind: 'ui', ui: 'layer-clear' });
        else if (ev.type === 'paper') this.targets.push({ start, kind: 'ui', ui: 'paper', c: ev.color });
        else if (ev.type === 'layer-move') this.targets.push({ start, kind: 'ui', ui: 'row', layer: ev.layer });
        else if (ev.type === 'layer-props') {
          const p = ev.props;
          if ('visible' in p) this.targets.push({ start, kind: 'ui', ui: 'eye', layer: ev.layer });
          else if ('opacity' in p) this.targets.push({ start, kind: 'ui', ui: 'layer-opacity', value: p.opacity });
          else this.targets.push({ start, kind: 'ui', ui: 'row', layer: ev.layer });
        }
        lastT = Math.max(lastT, start + it.dur);
      }
      this.targets.sort((a, b) => a.start - b.start);
      // 記録のない作品は、いまの窓の大きさで全体を表示していたことにする
      const w = geo.win.stage.width, h = geo.win.stage.height, m = TL.CanvasView.MARGIN;
      const s = Math.min((w - m * 2) / engine.width, (h - m * 2) / engine.height);
      this.view0 = { s, x: (w - engine.width * s) / 2, y: (h - engine.height * s) / 2, w, h, l: geo.win.stage.left, top: geo.win.stage.top, W: geo.win.W, H: geo.win.H };
      const lastV = this.views.at(-1)?.v || this.view0;
      this.W = lastV.W; this.H = lastV.H; // 動画の縦横比は、最後に描いていたときの窓に合わせる
    }

    uiAt(T) { return this.uis[Math.max(0, lastIndex(this.uis, T))].ui; }
    scratchAt(T) { return this.scr[Math.max(0, lastIndex(this.scr, T))].sc; }

    // 記録した表示位置の間をなめらかにつなぐ。続けて動かしていた間（記録の間隔が短い）はそのまま、飛んだときは 0.25 秒かけて移る
    viewAt(T) {
      const vs = this.views;
      if (!vs.length) return this.view0;
      const i = lastIndex(vs, T);
      if (i < 0) return vs[0].v;
      const a = vs[i], b = vs[i + 1];
      if (!b) return a.v;
      const A = a.v, B = b.v;
      if (A.w !== B.w || A.h !== B.h || A.W !== B.W || A.H !== B.H || A.l !== B.l || A.top !== B.top) return A;
      const win = Math.min(250, b.start - a.start);
      if (T < b.start - win || win <= 0) return A;
      let u = (T - (b.start - win)) / win;
      if (b.start - a.start > 250) u = ease(u);
      const s = A.s * Math.pow(B.s / A.s, u);
      const cx = lerp((A.w / 2 - A.x) / A.s, (B.w / 2 - B.x) / B.s, u), cy = lerp((A.h / 2 - A.y) / A.s, (B.h / 2 - B.y) / B.s, u);
      return { ...A, s, x: A.w / 2 - cx * s, y: A.h / 2 - cy * s };
    }
  }

  // 道具欄などで変わった項目から、カーソルを持っていく部品を選ぶ
  function uiTarget(ch, ui) {
    const has = (k) => ch.includes(k);
    if (has('pzOn') && ui.pzOn >= 0) return { ui: 'preset', i: ui.pzOn };
    if (has('tex') && TL.ui.drawsLine(ui.tool)) return { ui: 'texture', id: ui.tex };
    if (has('tool')) return { ui: 'tool', id: ui.tool };
    if (has('color')) return { ui: 'color', c: ui.color };
    const sl = { size: 'size', opacity: 'opacity', ti: 'taper-in', to: 'taper-out', stab: 'stabilizer' };
    for (const k of Object.keys(sl)) if (has(k)) return { ui: 'slider', id: sl[k] };
    if (has('active')) return { ui: 'row', layer: ui.active };
    if (has('layers')) return { ui: 'layers-btn' };
    if (has('lo')) return { ui: 'layer-only' };
    if (has('name')) return { ui: 'title' };
    return null;
  }

  // ---------------------------------------------------------------- 描く
  // アイコン（SVG の中身）を Path2D にしておく
  const iconCache = new Map();
  function iconOps(markup) {
    let ops = iconCache.get(markup);
    if (ops) return ops;
    const doc = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`, 'image/svg+xml');
    ops = [];
    for (const n of doc.documentElement.children) {
      const dash = n.getAttribute('stroke-dasharray')?.split(/[ ,]+/).map(Number) || [];
      if (n.tagName === 'path') ops.push({ p: new Path2D(n.getAttribute('d')), dash });
      else if (n.tagName === 'circle') { const p = new Path2D(); p.arc(+n.getAttribute('cx'), +n.getAttribute('cy'), +n.getAttribute('r'), 0, Math.PI * 2); ops.push({ p, dash }); }
    }
    iconCache.set(markup, ops);
    return ops;
  }
  function drawIcon(ctx, markup, x, y, size, color) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(size / 24, size / 24);
    ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const o of iconOps(markup)) { ctx.setLineDash(o.dash); ctx.stroke(o.p); }
    ctx.restore();
  }
  const WORDMARK = new Path2D('M1 5.6C20 2.3 46 1.3 68 2.4c15 .8 29 .8 43-1.4C98 4.6 83 5.2 67 4.7 45 3.9 21 4.2 1 5.6z');
  const ARROW = new Path2D('M0 0L0 16.5L4 12.7L6.9 19.3L9.6 18.2L6.8 11.7L12.2 11.7Z');

  class Painter {
    constructor(script) {
      this.S = script; this.g = script.geo;
      this.sharp = new TL.SharpLayers();
      this.sample = TL.makeCanvas(1, 1);
      this.sampleKey = null;
      this.thumb = TL.makeCanvas(1, 1);
    }

    // T の時刻の画面を out に描く。r：その時刻まで進める絵のレンダラ（timelapse.Renderer）
    // deadline：拡大した絵の描き直しを打ち切る時刻（再生中の見本で使う。書き出しでは打ち切らない）
    // 絵がまだその時刻まで進んでいなければ何も描かずに true を返す（前の画を残しておき、続きは次に呼んだとき）
    frame(out, T, r, { deadline = Infinity } = {}) {
      if (!r.seek(T, deadline)) return true;
      const S = this.S, g = this.g, c = g.c, ctx = out.getContext('2d');
      const v = S.viewAt(T), ui = S.uiAt(T), sc = S.scratchAt(T), e = r.engine;
      const Wd = out.width, Hd = out.height, W = v.W, H = v.H;
      const f = Math.min(Wd / W, Hd / H), ox = (Wd - W * f) / 2, oy = (Hd - H * f) / 2;
      const L = {
        W, H, f, ox, oy, v,
        stage: { x: v.l, y: v.top, w: v.w, h: v.h },
        rail: { x: 0, y: v.top, w: v.l, h: v.h },
        bar: { x: 0, y: 0, w: W, h: v.top },
        panel: { x: v.l + v.w, y: v.top, w: Math.max(0, W - v.l - v.w), h: v.h },
        proc: { x: 0, y: v.top + v.h, w: W, h: Math.max(0, H - v.top - v.h) },
      };
      this.L = L; this.ui = ui; this.e = e; this.T = T; this.sc = sc;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = c.deskDeep;
      ctx.fillRect(0, 0, Wd, Hd);
      const cur = this.cursorAt(T);
      this.curP = cur.p;
      const incomplete = this._stage(ctx, r, deadline, cur);
      const css = () => ctx.setTransform(f, 0, 0, f, ox, oy);
      css();
      ctx.font = `13px ${g.font}`;
      this._bar(ctx);
      this._rail(ctx, ox, oy);
      css();
      this._panel(ctx);
      this._proc(ctx, r);
      if (sc.open) this._scratch(ctx, e.bg);
      css();
      this._cursor(ctx, cur);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      return incomplete;
    }

    // ---- 部品の位置 ----
    railR(r) { return { x: this.L.rail.x + r.x, y: this.L.rail.y + r.y, w: r.w, h: r.h }; }
    barR(r, right) { return { x: (right ? this.L.W : 0) + r.x, y: r.y, w: r.w, h: r.h }; }
    panelR(r, bottom) { const p = this.L.panel; return { x: p.x + r.x, y: (bottom ? p.y + p.h : p.y) + r.y, w: r.w, h: r.h }; }
    rowR(i) { const p = this.g.panel.row; return { x: this.L.panel.x + p.x, y: this.L.panel.y + p.y + i * (p.h + 2), w: p.w, h: p.h }; }
    toScreen(px, py, v = this.L.v) { return [v.l + v.x + px * v.s, v.top + v.y + py * v.s]; }
    knobX(inp, frac) { return inp.x + 8 + Math.max(0, Math.min(1, frac)) * (inp.w - 16); }
    sliderFrac(id, ui) {
      const U = TL.ui;
      if (id === 'size') return U.sliderFromSize(ui.size) / 100;
      if (id === 'opacity') return (ui.opacity * 100 - 5) / 95;
      if (id === 'taper-in') return ui.ti / 100;
      if (id === 'taper-out') return ui.to / 100;
      return ui.stab / 100;
    }
    recentList(ui) { return ui.recent ? ui.recent.split(' ') : []; }
    recentR(i) {
      const g = this.g.rail, s0 = g.swatches[0], cr = g.custom, base = Math.max(cr.y + cr.h, g.customLabel.y + g.customLabel.h);
      const col = i % 8, row = Math.floor(i / 8);
      return this.railR({ x: s0.x + col * g.colPitch, y: base + g.recentTop + row * g.pitch, w: s0.w, h: s0.h });
    }
    layerRow(id) { const o = [...this.e.order].reverse(); return o.indexOf(id); }
    stripCenter() { const L = this.L, w = this.g.panel.stripW; return [L.W - w / 2, L.stage.y + 60]; }
    // 色の案内の下端（最近使った色の行数で変わる）
    hintBottom(ui) {
      const R = this.g.rail, cc = this.railR(R.custom), cl = this.railR(R.customLabel), rec = this.recentList(ui);
      let bottom = Math.max(cc.y + cc.h, cl.y + cl.h);
      if (rec.length) { const last = this.recentR(rec.length - 1); bottom = last.y + last.h; }
      return bottom + R.hintGap + R.hintH;
    }
    presetTop(ui) { return this.hintBottom(ui) + this.g.rail.presets.gap; }
    presetR(i, ui) {
      const P = this.g.rail.presets, top = this.presetTop(ui);
      return { x: this.L.rail.x + P.tile.x + (i % 4) * P.colPitch, y: top + P.tile.y + Math.floor(i / 4) * P.rowPitch, w: P.tile.w, h: P.tile.h };
    }

    // 道具欄などの部品の真ん中（カーソルを持っていく所）
    target(tg, T) {
      const g = this.g, c = (r) => [r.x + r.w / 2, r.y + r.h / 2];
      if (tg.kind === 'draw') {
        const n = TL.brushes.progress(tg.ev, Math.max(0, T - tg.start)) - 1, p = tg.ev.pts;
        return this.toScreen(p[n * 4], p[n * 4 + 1], this.S.viewAt(T));
      }
      if (tg.kind === 'sdraw') {
        if (tg.s.poly) return [tg.sc.x + tg.s.poly[0], tg.sc.y + tg.s.poly[1]]; // 塗りは押したところ
        const n = TL.brushes.progress(tg.s, Math.max(0, T - tg.start)) - 1, p = tg.s.pts;
        return [tg.sc.x + p[n * 4], tg.sc.y + p[n * 4 + 1]];
      }
      if (tg.kind === 'stage') return this.toScreen(tg.p[0], tg.p[1], this.S.viewAt(T));
      const panelOpen = this.L.panel.w > 0;
      switch (tg.ui) {
        case 'tool': { const t = g.rail.tools.find((x) => x.id === tg.id); return t && c(this.railR(t)); }
        case 'texture': { const t = g.rail.textures.find((x) => x.id === tg.id); return t && c(this.railR(t)); }
        case 'slider': {
          const s = g.rail.sliders[tg.id], inp = this.railR(s.input);
          return [this.knobX(inp, this.sliderFrac(tg.id, tg.st || this.S.uiAt(tg.start))), inp.y + inp.h / 2];
        }
        case 'color': {
          const sw = g.rail.swatches.find((x) => x.c === tg.c);
          if (sw) return c(this.railR(sw));
          const i = this.recentList(tg.st || this.S.uiAt(tg.start)).indexOf(tg.c);
          return i >= 0 ? c(this.recentR(i)) : c(this.railR(g.rail.custom));
        }
        case 'preview': return c(this.railR(g.rail.preview));
        case 'preset': return c(this.presetR(tg.i, tg.st || this.S.uiAt(tg.start)));
        case 'undo': case 'redo': return c(this.barR(g.bar[tg.ui]));
        case 'layer-only': return c(this.railR(g.rail.layerOnly.box));
        case 'layers-btn': return (tg.st || this.S.uiAt(tg.start)).layers ? this.stripCenter() : c(this.panelR(g.panel.head.close));
        case 'title': { const r = this.barR(g.bar.title); return [r.x + Math.min(r.w / 2, 60), r.y + r.h / 2]; }
        case 'scratch-close': case 'scratch-clear': {
          const s = tg.sc, b = g.scratch[tg.ui === 'scratch-close' ? 'close' : 'clear'];
          return [s.px + s.pw + b.x + b.w / 2, s.py + b.y + b.h / 2];
        }
      }
      if (!panelOpen || !this.ui.layers) return this.stripCenter(); // レイヤーの欄を閉じていたときは、開く帯のあたりに
      switch (tg.ui) {
        case 'row': case 'eye': {
          const i = Math.max(0, this.layerRow(tg.layer)), r = this.rowR(i);
          if (tg.ui === 'eye') { const p = g.panel.eye; return [r.x + p.x + p.w / 2, r.y + p.y + p.h / 2]; }
          const n = g.panel.lname; return [r.x + n.x + Math.min(n.w / 2, 40), r.y + r.h / 2];
        }
        case 'layer-opacity': { const inp = this.panelR(g.panel.opInput); return [this.knobX(inp, tg.value), inp.y + inp.h / 2]; }
        case 'paper': { const b = g.panel.papers.find((x) => !x.pen && x.c === tg.c) || g.panel.papers.find((x) => x.pen) || g.panel.papers[0]; return b ? c(this.panelR(b)) : c(this.panelR(g.panel.paperLabel)); }
        default: { const a = g.panel.actions.find((x) => x.id === tg.ui); return a && c(this.panelR(a)); }
      }
    }

    // T の時刻のカーソル：操作の間は部品やペン先に、操作と操作の間はなめらかに移動する
    cursorAt(T) {
      const tg = this.S.targets, i = lastIndex(tg, T);
      const center = [this.L.stage.x + this.L.stage.w / 2, this.L.stage.y + this.L.stage.h / 2];
      if (i < 0) return { p: (tg[0] && this.target(tg[0], tg[0].start)) || center, ripple: null, drawing: false };
      const a = tg[i], b = tg[i + 1], aEnd = a.end ?? a.start;
      let p = this.target(a, Math.min(T, aEnd)) || center;
      const drawing = a.end != null && T < a.end;
      const age = T - a.start;
      const ripple = a.kind === 'ui' || a.kind === 'stage' ? (age < 380 ? age / 380 : null) : null;
      const rippleAt = ripple != null ? p : null;
      if (b && T >= aEnd) {
        const md = Math.min(450, (b.start - aEnd) * 0.6); // 押した所に少し留まってから次へ
        if (md > 0 && T > b.start - md) {
          const q = this.target(b, b.start);
          if (q) { const u = ease((T - (b.start - md)) / md); p = [lerp(p[0], q[0], u), lerp(p[1], q[1], u)]; }
        }
      }
      return { p, ripple, rippleAt, drawing, at: a };
    }

    // ---- 描くところ ----
    _stage(ctx, r, deadline, cur) {
      const { f, ox, oy, v, stage } = this.L, e = r.engine, c = this.g.c;
      const X = (x) => ox + x * f, Y = (y) => oy + y * f;
      ctx.save();
      ctx.beginPath(); ctx.rect(X(stage.x), Y(stage.y), stage.w * f, stage.h * f); ctx.clip();
      ctx.fillStyle = c.desk;
      ctx.fillRect(X(stage.x), Y(stage.y), stage.w * f, stage.h * f);
      let incomplete = false;
      if (e.width) {
        const px = stage.x + v.x, py = stage.y + v.y, pw = e.width * v.s, ph = e.height * v.s;
        ctx.fillStyle = 'rgba(30,45,60,0.10)'; ctx.fillRect(X(px + 2), Y(py + 3), pw * f, ph * f);
        ctx.fillStyle = 'rgba(30,45,60,0.06)'; ctx.fillRect(X(px - 1), Y(py - 1), (pw + 2) * f, (ph + 2) * f);
        ctx.beginPath(); ctx.rect(X(px), Y(py), pw * f, ph * f); ctx.clip();
        const k = v.s * f;
        if (TL.SharpLayers.wanted(k)) {
          this.sharp.setView({ k, ox: -X(px), oy: -Y(py), w: ctx.canvas.width, h: ctx.canvas.height });
          incomplete = this.sharp.composite(ctx, e, { deadline, pending: r.partial() });
        } else {
          ctx.setTransform(k, 0, 0, k, X(px), Y(py));
          ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
          e.composite(ctx, { pending: r.pending });
        }
      }
      ctx.restore();
      // ペンの大きさの輪郭（本物と同じく、描くところの上にカーソルがあるときだけ）
      const [cx, cy] = cur.p, ui = this.ui;
      if (cx >= stage.x && cx <= stage.x + stage.w && cy >= stage.y && cy <= stage.y + stage.h && (TL.ui.drawsLine(ui.tool) || ui.tool === 'eraser') && !this.sc.open) {
        const rr = Math.max(1.5, (ui.size / 2) * v.s) * f;
        ctx.save();
        ctx.beginPath(); ctx.arc(X(cx), Y(cy), rr, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1, f); ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
        ctx.beginPath(); ctx.arc(X(cx), Y(cy), rr + Math.max(1, f), 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(35,39,43,0.55)'; ctx.stroke();
        ctx.restore();
      }
      return incomplete;
    }

    // ---- 部品を描く小さな道具 ----
    text(ctx, s, x, y, { size = 13, weight = 400, color = this.g.c.ink, align = 'left', font = this.g.font, spacing = '0px' } = {}) {
      ctx.font = `${weight} ${size}px ${font}`;
      ctx.letterSpacing = spacing;
      ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
      ctx.fillText(s, x, y + 0.5);
      ctx.letterSpacing = '0px';
    }
    rrect(ctx, r, rad, fill, stroke, lw = 1) {
      ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, rad);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke(); }
    }
    hline(ctx, x0, x1, y) { ctx.fillStyle = this.g.c.line; ctx.fillRect(x0, y, x1 - x0, 1); }
    vline(ctx, x, y0, y1) { ctx.fillStyle = this.g.c.line; ctx.fillRect(x, y0, 1, y1 - y0); }
    button(ctx, r, label, { pressed = false, primary = false, danger = false, disabled = false, size = 13 } = {}) {
      if (!r.w) return;
      const c = this.g.c;
      ctx.save();
      if (disabled) ctx.globalAlpha *= 0.35;
      if (primary) this.rrect(ctx, r, 4, c.accent);
      else if (pressed) this.rrect(ctx, r, 4, c.accentSoft);
      this.text(ctx, label, r.x + r.w / 2, r.y + r.h / 2, { size, weight: primary ? 600 : 400, align: 'center', color: primary ? '#fff' : danger ? c.danger : pressed ? '#1d5f80' : c.ink });
      ctx.restore();
    }
    // アイコン付きのボタン（アイコン 16px と文字を真ん中にそろえる）
    iconButton(ctx, r, icon, label, { primary = false, size = 13 } = {}) {
      if (!r.w) return;
      const c = this.g.c, col = primary ? '#fff' : c.ink;
      if (primary) this.rrect(ctx, r, 4, c.accent);
      ctx.font = `${primary ? 600 : 400} ${size}px ${this.g.font}`;
      const tw = ctx.measureText(label).width, x0 = r.x + (r.w - (16 + 5 + tw)) / 2, cy = r.y + r.h / 2;
      drawIcon(ctx, icon, x0, cy - 8, 16, col);
      this.text(ctx, label, x0 + 21, cy, { size, weight: primary ? 600 : 400, color: col });
    }
    slider(ctx, inp, frac, disabled) {
      const c = this.g.c, y = inp.y + inp.h / 2, kx = this.knobX(inp, frac);
      ctx.save();
      if (disabled) ctx.globalAlpha *= 0.45;
      this.rrect(ctx, { x: inp.x + 1, y: y - 2.5, w: inp.w - 2, h: 5 }, 2.5, '#e8ebee', 'rgba(34,38,42,0.18)', 0.75);
      this.rrect(ctx, { x: inp.x + 1, y: y - 2.5, w: Math.max(5, kx - inp.x), h: 5 }, 2.5, disabled ? '#9aa1a8' : c.accent);
      ctx.beginPath(); ctx.arc(kx, y, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = disabled ? '#9aa1a8' : c.accent; ctx.fill();
      ctx.restore();
    }
    swatch(ctx, r, color, pressed) {
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rad = r.w / 2, c = this.g.c;
      if (pressed) { ctx.beginPath(); ctx.arc(cx, cy, rad + 4, 0, Math.PI * 2); ctx.fillStyle = c.accent; ctx.fill(); ctx.beginPath(); ctx.arc(cx, cy, rad + 2, 0, Math.PI * 2); ctx.fillStyle = c.panel; ctx.fill(); }
      ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy, rad - 0.5, 0, Math.PI * 2); ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(34,38,42,0.18)'; ctx.stroke();
    }

    // ---- 上のバー ----
    _bar(ctx) {
      const g = this.g, c = g.c, { W, bar, v } = this.L, e = this.e, ui = this.ui;
      ctx.fillStyle = c.panel; ctx.fillRect(0, 0, W, bar.h);
      this.hline(ctx, 0, W, bar.h - 1);
      const back = this.barR(g.bar.back);
      this.text(ctx, '‹', back.x + 10, back.y + back.h / 2 - 1, { size: 16 });
      this.text(ctx, '作品一覧', back.x + 10 + 12, back.y + back.h / 2);
      const t = this.barR(g.bar.title);
      ctx.save(); ctx.beginPath(); ctx.rect(t.x, t.y, t.w, t.h); ctx.clip();
      this.text(ctx, ui.name || '', t.x + 9, t.y + t.h / 2, { size: 14, weight: 600 });
      ctx.restore();
      if (W > g.nameHideW) {
        const n = g.bar.name, x = W / 2 - n.w / 2, y = bar.h / 2 - n.h / 2 - 2;
        this.text(ctx, '俺のスケブ', x, y + n.h / 2, { size: 19, weight: 600, font: g.nameFont, spacing: '0.06em' });
        ctx.save();
        ctx.translate(x - 19 * 0.2, y + 19 * 1.05); ctx.scale((n.w + 19 * 0.3) / 112, (n.w + 19 * 0.3) / 112);
        ctx.globalAlpha = 0.8; ctx.fillStyle = c.accent; ctx.fill(WORDMARK);
        ctx.restore();
      }
      for (const [id, ok] of [['undo', e.canUndo()], ['redo', e.canRedo()]]) {
        const r = this.barR(g.bar[id]);
        ctx.save(); if (!ok) ctx.globalAlpha = 0.35;
        drawIcon(ctx, g.bar[id + 'Icon'], r.x + r.w / 2 - 10, r.y + r.h / 2 - 10, 20, c.ink);
        ctx.restore();
      }
      this.iconButton(ctx, this.barR(g.bar.png, true), g.bar.pngIcon, 'PNGで保存');
      this.iconButton(ctx, this.barR(g.bar.tl, true), g.bar.tlIcon, 'タイムラプス', { primary: true });
      const h = this.barR(g.bar.help, true); // 右端の ? ボタン
      ctx.beginPath(); ctx.arc(h.x + h.w / 2, h.y + h.h / 2, h.w / 2 - 0.5, 0, Math.PI * 2);
      ctx.fillStyle = c.panel; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = c.line; ctx.stroke();
      this.text(ctx, '?', h.x + h.w / 2, h.y + h.h / 2, { size: 13, weight: 600, color: c.muted, align: 'center' });
    }

    // ---- 道具欄 ----
    _rail(ctx, ox, oy) {
      const g = this.g, c = g.c, R = g.rail, L = this.L, ui = this.ui, U = TL.ui;
      ctx.fillStyle = c.panel; ctx.fillRect(L.rail.x, L.rail.y, L.rail.w, L.rail.h);
      this.vline(ctx, L.rail.x + L.rail.w - 1, L.rail.y, L.rail.y + L.rail.h);
      ctx.save(); ctx.beginPath(); ctx.rect(L.rail.x, L.rail.y, L.rail.w, L.rail.h); ctx.clip();
      for (const t of R.tools) {
        const r = this.railR(t), on = ui.tool === t.id, col = on ? '#1d5f80' : c.ink;
        if (on) this.rrect(ctx, r, 4, c.accentSoft);
        drawIcon(ctx, U.ICONS[{ pen: 'pen', eraser: 'eraser', fill: 'fill', line: 'line', ellipse: 'ellipse', select: 'lasso', hand: 'hand' }[t.id]], r.x + r.w / 2 - 10, r.y + 5, 20, col);
        this.text(ctx, t.label, r.x + r.w / 2, r.y + 5 + 20 + 2 + 6.5, { size: 10, align: 'center', color: col });
      }
      // いまのレイヤーだけ塗る・選ぶ（塗りつぶしと選択のときだけ押せる）
      {
        const lo = R.layerOnly, b = this.railR(lo.box), t = this.railR(lo.label), on = !!ui.lo;
        ctx.save(); if (ui.tool !== 'fill' && ui.tool !== 'select') ctx.globalAlpha = 0.5;
        this.rrect(ctx, { x: b.x + 0.5, y: b.y + 0.5, w: b.w - 1, h: b.h - 1 }, 2.5, on ? c.accent : '#fff', on ? c.accent : 'rgba(34,38,42,0.45)');
        if (on) {
          ctx.beginPath(); ctx.moveTo(b.x + b.w * 0.24, b.y + b.h * 0.52); ctx.lineTo(b.x + b.w * 0.43, b.y + b.h * 0.7); ctx.lineTo(b.x + b.w * 0.77, b.y + b.h * 0.32);
          ctx.lineWidth = 1.8; ctx.strokeStyle = '#fff'; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
        }
        this.text(ctx, lo.text, t.x, t.y + t.h / 2, { size: 12, color: c.muted });
        ctx.restore();
      }
      for (const y of R.blocks) this.hline(ctx, L.rail.x + 8, L.rail.x + L.rail.w - 8, L.rail.y + y);
      // 線の見本
      const pv = this.railR(R.preview), f = L.f;
      // 線を選んでいる間は、選んだ線の描き方が出る（sel: 1 手で引いた線、2 色と濃さだけ変えられるもの、3 混ざっていて変えられない）
      const styling = ui.tool === 'select' && !!ui.sel, line = styling && ui.sel === 1;
      const brush = U.drawsLine(ui.tool) || line ? ui.tex : ui.tool === 'eraser' ? 'eraser' : null;
      const round = !styling && ui.tool === 'ellipse'; // 円には入り・抜きを付けない
      const tool = { id: line ? 'pen' : styling && ui.sel === 2 ? 'fill' : ui.tool, brush, color: ui.color, size: ui.size, opacity: ui.tool === 'eraser' ? 1 : ui.opacity, taper: round ? [0, 0] : [U.taperPx(ui.ti), U.taperPx(ui.to)] };
      const sw = Math.max(1, Math.round(pv.w * f)), sh = Math.max(1, Math.round(pv.h * f));
      const key = JSON.stringify([tool, L.v.s, sw, sh, this.e.bg]);
      if (key !== this.sampleKey) {
        this.sampleKey = key;
        if (this.sample.width !== sw || this.sample.height !== sh) { this.sample.width = sw; this.sample.height = sh; }
        paintSample(this.sample, tool, L.v.s, this.e.bg || '#fff', f);
      }
      ctx.save();
      ctx.beginPath(); ctx.roundRect(pv.x, pv.y, pv.w, pv.h, 4); ctx.clip();
      ctx.drawImage(this.sample, pv.x, pv.y, pv.w, pv.h);
      ctx.restore();
      const open = this.sc.open;
      this.rrect(ctx, { x: pv.x + 0.5, y: pv.y + 0.5, w: pv.w - 1, h: pv.h - 1 }, 4, null, open ? c.accent : c.line, open ? 1.5 : 1);
      ctx.font = `10px ${g.font}`;
      const hw = ctx.measureText('試し書き').width + 8;
      this.rrect(ctx, { x: pv.x + pv.w - 2 - hw, y: pv.y + 2, w: hw, h: 15 }, 3, 'rgba(255,255,255,0.85)');
      this.text(ctx, '試し書き', pv.x + pv.w - 2 - hw / 2, pv.y + 2 + 7.5, { size: 10, align: 'center', color: open ? '#1d5f80' : c.muted });
      // 質感
      const texOff = styling ? !line : ui.tool === 'eraser' || (!brush && ui.tool !== 'fill');
      for (const t of R.textures) {
        const r = this.railR(t), on = (U.drawsLine(ui.tool) || line) && ui.tex === t.id;
        ctx.save(); if (texOff) ctx.globalAlpha = 0.45;
        this.rrect(ctx, { x: r.x + 0.5, y: r.y + 0.5, w: r.w - 1, h: r.h - 1 }, 4, on ? c.accentSoft : c.panel, on ? c.accent : c.line);
        this.text(ctx, t.label, r.x + r.w / 2, r.y + r.h / 2, { size: 12, align: 'center', weight: on ? 600 : 400, color: on ? '#1d5f80' : c.ink });
        ctx.restore();
      }
      // スライダー
      const isBrush = !!brush, erase = ui.tool === 'eraser';
      const vals = {
        size: [styling && ui.sel === 2 ? '—' : U.sizeLabel(ui.size), !isBrush],
        opacity: [erase ? '—' : `${Math.round(ui.opacity * 100)}%`, styling ? ui.sel === 3 : (!isBrush || erase) && ui.tool !== 'fill'],
        'taper-in': [erase || round || (styling && ui.sel === 2) ? '—' : U.taperLabel(U.taperPx(ui.ti)), !isBrush || erase || round],
        'taper-out': [erase || round || (styling && ui.sel === 2) ? '—' : U.taperLabel(U.taperPx(ui.to)), !isBrush || erase || round],
        stabilizer: [U.stabLabel(ui.stab), !isBrush || styling || ui.tool === 'line' || ui.tool === 'ellipse'],
      };
      for (const [id, s] of Object.entries(R.sliders)) {
        const [label, off] = vals[id], nm = this.railR(s.name), vl = this.railR(s.value);
        ctx.save(); if (off) ctx.globalAlpha = 0.5;
        this.text(ctx, s.label, nm.x, nm.y + nm.h / 2, { size: 11, color: c.muted });
        this.text(ctx, label, vl.x + vl.w, vl.y + vl.h / 2, { size: 11, color: c.muted, align: 'right' });
        ctx.restore();
        this.slider(ctx, this.railR(s.input), this.sliderFrac(id, ui), off);
      }
      // 色
      for (const s of R.swatches) this.swatch(ctx, this.railR(s), s.c, s.c === ui.color);
      const cc = this.railR(R.custom), cl = this.railR(R.customLabel);
      ctx.beginPath(); ctx.arc(cc.x + cc.w / 2, cc.y + cc.h / 2, cc.w / 2, 0, Math.PI * 2); ctx.fillStyle = ui.color; ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(34,38,42,0.18)'; ctx.stroke();
      this.text(ctx, 'ほかの色を選ぶ', cl.x, cl.y + cl.h / 2, { size: 12, color: c.muted });
      const rec = this.recentList(ui);
      let bottom = Math.max(cc.y + cc.h, cl.y + cl.h);
      if (rec.length) {
        this.text(ctx, '最近使った色', L.rail.x + R.swatches[0].x, bottom + R.recentHead + 8, { size: 11, color: c.muted });
        rec.forEach((col, i) => this.swatch(ctx, this.recentR(i), col, col === ui.color));
        const last = this.recentR(rec.length - 1);
        bottom = last.y + last.h;
      }
      this.text(ctx, R.hint, L.rail.x + R.swatches[0].x, bottom + R.hintGap + R.hintH / 2, { size: 11, color: c.muted });
      this._presets(ctx, ui);
      ctx.restore();
    }

    // よく使う線：見出し・登録ボタン・線の見本のタイル（「元」が先頭）
    _presets(ctx, ui) {
      const g = this.g, c = g.c, P = g.rail.presets, L = this.L, top = this.presetTop(ui), U = TL.ui;
      this.hline(ctx, L.rail.x + 8, L.rail.x + L.rail.w - 8, top);
      this.text(ctx, P.labelText, L.rail.x + P.label.x, top + P.label.y + P.label.h / 2, { size: 11, color: c.muted });
      const a = { x: L.rail.x + P.add.x, y: top + P.add.y, w: P.add.w, h: P.add.h };
      this.rrect(ctx, { x: a.x + 0.5, y: a.y + 0.5, w: a.w - 1, h: a.h - 1 }, 4, '#fff', c.line);
      this.text(ctx, P.addText, a.x + a.w / 2, a.y + a.h / 2, { size: 11, align: 'center', color: c.ink });
      const tiles = ui.pz ? ui.pz.split(';') : [], f = L.f;
      this.pzCache ||= new Map();
      tiles.forEach((t, i) => {
        const [tex, color, size, opacity, ti, to] = t.split('|'), r = this.presetR(i, ui);
        const sw = Math.max(1, Math.round(r.w * f)), sh = Math.max(1, Math.round(r.h * f)), key = `${t}|${sw}|${sh}`;
        let cv = this.pzCache.get(key);
        if (!cv) {
          cv = TL.makeCanvas(sw, sh);
          const n = parseInt(color.slice(1), 16), light = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 225;
          paintSample(cv, { id: 'pen', brush: tex, color, size: +size, opacity: +opacity, taper: [U.taperPx(+ti), U.taperPx(+to)] }, Math.min(1, 10 / +size), light ? '#dfe3e7' : '#fff', f);
          if (this.pzCache.size > 64) this.pzCache.clear();
          this.pzCache.set(key, cv);
        }
        ctx.save(); ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, 5); ctx.clip(); ctx.drawImage(cv, r.x, r.y, r.w, r.h); ctx.restore();
        const on = i === ui.pzOn;
        if (on) this.rrect(ctx, { x: r.x - 1, y: r.y - 1, w: r.w + 2, h: r.h + 2 }, 6, null, c.accent, 3);
        else this.rrect(ctx, { x: r.x + 0.5, y: r.y + 0.5, w: r.w - 1, h: r.h - 1 }, 5, null, c.line, 1);
        if (i === 0) {
          ctx.font = `9px ${g.font}`; const tw = ctx.measureText('元').width + 4;
          this.rrect(ctx, { x: r.x + 3, y: r.y + r.h - 14, w: tw, h: 12 }, 2, 'rgba(255,255,255,0.85)');
          this.text(ctx, '元', r.x + 3 + tw / 2, r.y + r.h - 8, { size: 9, align: 'center', color: c.muted });
        }
      });
    }

    // ---- レイヤー一覧 ----
    _panel(ctx) {
      const g = this.g, c = g.c, P = g.panel, L = this.L, e = this.e, ui = this.ui, p = L.panel;
      if (p.w <= 0) return;
      ctx.fillStyle = c.panel; ctx.fillRect(p.x, p.y, p.w, p.h);
      this.vline(ctx, p.x, p.y, p.y + p.h);
      if (!ui.layers) { // 閉じているときは、右端の帯だけ
        const cx = p.x + p.w / 2;
        drawIcon(ctx, P.stripIcon, cx - 8, p.y + 10, 16, '#1d5f80');
        // 縦書き：かなは立てたまま、記号と空白は横に倒して、1字ずつ下へ
        let y = p.y + 10 + 16 + 6;
        for (const ch of P.stripText) {
          const side = /[\x00-\x7f‹›]/.test(ch), adv = ch === ' ' ? 6 : side ? 9 : 12 * 1.15;
          ctx.save(); ctx.translate(cx, y + adv / 2); if (side) ctx.rotate(Math.PI / 2);
          this.text(ctx, ch, 0, 0, { size: 12, color: '#1d5f80', align: 'center' });
          ctx.restore();
          y += adv;
        }
        return;
      }
      // 見出しと「閉じる」
      this.text(ctx, 'レイヤー', p.x + P.head.title.x, p.y + P.head.title.y + P.head.title.h / 2, { size: 13, weight: 600 });
      const cl = this.panelR(P.head.close);
      this.text(ctx, P.head.closeText, cl.x + cl.w / 2, cl.y + cl.h / 2, { size: 12, color: c.muted, align: 'center' });
      this.hline(ctx, p.x, p.x + p.w, p.y + P.head.line);
      const order = [...e.order].reverse(), active = order.includes(ui.active) ? ui.active : e.order.at(-1);
      // 下の縮小図の場所（main.js の _paintPreview と同じ決め方）
      const pad = P.previewPad, k = Math.min((p.w - pad * 2) / e.width, P.previewMaxH / e.height);
      const pw = Math.max(1, Math.round(e.width * k)), ph = Math.max(1, Math.round(e.height * k));
      const pv = { x: p.x + (p.w - pw) / 2, y: p.y + p.h - pad - ph, w: pw, h: ph };
      const listTop = p.y + P.listTop, listBottom = pv.y - pad;
      ctx.save(); ctx.beginPath(); ctx.rect(p.x, listTop, p.w, listBottom - listTop); ctx.clip();
      order.forEach((id, i) => {
        const Lr = e.layers.get(id), r = this.rowR(i), sel = id === active;
        if (sel) {
          this.rrect(ctx, { x: r.x + 0.5, y: r.y + 0.5, w: r.w - 1, h: r.h - 1 }, 4, c.accentSoft, 'rgba(47,127,168,0.45)');
          this.rrect(ctx, { x: r.x - 7, y: r.y + 5, w: 3, h: r.h - 10 }, [0, 2, 2, 0], c.accent);
        }
        const eye = P.eye;
        drawIcon(ctx, TL.ui.ICONS[Lr.visible ? 'eye' : 'eyeOff'], r.x + eye.x + eye.w / 2 - 9, r.y + eye.y + eye.h / 2 - 9, 18, c.muted);
        const th = { x: r.x + P.thumb.x, y: r.y + P.thumb.y, w: P.thumb.w, h: P.thumb.h };
        ctx.save();
        if (!Lr.visible) ctx.globalAlpha = 0.4;
        ctx.fillStyle = '#fff'; ctx.fillRect(th.x, th.y, th.w, th.h);
        ctx.fillStyle = '#eceff1';
        for (let yy = 0; yy < th.h; yy += 4) for (let xx = (yy / 4) % 2 ? 4 : 0; xx < th.w; xx += 8) ctx.fillRect(th.x + xx, th.y + yy, Math.min(4, th.w - xx), Math.min(4, th.h - yy));
        if (Lr.canvas) { ctx.imageSmoothingQuality = 'high'; ctx.drawImage(Lr.canvas, th.x, th.y, th.w, th.h); }
        ctx.restore();
        if (sel) this.rrect(ctx, { x: th.x - 1, y: th.y - 1, w: th.w + 2, h: th.h + 2 }, 3, null, c.accent, 2);
        else this.rrect(ctx, { x: th.x - 0.5, y: th.y - 0.5, w: th.w + 1, h: th.h + 1 }, 2, null, c.line, 1);
        const nm = P.lname;
        ctx.save(); ctx.beginPath(); ctx.rect(r.x + nm.x, r.y, nm.w, r.h); ctx.clip();
        if (!Lr.visible) ctx.globalAlpha = 0.4;
        this.text(ctx, Lr.name, r.x + nm.x, r.y + r.h / 2, { weight: sel ? 600 : 400, color: sel ? '#1d5f80' : c.ink });
        ctx.restore();
        if (sel) drawIcon(ctx, TL.ui.ICONS.pencil, r.x + P.mark.x, r.y + P.mark.y + P.mark.h / 2 - 8, 16, c.accent);
      });
      ctx.restore();
      this.hline(ctx, p.x, p.x + p.w, listBottom);
      // 縮小図：その時点の絵の全体（描いている途中の線は、描き終わってから入る。実際の画面と同じ）
      ctx.save();
      ctx.beginPath(); ctx.rect(pv.x, pv.y, pv.w, pv.h); ctx.clip();
      ctx.translate(pv.x, pv.y); ctx.scale(pv.w / e.width, pv.h / e.height);
      ctx.imageSmoothingQuality = 'high';
      if (e.width && [...e.layers.values()].every((Lr) => Lr.canvas)) e.composite(ctx);
      else { ctx.fillStyle = e.bg || '#ffffff'; ctx.fillRect(0, 0, e.width, e.height); }
      ctx.restore();
      this.rrect(ctx, { x: pv.x - 0.5, y: pv.y - 0.5, w: pv.w + 1, h: pv.h + 1 }, 0, null, 'rgba(34,38,42,0.18)', 1);
      // 紙の色（その時点の紙の色を押した状態で）
      const pl = this.panelR(P.paperLabel), bg = (e.bg || '#ffffff').toLowerCase();
      this.text(ctx, '紙の色', pl.x, pl.y + pl.h / 2, { size: 12, color: c.muted });
      const fixed = P.papers.some((b) => !b.pen && b.c === bg), pen = (ui.color || '#1d1f22').toLowerCase();
      for (const b of P.papers) {
        const r = this.panelR(b);
        if (!b.pen) { this.swatch(ctx, r, b.c, b.c === bg); continue; }
        this.swatch(ctx, r, pen, !fixed && pen === bg); // 最後の丸は、その時点のペンの色
        const n = parseInt(pen.slice(1), 16), l = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
        drawIcon(ctx, TL.ui.ICONS.pencil, r.x + r.w / 2 - 6.5, r.y + r.h / 2 - 6.5, 13, l > 150 ? '#22262a' : '#ffffff');
      }
      if (P.paperSep) { const s = this.panelR(P.paperSep); ctx.fillStyle = c.line; ctx.fillRect(s.x, s.y, s.w, s.h); }
      this.hline(ctx, p.x, p.x + p.w, p.y + P.paperLine);
      const AL = e.layers.get(active), lab = this.panelR(P.opLabel);
      this.text(ctx, AL ? `「${AL.name}」の濃さ` : 'レイヤーの濃さ', lab.x, lab.y + lab.h / 2, { size: 12, color: c.muted });
      this.slider(ctx, this.panelR(P.opInput), AL ? AL.opacity : 1, false);
      const i = e.order.indexOf(active);
      const dis = { 'layer-del': e.order.length <= 1, 'layer-up': i >= e.order.length - 1, 'layer-down': i <= 0 };
      for (const a of P.actions) this.button(ctx, this.panelR(a), a.label, { size: 12, danger: a.id === 'layer-del', disabled: dis[a.id] });
      this.hline(ctx, p.x, p.x + p.w, listTop);
    }

    // ---- 下のバー（左に線の本数と作業時間、右に表示の大きさ） ----
    _proc(ctx, r) {
      const g = this.g, c = g.c, L = this.L, p = L.proc, P = g.proc, e = r.engine;
      if (p.h <= 0) return;
      ctx.fillStyle = c.panel; ctx.fillRect(p.x, p.y, p.w, p.h);
      this.hline(ctx, p.x, p.x + p.w, p.y);
      // 作業時間は、その場面の時刻までに数えた分（手を止めていた時間は数えない）
      this.wt ||= TL.timelapse.workTimes(this.S.tl.events);
      const work = TL.timelapse.workAt(this.wt, TL.timelapse.realAt(this.S.tl, this.T));
      const text = `${e.activeStrokeCount()}本　作業時間 ${TL.timelapse.formatMs(work)}`;
      this.text(ctx, text, p.x + P.meta.x, p.y + P.meta.y + P.meta.h / 2, { size: 12, color: c.muted });
      const R = (b) => ({ x: p.x + p.w + b.x, y: p.y + b.y, w: b.w, h: b.h });
      const zo = R(P.zout), zi = R(P.zin), sl = R(P.slider), zl = R(P.zlabel), zf = R(P.zfit);
      drawIcon(ctx, P.zoutIcon, zo.x + zo.w / 2 - 8, zo.y + zo.h / 2 - 8, 16, c.ink);
      drawIcon(ctx, P.zinIcon, zi.x + zi.w / 2 - 8, zi.y + zi.h / 2 - 8, 16, c.ink);
      // 表示の大きさ：画面にちょうど収まる大きさを 100% として、スライダーは 1/4〜16 倍を倍率ごとに等間隔
      const v = L.v, m = TL.CanvasView.MARGIN, fit = Math.min((v.w - m * 2) / e.width, (v.h - m * 2) / e.height), rel = v.s / fit;
      this.slider(ctx, sl, Math.log(rel / 0.25) / Math.log(64));
      this.text(ctx, `${Math.round(rel * 100)}%`, zl.x + zl.w / 2, zl.y + zl.h / 2, { size: 12, color: c.muted, align: 'center' });
      this.iconButton(ctx, zf, P.zfitIcon, '全体', { size: 12 });
    }

    // ---- 試し書き ----
    _scratch(ctx, bg) {
      const g = this.g, c = g.c, s = this.sc, L = this.L, f = L.f, T = this.T;
      ctx.save();
      ctx.shadowColor = 'rgba(20,30,40,0.22)'; ctx.shadowBlur = 28 * f; ctx.shadowOffsetY = 8 * f;
      this.rrect(ctx, { x: s.px, y: s.py, w: s.pw, h: s.ph }, 8, c.panel);
      ctx.restore();
      this.rrect(ctx, { x: s.px + 0.5, y: s.py + 0.5, w: s.pw - 1, h: s.ph - 1 }, 8, null, c.line);
      const G = g.scratch, [title, note, clear, close] = G.labels;
      this.text(ctx, title, s.px + G.title.x, s.py + G.title.y + G.title.h / 2, { weight: 600 });
      this.text(ctx, note, s.px + G.note.x, s.py + G.note.y + G.note.h / 2, { size: 11, color: c.muted });
      for (const [b, label] of [[G.clear, clear], [G.close, close]]) {
        this.button(ctx, { x: s.px + s.pw + b.x, y: s.py + b.y, w: b.w, h: b.h }, label, { size: 12 });
      }
      // 紙と線（紙の大きさの画像に描いてから置く。消しゴムの線が画面のほかの部分を消さないように）
      const W = Math.max(1, Math.round(s.w * f)), H = Math.max(1, Math.round(s.h * f));
      if (!this.sInk || this.sInk.width !== W || this.sInk.height !== H) {
        this.sInk = TL.makeCanvas(W, H); this.sTmp = TL.makeCanvas(W, H); this.sBuf = TL.makeCanvas(W, H, true); this.sKey = null;
      }
      const v = { kx: f, ky: f, ox: 0, oy: 0 };
      const done = s.cur && T >= s.curStart + s.curDur ? s.after : s.strokes;
      if (this.sKey !== done) {
        this.sKey = done;
        this.sInk.getContext('2d').clearRect(0, 0, W, H);
        for (const st of done) TL.brushes.drawStroke(this.sInk, this.sBuf, st, undefined, v);
      }
      let img = this.sInk;
      if (s.cur && T < s.curStart + s.curDur) {
        const n = TL.brushes.progress(s.cur, T - s.curStart);
        const t = this.sTmp.getContext('2d');
        t.globalCompositeOperation = 'copy'; t.drawImage(this.sInk, 0, 0); t.globalCompositeOperation = 'source-over';
        if (s.cur.poly) TL.brushes.drawStroke(this.sTmp, this.sBuf, s.cur, n, v); // 塗りは押したところから広がる
        else TL.brushes.drawStroke(this.sTmp, this.sBuf, { ...s.cur, pts: s.cur.pts.subarray(0, n * 4) }, undefined, v);
        img = this.sTmp;
      }
      ctx.save();
      ctx.beginPath(); ctx.roundRect(s.x, s.y, s.w, s.h, 4); ctx.clip();
      ctx.fillStyle = bg || '#fff'; ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.drawImage(img, s.x, s.y, s.w, s.h);
      ctx.restore();
      this.rrect(ctx, { x: s.x - 0.5, y: s.y - 0.5, w: s.w + 1, h: s.h + 1 }, 4, null, c.line);
      // 試し書きの上ではペンの大きさの輪郭を出す
      const p = this.curP;
      if (p && p[0] >= s.x && p[0] <= s.x + s.w && p[1] >= s.y && p[1] <= s.y + s.h && this.ui.tool !== 'fill') {
        const rr = Math.max(1.5, (this.ui.size / 2) * L.v.s);
        ctx.beginPath(); ctx.arc(p[0], p[1], rr, 0, Math.PI * 2);
        ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(35,39,43,0.55)'; ctx.stroke();
      }
    }

    // ---- カーソル ----
    _cursor(ctx, cur) {
      const [x, y] = cur.p, st = this.L.stage, sc = this.sc;
      if (cur.ripple != null) {
        const u = cur.ripple, [rx, ry] = cur.rippleAt;
        ctx.beginPath(); ctx.arc(rx, ry, 6 + 16 * u, 0, Math.PI * 2);
        ctx.lineWidth = 2.5; ctx.strokeStyle = `rgba(47,127,168,${0.55 * (1 - u)})`; ctx.stroke();
      }
      const inScratch = sc.open && x >= sc.x && x <= sc.x + sc.w && y >= sc.y && y <= sc.y + sc.h;
      const onStage = !sc.open && x >= st.x && x <= st.x + st.w && y >= st.y && y <= st.y + st.h;
      if ((onStage && (TL.ui.drawsLine(this.ui.tool) || this.ui.tool === 'eraser' || this.ui.tool === 'fill' || this.ui.tool === 'select')) || inScratch) {
        // 十字
        ctx.save();
        ctx.lineCap = 'round';
        for (const [w, col] of [[3, 'rgba(255,255,255,0.95)'], [1.2, '#1d1f22']]) {
          ctx.lineWidth = w; ctx.strokeStyle = col;
          ctx.beginPath();
          ctx.moveTo(x - 8, y); ctx.lineTo(x - 3, y); ctx.moveTo(x + 3, y); ctx.lineTo(x + 8, y);
          ctx.moveTo(x, y - 8); ctx.lineTo(x, y - 3); ctx.moveTo(x, y + 3); ctx.lineTo(x, y + 8);
          ctx.stroke();
        }
        ctx.restore();
        return;
      }
      ctx.save();
      ctx.translate(x, y);
      ctx.shadowColor = 'rgba(0,0,0,0.25)'; ctx.shadowBlur = 3 * this.L.f; ctx.shadowOffsetY = 1 * this.L.f;
      ctx.fillStyle = '#fff'; ctx.fill(ARROW);
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 1.1; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111'; ctx.stroke(ARROW);
      ctx.restore();
    }
  }

  return { measure, Script, Painter, paintSample };
})();
