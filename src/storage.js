/**
 * IndexedDB（holostage / layers）への画像保存・復元と、
 * iOS Safari の WebGL メモリ枯渇を防ぐための画像リサイズ処理
 */

const DB_NAME = 'holostage';
const DB_VERSION = 1;
const STORE_NAME = 'layers';
const MAX_IMAGE_SIDE = 1024;

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

// 保存済みレイヤーを追加時刻順（t 昇順）で全件取得する
export async function getAllStoredLayers() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => (a.t || 0) - (b.t || 0));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

// レイヤー1件を保存（または上書き更新）する
export async function putStoredLayer(record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// レイヤー1件を削除する
export async function deleteStoredLayer(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// 保存済みレイヤーをすべて削除する（「サンプルに戻す」用）
export async function clearStoredLayers() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Blob を <img> として読み込むヘルパー
export function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

/**
 * 長辺が MAX_IMAGE_SIDE を超える画像のみ透過維持のまま縮小し、
 * iOS Safari での WebGL テクスチャメモリ消費を抑える
 */
export async function normalizeImageBlob(file) {
  const img = await loadImageFromBlob(file);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;

  if (!w || !h) {
    throw new Error('画像のサイズを取得できませんでした');
  }

  // 既定サイズ以内なら元データをそのまま保持
  if (Math.max(w, h) <= MAX_IMAGE_SIDE) {
    return { blob: file, width: w, height: h };
  }

  const ratio = MAX_IMAGE_SIDE / Math.max(w, h);
  const nw = Math.max(1, Math.round(w * ratio));
  const nh = Math.max(1, Math.round(h * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = nw;
  canvas.height = nh;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, nw, nh);

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('画像の変換に失敗しました'));
    }, 'image/png');
  });

  return { blob, width: nw, height: nh };
}
