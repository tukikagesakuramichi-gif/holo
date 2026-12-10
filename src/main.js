/**
 * 折りたたみホロステージ メインエントリポイント
 * - UIイベント・設定同期・ドラッグ操作・デモ揺れ
 * - IndexedDB からのレイヤー復元・画像追加・サンプル復元
 * - 顔追跡（FaceTracker）と 3D 描画（HoloStageRenderer）の統合ループ
 */

import * as THREE from 'three';
import {
  DEPTH_LIMIT,
  REF_EYE_DISTANCE_MM,
  clamp,
  loadSettings,
  saveSettings,
} from './config.js';
import {
  clearStoredLayers,
  deleteStoredLayer,
  getAllStoredLayers,
  loadImageFromBlob,
  normalizeImageBlob,
  putStoredLayer,
} from './storage.js';
import { buildSampleLayers } from './sampleArt.js';
import {
  cameraOffsetToWorldEye,
  computeStageGeometry,
  orbitAnglesToWorldEye,
} from './projection.js';
import { HoloStageRenderer } from './scene.js';
import { FaceTracker } from './tracker.js';
import { measureFoldAngleFromSensor } from './tilt.js';

// DOM 参照
const el = {
  canvas: document.getElementById('stage'),
  foldGuide: document.getElementById('fold-guide'),
  hud: document.getElementById('hud'),
  btnSettings: document.getElementById('btn-settings'),
  btnFace: document.getElementById('btn-face'),
  btnFullscreen: document.getElementById('btn-fullscreen'),
  statusPill: document.getElementById('status-pill'),
  statusText: document.getElementById('status-text'),
  hint: document.getElementById('hint'),
  toast: document.getElementById('toast'),
  fsModal: document.getElementById('fs-modal'),
  btnFsClose: document.getElementById('btn-fs-close'),
  btnFsAdjustFold: document.getElementById('btn-fs-adjust-fold'),
  dropOverlay: document.getElementById('drop-overlay'),
  backdrop: document.getElementById('backdrop'),
  sheet: document.getElementById('sheet'),
  btnClose: document.getElementById('btn-close'),
  btnAddImg: document.getElementById('btn-add-img'),
  btnResetSample: document.getElementById('btn-reset-sample'),
  fileInput: document.getElementById('file-input'),
  layerList: document.getElementById('layer-list'),
  physSizeNote: document.getElementById('phys-size-note'),
  btnSensorFold: document.getElementById('btn-sensor-fold'),
  diagBox: document.getElementById('diag-box'),
  segMode: document.getElementById('seg-mode'),
  segSmooth: document.getElementById('seg-smooth'),
};

// スライダーとチェックボックスのバインド定義
const SLIDER_BINDS = [
  { key: 'size', elId: 'rng-size', valId: 'val-size', fmt: (v) => `${Math.round(v)} mm` },
  { key: 'zpos', elId: 'rng-zpos', valId: 'val-zpos', fmt: (v) => `${Math.round(v)} %` },
  { key: 'fold', elId: 'rng-fold', valId: 'val-fold', fmt: (v) => `${v.toFixed(1)}°` },
  { key: 'foldPos', elId: 'rng-foldPos', valId: 'val-foldPos', fmt: (v) => `${v.toFixed(1)} %` },
  { key: 'scale', elId: 'rng-scale', valId: 'val-scale', fmt: (v) => `${v.toFixed(3)} mm/pt` },
  { key: 'fov', elId: 'rng-fov', valId: 'val-fov', fmt: (v) => `${Math.round(v)}°` },
  { key: 'camH', elId: 'rng-camH', valId: 'val-camH', fmt: (v) => `${Math.round(v)} mm` },
  { key: 'camX', elId: 'rng-camX', valId: 'val-camX', fmt: (v) => `${v > 0 ? '+' : ''}${Math.round(v)} mm` },
  { key: 'ipd', elId: 'rng-ipd', valId: 'val-ipd', fmt: (v) => `${v.toFixed(1)} mm` },
];

const CHECK_BINDS = [
  { key: 'float', elId: 'chk-float' },
  { key: 'base', elId: 'chk-base' },
  { key: 'perspComp', elId: 'chk-persp' },
  { key: 'box', elId: 'chk-box' },
  { key: 'calGuide', elId: 'chk-cal' },
  { key: 'mirror', elId: 'chk-mirror' },
];

// アプリ状態
const settings = loadSettings();
const stageRenderer = new HoloStageRenderer(el.canvas);
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let reducedMotion = reducedMotionQuery.matches;
reducedMotionQuery.addEventListener?.('change', (e) => {
  reducedMotion = e.matches;
});

let cssWidth = window.innerWidth;
let cssHeight = window.innerHeight;
let currentGeom = computeStageGeometry(cssWidth, cssHeight, settings);

// 表示中レイヤー一覧: { id, name, depth, isSample, source, thumbUrl, blob?, t? }
let layers = [];
let sheetOpen = false;
let hudHidden = false;
let toastTimer = null;
let hintDismissed = false;

// ダブルタップ判定用（HUD 表示／非表示の鑑賞モード切替）
let lastTapTime = 0;
let lastTapX = 0;
let lastTapY = 0;
let pointerDownX = 0;
let pointerDownY = 0;

// ホーム画面追加（standalone）で全画面起動しているか判定
function isStandaloneMode() {
  return (
    window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches
  );
}

// Fullscreen API の状態取得・切替
function getFullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function updateFullscreenButton() {
  // ホーム画面からすでに全画面起動している場合はボタンを隠す
  if (isStandaloneMode()) {
    el.btnFullscreen.classList.add('hidden');
    return;
  }
  el.btnFullscreen.classList.remove('hidden');
  el.btnFullscreen.classList.toggle('active', Boolean(getFullscreenElement()));
}

function setFsModalOpen(open) {
  el.fsModal.classList.toggle('open', open);
  el.fsModal.setAttribute('aria-hidden', open ? 'false' : 'true');
}

function setHudHidden(hidden) {
  hudHidden = hidden;
  el.hud.classList.toggle('hud-hidden', hidden);
}

// ドラッグ視点状態
let userHasInteracted = false;
let dragYaw = 0;
let dragPitch = settings.mode === 'flat' ? 0 : 38;
let dragging = false;
let dragStartX = 0;
let dragStartY = 0;
let dragStartYaw = 0;
let dragStartPitch = 0;

// 顔追跡からの最新推定値（カメラ座標系）
let faceEstimate = null; // { X, Y, d, diag }
const eyePos = new THREE.Vector3();

// サムネイル用の縮小 DataURL を生成（ObjectURL リークを回避）
function createThumbDataUrl(source) {
  const c = document.createElement('canvas');
  c.width = 88;
  c.height = 88;
  const ctx = c.getContext('2d');
  const sw = source.naturalWidth || source.width || 1;
  const sh = source.naturalHeight || source.height || 1;
  const r = Math.min(88 / sw, 88 / sh);
  const dw = sw * r;
  const dh = sh * r;
  ctx.drawImage(source, (88 - dw) / 2, (88 - dh) / 2, dw, dh);
  return c.toDataURL('image/png');
}

// トーストメッセージを表示（既定 4 秒）
function showToast(message, durationMs = 4000) {
  el.toast.textContent = message;
  el.toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.classList.remove('visible');
  }, durationMs);
}

// ヒントを非表示にする
function dismissHint() {
  if (hintDismissed) return;
  hintDismissed = true;
  el.hint.classList.add('hidden');
}

// ステータス表示の更新
function updateStatusUI(state) {
  el.statusPill.dataset.state = state;
  const labels = {
    idle: '視点: ドラッグ',
    camera: 'カメラ準備中…',
    model: '顔検出を準備中…',
    tracking: '顔追跡中',
    lost: '顔が見つかりません（明るい場所で）',
  };
  el.statusText.textContent = labels[state] || labels.idle;
  el.btnFace.classList.toggle('active', state !== 'idle');

  if (state === 'idle') {
    el.diagBox.classList.add('hidden');
  }
}

// 顔追跡インスタンス
const tracker = new FaceTracker({
  onStatus: (status) => {
    updateStatusUI(status);
  },
  onEstimate: (est) => {
    faceEstimate = est;
    // 設定シートが開いているときだけ診断情報を更新
    if (sheetOpen && est?.diag) {
      el.diagBox.classList.remove('hidden');
      el.diagBox.textContent =
        `[診断/${est.diag.delegate}] 映像 ${est.diag.vw}×${est.diag.vh} / ` +
        `目間隔 ${est.diag.epx.toFixed(1)}px / ` +
        `距離 d=${Math.round(est.d)}mm / X=${Math.round(est.X)}mm / Y=${Math.round(est.Y)}mm`;
    }
  },
  onError: (msg) => {
    faceEstimate = null;
    updateStatusUI('idle');
    showToast(msg, 4500);
  },
});

// 画面サイズ・折り目ガイド・物理寸法表示を最新化
function updateLayout() {
  const vv = window.visualViewport;
  cssWidth = Math.max(1, Math.round(vv ? vv.width : window.innerWidth));
  cssHeight = Math.max(1, Math.round(vv ? vv.height : window.innerHeight));
  stageRenderer.resize(cssWidth, cssHeight);
  currentGeom = computeStageGeometry(cssWidth, cssHeight, settings);

  // 折り目ガイドの更新（設定シートが開いていて折りたたみモード時のみ表示）
  const showFoldGuide = sheetOpen && settings.mode === 'fold';
  el.foldGuide.style.top = `${settings.foldPos}%`;
  el.foldGuide.classList.toggle('visible', showFoldGuide);

  // 物理サイズ目安の表示（定規で実物を測って縮尺校正するため）
  if (settings.mode === 'fold') {
    el.physSizeNote.innerHTML =
      `いまの設定だと画面の横幅は <strong>${currentGeom.W.toFixed(1)} mm</strong>` +
      `（上 ${currentGeom.Ht.toFixed(0)} mm / 下 ${currentGeom.Hb.toFixed(0)} mm）`;
  } else {
    el.physSizeNote.innerHTML =
      `いまの設定だと画面の横幅は <strong>${currentGeom.W.toFixed(1)} mm</strong>` +
      `（高さ ${currentGeom.H.toFixed(0)} mm）`;
  }
}

// 折りたたみ専用UIの表示切替
function syncModeVisibility() {
  const isFold = settings.mode === 'fold';
  for (const node of document.querySelectorAll('.fold-only')) {
    node.classList.toggle('hidden', !isFold);
  }
  for (const btn of el.segMode.querySelectorAll('button')) {
    btn.classList.toggle('active', btn.dataset.value === settings.mode);
  }
}

// 平滑化セグメントUIの同期
function syncSmoothSegment() {
  for (const btn of el.segSmooth.querySelectorAll('button')) {
    btn.classList.toggle('active', btn.dataset.value === settings.smooth);
  }
}

// 設定値を全コントロールへ反映
function syncSettingsUI() {
  for (const b of SLIDER_BINDS) {
    const input = document.getElementById(b.elId);
    const val = document.getElementById(b.valId);
    if (input) input.value = String(settings[b.key]);
    if (val) val.textContent = b.fmt(settings[b.key]);
  }
  for (const b of CHECK_BINDS) {
    const input = document.getElementById(b.elId);
    if (input) input.checked = Boolean(settings[b.key]);
  }
  syncModeVisibility();
  syncSmoothSegment();
  updateLayout();
}

// レイヤー一覧UIを奥行き順（手前が上）で再描画
function renderLayerListUI() {
  el.layerList.innerHTML = '';

  // 奥行き降順（+が手前なのでリストの上に表示）
  const sorted = [...layers].sort((a, b) => b.depth - a.depth);
  const canDelete = layers.length > 1;

  for (const layer of sorted) {
    const card = document.createElement('div');
    card.className = 'layer-card';

    const img = document.createElement('img');
    img.className = 'layer-thumb';
    img.src = layer.thumbUrl;
    img.alt = layer.name;

    const info = document.createElement('div');
    info.className = 'layer-info';

    const nameRow = document.createElement('div');
    nameRow.className = 'layer-name-row';

    const nameEl = document.createElement('span');
    nameEl.className = 'layer-name';
    nameEl.textContent = layer.name;

    const depthEl = document.createElement('span');
    depthEl.className = 'layer-depth';
    depthEl.textContent = `${layer.depth > 0 ? '+' : ''}${layer.depth} mm`;

    nameRow.append(nameEl, depthEl);

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = String(DEPTH_LIMIT.min);
    slider.max = String(DEPTH_LIMIT.max);
    slider.step = String(DEPTH_LIMIT.step);
    slider.value = String(layer.depth);
    slider.setAttribute('aria-label', `${layer.name} の奥行き`);

    slider.addEventListener('input', () => {
      const d = Number(slider.value);
      layer.depth = d;
      depthEl.textContent = `${d > 0 ? '+' : ''}${d} mm`;
      stageRenderer.updateLayerDepth(layer.id, d);
    });

    slider.addEventListener('change', async () => {
      // ユーザー追加レイヤーなら IndexedDB へ奥行きを保存
      if (!layer.isSample && layer.blob) {
        try {
          await putStoredLayer({
            id: layer.id,
            name: layer.name,
            depth: layer.depth,
            blob: layer.blob,
            t: layer.t || Date.now(),
          });
        } catch (err) {
          console.warn('奥行きの保存に失敗しました:', err);
        }
      }
      renderLayerListUI();
    });

    info.append(nameRow, slider);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'layer-del';
    delBtn.textContent = '🗑';
    delBtn.title = '削除';
    delBtn.disabled = !canDelete;
    delBtn.addEventListener('click', async () => {
      if (layers.length <= 1) return;
      layers = layers.filter((l) => l.id !== layer.id);
      if (!layer.isSample) {
        try {
          await deleteStoredLayer(layer.id);
        } catch (err) {
          console.warn('レイヤー削除の保存に失敗しました:', err);
        }
      }
      stageRenderer.setLayers(layers);
      renderLayerListUI();
    });

    card.append(img, info, delBtn);
    el.layerList.append(card);
  }
}

// サンプル「ほしねこ」を読み込む
function loadSampleLayers() {
  layers = buildSampleLayers().map((s) => ({
    ...s,
    thumbUrl: createThumbDataUrl(s.source),
  }));
  stageRenderer.setLayers(layers);
  renderLayerListUI();
}

// 起動時に IndexedDB からレイヤーを復元（なければサンプルを表示）
async function initLayers() {
  try {
    const stored = await getAllStoredLayers();
    if (stored.length > 0) {
      const restored = [];
      for (const rec of stored) {
        try {
          const img = await loadImageFromBlob(rec.blob);
          restored.push({
            id: rec.id,
            name: rec.name,
            depth: clamp(Number(rec.depth) || 0, DEPTH_LIMIT.min, DEPTH_LIMIT.max),
            isSample: false,
            source: img,
            thumbUrl: createThumbDataUrl(img),
            blob: rec.blob,
            t: rec.t,
          });
        } catch (err) {
          console.warn('保存画像の読み込みをスキップ:', rec.name, err);
        }
      }
      if (restored.length > 0) {
        layers = restored;
        stageRenderer.setLayers(layers);
        renderLayerListUI();
        return;
      }
    }
  } catch (err) {
    console.warn('IndexedDB からの復元に失敗したためサンプルを表示します:', err);
  }
  loadSampleLayers();
}

// ユーザー画像ファイル（複数可）を追加する
async function addImageFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
  if (files.length === 0) {
    showToast('PNG / WebP / JPEG / GIF 画像を選択してください');
    return;
  }

  // サンプル表示中だった場合はユーザー画像へ置き換える
  const hadOnlySample = layers.every((l) => l.isSample);
  if (hadOnlySample) {
    layers = [];
  }

  let addedCount = 0;
  for (const file of files) {
    try {
      const { blob } = await normalizeImageBlob(file);
      const img = await loadImageFromBlob(blob);

      // 1枚目は 0mm、2枚目以降は現在一番手前のレイヤーより +6mm（上限 60mm）
      let depth = 0;
      if (layers.length > 0) {
        const frontMost = Math.max(...layers.map((l) => l.depth));
        depth = clamp(frontMost + 6, DEPTH_LIMIT.min, DEPTH_LIMIT.max);
      }

      const id =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `layer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const name = file.name.replace(/\.[^.]+$/, '') || '画像';
      const t = Date.now() + addedCount;

      await putStoredLayer({ id, name, depth, blob, t });

      layers.push({
        id,
        name,
        depth,
        isSample: false,
        source: img,
        thumbUrl: createThumbDataUrl(img),
        blob,
        t,
      });
      addedCount++;
    } catch (err) {
      console.error('画像追加エラー:', file.name, err);
      showToast(`「${file.name}」の読み込みに失敗しました`);
    }
  }

  if (addedCount > 0) {
    stageRenderer.setLayers(layers);
    renderLayerListUI();
    showToast(`${addedCount}枚の画像を追加しました`, 2400);
  } else if (layers.length === 0) {
    loadSampleLayers();
  }
}

// 設定シートの開閉
function setSheetOpen(open) {
  sheetOpen = open;
  if (open && hudHidden) setHudHidden(false);
  el.sheet.classList.toggle('open', open);
  el.backdrop.classList.toggle('open', open);
  el.btnSettings.classList.toggle('active', open);
  updateLayout();
  if (!open) {
    el.diagBox.classList.add('hidden');
  }
}

// UIイベントのバインド
function bindUIEvents() {
  // 設定シート開閉
  el.btnSettings.addEventListener('click', () => setSheetOpen(!sheetOpen));
  el.btnClose.addEventListener('click', () => setSheetOpen(false));
  el.backdrop.addEventListener('click', () => setSheetOpen(false));

  // 顔追跡のオン／オフ
  el.btnFace.addEventListener('click', async () => {
    dismissHint();
    if (tracker.active || tracker.currentStatus === 'camera' || tracker.currentStatus === 'model') {
      tracker.stop();
      faceEstimate = null;
      return;
    }
    await tracker.start(settings.smooth);
  });

  // 全画面ボタン（対応ブラウザは Fullscreen API、iOS Safari はホーム画面追加ガイドを表示）
  el.btnFullscreen.addEventListener('click', async () => {
    dismissHint();
    const root = document.documentElement;
    if (getFullscreenElement()) {
      try {
        await (document.exitFullscreen?.() || document.webkitExitFullscreen?.());
      } catch {
        // 終了失敗は無視
      }
      updateFullscreenButton();
      return;
    }

    const reqFs = root.requestFullscreen || root.webkitRequestFullscreen;
    if (reqFs) {
      try {
        await reqFs.call(root);
        updateFullscreenButton();
        return;
      } catch {
        // iOS Safari 等で拒否・未対応の場合はガイドへフォールバック
      }
    }
    setFsModalOpen(true);
  });

  document.addEventListener('fullscreenchange', () => {
    updateFullscreenButton();
    setTimeout(updateLayout, 100);
  });
  document.addEventListener('webkitfullscreenchange', () => {
    updateFullscreenButton();
    setTimeout(updateLayout, 100);
  });

  // 全画面ガイドモーダルの操作
  el.btnFsClose.addEventListener('click', () => setFsModalOpen(false));
  el.fsModal.addEventListener('click', (e) => {
    if (e.target === el.fsModal) setFsModalOpen(false);
  });
  el.btnFsAdjustFold.addEventListener('click', () => {
    setFsModalOpen(false);
    setSheetOpen(true);
    // 折り目の位置スライダーまで自動スクロール
    const foldInput = document.getElementById('rng-foldPos');
    foldInput?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  // 画像追加ボタン＆ファイル選択
  el.btnAddImg.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', async () => {
    if (el.fileInput.files?.length) {
      await addImageFiles(el.fileInput.files);
      el.fileInput.value = '';
    }
  });

  // サンプルに戻す
  el.btnResetSample.addEventListener('click', async () => {
    try {
      await clearStoredLayers();
    } catch (err) {
      console.warn('保存画像のクリアに失敗:', err);
    }
    loadSampleLayers();
    showToast('サンプル（ほしねこ）に戻しました', 2400);
  });

  // スライダー変更
  for (const b of SLIDER_BINDS) {
    const input = document.getElementById(b.elId);
    const val = document.getElementById(b.valId);
    if (!input) continue;
    input.addEventListener('input', () => {
      const v = Number(input.value);
      settings[b.key] = v;
      if (val) val.textContent = b.fmt(v);
      saveSettings(settings);
      updateLayout();
    });
  }

  // チェックボックス変更
  for (const b of CHECK_BINDS) {
    const input = document.getElementById(b.elId);
    if (!input) continue;
    input.addEventListener('change', () => {
      settings[b.key] = input.checked;
      saveSettings(settings);
      updateLayout();
    });
  }

  // 表示モード切替（折りたたみ2画面 / 平面1画面）
  el.segMode.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-value]');
    if (!btn) return;
    const nextMode = btn.dataset.value;
    if (nextMode !== 'fold' && nextMode !== 'flat') return;
    settings.mode = nextMode;
    // モードに応じた自然な見下ろし角へ調整
    dragPitch = nextMode === 'flat' ? 0 : 38;
    saveSettings(settings);
    syncModeVisibility();
    updateLayout();
  });

  // 平滑化の強さ切替
  el.segSmooth.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-value]');
    if (!btn) return;
    const preset = btn.dataset.value;
    if (preset !== 'light' && preset !== 'normal' && preset !== 'strong') return;
    settings.smooth = preset;
    tracker.setSmoothPreset(preset);
    saveSettings(settings);
    syncSmoothSegment();
  });

  // 加速度センサーから折り曲げ角度を推定
  el.btnSensorFold.addEventListener('click', async () => {
    el.btnSensorFold.disabled = true;
    const origText = el.btnSensorFold.textContent;
    el.btnSensorFold.textContent = '計測中…（端末を動かさずに）';
    try {
      const res = await measureFoldAngleFromSensor();
      if (res.ok && typeof res.angle === 'number') {
        settings.fold = res.angle;
        saveSettings(settings);
        syncSettingsUI();
      }
      showToast(res.message, 4500);
    } finally {
      el.btnSensorFold.disabled = false;
      el.btnSensorFold.textContent = origText;
    }
  });

  // キャンバス上のドラッグ操作（カメラなしの仮想視点移動）＆ダブルタップで HUD 表示切替
  el.canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dismissHint();
    pointerDownX = e.clientX;
    pointerDownY = e.clientY;
    userHasInteracted = true;
    if (tracker.active) return;

    dragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartYaw = dragYaw;
    dragStartPitch = dragPitch;
    el.canvas.setPointerCapture?.(e.pointerId);
  });

  el.canvas.addEventListener('pointermove', (e) => {
    if (!dragging || tracker.active) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;

    // 横ドラッグでヨー（-65〜65°）、縦ドラッグでピッチを変更
    dragYaw = clamp(dragStartYaw - dx * 0.28, -65, 65);
    const minPitch = settings.mode === 'flat' ? -45 : 8;
    const maxPitch = settings.mode === 'flat' ? 45 : 75;
    dragPitch = clamp(dragStartPitch + dy * 0.24, minPitch, maxPitch);
  });

  const endDrag = (e) => {
    dragging = false;
    if (!e || e.type !== 'pointerup' || sheetOpen) return;
    // ドラッグではなく短いタップだった場合のみダブルタップ判定
    const moved = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
    if (moved > 12) return;

    const now = performance.now();
    const dist = Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY);
    if (now - lastTapTime < 320 && dist < 44) {
      lastTapTime = 0;
      const nextHidden = !hudHidden;
      setHudHidden(nextHidden);
      if (nextHidden) {
        showToast('ボタンを隠しました（ダブルタップで再表示）', 2200);
      }
    } else {
      lastTapTime = now;
      lastTapX = e.clientX;
      lastTapY = e.clientY;
    }
  };
  el.canvas.addEventListener('pointerup', endDrag);
  el.canvas.addEventListener('pointercancel', endDrag);

  // PC向けドラッグ＆ドロップで画像追加
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    el.dropOverlay.classList.add('visible');
  });
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el.dropOverlay.classList.remove('visible');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    el.dropOverlay.classList.remove('visible');
    if (e.dataTransfer?.files?.length) {
      await addImageFiles(e.dataTransfer.files);
    }
  });

  // 画面リサイズ・回転・Safari アドレスバー伸縮に対応
  window.addEventListener('resize', updateLayout);
  window.addEventListener('orientationchange', () => setTimeout(updateLayout, 120));
  window.visualViewport?.addEventListener('resize', updateLayout);

  // 9秒経過で操作ヒントを自動消去
  setTimeout(dismissHint, 9000);
}

// メインアニメーションループ
function animate(nowMs) {
  requestAnimationFrame(animate);
  const timeSec = nowMs * 0.001;

  // 顔追跡が有効なら新しいカメラフレームを推論
  if (tracker.active) {
    tracker.update(nowMs, settings);
  }

  // 現在の視点 pe（mm）を決定
  if (tracker.active && faceEstimate) {
    cameraOffsetToWorldEye(
      faceEstimate.X,
      faceEstimate.Y,
      faceEstimate.d,
      currentGeom,
      settings,
      eyePos
    );
  } else {
    // ドラッグモード（初回未操作時は ±28° のデモ揺れ）
    const yaw =
      !userHasInteracted && !reducedMotion
        ? Math.sin(timeSec * 0.72) * 28
        : dragYaw;
    orbitAnglesToWorldEye(yaw, dragPitch, REF_EYE_DISTANCE_MM, currentGeom, eyePos);
  }

  stageRenderer.render(currentGeom, settings, eyePos, timeSec, reducedMotion);
}

// 初期化
async function boot() {
  syncSettingsUI();
  updateFullscreenButton();
  bindUIEvents();
  await initLayers();
  requestAnimationFrame(animate);
}

boot();
