/**
 * Three.js によるホロステージのシーン構築・更新・マルチビューポート描画
 * - 画面表面の 7mm ドットグリッド
 * - 画面奥へ広がるジオラマ空間（内箱グリッド）
 * - 光の輪・接地影・アクスタ台座・ふわふわ浮遊
 * - 2Dイラストレイヤー（正面パース補正・深度ソート・メモリ解放）
 * - 折り目・角度合わせ用の校正ガイド（光の柱＋立方体フレーム）
 */

import * as THREE from 'three';
import { REF_EYE_DISTANCE_MM, clamp } from './config.js';
import { applyOffAxisCamera } from './projection.js';

// 放射グラデーションの柔らかい円テクスチャを生成（光輪・接地影用）
function createRadialGlowTexture(innerColor, midColor, outerColor) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, innerColor);
  g.addColorStop(0.55, midColor);
  g.addColorStop(1, outerColor);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 画面表面の 7mm 間隔ドットグリッドを作成するヘルパー
function buildSurfaceDotGrid(screens, spacingMm = 7) {
  const positions = [];
  const vr = new THREE.Vector3();
  const vu = new THREE.Vector3();
  const vn = new THREE.Vector3();
  const p = new THREE.Vector3();

  for (const s of screens) {
    const width = s.pa.distanceTo(s.pb);
    const height = s.pa.distanceTo(s.pc);
    vr.subVectors(s.pb, s.pa).normalize();
    vu.subVectors(s.pc, s.pa).normalize();
    vn.crossVectors(vr, vu).normalize();

    const cols = Math.floor(width / spacingMm);
    const rows = Math.floor(height / spacingMm);
    const offsetX = (width - cols * spacingMm) * 0.5;
    const offsetY = (height - rows * spacingMm) * 0.5;

    for (let iy = 0; iy <= rows; iy++) {
      const y = offsetY + iy * spacingMm;
      for (let ix = 0; ix <= cols; ix++) {
        const x = offsetX + ix * spacingMm;
        // 画面表面よりごくわずか奥（-0.15mm）に置いて Z ファイティングを避ける
        p.copy(s.pa)
          .addScaledVector(vr, x)
          .addScaledVector(vu, y)
          .addScaledVector(vn, -0.15);
        positions.push(p.x, p.y, p.z);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: 0x9db8ff,
    size: 1.6,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.renderOrder = -900;
  return pts;
}

// 画面の奥へ広がるジオラマ空間（内箱ライングリッド）を作成するヘルパー
function buildDioramaBox(geom) {
  const group = new THREE.Group();
  const halfW = geom.W / 2;
  const depth = Math.max(70, Math.min(130, geom.W * 0.95));
  const step = 14;
  const verts = [];

  const pushLine = (x1, y1, z1, x2, y2, z2) => {
    verts.push(x1, y1, z1, x2, y2, z2);
  };

  if (geom.mode === 'flat') {
    // 平面モード：画面（z=0）を窓として奥（z=-depth）に伸びる直方体ボックス
    const H = geom.H;
    // 奥行き方向のガイド線（左右の壁・床・天井）
    for (let x = -halfW; x <= halfW + 0.01; x += step) {
      pushLine(x, 0, 0, x, 0, -depth);
      pushLine(x, H, 0, x, H, -depth);
    }
    for (let y = 0; y <= H + 0.01; y += step) {
      pushLine(-halfW, y, 0, -halfW, y, -depth);
      pushLine(halfW, y, 0, halfW, y, -depth);
    }
    // 奥行きごとの枠線
    for (let z = -step; z >= -depth - 0.01; z -= step) {
      pushLine(-halfW, 0, z, halfW, 0, z);
      pushLine(-halfW, H, z, halfW, H, z);
      pushLine(-halfW, 0, z, -halfW, H, z);
      pushLine(halfW, 0, z, halfW, H, z);
    }
    // 最奥壁の格子
    for (let x = -halfW; x <= halfW + 0.01; x += step) {
      pushLine(x, 0, -depth, x, H, -depth);
    }
    for (let y = 0; y <= H + 0.01; y += step) {
      pushLine(-halfW, y, -depth, halfW, y, -depth);
    }
  } else {
    // 折りたたみモード：床（y=0）と上画面奥（z = -depth）に広がる空間グリッド
    const ceilingY = Math.max(geom.Ht * Math.sin(geom.thetaRad), 70);
    // 床の延長（z = 0 → -depth）
    for (let x = -halfW; x <= halfW + 0.01; x += step) {
      pushLine(x, 0, 0, x, 0, -depth);
    }
    for (let z = -step; z >= -depth - 0.01; z -= step) {
      pushLine(-halfW, 0, z, halfW, 0, z);
    }
    // 左右の奥壁（z = 0 → -depth、高さ ceilingY）
    for (let y = step; y <= ceilingY + 0.01; y += step) {
      pushLine(-halfW, y, 0, -halfW, y, -depth);
      pushLine(halfW, y, 0, halfW, y, -depth);
    }
    for (let z = -step; z >= -depth - 0.01; z -= step) {
      pushLine(-halfW, 0, z, -halfW, ceilingY, z);
      pushLine(halfW, 0, z, halfW, ceilingY, z);
    }
    // 最奥の壁（z = -depth）
    for (let x = -halfW; x <= halfW + 0.01; x += step) {
      pushLine(x, 0, -depth, x, ceilingY, -depth);
    }
    for (let y = 0; y <= ceilingY + 0.01; y += step) {
      pushLine(-halfW, y, -depth, halfW, y, -depth);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0x6f8de8,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.renderOrder = -950;
  group.add(lines);

  // 折り目の基準線（ヒンジ上に淡いアクセントライン）
  if (geom.mode === 'fold') {
    const hingeGeo = new THREE.BufferGeometry();
    hingeGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-halfW, 0.1, 0, halfW, 0.1, 0], 3)
    );
    const hingeMat = new THREE.LineBasicMaterial({
      color: 0xff7ab6,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const hingeLine = new THREE.Line(hingeGeo, hingeMat);
    hingeLine.renderOrder = -850;
    group.add(hingeLine);
  }

  return group;
}

// 折り目・角度合わせ用の校正ガイド（垂直な光の柱＋立方体フレーム）
function buildCalibrationGuide() {
  const group = new THREE.Group();

  // 垂直な光の柱（折り目をまたいで上下の画面にまたがって見える）
  const pillarGeo = new THREE.CylinderGeometry(1.1, 1.1, 90, 16);
  pillarGeo.translate(0, 45, 0);
  const pillarMat = new THREE.MeshBasicMaterial({
    color: 0xff7ab6,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const pillar = new THREE.Mesh(pillarGeo, pillarMat);
  pillar.renderOrder = 900;
  group.add(pillar);

  // 立方体ワイヤーフレーム（40 × 60 × 40 mm）
  const boxGeo = new THREE.BoxGeometry(40, 60, 40);
  boxGeo.translate(0, 30, 0);
  const edges = new THREE.EdgesGeometry(boxGeo);
  boxGeo.dispose();
  const frameMat = new THREE.LineBasicMaterial({
    color: 0x8ef2ff,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const frame = new THREE.LineSegments(edges, frameMat);
  frame.renderOrder = 901;
  group.add(frame);

  // 床面上の前後十字線（折り目とのつながり確認用）
  const crossGeo = new THREE.BufferGeometry();
  crossGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [-35, 0.2, 0, 35, 0.2, 0, 0, 0.2, -35, 0, 0.2, 35],
      3
    )
  );
  const crossMat = new THREE.LineBasicMaterial({
    color: 0xffe066,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const cross = new THREE.LineSegments(crossGeo, crossMat);
  cross.renderOrder = 902;
  group.add(cross);

  group.visible = false;
  return group;
}

// グループ配下のジオメトリ・マテリアル・テクスチャを安全に解放する
function disposeObjectTree(obj) {
  obj.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    }
  });
}

export class HoloStageRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x06070c, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera();
    this.camera.matrixAutoUpdate = false;

    // 共通の縦置き板ジオメトリ（幅1・高さ1、底辺を y=0 に配置）
    this.unitPlaneGeo = new THREE.PlaneGeometry(1, 1);
    this.unitPlaneGeo.translate(0, 0.5, 0);

    // ジオラマ背景・ドットグリッド格納用
    this.envGroup = new THREE.Group();
    this.scene.add(this.envGroup);
    this.dotGrid = null;
    this.dioramaBox = null;

    // 舞台グループ（光の輪・接地影・台座・レイヤー・校正ガイド）
    this.stageGroup = new THREE.Group();
    this.scene.add(this.stageGroup);

    this.layersGroup = new THREE.Group();
    this.stageGroup.add(this.layersGroup);

    this.layerEntries = []; // { id, mesh, material, texture, aspect, depth }

    this._initStageEffects();
    this.calGuide = buildCalibrationGuide();
    this.stageGroup.add(this.calGuide);

    this.cssWidth = 1;
    this.cssHeight = 1;
    this.lastGeomKey = '';
  }

  _initStageEffects() {
    // 1. 青い円の発光（床）
    const blueGlowTex = createRadialGlowTexture(
      'rgba(128, 172, 255, 0.42)',
      'rgba(104, 146, 255, 0.14)',
      'rgba(104, 146, 255, 0)'
    );
    const blueGlowGeo = new THREE.PlaneGeometry(2, 2);
    blueGlowGeo.rotateX(-Math.PI / 2);
    this.blueGlowMat = new THREE.MeshBasicMaterial({
      map: blueGlowTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.blueGlowMesh = new THREE.Mesh(blueGlowGeo, this.blueGlowMat);
    this.blueGlowMesh.position.y = 0.15;
    this.blueGlowMesh.renderOrder = -720;
    this.stageGroup.add(this.blueGlowMesh);

    // 2. ピンクの光の輪（明滅アニメーション対象）
    const ringGeo = new THREE.RingGeometry(0.92, 1.0, 64);
    ringGeo.rotateX(-Math.PI / 2);
    this.pinkRingMat = new THREE.MeshBasicMaterial({
      color: 0xff7ab6,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.pinkRingMesh = new THREE.Mesh(ringGeo, this.pinkRingMat);
    this.pinkRingMesh.position.y = 0.25;
    this.pinkRingMesh.renderOrder = -710;
    this.stageGroup.add(this.pinkRingMesh);

    // 外側の淡い補助リング
    const outerRingGeo = new THREE.RingGeometry(1.14, 1.17, 64);
    outerRingGeo.rotateX(-Math.PI / 2);
    this.outerRingMat = new THREE.MeshBasicMaterial({
      color: 0x9db8ff,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.outerRingMesh = new THREE.Mesh(outerRingGeo, this.outerRingMat);
    this.outerRingMesh.position.y = 0.2;
    this.outerRingMesh.renderOrder = -715;
    this.stageGroup.add(this.outerRingMesh);

    // 3. キャラ足元の柔らかい接地影（立体感・接地感を強める）
    const shadowTex = createRadialGlowTexture(
      'rgba(4, 5, 12, 0.65)',
      'rgba(4, 5, 12, 0.25)',
      'rgba(4, 5, 12, 0)'
    );
    const shadowGeo = new THREE.PlaneGeometry(1.3, 0.85);
    shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.Mesh(shadowGeo, this.shadowMat);
    this.shadowMesh.position.y = 0.35;
    this.shadowMesh.renderOrder = -705;
    this.stageGroup.add(this.shadowMesh);

    // 4. アクスタ台座（高さ 4mm の半透明円柱＋縁取り）
    this.pedestalGroup = new THREE.Group();
    const cylGeo = new THREE.CylinderGeometry(1, 1.03, 4, 48);
    cylGeo.translate(0, 2, 0);
    const cylMat = new THREE.MeshBasicMaterial({
      color: 0xb6ccff,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    const cylMesh = new THREE.Mesh(cylGeo, cylMat);
    cylMesh.renderOrder = -680;
    this.pedestalGroup.add(cylMesh);

    // 台座上面・下面の縁取りリング
    const rimGeo = new THREE.RingGeometry(0.95, 1.0, 64);
    rimGeo.rotateX(-Math.PI / 2);
    const topRimMat = new THREE.MeshBasicMaterial({
      color: 0xffa6d0,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const topRim = new THREE.Mesh(rimGeo, topRimMat);
    topRim.position.y = 4.05;
    topRim.renderOrder = -675;
    this.pedestalGroup.add(topRim);

    const botRimMat = new THREE.MeshBasicMaterial({
      color: 0x9db8ff,
      transparent: true,
      opacity: 0.4,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const botRim = new THREE.Mesh(rimGeo.clone(), botRimMat);
    botRim.position.y = 0.3;
    botRim.renderOrder = -676;
    this.pedestalGroup.add(botRim);

    this.stageGroup.add(this.pedestalGroup);
  }

  resize(cssWidth, cssHeight) {
    this.cssWidth = Math.max(1, cssWidth);
    this.cssHeight = Math.max(1, cssHeight);
    this.renderer.setSize(this.cssWidth, this.cssHeight, false);
  }

  /**
   * 画面幾何（サイズ・折り目・角度・モード）が変わったときにグリッドを再構築する
   */
  syncGeometry(geom, settings) {
    const key = [
      geom.mode,
      geom.W.toFixed(2),
      geom.Ht.toFixed(2),
      geom.Hb.toFixed(2),
      settings.fold.toFixed(2),
    ].join('|');

    if (key !== this.lastGeomKey) {
      this.lastGeomKey = key;
      if (this.dotGrid) {
        this.envGroup.remove(this.dotGrid);
        disposeObjectTree(this.dotGrid);
      }
      if (this.dioramaBox) {
        this.envGroup.remove(this.dioramaBox);
        disposeObjectTree(this.dioramaBox);
      }
      this.dotGrid = buildSurfaceDotGrid(geom.screens, 7);
      this.dioramaBox = buildDioramaBox(geom);
      this.envGroup.add(this.dotGrid);
      this.envGroup.add(this.dioramaBox);
    }

    if (this.dioramaBox) {
      this.dioramaBox.visible = Boolean(settings.box);
    }

    this.stageGroup.position.copy(geom.stageCenter);
    this.calGuide.visible = Boolean(settings.calGuide);
    this.pedestalGroup.visible = Boolean(settings.base);
  }

  /**
   * 表示レイヤー一覧をシーンへ反映する（古いテクスチャは確実に dispose）
   * @param {Array<{id: string, depth: number, source: HTMLCanvasElement|HTMLImageElement}>} layers
   */
  setLayers(layers) {
    // 既存レイヤーを解放
    for (const entry of this.layerEntries) {
      this.layersGroup.remove(entry.mesh);
      entry.material.dispose();
      entry.texture.dispose();
    }
    this.layerEntries = [];

    for (const item of layers) {
      const texture = new THREE.Texture(item.source);
      texture.needsUpdate = true;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;

      const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        alphaTest: 0.01,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      const mesh = new THREE.Mesh(this.unitPlaneGeo, material);
      const sw = item.source.naturalWidth || item.source.width || 1;
      const sh = item.source.naturalHeight || item.source.height || 1;
      const aspect = sw / sh;

      this.layersGroup.add(mesh);
      this.layerEntries.push({
        id: item.id,
        mesh,
        material,
        texture,
        aspect,
        depth: item.depth,
      });
    }
  }

  // 単一レイヤーの奥行きのみを軽量更新する
  updateLayerDepth(id, depth) {
    const entry = this.layerEntries.find((e) => e.id === id);
    if (entry) entry.depth = depth;
  }

  /**
   * 毎フレームのアニメーション・レイアウト更新とマルチパス描画
   */
  render(geom, settings, eyePos, timeSec, reducedMotion) {
    this.syncGeometry(geom, settings);

    // レイヤーの大きさと奥行き、パース補正を反映
    let maxLayerWidth = 30;
    for (const entry of this.layerEntries) {
      const baseH = settings.size;
      const baseW = baseH * entry.aspect;
      if (baseW > maxLayerWidth) maxLayerWidth = baseW;

      // 正面基準のパース補正：奥はわずかに大きく・手前はわずかに小さく配置して正面でのズレを防ぐ
      const perspScale = settings.perspComp
        ? clamp((REF_EYE_DISTANCE_MM - entry.depth) / REF_EYE_DISTANCE_MM, 0.55, 1.45)
        : 1.0;

      entry.mesh.scale.set(baseW * perspScale, baseH * perspScale, 1);
      entry.mesh.position.set(0, 0, entry.depth);
      entry.mesh.renderOrder = Math.round(entry.depth * 10);
    }

    // 光の輪・台座・接地影の半径（仕様 6.4 準拠）
    const ringRadius = Math.max(14, Math.min(maxLayerWidth * 0.42, geom.W * 0.45));
    this.blueGlowMesh.scale.set(ringRadius * 1.35, 1, ringRadius * 1.35);
    this.pinkRingMesh.scale.set(ringRadius, 1, ringRadius);
    this.outerRingMesh.scale.set(ringRadius, 1, ringRadius);
    this.pedestalGroup.scale.set(ringRadius * 0.88, 1, ringRadius * 0.88);
    this.shadowMesh.scale.set(ringRadius * 0.9, 1, ringRadius * 0.9);

    // 光の輪の明滅アニメーション
    const pulse = reducedMotion ? 0.65 : 0.48 + 0.32 * (0.5 + 0.5 * Math.sin(timeSec * 1.6));
    this.pinkRingMat.opacity = pulse;

    // 台座の持ち上げ（4mm）＋ ふわふわ浮遊（±3mm、周期 約4.4秒）
    const baseOffset = settings.base ? 4 : 0;
    const floatAmp = settings.float && !reducedMotion ? 3 : 0;
    const floatWave = floatAmp ? 3 + Math.sin(timeSec * ((Math.PI * 2) / 4.4)) * floatAmp : 0;
    this.layersGroup.position.y = baseOffset + floatWave;

    // 浮遊に合わせて接地影の濃さをわずかに変化させる
    this.shadowMat.opacity = settings.base ? 0.35 : clamp(0.68 - floatWave * 0.03, 0.3, 0.7);
    this.shadowMesh.position.y = settings.base ? 4.1 : 0.35;

    // 画面（1枚または2枚）ごとにオフアクシス投影で描画
    this.renderer.setScissorTest(false);
    this.renderer.clear();
    this.renderer.setScissorTest(true);
    for (const screen of geom.screens) {
      const { x, y, w, h } = screen.vp;
      this.renderer.setViewport(x, y, w, h);
      this.renderer.setScissor(x, y, w, h);

      const visible = applyOffAxisCamera(this.camera, screen, eyePos, 2, 4000);
      if (visible) {
        this.renderer.render(this.scene, this.camera);
      } else {
        this.renderer.clear();
      }
    }
    this.renderer.setScissorTest(false);
  }
}
