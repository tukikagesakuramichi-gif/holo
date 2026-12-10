/**
 * アプリ全体の設定既定値・範囲制約・localStorage 永続化を管理するモジュール
 */

export const STORAGE_KEY = 'holo-s';

// 基準視点の距離（mm）：正面パース補正やドラッグ操作の基準に使用
export const REF_EYE_DISTANCE_MM = 380;

// 設定の既定値
export const DEFAULT_SETTINGS = Object.freeze({
  mode: 'fold',       // 'fold': 折りたたみ2画面 / 'flat': 平面1画面
  size: 60,           // レイヤー高さ（mm）
  zpos: 45,           // 下画面奥行きに対する前後位置（%）
  float: true,        // ふわふわ浮遊アニメーション
  base: true,         // アクスタ台座の表示
  perspComp: true,    // 正面基準のパース補正（距離スケーリング）
  box: true,          // 画面奥へ広がるジオラマ空間グリッド
  calGuide: false,    // 折り目・角度合わせ用の光の柱ガイド
  fold: 105,          // 折り曲げ角度（°）
  foldPos: 50,        // 折り目位置（画面高さの %）
  scale: 0.160,       // 画面縮尺（mm/pt）
  fov: 60,            // カメラ水平画角（°）
  camH: 90,           // 折り目からカメラまでの上画面に沿った距離（mm）
  camX: 0,            // カメラの横方向オフセット（mm、右が正）
  ipd: 63,            // 両目の間隔（mm）
  mirror: false,      // 顔追跡の左右反転
  smooth: 'normal',   // 平滑化の強さ: 'light' | 'normal' | 'strong'
});

// 数値設定の許容範囲
export const SETTING_LIMITS = Object.freeze({
  size: { min: 30, max: 160, step: 1 },
  zpos: { min: 0, max: 100, step: 1 },
  fold: { min: 90, max: 180, step: 0.5 },
  foldPos: { min: 20, max: 80, step: 0.5 },
  scale: { min: 0.100, max: 0.250, step: 0.001 },
  fov: { min: 40, max: 95, step: 1 },
  camH: { min: 30, max: 200, step: 1 },
  camX: { min: -80, max: 80, step: 1 },
  ipd: { min: 50, max: 75, step: 0.5 },
});

// レイヤー奥行きの許容範囲（mm）
export const DEPTH_LIMIT = Object.freeze({ min: -60, max: 60, step: 1 });

// 値を指定範囲に収める
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// localStorage から設定を安全に読み込む
export function loadSettings() {
  const result = { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return result;

    if (parsed.mode === 'fold' || parsed.mode === 'flat') {
      result.mode = parsed.mode;
    }
    if (parsed.smooth === 'light' || parsed.smooth === 'normal' || parsed.smooth === 'strong') {
      result.smooth = parsed.smooth;
    }

    for (const key of ['float', 'base', 'perspComp', 'box', 'calGuide', 'mirror']) {
      if (typeof parsed[key] === 'boolean') {
        result[key] = parsed[key];
      }
    }

    for (const [key, limit] of Object.entries(SETTING_LIMITS)) {
      const n = Number(parsed[key]);
      if (Number.isFinite(n)) {
        result[key] = clamp(n, limit.min, limit.max);
      }
    }
  } catch (err) {
    console.warn('設定の読み込みに失敗したため既定値を使用します:', err);
  }
  return result;
}

// 設定を localStorage へ保存する
export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch (err) {
    console.warn('設定の保存に失敗しました:', err);
  }
}
