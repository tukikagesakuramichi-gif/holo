/**
 * 座標系・物理サイズ換算・Kooima の一般化透視投影（オフアクシス投影）
 *
 * 座標系（右手系・単位 mm）：
 * - 原点：折り目（ヒンジ）の中央（平面モードでは画面下端中央）
 * - x：右、y：上、z：見る人の方向
 */

import * as THREE from 'three';

const _vr = new THREE.Vector3();
const _vu = new THREE.Vector3();
const _vn = new THREE.Vector3();
const _va = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _vc = new THREE.Vector3();
const _basis = new THREE.Matrix4();

/**
 * 現在の画面サイズと設定から、物理寸法（mm）と上下画面の幾何を計算する
 */
export function computeStageGeometry(cssWidth, cssHeight, settings) {
  const scale = settings.scale;
  const W = cssWidth * scale;

  if (settings.mode === 'flat') {
    // 1画面（平面）モード：画面全体を垂直な1枚の窓として扱う
    const H = cssHeight * scale;
    const u = new THREE.Vector3(0, 1, 0);
    const n = new THREE.Vector3(0, 0, 1);

    const pa = new THREE.Vector3(-W / 2, 0, 0);
    const pb = new THREE.Vector3(W / 2, 0, 0);
    const pc = new THREE.Vector3(-W / 2, H, 0);

    return {
      mode: 'flat',
      W,
      H,
      Ht: H,
      Hb: Math.max(40, H * 0.45),
      foldPx: cssHeight,
      thetaRad: Math.PI / 2,
      u,
      n,
      stageCenter: new THREE.Vector3(0, H * 0.16, 0),
      screens: [
        {
          id: 'main',
          pa,
          pb,
          pc,
          // WebGL setViewport / setScissor 用の左下基準座標（CSS px）
          vp: { x: 0, y: 0, w: cssWidth, h: cssHeight },
        },
      ],
    };
  }

  // 2画面（折りたたみ L字）モード（ビューポート境界の 1px 隙間を防ぐため整数 px に丸める）
  const foldPx = Math.round(cssHeight * (settings.foldPos / 100));
  const topPx = Math.max(1, foldPx);
  const botPx = Math.max(1, cssHeight - topPx);

  const Ht = topPx * scale;
  const Hb = botPx * scale;

  const thetaRad = THREE.MathUtils.degToRad(settings.fold);
  // 上の画面の「上」方向（θ=90° で真上、θ>90° で奥へ倒れ、θ=180° で全開）
  const u = new THREE.Vector3(0, Math.sin(thetaRad), Math.cos(thetaRad));
  // 上の画面の法線（見る人側）
  const n = new THREE.Vector3(0, -Math.cos(thetaRad), Math.sin(thetaRad));

  // 上の画面（壁）
  const topPa = new THREE.Vector3(-W / 2, 0, 0);
  const topPb = new THREE.Vector3(W / 2, 0, 0);
  const topPc = topPa.clone().addScaledVector(u, Ht);

  // 下の画面（床）：手前の辺が画面の下、折り目側が画面の上
  const botPa = new THREE.Vector3(-W / 2, 0, Hb);
  const botPb = new THREE.Vector3(W / 2, 0, Hb);
  const botPc = new THREE.Vector3(-W / 2, 0, 0);

  // 舞台の前後中心（下の画面の奥行き Hb に対する割合）
  const stageZ = Hb * (settings.zpos / 100);

  return {
    mode: 'fold',
    W,
    H: Ht + Hb,
    Ht,
    Hb,
    foldPx,
    thetaRad,
    u,
    n,
    stageCenter: new THREE.Vector3(0, 0, stageZ),
    screens: [
      {
        id: 'top',
        pa: topPa,
        pb: topPb,
        pc: topPc,
        // WebGL のビューポートは左下原点なので、上画面は y = botPx から高さ topPx
        vp: { x: 0, y: botPx, w: cssWidth, h: topPx },
      },
      {
        id: 'bottom',
        pa: botPa,
        pb: botPb,
        pc: botPc,
        // 下画面は y = 0 から高さ botPx
        vp: { x: 0, y: 0, w: cssWidth, h: botPx },
      },
    ],
  };
}

/**
 * カメラ座標系の推定値 (X, Y, d) をワールド座標系の目の位置 pe（mm）へ変換する
 */
export function cameraOffsetToWorldEye(X, Y, d, geom, settings, out = new THREE.Vector3()) {
  if (geom.mode === 'flat') {
    // 平面モードではカメラは画面上端付近（折り目原点から camH だが画面高さを上限目安に）
    const camY = Math.min(geom.H, settings.camH);
    return out.set(settings.camX + X, camY + Y, d);
  }

  // 折りたたみモード：カメラ位置 = (camX, 0, 0) + u * camH
  out.set(settings.camX, 0, 0);
  out.addScaledVector(geom.u, settings.camH);
  // 目の位置 = カメラ位置 + X * x̂ + Y * u + d * n
  out.x += X;
  out.addScaledVector(geom.u, Y);
  out.addScaledVector(geom.n, d);
  return out;
}

/**
 * ドラッグ操作用の球面角度（yaw, pitch）から仮想の目の位置 pe（mm）を計算する
 */
export function orbitAnglesToWorldEye(yawDeg, pitchDeg, distMm, geom, out = new THREE.Vector3()) {
  const yaw = THREE.MathUtils.degToRad(yawDeg);
  const pitch = THREE.MathUtils.degToRad(pitchDeg);
  const center = geom.stageCenter;

  // 平面モードでは少し高めの中心を正面から見る
  const cy = geom.mode === 'flat' ? center.y + 30 : center.y + 25;
  const cz = center.z;

  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);

  return out.set(
    distMm * cosP * sinY,
    cy + distMm * sinP,
    cz + distMm * cosP * cosY
  );
}

/**
 * Kooima の一般化透視投影で Three.js カメラの view / projection 行列を更新する
 * 視点が画面の裏側（d <= 0.5mm）にある場合は false を返す
 */
export function applyOffAxisCamera(camera, screen, eyePos, near = 2, far = 4000) {
  const { pa, pb, pc } = screen;

  // 画面ローカル基底（vr: 右, vu: 上, vn: 法線＝見る人側）
  _vr.subVectors(pb, pa).normalize();
  _vu.subVectors(pc, pa).normalize();
  _vn.crossVectors(_vr, _vu).normalize();

  // 目から画面の3隅へのベクトル
  _va.subVectors(pa, eyePos);
  _vb.subVectors(pb, eyePos);
  _vc.subVectors(pc, eyePos);

  // 目から画面平面までの垂直距離（見る人側なら正）
  const rawD = -_va.dot(_vn);
  if (rawD <= 0.5) {
    return false;
  }
  const d = Math.max(2, rawD);

  // near クリップ平面上の非対称視錐台境界
  const scale = near / d;
  const l = _vr.dot(_va) * scale;
  const r = _vr.dot(_vb) * scale;
  const b = _vu.dot(_va) * scale;
  const t = _vu.dot(_vc) * scale;

  // Three.js の makePerspective は (left, right, top, bottom, near, far) 順
  camera.projectionMatrix.makePerspective(l, r, t, b, near, far);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

  // 回転基底 (vr, vu, vn) を位置 eyePos に置いたワールド行列とその逆行列（ビュー行列）
  _basis.makeBasis(_vr, _vu, _vn);
  _basis.setPosition(eyePos);

  camera.matrixAutoUpdate = false;
  camera.matrixWorld.copy(_basis);
  camera.matrixWorldInverse.copy(_basis).invert();
  camera.position.copy(eyePos);

  return true;
}
