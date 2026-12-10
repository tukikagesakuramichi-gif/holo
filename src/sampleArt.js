/**
 * サンプルイラスト「ほしねこ」（512×640・3レイヤー透過PNG相当）を
 * Canvas 2D でプログラム生成するモジュール
 */

const ART_W = 512;
const ART_H = 640;

function createCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = ART_W;
  canvas.height = ART_H;
  return canvas;
}

// 4芒星のきらめきを描画するヘルパー
function drawSparkle(ctx, cx, cy, r, color, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx, cy, cx + r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy + r);
  ctx.quadraticCurveTo(cx, cy, cx - r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy - r);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// 5芒星を描画するヘルパー
function drawStar(ctx, cx, cy, outerR, innerR, color, strokeColor = null) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = (i * Math.PI) / 5 - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    const x = cx + Math.cos(rad) * r;
    const y = cy + Math.sin(rad) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (strokeColor) {
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.restore();
}

// 小花を描画するヘルパー
function drawFlower(ctx, cx, cy, petalR, color, centerColor) {
  ctx.save();
  ctx.fillStyle = color;
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * petalR * 0.85, cy + Math.sin(a) * petalR * 0.85, petalR * 0.65, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = centerColor;
  ctx.beginPath();
  ctx.arc(cx, cy, petalR * 0.48, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// レイヤー1：背景（月と星、ピンクの光輪）
function renderBackgroundLayer() {
  const canvas = createCanvas();
  const ctx = canvas.getContext('2d');

  // 淡いピンクと青紫の光輪
  const halo = ctx.createRadialGradient(256, 300, 30, 256, 300, 220);
  halo.addColorStop(0, 'rgba(255, 138, 198, 0.45)');
  halo.addColorStop(0.55, 'rgba(130, 155, 255, 0.24)');
  halo.addColorStop(1, 'rgba(130, 155, 255, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(256, 300, 220, 0, Math.PI * 2);
  ctx.fill();

  // 光輪の細いリング
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 160, 212, 0.72)';
  ctx.lineWidth = 4;
  ctx.shadowColor = '#ff7ab6';
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.arc(256, 295, 168, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(157, 184, 255, 0.45)';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 10]);
  ctx.beginPath();
  ctx.arc(256, 295, 188, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 三日月（右上）
  ctx.save();
  ctx.shadowColor = '#ffe48f';
  ctx.shadowBlur = 24;
  ctx.fillStyle = '#fff0b3';
  ctx.beginPath();
  ctx.arc(356, 156, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(378, 140, 48, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 背景の星々
  const stars = [
    [136, 152, 16, '#ffe599'],
    [102, 238, 10, '#c7d8ff'],
    [408, 252, 12, '#ffd1eb'],
    [138, 396, 11, '#ffe599'],
    [388, 376, 14, '#c7d8ff'],
    [220, 112, 9, '#ffffff'],
  ];
  for (const [x, y, r, col] of stars) {
    drawSparkle(ctx, x, y, r, col, 0.92);
  }
  drawStar(ctx, 162, 194, 15, 7, '#ffe694');

  return canvas;
}

// レイヤー2：本体（白い猫・星のペンダント）
function renderCatLayer() {
  const canvas = createCanvas();
  const ctx = canvas.getContext('2d');

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const outline = '#3a3556';

  // しっぽ（体の後ろ側）
  ctx.save();
  ctx.strokeStyle = outline;
  ctx.lineWidth = 28;
  ctx.beginPath();
  ctx.moveTo(314, 520);
  ctx.bezierCurveTo(405, 515, 424, 426, 378, 386);
  ctx.stroke();

  ctx.strokeStyle = '#f8f8ff';
  ctx.lineWidth = 20;
  ctx.stroke();
  ctx.restore();

  // 体（座っているシルエット）
  const bodyGrad = ctx.createLinearGradient(256, 340, 256, 590);
  bodyGrad.addColorStop(0, '#ffffff');
  bodyGrad.addColorStop(1, '#e6ebff');

  ctx.fillStyle = bodyGrad;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(182, 410);
  ctx.bezierCurveTo(156, 470, 162, 578, 210, 588);
  ctx.lineTo(302, 588);
  ctx.bezierCurveTo(350, 578, 356, 470, 330, 410);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // お腹のふっくらハイライト
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.beginPath();
  ctx.ellipse(256, 512, 44, 54, 0, 0, Math.PI * 2);
  ctx.fill();

  // 前足（左右）
  for (const dir of [-1, 1]) {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.ellipse(256 + dir * 28, 566, 22, 26, dir * 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // 耳（左右）
  const drawEar = (dir) => {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(256 + dir * 32, 216);
    ctx.lineTo(256 + dir * 94, 152);
    ctx.quadraticCurveTo(256 + dir * 110, 214, 256 + dir * 98, 268);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 耳の内側（ピンク）
    ctx.fillStyle = '#ffb3d9';
    ctx.beginPath();
    ctx.moveTo(256 + dir * 46, 216);
    ctx.lineTo(256 + dir * 86, 174);
    ctx.quadraticCurveTo(256 + dir * 94, 212, 256 + dir * 84, 248);
    ctx.closePath();
    ctx.fill();
  };
  drawEar(-1);
  drawEar(1);

  // 頭（まるい輪郭）
  const headGrad = ctx.createRadialGradient(242, 270, 20, 256, 304, 130);
  headGrad.addColorStop(0, '#ffffff');
  headGrad.addColorStop(0.82, '#f5f6ff');
  headGrad.addColorStop(1, '#dfe5ff');

  ctx.fillStyle = headGrad;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.ellipse(256, 304, 114, 98, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // ほっぺのチーク
  for (const dir of [-1, 1]) {
    const blush = ctx.createRadialGradient(256 + dir * 68, 332, 2, 256 + dir * 68, 332, 24);
    blush.addColorStop(0, 'rgba(255, 132, 186, 0.55)');
    blush.addColorStop(1, 'rgba(255, 132, 186, 0)');
    ctx.fillStyle = blush;
    ctx.beginPath();
    ctx.arc(256 + dir * 68, 332, 24, 0, Math.PI * 2);
    ctx.fill();
  }

  // 大きな瞳（左右）
  for (const dir of [-1, 1]) {
    const ex = 256 + dir * 44;
    const ey = 304;

    const eyeGrad = ctx.createLinearGradient(ex, ey - 24, ex, ey + 24);
    eyeGrad.addColorStop(0, '#2a2459');
    eyeGrad.addColorStop(0.65, '#4b55b8');
    eyeGrad.addColorStop(1, '#8ea8ff');

    ctx.fillStyle = eyeGrad;
    ctx.beginPath();
    ctx.ellipse(ex, ey, 20, 25, 0, 0, Math.PI * 2);
    ctx.fill();

    // 瞳のハイライト
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex - 6, ey - 9, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ex + 7, ey + 7, 3.8, 0, Math.PI * 2);
    ctx.fill();

    // 瞳の中の小さな星
    drawSparkle(ctx, ex + 5, ey - 6, 4.5, '#ffe89c', 0.9);
  }

  // 鼻と口（ω）
  ctx.fillStyle = '#ff85ba';
  ctx.beginPath();
  ctx.ellipse(256, 326, 6, 4.2, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = outline;
  ctx.lineWidth = 3.6;
  ctx.beginPath();
  ctx.moveTo(238, 337);
  ctx.quadraticCurveTo(247, 347, 256, 336);
  ctx.quadraticCurveTo(265, 347, 274, 337);
  ctx.stroke();

  // ひげ
  ctx.strokeStyle = 'rgba(58, 53, 86, 0.55)';
  ctx.lineWidth = 2.6;
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(256 + dir * 82, 318);
    ctx.lineTo(256 + dir * 114, 312);
    ctx.moveTo(256 + dir * 84, 332);
    ctx.lineTo(256 + dir * 116, 336);
    ctx.stroke();
  }

  // 首輪（リボン）
  ctx.strokeStyle = '#ff6aa8';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(256, 338, 76, 0.34 * Math.PI, 0.66 * Math.PI);
  ctx.stroke();

  // 星のペンダント
  ctx.save();
  ctx.shadowColor = '#ffd866';
  ctx.shadowBlur = 12;
  drawStar(ctx, 256, 434, 24, 11, '#ffe066', '#d99326');
  ctx.restore();

  ctx.restore();
  return canvas;
}

// レイヤー3：前景（きらきら・小花）
function renderForegroundLayer() {
  const canvas = createCanvas();
  const ctx = canvas.getContext('2d');

  // 舞い散る小花
  drawFlower(ctx, 118, 488, 18, '#ff99cc', '#fff2a6');
  drawFlower(ctx, 396, 466, 15, '#ffb8dc', '#fff2a6');
  drawFlower(ctx, 152, 206, 12, '#ffcce6', '#fff6bd');
  drawFlower(ctx, 384, 294, 11, '#b8ceff', '#ffffff');

  // 手前のきらきら光点
  const sparkles = [
    [108, 326, 20, '#ffffff', 0.95],
    [408, 358, 22, '#ffe89c', 0.95],
    [354, 532, 16, '#ffb5da', 0.9],
    [164, 548, 15, '#c7dcff', 0.9],
    [256, 134, 18, '#ffe89c', 0.92],
    [336, 204, 12, '#ffffff', 0.85],
    [176, 438, 11, '#ff9fd0', 0.85],
  ];
  for (const [x, y, r, col, a] of sparkles) {
    drawSparkle(ctx, x, y, r, col, a);
  }

  // 淡い光の玉ボケ
  const bokeh = [
    [94, 412, 18, 'rgba(255, 150, 204, 0.35)'],
    [418, 214, 14, 'rgba(164, 194, 255, 0.35)'],
    [200, 572, 12, 'rgba(255, 232, 156, 0.35)'],
    [328, 566, 16, 'rgba(255, 140, 198, 0.3)'],
  ];
  for (const [x, y, r, col] of bokeh) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  return canvas;
}

/**
 * ほしねこ 3レイヤーを配列で返す
 */
export function buildSampleLayers() {
  return [
    {
      id: 'sample-bg',
      name: '背景（月と光輪）',
      depth: -32,
      isSample: true,
      source: renderBackgroundLayer(),
    },
    {
      id: 'sample-body',
      name: 'ほしねこ（本体）',
      depth: 0,
      isSample: true,
      source: renderCatLayer(),
    },
    {
      id: 'sample-fg',
      name: '前景（きらきら・花）',
      depth: 24,
      isSample: true,
      source: renderForegroundLayer(),
    },
  ];
}
