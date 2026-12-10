/**
 * 顔追跡のブレを抑えるフィルタ群
 * - 3フレーム中央値フィルタ（単発スパイク除去）
 * - One Euro Filter（静止時は滑らか・大きく動いたときは低遅延）
 */

// 3点の中央値フィルタ（距離推定の単発ノイズ除去に使用）
export class MedianFilter3 {
  constructor() {
    this.buf = [];
  }

  reset() {
    this.buf.length = 0;
  }

  filter(value) {
    this.buf.push(value);
    if (this.buf.length > 3) this.buf.shift();
    if (this.buf.length < 3) return value;
    const [a, b, c] = this.buf;
    // 3値の中央値を返す
    return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
  }
}

// 標準的な One Euro Filter
export class OneEuroFilter {
  constructor(minCutoff = 1.2, beta = 0.012, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.initialized = false;
    this.xPrev = 0;
    this.dxPrev = 0;
    this.tPrev = 0;
  }

  setParams(minCutoff, beta) {
    this.minCutoff = minCutoff;
    this.beta = beta;
  }

  reset() {
    this.initialized = false;
  }

  alpha(cutoff, dt) {
    const tau = 1.0 / (2.0 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / dt);
  }

  filter(x, timestampSec) {
    if (!this.initialized) {
      this.initialized = true;
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrev = timestampSec;
      return x;
    }

    // 極端なフレーム間隔を防ぐためクランプ
    const dt = Math.min(0.5, Math.max(1 / 240, timestampSec - this.tPrev));
    this.tPrev = timestampSec;

    // 速度をローパスしてノイズによるカットオフ暴騰を防ぐ
    const dx = (x - this.xPrev) / dt;
    const aD = this.alpha(this.dCutoff, dt);
    const edx = aD * dx + (1 - aD) * this.dxPrev;
    this.dxPrev = edx;

    // 速度に応じてカットオフ周波数を適応調整
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const aX = this.alpha(cutoff, dt);
    const xFiltered = aX * x + (1 - aX) * this.xPrev;
    this.xPrev = xFiltered;
    return xFiltered;
  }
}

// 平滑化プリセット（距離軸 d は拡大縮小のチラつきを防ぐため強めに設定）
export const SMOOTH_PRESETS = Object.freeze({
  light:  { xy: { minCutoff: 1.8, beta: 0.018 }, d: { minCutoff: 0.75, beta: 0.004 } },
  normal: { xy: { minCutoff: 1.2, beta: 0.012 }, d: { minCutoff: 0.42, beta: 0.002 } },
  strong: { xy: { minCutoff: 0.65, beta: 0.006 }, d: { minCutoff: 0.25, beta: 0.001 } },
});

// カメラ座標系 (X, Y, d) を軸別パラメータで平滑化するラッパー
export class EyeTrackFilter {
  constructor(presetName = 'normal') {
    const p = SMOOTH_PRESETS[presetName] || SMOOTH_PRESETS.normal;
    this.fx = new OneEuroFilter(p.xy.minCutoff, p.xy.beta);
    this.fy = new OneEuroFilter(p.xy.minCutoff, p.xy.beta);
    this.fd = new OneEuroFilter(p.d.minCutoff, p.d.beta);
    this.medianD = new MedianFilter3();
  }

  setPreset(presetName) {
    const p = SMOOTH_PRESETS[presetName] || SMOOTH_PRESETS.normal;
    this.fx.setParams(p.xy.minCutoff, p.xy.beta);
    this.fy.setParams(p.xy.minCutoff, p.xy.beta);
    this.fd.setParams(p.d.minCutoff, p.d.beta);
  }

  reset() {
    this.fx.reset();
    this.fy.reset();
    this.fd.reset();
    this.medianD.reset();
  }

  filter(X, Y, d, timestampSec) {
    const dClean = this.medianD.filter(d);
    return {
      X: this.fx.filter(X, timestampSec),
      Y: this.fy.filter(Y, timestampSec),
      d: this.fd.filter(dClean, timestampSec),
    };
  }
}
