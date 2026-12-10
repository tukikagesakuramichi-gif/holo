/**
 * 加速度センサー（DeviceMotion）を用いて上画面の傾きから折り曲げ角度 θ を推定するヘルパー
 *
 * 前提：下の画面を水平な机の上に置き、上の画面を L字に起こした状態。
 * 端末のセンサーが下の画面側（水平側）のみに紐づいている場合は、
 * ほぼ水平であることを検知してユーザーへ案内を返す。
 */

import { clamp } from './config.js';

export function isMotionSupported() {
  return typeof window !== 'undefined' && 'DeviceMotionEvent' in window;
}

/**
 * 許可を要求し、約 600ms 間サンプリングして折り曲げ角度（90〜180°）を推定する
 * @returns {Promise<{ ok: boolean, angle?: number, message: string }>}
 */
export async function measureFoldAngleFromSensor() {
  if (!isMotionSupported()) {
    return {
      ok: false,
      message: 'この端末・ブラウザでは加速度センサーを利用できません',
    };
  }

  // iOS Safari 13+ のモーション許可ダイアログ
  if (typeof DeviceMotionEvent.requestPermission === 'function') {
    try {
      const state = await DeviceMotionEvent.requestPermission();
      if (state !== 'granted') {
        return {
          ok: false,
          message: 'モーションセンサーの許可が拒否されました',
        };
      }
    } catch (err) {
      return {
        ok: false,
        message: 'センサー許可の取得に失敗しました（HTTPS環境でお試しください）',
      };
    }
  }

  // 短時間サンプリングして重力ベクトルの平均を取る
  const samples = [];
  await new Promise((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('devicemotion', onMotion);
      clearTimeout(timer);
      resolve();
    };

    const onMotion = (e) => {
      const a = e.accelerationIncludingGravity;
      if (!a || (a.x == null && a.y == null && a.z == null)) return;
      const gx = a.x || 0;
      const gy = a.y || 0;
      const gz = a.z || 0;
      const mag = Math.hypot(gx, gy, gz);
      if (mag > 1) {
        samples.push({ gx: gx / mag, gy: gy / mag, gz: gz / mag });
        if (samples.length >= 16) done();
      }
    };

    window.addEventListener('devicemotion', onMotion);
    const timer = setTimeout(done, 750);
  });

  if (samples.length === 0) {
    return {
      ok: false,
      message: 'センサー値を取得できませんでした（PCや未対応ブラウザの可能性があります）',
    };
  }

  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const s of samples) {
    sx += s.gx;
    sy += s.gy;
    sz += s.gz;
  }
  const n = samples.length;
  sx /= n;
  sy /= n;
  sz /= n;

  const mag = Math.hypot(sx, sy, sz);
  if (mag < 0.5) {
    return { ok: false, message: '重力方向を安定して検出できませんでした' };
  }

  // 画面平面（xy面）に対する重力成分と法線（z）成分から、垂直からの倒れ角を計算
  const cosToFlat = clamp(Math.abs(sz) / mag, 0, 1);
  const tiltFromVerticalDeg = (Math.asin(cosToFlat) * 180) / Math.PI;

  // ほぼ水平（170°以上相当）なら、センサーが下の画面側（平置き側）に付いている可能性が高い
  if (tiltFromVerticalDeg > 78) {
    return {
      ok: false,
      message:
        'センサーが水平を検出しました（下画面側のセンサーが反応している可能性があります）。「校正ガイド」を使って手動で合わせてください。',
    };
  }

  // 90°（直角）＋奥側への倒れ角
  const estimated = clamp(Math.round((90 + tiltFromVerticalDeg) * 2) / 2, 90, 180);
  return {
    ok: true,
    angle: estimated,
    message: `折り曲げ角度を ${estimated.toFixed(1)}° に設定しました`,
  };
}
