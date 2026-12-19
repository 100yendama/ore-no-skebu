// ブラシ定義とストロークの描画。
// 1本のストロークは「単色のマスクを作る → 紙目テクスチャで抜く → 不透明度をかけて合成」で描く。
// マスクの段階で不透明なので、同じストローク内で重なっても濃くならない。
'use strict';
window.TL = window.TL || {};

// precise: 色を 16 ビット浮動小数で持つ canvas にする。ふんわりは薄い丸を何百回も重ねるので、
// 8 ビットだと丸めの誤差がたまって縞模様が出る。線を組み立てる途中の canvas だけに使い、レイヤーは 8 ビットのまま
TL.makeCanvas = (w, h, precise = false) => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  if (precise) { try { c.getContext('2d', { colorType: 'float16' }); } catch (_) { /* 未対応なら 8 ビットのまま */ } }
  return c;
};

TL.brushes = (() => {
  const BRUSHES = {
    pencil:   { label: '鉛筆',     size: 4,  opacity: 0.9,  minW: 0.35, maxW: 1.0, gamma: 1.2, grain: 'fine' },
    pen:      { label: 'ペン',     size: 3,  opacity: 1.0,  minW: 0.3,  maxW: 1.0, gamma: 1.0, grain: null },
    // マーカーはペンに統合した（太さと濃さを変えれば同じ線になるため）。道具欄には出さず、過去の線の再生用に残す
    marker:   { label: 'マーカー', size: 18, opacity: 0.45, minW: 1.0,  maxW: 1.0, gamma: 1.0, grain: null },
    // 木炭は鉛筆（ざらざら）に統合した。道具欄には出さず、過去の線の再生用に残す
    charcoal: { label: '木炭',     size: 16, opacity: 0.85, minW: 0.55, maxW: 1.0, gamma: 1.0, grain: 'coarse' },
    // ふんわり：中心が濃く外側ほど透明になる丸を、少しずつずらして重ねる。重ねるほど濃くなる（1本の線の中でも）
    soft:     { label: 'ふんわり', size: 40, opacity: 0.5,  minW: 1.0,  maxW: 1.0, gamma: 1.0, grain: null, soft: true },
    eraser:   { label: '消しゴム', size: 28, opacity: 1.0,  minW: 0.6,  maxW: 1.0, gamma: 1.0, grain: null, erase: true },
  };
  // 道具欄に出すのはペン（質感：なめらか＝pen / ざらざら＝pencil）と消しゴム。並びは main.js の TEXTURES で決める
  const ORDER = ['pen', 'pencil', 'soft', 'eraser'];

  // ---- 紙目テクスチャ（シード固定・タイル可能なバリューノイズ） ----
  function mulberry32(seed) {
    return () => {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // m：細かさ。2 なら同じ模様を縦横 2 倍の画素数で作る（PNG を大きく書き出すとき用）
  function makeGrain(kind, m = 1) {
    const S = 256 * m;
    const spec = kind === 'fine'
      ? { seed: 7, octaves: [[128, 0.55], [64, 0.3], [32, 0.15]], lo: 0.18, hi: 0.78, floor: 0.12, gamma: 0.8, stretch: 1 }
      : { seed: 11, octaves: [[128, 0.35], [64, 0.35], [24, 0.3]], lo: 0.22, hi: 0.7, floor: 0.06, gamma: 0.9, stretch: 2 };
    const rnd = mulberry32(spec.seed);
    const field = new Float32Array(S * S);
    for (const [P, wgt] of spec.octaves) {
      // stretch > 1 で横長のセルになり、木炭らしい擦れ方向が出る
      const px = Math.max(1, Math.round(P / spec.stretch)), py = P;
      const g = new Float32Array(px * py);
      for (let i = 0; i < g.length; i++) g[i] = rnd();
      for (let y = 0; y < S; y++) {
        const fy = (((y + 0.5) / m - 0.5) * py) / 256, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
        const y0 = (iy + py) % py, y1 = (iy + 1) % py;
        for (let x = 0; x < S; x++) {
          const fx = (((x + 0.5) / m - 0.5) * px) / 256, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
          const x0 = (ix + px) % px, x1 = (ix + 1) % px;
          const a = g[y0 * px + x0] * (1 - sx) + g[y0 * px + x1] * sx;
          const b = g[y1 * px + x0] * (1 - sx) + g[y1 * px + x1] * sx;
          field[y * S + x] += (a * (1 - sy) + b * sy) * wgt;
        }
      }
    }
    const c = TL.makeCanvas(S, S);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(S, S);
    for (let i = 0; i < field.length; i++) {
      let v = (field[i] - spec.lo) / (spec.hi - spec.lo);
      v = Math.min(1, Math.max(0, v));
      v = spec.floor + (1 - spec.floor) * Math.pow(v, spec.gamma);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 0;
      img.data[i * 4 + 3] = Math.round(v * 255);
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  const grains = {};
  function grainPattern(ctx, kind, v = null) {
    const m = v ? Math.min(4, Math.max(1, Math.ceil(Math.max(v.kx, v.ky)))) : 1, key = `${kind}${m}`;
    if (!grains[key]) grains[key] = makeGrain(kind, m);
    const p = ctx.createPattern(grains[key], 'repeat');
    if (v) p.setTransform(new DOMMatrix([v.kx / m, 0, 0, v.ky / m, -v.ox, -v.oy]));
    return p;
  }

  // ---- 大きさを変えて描く ----
  // 描画の関数に v = { kx, ky, ox, oy } を渡すと、絵の座標 (x, y) を画素 (x·kx - ox, y·ky - oy) に置いて描く。
  // 画像を引き伸ばすのではなく線の形から描くので、大きくしてもぼやけない
  const place = (ctx, v) => { if (v) ctx.setTransform(v.kx, 0, 0, v.ky, -v.ox, -v.oy); };
  const boxIn = (b, v, w, h) => clampBox(v ? [b[0] * v.kx - v.ox, b[1] * v.ky - v.oy, b[2] * v.kx - v.ox, b[3] * v.ky - v.oy] : b, w, h);

  function radius(brush, size, p) {
    const k = brush.minW + (brush.maxW - brush.minW) * Math.pow(Math.min(1, Math.max(0, p)), brush.gamma);
    return Math.max(0.4, (size / 2) * k);
  }

  // ---- 入り・抜き ----
  // taper = [入りの長さ, 抜きの長さ]（絵の上の px）。線の始点からの距離 d と、
  // 「いまの終点」までの距離で太さを絞る。抜きは描いている途中も「いま離したらこうなる」形で描く。
  const TAPER_MIN = 0.12;
  function taperK(len, d) {
    if (!(len > 0) || d >= len) return 1;
    const t = Math.max(0, d) / len;
    return TAPER_MIN + (1 - TAPER_MIN) * (1 - (1 - t) * (1 - t));
  }
  // 点ごとの半径（入りのみ）。抜きは終点が決まってから掛ける
  function baseRadius(brush, stroke, p, d) {
    const r = radius(brush, stroke.size, p);
    return stroke.taper ? Math.max(0.3, r * taperK(stroke.taper[0], d)) : r;
  }
  function tailRadius(r, stroke, dEnd) {
    return stroke.taper && stroke.taper[1] > 0 ? Math.max(0.3, r * taperK(stroke.taper[1], dEnd)) : r;
  }

  // ---- 円スタンプでマスクを作る。ライブ描画と再生で同じ結果になるよう状態を持つ ----
  // path が配列のときは、円を描く代わりに [x, y, r] を積む（ふんわり用）
  class Stamper {
    constructor(spacing = 0.25) { this.spacing = spacing; this.started = false; this.next = 0; this.bbox = [Infinity, Infinity, -Infinity, -Infinity]; }
    static for(brush) { return new Stamper(brush.soft ? SOFT_SPACING : 0.25); }
    circle(path, x, y, r) {
      if (Array.isArray(path)) path.push(x, y, r);
      else { path.moveTo(x + r, y); path.arc(x, y, r, 0, Math.PI * 2); }
      const b = this.bbox;
      if (x - r < b[0]) b[0] = x - r; if (y - r < b[1]) b[1] = y - r;
      if (x + r > b[2]) b[2] = x + r; if (y + r > b[3]) b[3] = y + r;
    }
    clone() { const c = new Stamper(); Object.assign(c, this); c.bbox = this.bbox.slice(); return c; }
    feed(path, x, y, r) {
      if (!this.started) {
        this.started = true; this.lx = x; this.ly = y; this.lr = r;
        this.circle(path, x, y, r);
        this.next = Math.max(0.35, r * this.spacing);
        return;
      }
      const dx = x - this.lx, dy = y - this.ly, d = Math.hypot(dx, dy);
      if (d === 0) { this.lr = r; return; }
      let t = this.next;
      while (t <= d) {
        const u = t / d, rr = this.lr + (r - this.lr) * u;
        this.circle(path, this.lx + dx * u, this.ly + dy * u, rr);
        t += Math.max(0.35, rr * this.spacing);
      }
      this.next = t - d;
      this.lx = x; this.ly = y; this.lr = r;
    }
  }

  // ---- ふんわり ----
  // 丸の間隔（半径に対する比）と、丸1つの濃さ。1回なぞると線の中心がおおよそ「濃さ」の値になり、重ねるとさらに濃くなる
  const SOFT_SPACING = 0.15;
  // 中心線上の点に重なる丸の濃さの合計 ≈ (1/間隔)·∫(1-u²)² du = 16/15/間隔。1回で中心が濃さの値になる丸1つの濃さを逆算する
  const softFlow = (opacity) => 1 - Math.pow(1 - Math.min(0.98, opacity), SOFT_SPACING * 15 / 16);
  const SPRITE = 256, sprites = new Map();
  function softSprite(color) {
    let c = sprites.get(color);
    if (c) return c;
    c = TL.makeCanvas(SPRITE, SPRITE);
    const ctx = c.getContext('2d'), img = ctx.createImageData(SPRITE, SPRITE), h = SPRITE / 2;
    const n = parseInt(color.slice(1), 16), R = (n >> 16) & 255, G = (n >> 8) & 255, Bc = n & 255;
    for (let y = 0; y < SPRITE; y++) for (let x = 0; x < SPRITE; x++) {
      const u2 = ((x + 0.5 - h) ** 2 + (y + 0.5 - h) ** 2) / (h * h);
      const a = u2 >= 1 ? 0 : (1 - u2) ** 2; // 中心 1 → 縁 0 へなめらかに
      const i = (y * SPRITE + x) * 4;
      img.data[i] = R; img.data[i + 1] = G; img.data[i + 2] = Bc; img.data[i + 3] = Math.round(a * 255);
    }
    ctx.putImageData(img, 0, 0);
    if (sprites.size > 32) sprites.clear();
    sprites.set(color, c);
    return c;
  }
  function stampDabs(ctx, dabs, color, opacity) {
    const sp = softSprite(color);
    ctx.save();
    ctx.globalAlpha = softFlow(opacity);
    for (let i = 0; i < dabs.length; i += 3) {
      const r = dabs[i + 2];
      ctx.drawImage(sp, dabs[i] - r, dabs[i + 1] - r, r * 2, r * 2);
    }
    ctx.restore();
  }

  function cumDist(pts, n) {
    const cum = new Float64Array(n);
    for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i * 4] - pts[i * 4 - 4], pts[i * 4 + 1] - pts[i * 4 - 3]);
    return cum;
  }

  function clampBox(b, w, h) {
    const x0 = Math.max(0, Math.floor(b[0]) - 1), y0 = Math.max(0, Math.floor(b[1]) - 1);
    const x1 = Math.min(w, Math.ceil(b[2]) + 1), y1 = Math.min(h, Math.ceil(b[3]) + 1);
    if (x1 <= x0 || y1 <= y0) return null;
    return [x0, y0, x1 - x0, y1 - y0];
  }

  // NO_CLOSE：ここで作る Path2D は塗りにしか使わないので、図形を closePath で閉じない。
  // 塗るときは閉じていない図形も自動で閉じて塗るので形は同じ。Chrome の Path2D は図形が多いと closePath が
  // 1回ごとに遅くなり（全体で図形の数の2乗）、拡大表示で長い線の形を作るのに1本で何十ミリ秒もかかっていた

  // マスク（色つき・紙目適用済み・不透明度なし）を scratch に作り、矩形を返す
  function meshPath(stroke, upto) {
    // 三角形の向きを揃えて1つのパスにすると、nonzero 塗りで隙間なく合併できる
    const t = stroke.tris;
    const n = Math.min(t.length / 6, upto ?? Infinity);
    const path = new Path2D();
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) {
      let [ax, ay, bx, by, cx, cy] = t.subarray(i * 6, i * 6 + 6);
      if ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay) < 0) { [bx, by, cx, cy] = [cx, cy, bx, by]; }
      path.moveTo(ax, ay); path.lineTo(bx, by); path.lineTo(cx, cy); // closePath は呼ばない（上の NO_CLOSE）
      b[0] = Math.min(b[0], ax, bx, cx); b[1] = Math.min(b[1], ay, by, cy);
      b[2] = Math.max(b[2], ax, bx, cx); b[3] = Math.max(b[3], ay, by, cy);
    }
    return { path, bbox: b, n };
  }

  // 線の形（紙目なし）を Path2D で返す。{ path, bbox } / 何もなければ null
  // 線全体のパスは線ごとに覚えておく（Path2D を作るのは重い。線の記録は書き換えないので使い回せる）
  const pathCache = new WeakMap();
  function strokePath(stroke, upto) {
    if (stroke.poly) upto = null; // 塗りつぶしの途中は drawFill が丸く切り抜いて見せる
    const n = stroke.tris ? stroke.tris.length / 6 : stroke.poly ? 1 : stroke.pts.length / 4;
    if (upto == null || upto >= n) {
      let c = pathCache.get(stroke);
      if (c === undefined) { c = makePath(stroke); pathCache.set(stroke, c); }
      return c;
    }
    return makePath(stroke, upto);
  }

  // 大きく描くとき用の線の形。ふだんは円を並べて描くので、拡大すると縁に細かい波が出る。
  // 隣り合う円を接線でつないで、円が通ったあとをなめらかな形にする
  // 速く引いて点の間隔が空いた所は、折れ線の角が見えないよう曲線で埋める。大きく曲がる点は、わざと描いた角なのでそのまま残す
  function densePoints(pts) {
    const n = pts.length / 4;
    if (n < 3) return pts;
    const X = (i) => pts[i * 4], Y = (i) => pts[i * 4 + 1], len = new Float64Array(n), ux = new Float64Array(n), uy = new Float64Array(n);
    for (let i = 1; i < n; i++) { // i-1 → i の長さと向き
      const dx = X(i) - X(i - 1), dy = Y(i) - Y(i - 1), l = Math.hypot(dx, dy);
      len[i] = l; if (l) { ux[i] = dx / l; uy[i] = dy / l; }
    }
    // 点 i での進む向き。なめらかに曲がっている所だけ前後の平均にし、角では null
    const tan = (i) => {
      if (i < 1 || i > n - 2 || !len[i] || !len[i + 1] || ux[i] * ux[i + 1] + uy[i] * uy[i + 1] < 0.77) return null; // 約 40° より急なら角
      const x = ux[i] * len[i + 1] + ux[i + 1] * len[i], y = uy[i] * len[i + 1] + uy[i + 1] * len[i], l = Math.hypot(x, y);
      return [x / l, y / l];
    };
    const out = [pts[0], pts[1], pts[2], pts[3]];
    for (let i = 1; i < n; i++) {
      const k = Math.min(24, Math.ceil(len[i] / 1.5)), a = k > 1 && tan(i - 1), b = k > 1 && tan(i);
      if (a || b) {
        const L = len[i], [ax, ay] = a || [ux[i], uy[i]], [bx, by] = b || [ux[i], uy[i]];
        for (let j = 1; j < k; j++) { // 3次エルミート曲線
          const t = j / k, t2 = t * t, t3 = t2 * t, h0 = 2 * t3 - 3 * t2 + 1, h1 = t3 - 2 * t2 + t, h2 = 1 - h0, h3 = t3 - t2;
          out.push(h0 * X(i - 1) + h1 * L * ax + h2 * X(i) + h3 * L * bx, h0 * Y(i - 1) + h1 * L * ay + h2 * Y(i) + h3 * L * by,
            pts[i * 4 - 2] + (pts[i * 4 + 2] - pts[i * 4 - 2]) * t, 0);
        }
      }
      out.push(X(i), Y(i), pts[i * 4 + 2], pts[i * 4 + 3]);
    }
    return out;
  }

  const smoothCache = new WeakMap();
  function smoothPath(stroke) {
    const brush = BRUSHES[stroke.brush] || BRUSHES.pen;
    if (stroke.poly || stroke.tris || brush.soft) return strokePath(stroke);
    let c = smoothCache.get(stroke);
    if (c !== undefined) return c;
    const pts = densePoints(stroke.pts), n = pts.length / 4;
    if (n < 1) return null;
    const path = new Path2D(), st = new Stamper();
    const cum = cumDist(pts, n), total = cum[n - 1];
    let lx, ly, lr;
    for (let i = 0; i < n; i++) {
      const x = pts[i * 4], y = pts[i * 4 + 1];
      const r = tailRadius(baseRadius(brush, stroke, pts[i * 4 + 2], cum[i]), stroke, total - cum[i]);
      st.circle(path, x, y, r);
      if (i) {
        const d = Math.hypot(x - lx, y - ly);
        if (d > Math.abs(lr - r)) {
          const a = Math.atan2(y - ly, x - lx), f = Math.acos((lr - r) / d);
          const ux = Math.cos(a + f), uy = Math.sin(a + f), vx = Math.cos(a - f), vy = Math.sin(a - f);
          // 円と同じ回り方にそろえる（重なった所が抜けないように）
          path.moveTo(lx + ux * lr, ly + uy * lr); path.lineTo(lx + vx * lr, ly + vy * lr);
          path.lineTo(x + vx * r, y + vy * r); path.lineTo(x + ux * r, y + uy * r); // closePath は呼ばない（NO_CLOSE）
        }
      }
      lx = x; ly = y; lr = r;
    }
    c = { path, bbox: st.bbox };
    smoothCache.set(stroke, c);
    return c;
  }

  // 塗りつぶしの形。path = 塗る範囲、back = 線の下へ少し広げた範囲
  function fillPath(ev) {
    const p = ev.poly, path = new Path2D(), back = new Path2D();
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    let k = 2;
    ev.rings.forEach((len, r) => {
      const out = r < ev.front ? path : back;
      for (let i = 0; i < len; i++, k += 2) {
        if (i) out.lineTo(p[k], p[k + 1]); else out.moveTo(p[k], p[k + 1]);
        b[0] = Math.min(b[0], p[k]); b[1] = Math.min(b[1], p[k + 1]); b[2] = Math.max(b[2], p[k]); b[3] = Math.max(b[3], p[k + 1]);
      }
      // closePath は呼ばない（NO_CLOSE）
    });
    return isFinite(b[0]) ? { path, back, bbox: b } : null;
  }

  // 塗りつぶしを描く。upto（0〜1）を渡すと、押した場所から広がっていく途中の形になる
  function drawFill(target, scratch, ev, upto = 1, v = null) {
    const sp = strokePath(ev), box = sp && boxIn(sp.bbox, v, target.width, target.height);
    if (!box) return null;
    const s = scratch.getContext('2d'), ctx = target.getContext('2d'), [x, y, w, h] = box;
    ctx.save();
    ctx.globalAlpha = ev.opacity;
    if (upto < 1) {
      const [px, py] = ev.poly, R = Math.max(...[[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([a, b]) => Math.hypot(a - px, b - py)));
      ctx.beginPath(); ctx.arc(px, py, R * upto, 0, Math.PI * 2); ctx.clip();
    }
    // 1. 線の下へ広げた部分を、いまある線の下に敷く（半透明のときは表側と二重にならないよう抜いておく）
    s.save();
    s.clearRect(x, y, w, h);
    place(s, v);
    s.fillStyle = ev.color;
    s.fill(sp.back, 'evenodd');
    if (ev.opacity < 1) { s.globalCompositeOperation = 'destination-out'; s.fill(sp.path, 'evenodd'); }
    s.restore();
    ctx.globalCompositeOperation = 'destination-over';
    ctx.drawImage(scratch, x, y, w, h, x, y, w, h);
    // 2. 塗る範囲そのもの（すでに色があれば塗り替える）
    ctx.globalCompositeOperation = 'source-over';
    place(ctx, v);
    ctx.fillStyle = ev.color;
    ctx.fill(sp.path, 'evenodd');
    ctx.restore();
    return box;
  }

  function makePath(stroke, upto) {
    if (stroke.poly) return fillPath(stroke);
    if (stroke.tris) {
      const m = meshPath(stroke, upto);
      return m.n < 1 ? null : { path: m.path, bbox: m.bbox };
    }
    const brush = BRUSHES[stroke.brush] || BRUSHES.pen;
    const pts = stroke.pts;
    const n = Math.min(pts.length / 4, upto ?? Infinity);
    if (n < 1) return null;
    const path = brush.soft ? [] : new Path2D();
    const st = Stamper.for(brush);
    const cum = cumDist(pts, n), total = cum[n - 1];
    for (let i = 0; i < n; i++) {
      const r = baseRadius(brush, stroke, pts[i * 4 + 2], cum[i]);
      st.feed(path, pts[i * 4], pts[i * 4 + 1], tailRadius(r, stroke, total - cum[i]));
    }
    return brush.soft ? { dabs: path, bbox: st.bbox } : { path, bbox: st.bbox };
  }

  function buildStroke(scratch, stroke, upto, v = null) {
    const brush = BRUSHES[stroke.brush] || BRUSHES.pen;
    const sp = v ? smoothPath(stroke) : strokePath(stroke, upto);
    if (!sp) return null;
    const { path, bbox } = sp;
    const box = boxIn(bbox, v, scratch.width, scratch.height);
    if (!box) return null;
    const ctx = scratch.getContext('2d');
    ctx.save();
    ctx.clearRect(box[0], box[1], box[2], box[3]);
    place(ctx, v);
    if (sp.dabs) { stampDabs(ctx, sp.dabs, stroke.color, stroke.opacity); ctx.restore(); return box; }
    ctx.fillStyle = brush.erase ? '#000' : stroke.color;
    ctx.fill(path);
    if (brush.grain) {
      if (v) ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = grainPattern(ctx, brush.grain, v);
      ctx.fillRect(box[0], box[1], box[2], box[3]);
    }
    ctx.restore();
    return box;
  }

  // scratch に作ったストロークを target に合成する
  function composite(target, scratch, stroke, box, alphaMul = 1) {
    const brush = BRUSHES[stroke.brush] || BRUSHES.pen;
    const ctx = target.getContext('2d');
    ctx.save();
    ctx.globalAlpha = (brush.erase || brush.soft ? 1 : stroke.opacity) * alphaMul; // ふんわりは濃さを丸ごとに掛け済み
    ctx.globalCompositeOperation = brush.erase ? 'destination-out' : 'source-over';
    ctx.drawImage(scratch, box[0], box[1], box[2], box[3], box[0], box[1], box[2], box[3]);
    ctx.restore();
  }

  function drawStroke(target, scratch, stroke, upto, v = null) {
    if (stroke.poly) return drawFill(target, scratch, stroke, upto, v);
    const box = buildStroke(scratch, stroke, upto, v);
    if (box) composite(target, scratch, stroke, box);
    return box;
  }

  function strokeBounds(stroke) {
    const brush = BRUSHES[stroke.brush] || BRUSHES.pen;
    if (stroke.tris) return meshPath(stroke).bbox;
    if (stroke.poly) return strokePath(stroke)?.bbox || null;
    const p = stroke.pts, r = stroke.size / 2 + 2;
    let b = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 4) {
      if (p[i] - r < b[0]) b[0] = p[i] - r; if (p[i + 1] - r < b[1]) b[1] = p[i + 1] - r;
      if (p[i] + r > b[2]) b[2] = p[i] + r; if (p[i + 1] + r > b[3]) b[3] = p[i + 1] + r;
    }
    return brush.erase ? null : b;
  }

  // 経過時間 ms から「どこまで描くか」（点の数 / 三角形の数）を返す
  function progress(stroke, elapsed) {
    if (stroke.poly) return Math.max(0.02, Math.min(1, elapsed / (stroke.dur || 1)));
    if (stroke.tris) {
      const n = stroke.tris.length / 6, dur = stroke.dur || 0;
      return dur <= 0 ? n : Math.max(1, Math.ceil(n * Math.min(1, elapsed / dur)));
    }
    const p = stroke.pts, n = p.length / 4;
    let k = 0;
    while (k < n && p[k * 4 + 3] <= elapsed) k++;
    return Math.max(1, k);
  }

  function duration(stroke) {
    if (stroke.tris || stroke.poly) return stroke.dur || 0;
    const p = stroke.pts;
    return p.length >= 4 ? p[p.length - 1] : 0;
  }

  return { BRUSHES, ORDER, stampDabs, radius, strokePath, baseRadius, tailRadius, taperK, Stamper, grainPattern, buildStroke, composite, drawStroke, clampBox, strokeBounds, progress, duration };
})();
