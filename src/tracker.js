/**
 * MediaPipe Tasks Vision（FaceDetector / blaze_face_short_range）による前面カメラ顔追跡
 * - GPU 優先 → 失敗時 CPU 自動フォールバック
 * - ピクセル換算された両目距離 epx からの 3D 位置推定
 * - 距離軸の強め平滑化＋中央値スパイク除去
 * - 画面スリープ防止（Wake Lock API）
 */

import { clamp } from './config.js';
import { EyeTrackFilter } from './filters.js';

const MEDIAPIPE_ESM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm';
const MEDIAPIPE_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

const LOST_TIMEOUT_MS = 800;
const DETECT_INTERVAL_MS = 32; // 約 30fps 上限で推論負荷・発熱を抑える

export class FaceTracker {
  constructor({ onStatus, onEstimate, onError }) {
    this.onStatus = onStatus;
    this.onEstimate = onEstimate;
    this.onError = onError;

    this.active = false;
    this.detector = null;
    this.delegate = null;
    this.stream = null;
    this.video = null;

    this.filter = new EyeTrackFilter('normal');
    this.lastVideoTime = -1;
    this.lastDetectMs = 0;
    this.lastSeenMs = 0;
    this.currentStatus = 'idle'; // 'idle' | 'camera' | 'model' | 'tracking' | 'lost'

    this.wakeLock = null;
    this._onVisibility = () => {
      if (document.visibilityState === 'visible' && this.active) {
        this._requestWakeLock();
      }
    };
  }

  setSmoothPreset(preset) {
    this.filter.setPreset(preset);
  }

  _setStatus(status) {
    if (this.currentStatus !== status) {
      this.currentStatus = status;
      this.onStatus?.(status);
    }
  }

  async _requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
    } catch {
      // 権限未対応や省電力設定時は無視
    }
  }

  async _releaseWakeLock() {
    if (this.wakeLock) {
      try {
        await this.wakeLock.release();
      } catch {
        // 既に解放済みなら無視
      }
      this.wakeLock = null;
    }
  }

  async _ensureDetector() {
    if (this.detector) return this.detector;

    const vision = await import(MEDIAPIPE_ESM);
    const { FilesetResolver, FaceDetector } = vision;
    const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);

    // GPU を優先し、失敗したら CPU へフォールバック
    try {
      this.detector = await FaceDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.45,
      });
      this.delegate = 'GPU';
    } catch (gpuErr) {
      console.warn('GPU 顔検出の初期化に失敗したため CPU へ切り替えます:', gpuErr);
      this.detector = await FaceDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.45,
      });
      this.delegate = 'CPU';
    }
    return this.detector;
  }

  async start(smoothPreset = 'normal') {
    if (this.active) return true;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.onError?.('この環境ではカメラを利用できません（HTTPS環境でお試しください）');
      return false;
    }

    this.filter.setPreset(smoothPreset);
    this.filter.reset();
    this._setStatus('camera');

    try {
      // 前面カメラを起動（iOS Safari の縦持ちでは 480×640 になる場合がある）
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });

      const video = document.createElement('video');
      video.setAttribute('playsinline', '');
      video.setAttribute('autoplay', '');
      video.setAttribute('muted', '');
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
      video.srcObject = this.stream;
      await video.play();
      this.video = video;
    } catch (err) {
      this.stop();
      const msg =
        err?.name === 'NotAllowedError'
          ? 'カメラの使用が許可されませんでした。ドラッグ操作に戻ります。'
          : 'カメラを起動できませんでした。ドラッグ操作に戻ります。';
      this.onError?.(msg);
      return false;
    }

    this._setStatus('model');
    try {
      await this._ensureDetector();
    } catch (err) {
      console.error('FaceDetector の読み込みに失敗:', err);
      this.stop();
      this.onError?.('顔検出モデルの読み込みに失敗しました（通信環境を確認してください）');
      return false;
    }

    this.active = true;
    this.lastVideoTime = -1;
    this.lastDetectMs = 0;
    this.lastSeenMs = performance.now();
    this._setStatus('tracking');

    document.addEventListener('visibilitychange', this._onVisibility);
    await this._requestWakeLock();
    return true;
  }

  stop() {
    this.active = false;
    document.removeEventListener('visibilitychange', this._onVisibility);
    this._releaseWakeLock();

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
      this.video = null;
    }
    this.filter.reset();
    this._setStatus('idle');
  }

  /**
   * アニメーションループから毎フレーム呼び出し、新しいカメラフレームがあれば推論する
   */
  update(nowMs, settings) {
    if (!this.active || !this.video || !this.detector) return;
    if (this.video.readyState < 2) return;
    if (nowMs - this.lastDetectMs < DETECT_INTERVAL_MS) return;

    const vt = this.video.currentTime;
    if (vt === this.lastVideoTime) return;
    this.lastVideoTime = vt;
    this.lastDetectMs = nowMs;

    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (!vw || !vh) return;

    let result;
    try {
      result = this.detector.detectForVideo(this.video, nowMs);
    } catch (err) {
      console.warn('顔検出推論エラー:', err);
      return;
    }

    const detections = result?.detections;
    if (!detections || detections.length === 0) {
      if (nowMs - this.lastSeenMs > LOST_TIMEOUT_MS) {
        this._setStatus('lost');
      }
      return;
    }

    // 複数人映った場合は最も大きく映っている顔（手前の1人）を選ぶ
    let best = detections[0];
    let bestArea = 0;
    for (const det of detections) {
      const box = det.boundingBox;
      const area = box ? box.width * box.height : 0;
      if (area >= bestArea) {
        bestArea = area;
        best = det;
      }
    }

    const kps = best.keypoints;
    if (!kps || kps.length < 2) {
      if (nowMs - this.lastSeenMs > LOST_TIMEOUT_MS) {
        this._setStatus('lost');
      }
      return;
    }

    // キーポイント 0・1 が両目（正規化座標 0..1 → ピクセル座標に換算して距離算出）
    const e0 = kps[0];
    const e1 = kps[1];
    const epx = Math.max(4, Math.hypot((e1.x - e0.x) * vw, (e1.y - e0.y) * vh));
    const cx = (e0.x + e1.x) * 0.5;
    const cy = (e0.y + e1.y) * 0.5;

    const tanH = Math.tan(((settings.fov * Math.PI) / 180) * 0.5);
    const tanV = tanH * (vh / vw);

    // 両目間隔（IPD）から目とカメラの法線距離 d（mm）を推定
    const rawD = clamp(settings.ipd / ((epx / vw) * 2 * tanH), 120, 1400);
    const signX = settings.mirror ? -1 : 1;
    const rawX = signX * (0.5 - cx) * 2 * tanH * rawD;
    const rawY = (0.5 - cy) * 2 * tanV * rawD;

    const smoothed = this.filter.filter(rawX, rawY, rawD, nowMs * 0.001);

    this.lastSeenMs = nowMs;
    this._setStatus('tracking');

    this.onEstimate?.({
      X: smoothed.X,
      Y: smoothed.Y,
      d: smoothed.d,
      diag: {
        vw,
        vh,
        epx,
        delegate: this.delegate,
        rawD,
      },
    });
  }
}
