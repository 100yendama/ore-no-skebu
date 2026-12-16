// 手ぶれ補正。キャンバスと試し書きで共用する。2段階でならす。
//   1. One Euro Filter：細かい震えを取る。動きが遅いほど強く、速いほど弱い（強さは固定）
//   2. 前後ならし：線に沿って前後の点を重みつきで平均し、ゆっくりしたゆらぎを取る（道具欄の「手ぶれ補正」で幅を変える）
// 2 は先の動きも使うので、ペン先の少し後ろは描きながら形が整っていく。ペン先の遅れは増えない。
// 重みは4次のカーネル（ガウス関数 ×(1.5 - t²/2)）。ただの平均と違い、丸みのある形が縮みにくい。
'use strict';
window.TL = window.TL || {};

{
// 重みの表（t = 0〜4 を 1/64 刻み）。毎フレーム何万回も引くので先に計算しておく
const TABLE = new Float64Array(64 * 4 + 2).map((_, i) => { const t = i / 64; return (1.5 - t * t / 2) * Math.exp(-t * t / 2); });
const weight = (t) => TABLE[(Math.abs(t) * 64 + 0.5) | 0];
const ds = (s, j, n) => (s[j < n - 1 ? j + 1 : j] - s[j > 0 ? j - 1 : 0]) / 2; // その点が受け持つ道のり

TL.Stabilizer = class Stabilizer {
  // unit: 画面上の 1px が、渡す座標でいくつか。sigma: 前後ならしの幅（画面 px、0 でなし）
  // minDist: これより近い点は記録しない（渡す座標の単位）
  constructor(unit, sigma, minDist) {
    // ならす幅に対して細かすぎる点は計算が重くなるだけなので、画面上で最大 1px まで間引く
    this.minDist = Math.max(minDist, Math.min(sigma / 12, 1) * unit);
    this.unit = unit;
    this.sigma = sigma * unit;
    this.raw = [];    // 1 を通した点 [x, y, 筆圧, 経過ms]...
    this.s = [];      // raw の始点からの道のり
    this.pts = [];    // 2 を通した点。raw と同じ並び
    this.frozen = 0;  // これより前の pts はもう変わらない
  }

  get count() { return this.s.length; }

  add(rx, ry, rp, ts, first = false, last = false) {
    if (first) { this.ts0 = this.ft = ts; this.fdx = this.fdy = 0; this.sp = rp; }
    if (first || last) { this.sx = rx; this.sy = ry; } else {
      const { FMIN, BETA, DCUT } = TL.CanvasView.STABILIZER;
      const dt = Math.max(1, ts - this.ft) / 1000;
      this.ft = ts;
      const alpha = (fc) => 1 / (1 + 1 / (2 * Math.PI * fc * dt));
      const aD = alpha(DCUT);
      this.fdx += aD * ((rx - this.sx) / dt - this.fdx);
      this.fdy += aD * ((ry - this.sy) / dt - this.fdy);
      const a = alpha(FMIN + BETA * Math.hypot(this.fdx, this.fdy) / this.unit); // 速さは画面上の px/s で測る
      this.sx += a * (rx - this.sx);
      this.sy += a * (ry - this.sy);
    }
    this.sp += (rp - this.sp) * 0.5;
    const R = this.raw, n = R.length;
    const d = n ? Math.hypot(this.sx - R[n - 4], this.sy - R[n - 3]) : 0;
    if (!first && !last && d < this.minDist) return;
    R.push(this.sx, this.sy, this.sp, Math.max(0, ts - this.ts0));
    this.s.push(n ? this.s[this.s.length - 1] + d : 0);
  }

  // まだ確定していない点をならし直す。end なら線の終わりとして全部確定させる
  settle(end = false) {
    const { raw, s, pts } = this, n = s.length;
    if (!n) return;
    const L = s[n - 1];
    const cap = Math.min(this.sigma, L / 8); // 短い線や小さな丸がつぶれないよう、線の長さに応じて幅を抑える
    const f32 = Math.fround; // 保存時と同じ Float32 に丸め、描画中と再生を一致させる
    const full = this.sigma <= L / 8;
    pts.length = this.frozen * 4;
    for (let i = this.frozen; i < n; i++) {
      let x = raw[i * 4], y = raw[i * 4 + 1];
      if (cap > 0 && i > 0 && i < n - 1) {
        const c = s[i];
        // 端の近くは幅を控えめにする（広いままだと、丸を描いたときの継ぎ目がとがる）
        const sg = Math.min(cap, 12 * this.unit + Math.min(c, L - c) / 3), H = sg * 3.5;
        let sw = 0, ax = 0, ay = 0, w = 0;
        let lo = i;
        while (lo > 0 && s[lo - 1] >= c - H) lo--;
        for (let j = lo; j < n && s[j] <= c + H; j++) {
          w = weight((s[j] - c) / sg) * ds(s, j, n);
          sw += w; ax += w * raw[j * 4]; ay += w * raw[j * 4 + 1];
        }
        // 端より先は、端の点を中心に折り返した線が続いているとみなす（端の位置が動かず、端の近くもならせる）
        for (let j = 1; j < n && s[j] <= H - c; j++) {
          w = weight((s[j] + c) / sg) * ds(s, j, n);
          sw += w; ax += w * (2 * raw[0] - raw[j * 4]); ay += w * (2 * raw[1] - raw[j * 4 + 1]);
        }
        const ex = raw[n * 4 - 4], ey = raw[n * 4 - 3];
        for (let j = n - 2; j >= 0 && 2 * L - s[j] <= c + H; j--) {
          w = weight((2 * L - s[j] - c) / sg) * ds(s, j, n);
          sw += w; ax += w * (2 * ex - raw[j * 4]); ay += w * (2 * ey - raw[j * 4 + 1]);
        }
        if (sw > 0) { x = ax / sw; y = ay / sw; }
      }
      pts.push(f32(x), f32(y), f32(raw[i * 4 + 2]), raw[i * 4 + 3]);
    }
    if (end) this.frozen = n;
    else if (full) while (this.frozen < n - 1 && L - s[this.frozen] >= cap * 3.5) this.frozen++;
  }
};
}
