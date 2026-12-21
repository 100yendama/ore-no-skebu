// 塗りつぶし：押した場所から、線で囲まれた範囲を探す。線にすき間があっても、指定の大きさまでは閉じているとみなす。
//
// 考え方：半径 r の丸を、線に触れないように転がして届く範囲を塗る。丸より狭いすき間は通り抜けられない。
//   D[p]  = p からいちばん近い線までの距離
//   B[p]  = 始点から p まで行く道のうち、いちばん狭いところが最も広い道での、その狭さ（通れる丸の最大半径）
//   B は始点につき一度だけ求めればよく、すき間の大きさを変えても {B > r} を取り直すだけで済む（ドラッグで変えられる）
//   丸が入れない角や細い部分は、その先に丸の入る広い場所がなければ「行き止まり」とみなして塗る
// 距離はすべて 3-4 チャンファー距離（1px = 3）の整数
'use strict';
window.TL = window.TL || {};

TL.Fill = class Fill {
  static TOL = 32;     // 始点の色との差がこれ以上なら線とみなす（0–255）
  static DUR = 450;    // タイムラプスで塗り広がる時間（ms）
  static MAX = 1.8e6;  // 範囲を探すときの画素数の上限。大きい紙では縮めた絵で探し、輪郭を元の大きさに戻す（線の下に潜り込ませるので縁は荒れない）

  // engine の今の絵の (x, y) から塗る準備をする。layerId は塗る先のレイヤー。
  // only なら、塗る先のレイヤーの線だけで囲まれた範囲を探す（ほかのレイヤーの線は見ない）
  constructor(engine, layerId, x, y, only = false) {
    const k = this.k = Math.min(1, Math.sqrt(Fill.MAX / (engine.width * engine.height))); // 計算用の px / 絵の px
    const w = this.w = Math.ceil(engine.width * k), h = this.h = Math.ceil(engine.height * k), n = w * h;
    this.sx = Math.max(0, Math.min(w - 1, Math.floor(x * k))); this.sy = Math.max(0, Math.min(h - 1, Math.floor(y * k)));
    const seed = this.seed = this.sy * w + this.sx;
    if (only) {
      // 紙の色に重ねず透明のまま比べる（紙と同じ色の線も、レイヤーの濃さを下げた線も見分けられるように）
      this.diff = Fill._diffAlpha(Fill._pixels(engine, [layerId], k, w, h, false), seed, n);
      this.below = null; // ほかのレイヤーの線は気にしない
    } else {
      this.diff = Fill._diff(Fill._pixels(engine, engine.order, k, w, h), seed, n);
      // 塗る先より下のレイヤーにある線は、塗りで隠してしまわないよう区別する
      const below = engine.order.slice(0, engine.order.indexOf(layerId)).filter((id) => engine.layers.get(id).visible);
      this.below = below.length ? Fill._diff(Fill._pixels(engine, below, k, w, h), seed, n) : null;
    }

    const D = this.D = new Uint16Array(n);
    for (let i = 0; i < n; i++) D[i] = this.diff[i] >= Fill.TOL ? 0 : 60000;
    Fill._chamfer(D, w, 0, 0, w - 1, h - 1);
    this._flood(this._peak());
    this.auto = this._autoRadius();
    this.reg = new Uint8Array(n);
    this.d2 = new Uint16Array(n);
    this.seen = new Uint8Array(n);
    this.dE = new Uint16Array(n);
  }

  // paper が false なら紙の色を敷かず、レイヤーの濃さも掛けない（そのレイヤーの線だけを透明の上に）
  static _pixels(engine, ids, k, w, h, paper = true) {
    const c = TL.makeCanvas(w, h), ctx = c.getContext('2d');
    if (paper) { ctx.fillStyle = engine.bg; ctx.fillRect(0, 0, w, h); }
    ctx.scale(k, k);
    ctx.imageSmoothingQuality = 'high';
    for (const id of ids) {
      const L = engine.layers.get(id);
      if (!L.visible) continue;
      ctx.globalAlpha = paper ? L.opacity : 1;
      ctx.drawImage(L.canvas, 0, 0);
    }
    return ctx.getImageData(0, 0, c.width, c.height).data;
  }

  static _diff(px, seed, n) {
    const out = new Uint8Array(n), r = px[seed * 4], g = px[seed * 4 + 1], b = px[seed * 4 + 2];
    for (let i = 0, j = 0; i < n; i++, j += 4) out[i] = Math.max(Math.abs(px[j] - r), Math.abs(px[j + 1] - g), Math.abs(px[j + 2] - b));
    return out;
  }

  // 透明を含む絵の差：濃さの差と、濃さを掛けた色の差の大きいほう（透明なところの色は見ない）
  static _diffAlpha(px, seed, n) {
    const out = new Uint8Array(n), j0 = seed * 4, a0 = px[j0 + 3], r = px[j0] * a0, g = px[j0 + 1] * a0, b = px[j0 + 2] * a0;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const a = px[j + 3];
      out[i] = Math.max(Math.abs(a - a0), (Math.max(Math.abs(px[j] * a - r), Math.abs(px[j + 1] * a - g), Math.abs(px[j + 2] * a - b)) / 255) | 0);
    }
    return out;
  }

  // d が 0 の画素からの距離を、矩形 (x0,y0)-(x1,y1) の中で求める
  static _chamfer(d, w, x0, y0, x1, y1) {
    for (let y = y0; y <= y1; y++) for (let x = x0, i = y * w + x0; x <= x1; x++, i++) {
      let v = d[i];
      if (!v) continue;
      if (x > x0 && d[i - 1] + 3 < v) v = d[i - 1] + 3;
      if (y > y0) {
        if (d[i - w] + 3 < v) v = d[i - w] + 3;
        if (x > x0 && d[i - w - 1] + 4 < v) v = d[i - w - 1] + 4;
        if (x < x1 && d[i - w + 1] + 4 < v) v = d[i - w + 1] + 4;
      }
      d[i] = v;
    }
    for (let y = y1; y >= y0; y--) for (let x = x1, i = y * w + x1; x >= x0; x--, i--) {
      let v = d[i];
      if (!v) continue;
      if (x < x1 && d[i + 1] + 3 < v) v = d[i + 1] + 3;
      if (y < y1) {
        if (d[i + w] + 3 < v) v = d[i + w] + 3;
        if (x < x1 && d[i + w + 1] + 4 < v) v = d[i + w + 1] + 4;
        if (x > x0 && d[i + w - 1] + 4 < v) v = d[i + w - 1] + 4;
      }
      d[i] = v;
    }
  }

  // 押した場所が線のすぐそばでも丸を置けるよう、近くのいちばん広いところまで登る
  _peak() {
    const { w, h, D } = this;
    let x = this.sx, y = this.sy, best = D[this.seed];
    for (;;) {
      let bx = x, by = y;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        // 2px 先へ行くときは、間の画素が線でないことを確かめる（細い線を飛び越えない）
        if (!D[(y + Math.sign(dy) * (Math.abs(dy) >> 1)) * w + x + Math.sign(dx) * (Math.abs(dx) >> 1)] || !D[(y + Math.sign(dy)) * w + x + Math.sign(dx)]) continue;
        if (D[ny * w + nx] > best) { best = D[ny * w + nx]; bx = nx; by = ny; }
      }
      if (bx === x && by === y) return y * w + x;
      x = bx; y = by;
    }
  }

  // 広いところから順に広げて B を求める（B の大きい順に取り出すので、各画素は最初に届いたときの値で決まる）
  _flood(start) {
    const { w, h, D } = this, n = w * h;
    const B = this.B = new Uint16Array(n), next = new Int32Array(n), head = new Int32Array(60001).fill(-1);
    let top = this.max = D[start];
    B[start] = top; next[start] = -1; head[top] = start;
    const put = (j, b) => {
      if (B[j] || !D[j]) return;
      const v = Math.min(b, D[j]);
      B[j] = v; next[j] = head[v]; head[v] = j;
    };
    while (top > 0) {
      const i = head[top];
      if (i < 0) { top--; continue; }
      head[top] = next[i];
      const x = i % w;
      if (x > 0) put(i - 1, top);
      if (x < w - 1) put(i + 1, top);
      if (i >= w) put(i - w, top);
      if (i < n - w) put(i + w, top);
    }
  }

  // 紙の端まで漏れない最小の大きさ。どうやっても漏れるなら（背景を塗るときなど）控えめな既定値
  _autoRadius() {
    const { w, h, B } = this;
    let edge = 0;
    for (let x = 0; x < w; x++) edge = Math.max(edge, B[x], B[(h - 1) * w + x]);
    for (let y = 0; y < h; y++) edge = Math.max(edge, B[y * w], B[y * w + w - 1]);
    // 口が中の広さの6割までなら「囲み」とみなす
    if (edge + 1 <= this.max * 0.6) return Math.min(this.limit, Math.max(3, Math.ceil((edge + 1) * 1.15)));
    return Math.min(24, Math.floor(this.max * 0.5));
  }

  // これより大きいと始点に丸を置けない
  get limit() { return Math.max(0, Math.floor(this.max * 0.95) - 1); }

  // すき間の大きさ（直径、絵の px）と半径の換算
  get autoGap() { return (this.auto * 2) / 3 / this.k; }
  clampGap(g) { return Math.max(0, Math.min((this.limit * 2) / 3 / this.k, g)); }

  // gap px までのすき間を閉じたときに塗る範囲を this.reg に作る。外接矩形を返す
  region(gap) {
    const r = Math.round((this.clampGap(gap) * this.k * 3) / 2);
    const { w, h, D, B, reg, d2, dE, seen } = this, n = w * h;
    reg.fill(0); seen.fill(0); d2.fill(60000); dE.fill(60000);
    // 丸の中心を置ける場所のうち、始点から転がって行ける内側（inner）と、行けない外側（outer）の縁
    const inner = [], outer = [];
    for (let i = 0, y = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      if (D[i] <= r) continue;
      const inside = B[i] > r;
      if (inside) { reg[i] = 1; d2[i] = 0; } else dE[i] = 0;
      if ((x > 0 && D[i - 1] <= r) || (x < w - 1 && D[i + 1] <= r) || (y > 0 && D[i - w] <= r) || (y < h - 1 && D[i + w] <= r)) (inside ? inner : outer).push(i);
    }
    // すき間には内側の丸も外側の丸も入り込む。近いほうのものとすると、口のところでまっすぐ閉じる
    this._spread(outer, r, dE, null);
    let rim = this._spread(inner, r, d2, dE);
    // 角や細い部分：丸が入れず残ったところを、粗い順に調べて足す
    for (let q = r >> 1; r > 0; q >>= 1) {
      seen.fill(0);
      const add = [];
      for (const s of rim) {
        if (reg[s] || seen[s] || D[s] <= q) continue;
        const part = [s];
        let open = false;
        seen[s] = 1;
        for (let k = 0; k < part.length; k++) {
          const i = part[k], x = i % w;
          if (D[i] > r) { open = true; continue; } // この先に丸の入る広い場所がある＝すき間の外
          let j;
          if (x > 0 && !reg[j = i - 1] && !seen[j] && D[j] > q) { seen[j] = 1; part.push(j); }
          if (x < w - 1 && !reg[j = i + 1] && !seen[j] && D[j] > q) { seen[j] = 1; part.push(j); }
          if (i >= w && !reg[j = i - w] && !seen[j] && D[j] > q) { seen[j] = 1; part.push(j); }
          if (i < n - w && !reg[j = i + w] && !seen[j] && D[j] > q) { seen[j] = 1; part.push(j); }
        }
        if (!open) for (const i of part) add.push(i);
      }
      if (add.length) {
        d2.fill(60000);
        for (const i of add) { d2[i] = 0; reg[i] = 1; }
        rim = rim.concat(this._spread(add, q, d2, null));
      }
      if (q === 0) break;
    }
    const b = [w, h, -1, -1];
    for (let i = 0, y = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (reg[i]) {
      if (x < b[0]) b[0] = x; if (x > b[2]) b[2] = x; if (y < b[1]) b[1] = y; b[3] = y;
    }
    return b;
  }

  // from（距離 0）から q 以内へ広げて d に距離を書く。d が d2 のときは塗る範囲に加え、すぐ外の画素の一覧を返す。
  // rival があれば、そちらのほうが近い画素には広げない
  _spread(from, q, d, rival) {
    const { w, h, reg, D } = this, n = w * h, mark = d === this.d2, bucket = [from], rim = [];
    for (let v = 0; v <= q; v++) {
      const list = bucket[v];
      if (!list) continue;
      for (const i of list) {
        if (d[i] !== v) continue;
        const x = i % w, L = x > 0, R = x < w - 1, U = i >= w, N = i < n - w;
        for (let k = 0; k < 8; k++) {
          let j, c = 3;
          if (k === 0) { if (!L) continue; j = i - 1; } else if (k === 1) { if (!R) continue; j = i + 1; } else if (k === 2) { if (!U) continue; j = i - w; } else if (k === 3) { if (!N) continue; j = i + w; } else {
            c = 4;
            if (k === 4) { if (!L || !U) continue; j = i - w - 1; } else if (k === 5) { if (!R || !U) continue; j = i - w + 1; } else if (k === 6) { if (!L || !N) continue; j = i + w - 1; } else { if (!R || !N) continue; j = i + w + 1; }
          }
          const t = v + c;
          if (t >= d[j]) continue;
          if (t > q || (rival && rival[j] < t)) { if (mark && k < 4 && !reg[j] && D[j]) rim.push(j); continue; }
          d[j] = t;
          if (mark) reg[j] = 1;
          (bucket[t] ||= []).push(j);
        }
      }
    }
    return rim;
  }

  // 塗りの操作（イベント）の形の部分を作る
  //   poly: [始点 x, y, 輪郭の点 x, y, ...]、rings: 輪郭ごとの点の数、front: そのうち表側の輪郭の数
  //   表側 = 塗る範囲そのもの。裏側 = 線の下へ少し広げた範囲（同じレイヤーの線の下に描くので、線との間に白い隙間が出ない）
  shape(gap) {
    const [x0, y0, x1, y1] = this.region(gap), { w, h, reg, diff, below } = this;
    const rings = [], pts = [this.sx + 0.5, this.sy + 0.5];
    const add = (list) => { for (const r of list) { rings.push(r.length / 2); for (const v of r) pts.push(v); } };
    const front = Fill._trace(reg, w, h, x0, y0, x1, y1);
    add(front);
    // 線の濃いほうへ登る間だけ広げる。細い線の反対側へは突き抜けない
    const P = 4, bx0 = Math.max(0, x0 - P), by0 = Math.max(0, y0 - P), bx1 = Math.min(w - 1, x1 + P), by1 = Math.min(h - 1, y1 + P);
    let edge = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * w + x; if (reg[i] && ((x > 0 && !reg[i - 1]) || (x < w - 1 && !reg[i + 1]) || (y > 0 && !reg[i - w]) || (y < h - 1 && !reg[i + w]))) edge.push(i); }
    for (let step = 0; step < P && edge.length; step++) {
      const out = [];
      for (const i of edge) {
        const x = i % w;
        for (let k = 0; k < 4; k++) {
          if ((k === 0 && x === 0) || (k === 1 && x === w - 1)) continue;
          const j = k === 0 ? i - 1 : k === 1 ? i + 1 : k === 2 ? i - w : i + w;
          if (j < 0 || j >= w * h || reg[j] || diff[j] < Fill.TOL) continue;
          if (step > 0 && (diff[j] < diff[i] - 12 || (below && below[j] >= Fill.TOL))) continue;
          reg[j] = 2; out.push(j);
        }
      }
      edge = out;
    }
    add(Fill._trace(reg, w, h, bx0, by0, bx1, by1));
    return { poly: new Float32Array(pts).map((v) => v / this.k), rings, front: front.length };
  }

  // m が 0 でない範囲の輪郭をたどり、なめらかにして点を減らした輪（[x, y, ...]）の一覧を返す
  static _trace(m, w, h, x0, y0, x1, y1) {
    const W = x1 - x0 + 1, done = new Uint8Array(W * (y1 - y0 + 1)), out = [];
    const at = (x, y) => x >= x0 && y >= y0 && x <= x1 && y <= y1 && m[y * w + x] !== 0;
    const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
    const RX = [0, -1, -1, 0], RY = [0, 0, -1, -1], LX = [0, 0, -1, -1], LY = [-1, 0, 0, -1]; // 進む先の右・左の画素
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (!m[y * w + x] || (y > y0 && m[(y - 1) * w + x]) || done[(y - y0) * W + x - x0]) continue;
      const p = [];
      let vx = x, vy = y, d = 0, area = 0;
      do {
        if (d === 0) { done[(vy - y0) * W + vx - x0] = 1; area -= vy; } else if (d === 2) area += vy;
        p.push(vx + DX[d] / 2, vy + DY[d] / 2); // 画素の境目の中点をつなぐと、斜めの縁が階段にならない
        vx += DX[d]; vy += DY[d];
        if (at(vx + LX[d], vy + LY[d])) d = (d + 3) & 3;
        else if (!at(vx + RX[d], vy + RY[d])) d = (d + 1) & 3;
      } while (vx !== x || vy !== y || d !== 0);
      if (Math.abs(area) < 4) continue; // 紙目の粒のような小さな点や穴は無視する
      out.push(Fill._smooth(p, w, h));
    }
    return out;
  }

  static _smooth(p, w, h) {
    const n = p.length / 2;
    let q = p;
    for (let pass = 0; pass < 2; pass++) {
      const o = new Array(q.length);
      for (let i = 0; i < n; i++) { const a = ((i + n - 1) % n) * 2, c = ((i + 1) % n) * 2; o[i * 2] = (q[a] + 2 * q[i * 2] + q[c]) / 4; o[i * 2 + 1] = (q[a + 1] + 2 * q[i * 2 + 1] + q[c + 1]) / 4; }
      q = o;
    }
    // ほぼまっすぐな部分の点を省く（ずれ 0.3px まで）
    const keep = new Uint8Array(n), st = [[0, n >> 1], [n >> 1, n]];
    keep[0] = keep[n >> 1] = 1;
    while (st.length) {
      const [a, b] = st.pop();
      if (b - a < 2) continue;
      const ax = q[a * 2], ay = q[a * 2 + 1], bx = q[(b % n) * 2], by = q[(b % n) * 2 + 1], L = Math.hypot(bx - ax, by - ay);
      let far = 0.3, k = -1;
      for (let i = a + 1; i < b; i++) {
        const dx = q[i * 2] - ax, dy = q[i * 2 + 1] - ay;
        const d = L > 1e-6 ? Math.abs(dx * (by - ay) - dy * (bx - ax)) / L : Math.hypot(dx, dy);
        if (d > far) { far = d; k = i; }
      }
      if (k >= 0) { keep[k] = 1; st.push([a, k], [k, b]); }
    }
    const out = [];
    const snap = (v, max) => (v < 1 ? -2 : v > max - 1 ? max + 2 : v); // 紙の端まで塗るときは、端に薄い隙間が残らないよう外へはみ出させる
    for (let i = 0; i < n; i++) if (keep[i]) out.push(snap(q[i * 2], w), snap(q[i * 2 + 1], h));
    return out;
  }
};
