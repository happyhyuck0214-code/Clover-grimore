// 클로버 그리모어 — 2D(2.5D) 폴백 렌더러
//
// WebGL 컨텍스트를 아예 열 수 없는 기기에서도 게임을 끝까지 플레이하기 위한 경로다.
// (구형 안드로이드 WebView, GPU 블랙리스트, 하드웨어 가속이 꺼진 브라우저, 원격 데스크톱 등)
//
// three.js는 여전히 쓴다. WebGL만 못 쓰는 것이므로 Vector3·PerspectiveCamera의 수학은 그대로
// 쓸 수 있다. 월드 좌표를 PerspectiveCamera로 투영해 2.5D 원근을 유지하고,
// 캐릭터·건물·슬라임은 네모 블록으로 Canvas 2D에 그린다. (WebGL 텍스처/셰이더 없음)
//
// game.js가 World에게 요구하는 인터페이스(생성자, player, obstacles, slimes, castRing,
// setPlayerPosition, playCast, castBolt, castNova, update, updateCamera, render,
// setRemotePlayers, onDamage/onPlayerHit/onSlimeDie)를 3D 버전과 똑같이 제공한다.

import * as THREE from './three.module.js';
import { ATTRIBUTES, BODY_TYPES, SKIN_TONES, HAIR_COLORS, elementMultiplier } from './data.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const _p = new THREE.Vector3();
const _q = new THREE.Vector3();

// ───────── 색 유틸 ─────────
// sRGB 값 그대로 밝기를 올리고 내린다. (three.js Color는 작업 공간이 선형이라
// 어두운 색을 -0.2 하면 새까맣게 죽는다)
function shade(hex, amount) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  if (Number.isNaN(n)) return hex;
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  l = Math.max(0, Math.min(1, l + amount));
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const to = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
  return '#' + to(hue(h + 1 / 3)) + to(hue(h)) + to(hue(h - 1 / 3));
}

function rgba(hex, a) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  if (Number.isNaN(n)) return 'rgba(255,255,255,' + a + ')';
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
}

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
function normAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}
function rng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ───────── 도형 유틸 ─────────
function box(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function ellipseFill(ctx, x, y, rx, ry, color) {
  if (rx <= 0 || ry <= 0) return;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fill();
}

function polyFill(ctx, pts, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fill();
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
  ctx.fill();
}

function roundBox(ctx, x, y, w, h, r, color) {
  ctx.fillStyle = color;
  roundRect(ctx, x, y, w, h, r);
}

function label(ctx, cx, cy, text, opts) {
  const o = opts || {};
  const size = Math.max(9, Math.min(13, o.size || 12));
  ctx.font = 'bold ' + size + 'px Pretendard, -apple-system, sans-serif';
  const w = ctx.measureText(text).width + size * 1.1;
  const h = size * 1.75;
  // 화면 밖으로 넘치지 않게 가운데를 당긴다
  const W = o.w || 0;
  let x = cx;
  if (W > 0 && w + 8 < W) x = Math.min(Math.max(cx, w / 2 + 4), W - w / 2 - 4);
  ctx.globalAlpha = o.alpha == null ? 1 : o.alpha;
  roundBox(ctx, x - w / 2, cy - h / 2, w, h, h / 2, o.bg || 'rgba(255,243,207,.92)');
  ctx.fillStyle = o.color || '#3a2a18';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, x, cy + 0.5);
  ctx.globalAlpha = 1;
}

// ───────── 2D 렌더러 (WebGLRenderer 대체) ─────────
export class Renderer2D {
  constructor(canvas) {
    let ctx = null;
    let drawTarget = canvas;
    try {
      ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
    } catch (e) {
      ctx = null; // 이미 WebGL 컨텍스트가 붙은 캔버스는 2D 컨텍스트를 만들지 못한다
    }
    if (!ctx) {
      // 3D로 시작했다가 중간에 2D로 갈아타는 경우, #view에는 이미 WebGL 컨텍스트가 붙어 있어
      // getContext('2d')가 null이다. 그 위에 그리는 캔버스를 하나 더 얹고,
      // 크기와 입력은 원래 캔버스가 계속 받는다(포인터 이벤트는 원래 캔버스에 연결되어 있다).
      const overlay = document.createElement('canvas');
      overlay.id = 'view2d';
      overlay.setAttribute('aria-hidden', 'true');
      overlay.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;z-index:0;pointer-events:none;';
      if (canvas && canvas.parentNode) canvas.parentNode.insertBefore(overlay, canvas.nextSibling);
      drawTarget = overlay;
      ctx = overlay.getContext('2d');
      if (!ctx) throw new Error('2D 캔버스 컨텍스트를 열지 못했습니다.');
    }
    this.canvas = drawTarget;   // 그리는 캔버스
    this.domElement = canvas;   // 크기·입력의 기준이 되는 원래 캔버스
    this.ctx = ctx;
    this.is2D = true;
    this.width = Math.max(1, canvas.clientWidth || window.innerWidth || 360);
    this.height = Math.max(1, canvas.clientHeight || window.innerHeight || 640);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.apply();
  }
  apply() {
    const w = Math.max(1, Math.round(this.width));
    const h = Math.max(1, Math.round(this.height));
    this.canvas.width = Math.max(1, Math.round(w * this.dpr));
    this.canvas.height = Math.max(1, Math.round(h * this.dpr));
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.textBaseline = 'middle';
    this.ctx.textAlign = 'center';
  }
  setSize(w, h) {
    this.width = Math.max(1, Math.round(w || this.width));
    this.height = Math.max(1, Math.round(h || this.height));
    this.apply();
  }
  setPixelRatio(r) { this.dpr = Math.min(Math.max(1, r || 1), 2); this.apply(); }
  // 3D 경로에서 쓰는 scene/camera 렌더 호출은 이 모드에서 쓰이지 않는다.
  render() {}
  getContext() { return this.ctx; }
  dispose() { this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); }
}

// ───────── 투영 ─────────
class View {
  constructor(renderer) {
    this.renderer = renderer;
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 400);
    this.camera.position.set(0, 2.6, 12);
    this.fov = null; // 고정 fov가 필요한 화면(미리보기 30, 도입 55)에서 지정한다
  }
  get W() { return this.renderer.width; }
  get H() { return this.renderer.height; }
  sync() {
    const cam = this.camera;
    cam.aspect = this.W / Math.max(1, this.H);
    cam.fov = this.fov || (cam.aspect < 1 ? 64 : 55);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }
  project(x, y, z, out) {
    const cam = this.camera;
    const res = out || {};
    _p.set(x, y, z).project(cam);
    _q.set(x, y, z);
    const dist = _q.distanceTo(cam.position);
    res.x = (_p.x * 0.5 + 0.5) * this.W;
    res.y = (-_p.y * 0.5 + 0.5) * this.H;
    res.dist = dist;
    res.scale = this.H / (2 * Math.tan(cam.fov * 0.5 * DEG) * Math.max(0.4, dist));
    res.behind = _p.z > 1;
    return res;
  }
  // 마우스/터치 yaw·pitch·dist로 카메라를 플레이어 뒤에 둔다 (3D World.updateCamera와 같은 식)
  // py: 플레이어가 뜬 높이(점프) · shiftLock: 카메라를 오른쪽 어깨만큼 나란히 비킨다
  follow(px, pz, yaw, pitch, dist, lerp, py, shiftLock) {
    const cam = this.camera;
    const ty = 1.5 + (py || 0) * 0.45;
    let tx = px, tz = pz;
    if (shiftLock) {
      const off = Math.min(1.15, dist * 0.15);
      tx += -Math.cos(yaw) * off;
      tz += Math.sin(yaw) * off;
    }
    const ox = Math.sin(yaw) * Math.cos(pitch) * -dist;
    const oy = Math.sin(pitch) * dist + 0.55;
    const oz = Math.cos(yaw) * Math.cos(pitch) * -dist;
    const k = lerp == null ? 1 : lerp;
    const nx = tx + ox;
    const ny = Math.max(0.6, ty + oy);
    const nz = tz + oz;
    cam.position.x += (nx - cam.position.x) * k;
    cam.position.y += (ny - cam.position.y) * k;
    cam.position.z += (nz - cam.position.z) * k;
    cam.lookAt(tx, ty, tz);
    this.sync();
  }
  // 지면에 그린 원이 화면에서 얼마나 찌그러지는지 (pitch가 클수록 둥글다)
  get squash() {
    const p = this.pitch == null ? 0.32 : this.pitch;
    return Math.max(0.16, Math.min(0.92, Math.sin(p + 0.1)));
  }
}

function drawSkyGround(ctx, view) {
  const W = view.W, H = view.H;
  const cam = view.camera;
  // 카메라 정면(y축 성분 제거)으로 안개가 끝나는 거리의 지면 점을 투영해 지평선 높이를 얻는다.
  _q.set(0, 0, -1).applyQuaternion(cam.quaternion);
  const fl = Math.hypot(_q.x, _q.z) || 1;
  const hz = view.project(cam.position.x + (_q.x / fl) * 150, cam.position.y, cam.position.z + (_q.z / fl) * 150);
  let hy = hz.behind ? H * 0.36 : hz.y;
  if (!Number.isFinite(hy)) hy = H * 0.36;
  hy = Math.max(-H * 0.5, Math.min(H * 1.5, hy));

  if (hy > 0) {
    const sky = ctx.createLinearGradient(0, hy - H, 0, hy);
    sky.addColorStop(0, '#7fbfe6');
    sky.addColorStop(0.75, '#b9dcf2');
    sky.addColorStop(1, '#e2f1fb');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, Math.min(H, hy));
  }
  if (hy < H) {
    const top = Math.max(0, hy);
    const gnd = ctx.createLinearGradient(0, hy, 0, H);
    gnd.addColorStop(0, '#93c07a');
    gnd.addColorStop(0.3, '#7fb069');
    gnd.addColorStop(1, '#5b8a4c');
    ctx.fillStyle = gnd;
    ctx.fillRect(0, top, W, H - top);
    // 안개 — 3D의 scene.fog와 같은 느낌으로 먼 지평선을 하늘색에 섞는다
    if (hy > -H * 0.2) {
      const fog = ctx.createLinearGradient(0, hy, 0, hy + H * 0.22);
      fog.addColorStop(0, 'rgba(226,241,251,.85)');
      fog.addColorStop(1, 'rgba(226,241,251,0)');
      ctx.fillStyle = fog;
      ctx.fillRect(0, Math.max(0, hy), W, H * 0.22);
    }
  }
  return hy;
}

// ───────── 블럭 캐릭터 ─────────
// 발 위치 (sx, sy)를 기준으로 그린다. u = 1 월드 단위당 픽셀.
function drawAvatar(ctx, sx, sy, u, cfg, o) {
  const op = o || {};
  const facing = op.facing || 'front';
  const swing = Math.max(-1, Math.min(1, op.swing || 0));
  const bob = op.bob || 0;
  const raise = clamp01(op.raise || 0);
  const turn = Math.max(-1, Math.min(1, op.turn || 0));
  const alpha = op.alpha == null ? 1 : op.alpha;
  const airLift = Math.max(0, op.lift || 0);   // 점프로 발이 뜬 픽셀 (그림자는 지면에 남는다)
  const bt = BODY_TYPES[cfg.body] || BODY_TYPES[1];
  const H = 2.0 * u * bt.scale;
  if (H < 3) return;
  const style = cfg.hairStyle | 0;

  const cloth = cfg.cloth || '#2f5f8f';
  const cDark = shade(cloth, -0.2);
  const cLight = shade(cloth, 0.14);
  const skin = SKIN_TONES[cfg.skin] || SKIN_TONES[0];
  const skinD = shade(skin, -0.14);
  const hair = HAIR_COLORS[cfg.hairColor] || HAIR_COLORS[0];
  const hairD = shade(hair, -0.14);
  const bookColor = cfg.bookColor || '#3c6a4a';

  const legH = H * 0.34;
  const legW = H * 0.12;
  const torH = H * 0.31;
  const torW = H * 0.31;
  const armW = H * 0.10;
  const armH = H * 0.27;
  const headH = H * 0.27 * (bt.head || 1);
  const headW = headH * 1.02;
  const bodyY = sy - airLift;   // 몸의 발 높이 — 그림자만 지면(sy)에 둔다
  const hipY = bodyY - legH - bob;
  const torTopY = hipY - torH * 0.94;
  const shoulderY = torTopY + torH * 0.12;
  const headTopY = torTopY - headH * 0.94;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(sx, 0);
  if (facing === 'left') ctx.scale(-1, 1);
  const side = facing === 'left' || facing === 'right';
  const back = facing === 'back';

  // 발밑 그림자 — 뜬 만큼 작고 옅어진다
  {
    const k = clamp01(1 - airLift / (H * 2.2));
    const sh = 0.55 + 0.45 * k;
    ellipseFill(ctx, 0, sy, H * 0.19 * sh, H * 0.055 * sh, 'rgba(16,26,16,' + (0.24 * (0.35 + 0.65 * k)).toFixed(3) + ')');
  }

  // 뒤로 흐르는 머리 — 몸통 뒤에 깔린다
  if (style === 5) {
    box(ctx, -headW * 0.5, headTopY + headH * 0.4, headW * 1.0, headH * 1.35, hairD);
  } else if (style === 3) {
    box(ctx, headW * 0.08, headTopY - headH * 0.22, headW * 0.4, headH * 0.38, hairD);
  }

  // 다리
  const lift = swing > 0 ? 1 : -1;
  const legGap = legW * 0.3;
  for (let i = 0; i < 2; i++) {
    const dir = i === 0 ? -1 : 1;
    const off = -swing * H * 0.05 * dir;
    const up = Math.max(0, lift * dir) * Math.abs(swing) * H * 0.03;
    const lx = i === 0 ? -(legW + legGap * 0.5) : legGap * 0.5;
    box(ctx, lx + off, hipY - up, legW, legH, i === 0 ? cDark : cloth);
    // 신발
    box(ctx, lx + off - legW * 0.08, hipY + legH - up - H * 0.035, legW * 1.16, H * 0.038, '#43301f');
  }

  // 뒤쪽 팔 (왼팔)
  const armSwing = -swing * H * 0.05;
  if (raise < 0.5) {
    box(ctx, -torW * 0.5 - armW * 0.82, shoulderY + armSwing, armW, armH, cDark);
    box(ctx, -torW * 0.5 - armW * 0.82, shoulderY + armH + armSwing - H * 0.01, armW, armW * 1.1, skinD);
  }

  // 몸통
  box(ctx, -torW / 2, torTopY, torW, torH, cloth);
  box(ctx, -torW / 2, torTopY + torH * 0.05, torW * 0.16, torH * 0.9, cLight); // 앞 여밈
  box(ctx, -torW * 0.56, torTopY + torH * 0.72, torW * 1.12, torH * 0.11, '#4a3423'); // 벨트
  box(ctx, -torW * 0.1, torTopY + torH * 0.7, torW * 0.2, torH * 0.15, '#d8b45a');   // 버클
  if (back) box(ctx, -torW * 0.4, torTopY + torH * 0.55, torW * 0.8, torH * 0.45, shade(cloth, -0.12)); // 로브 자락(등)
  box(ctx, -torW * 0.54, torTopY - torH * 0.02, torW * 1.08, torH * 0.12, cLight); // 옷깃

  // 앞쪽 팔 (오른팔) — 시전하면 위로 든다
  const rx = torW * 0.5 + armW * 0.02;
  if (raise > 0.05) {
    const upLen = armH * (0.4 + raise * 0.7);
    box(ctx, rx - armW * 0.2, shoulderY - upLen, armW, upLen, cloth);
    box(ctx, rx - armW * 0.35, shoulderY - upLen - armW * 0.9, armW * 1.4, armW * 1.1, skin);
  } else {
    box(ctx, rx, shoulderY - armSwing, armW, armH, cloth);
    box(ctx, rx, shoulderY + armH - armSwing - H * 0.01, armW, armW * 1.1, skin);
  }

  // 마도서 (왼손)
  if (raise < 0.6) {
    const bx = -torW * 0.5 - armW * 1.45;
    const by = shoulderY + armH * 0.7 + armSwing;
    box(ctx, bx, by, armW * 1.25, armH * 0.62, bookColor);
    box(ctx, bx + armW * 0.18, by + armH * 0.06, armW * 0.5, armH * 0.5, '#efe3c4');
  }

  // 목
  box(ctx, -headW * 0.16, torTopY - headH * 0.06, headW * 0.32, headH * 0.1, skinD);

  // 머리
  box(ctx, -headW / 2, headTopY, headW, headH, back ? hair : skin);
  // 귀
  if (!side) {
    box(ctx, -headW / 2 - headW * 0.04, headTopY + headH * 0.45, headW * 0.05, headH * 0.22, back ? skinD : skinD);
    box(ctx, headW / 2 - headW * 0.01, headTopY + headH * 0.45, headW * 0.05, headH * 0.22, skinD);
  }

  // 얼굴
  if (!back) {
    const ex = headW * 0.17;
    const shift = side ? 0 : turn * headW * 0.3;
    const ey = headTopY + headH * 0.46;
    let ew = headW * 0.13, eh = headH * 0.17;
    if (cfg.eyes === 1) { eh = headH * 0.07; }
    else if (cfg.eyes === 2) { eh = headH * 0.09; ew = headW * 0.15; }
    else if (cfg.eyes === 3) { eh = headH * 0.22; ew = headW * 0.16; }
    if (side) {
      box(ctx, ex * 0.55, ey, ew, eh, '#1d1d22');
      // 코
      box(ctx, headW * 0.36, ey + headH * 0.08, headW * 0.09, headH * 0.09, skinD);
    } else {
      // 옆으로 돌아보면 먼 쪽 눈은 코에 가려진다
      if (turn < 0.55) box(ctx, -ex - ew / 2 + shift, ey, ew, eh, '#1d1d22');
      if (turn > -0.55) box(ctx, ex - ew / 2 + shift, ey, ew, eh, '#1d1d22');
      if (cfg.eyes === 2) {
        if (turn < 0.55) box(ctx, -ex - ew / 2 + shift, ey - headH * 0.06, ew, headH * 0.03, '#3a2a20');
        if (turn > -0.55) box(ctx, ex - ew / 2 + shift, ey - headH * 0.06, ew, headH * 0.03, '#3a2a20');
      }
      if (Math.abs(turn) > 0.35) {
        box(ctx, shift + turn * headW * 0.1, ey + headH * 0.08, headW * 0.07, headH * 0.09, skinD);
      }
    }
    const my = headTopY + headH * 0.72;
    const mshift = side ? 0 : shift * 0.7;
    if (side) {
      box(ctx, ex * 0.55 - ew * 0.4, my, ew * 0.9, headH * 0.04, '#7a3f34');
    } else if (cfg.mouth === 0) box(ctx, mshift - headW * 0.1, my, headW * 0.2, headH * 0.035, '#7a3f34');
    else if (cfg.mouth === 1) box(ctx, mshift - headW * 0.12, my, headW * 0.24, headH * 0.05, '#7a3f34');
    else if (cfg.mouth === 2) box(ctx, mshift - headW * 0.08, my - headH * 0.01, headW * 0.16, headH * 0.09, '#5e2b25');
    else box(ctx, mshift - headW * 0.02, my, headW * 0.1, headH * 0.04, '#7a3f34');
  }

  // 헤어
  const capH = headH * (style === 0 ? 0.22 : 0.34);
  box(ctx, -headW * 0.53, headTopY - headH * 0.02, headW * 1.06, capH, hair);
  if (style === 1) {
    box(ctx, -headW * 0.55, headTopY + capH * 0.6, headW * 0.1, headH * 0.55, hairD);
    box(ctx, headW * 0.45, headTopY + capH * 0.6, headW * 0.1, headH * 0.55, hairD);
  } else if (style === 2) {
    box(ctx, -headW * 0.5, headTopY, headW * 0.62, headH * 0.2, hair);
  } else if (style === 3) {
    box(ctx, -headW * 0.12, headTopY - headH * 0.26, headW * 0.28, headH * 0.3, hairD);
  } else if (style === 4) {
    box(ctx, -headW * 0.42, headTopY - headH * 0.2, headW * 0.16, headH * 0.24, hair);
    box(ctx, -headW * 0.08, headTopY - headH * 0.26, headW * 0.16, headH * 0.3, hair);
    box(ctx, headW * 0.26, headTopY - headH * 0.18, headW * 0.16, headH * 0.22, hairD);
  } else if (style === 5) {
    box(ctx, -headW * 0.58, headTopY + capH * 0.25, headW * 0.18, headH * 0.85, hair);
    box(ctx, headW * 0.4, headTopY + capH * 0.25, headW * 0.18, headH * 0.85, hairD);
  }
  if (back) {
    // 뒤통수는 머리카락이 덮는다
    box(ctx, -headW * 0.5, headTopY + capH * 0.5, headW, headH * 0.45, hairD);
  }

  ctx.restore();
  ctx.globalAlpha = 1;
}

// 슬라임 — 발 위치 기준
function drawSlime(ctx, sx, sy, u, s, squash) {
  const w = u * 1.2;
  if (w < 2) return;
  const water = s.type === 'water';
  const main = water ? '#5fc8b8' : '#f07a45';
  const dark = water ? '#2f9a8c' : '#c25021';
  const hop = squash == null ? 1 : squash;
  const hh = w * (0.5 + 0.16 * (1 - hop));
  const flash = s.flash > 0;

  ellipseFill(ctx, sx, sy, w * 0.44, w * 0.14, 'rgba(16,26,16,.22)');
  const y = sy - hh;
  roundBox(ctx, sx - w / 2, y, w, hh, w * 0.22, flash ? '#ffffff' : dark);
  const tw = w * 0.74;
  const th = hh * 0.62;
  roundBox(ctx, sx - tw / 2, y - th * 0.1, tw, th, w * 0.2, flash ? '#ffffff' : main);
  if (flash) return;
  // 눈·입
  const ey = y - th * 0.02 + th * 0.34;
  box(ctx, sx - w * 0.17, ey, w * 0.1, w * 0.13, '#20222a');
  box(ctx, sx + w * 0.07, ey, w * 0.1, w * 0.13, '#20222a');
  box(ctx, sx - w * 0.06, y + th * 0.1, w * 0.12, w * 0.045, '#20222a');
}

// ───────── 월드 (마을·사냥터·전투) ─────────
const DEFAULT_AVATAR = { body: 1, skin: 0, hairStyle: 1, hairColor: 0, eyes: 0, mouth: 1, cloth: '#2f5f8f' };

export class World2D {
  constructor(renderer, avatarCfg, attrId) {
    this.renderer = renderer;
    this.view = new View(renderer);
    this.camera = this.view.camera;
    this.attr = ATTRIBUTES[attrId] || ATTRIBUTES.water;
    this.attrId = attrId;
    this.avatarCfg = { ...(avatarCfg || DEFAULT_AVATAR), bookColor: this.attr.dark };
    this.clock = 0;
    this.slimes = [];
    this.projectiles = [];
    this.particles = [];
    this.rings = [];
    this.onDamage = null;
    this.onPlayerHit = null;
    this.onSlimeDie = null;
    this.playerPos = new THREE.Vector3(0, 0, 6);
    this.playerHeight = 0;   // 점프 높이 (3D World와 같은 이름)
    this.playerYaw = Math.PI;
    this.moving = false;
    this.attackPose = 0;
    this.alive = true;
    this.obstacles = [];
    this.remote = new Map();
    this.props = [];
    this.decals = [];
    this.camYaw = Math.PI;
    this.camPitch = 0.32;
    this.camDist = 7;
    // game.js가 3D의 mesh/property를 쓰는 자리 — 같은 모양의 가벼운 객체로 대신한다
    this.player = { position: this.playerPos, rotation: { y: Math.PI } };
    this.castRing = { material: { opacity: 0 }, scale: { v: 1, setScalar(v) { this.v = v; } } };

    this.buildProps();
    this.view.follow(this.playerPos.x, this.playerPos.z, this.camYaw, this.camPitch, this.camDist, 1);
    this.spawnInitialSlimes();
  }

  // ── 배치 (engine.js의 World와 같은 좌표) ──
  buildProps() {
    const P = this.props = [];
    const rnd = rng(20260214);

    const houses = [
      [-9, 2, 0.25, '#efe4cd', '#b5533c'],
      [-8, -8, -0.1, '#e8dcc2', '#9c4a35'],
      [9, 1, -0.3, '#f2e8d2', '#a85a3a'],
      [10, -9, 0.15, '#e6d9be', '#8f4632'],
      [-1, 16.5, Math.PI, '#efe4cd', '#b5533c'],
    ];
    for (const [x, z, rot, wall, roof] of houses) {
      P.push({ kind: 'house', x, z, rot, wall, roof });
      this.obstacles.push({ x, z, r: 3.9 });
    }

    for (const [x, z, s] of [[-16, 6, 1], [-17, -4, 0.9], [16, 6, 1.05], [17, -5, 0.95], [-14, 14, 1.1], [14, 15, 1]]) {
      P.push({ kind: 'tree', x, z, s });
    }
    for (let i = 0; i < 26; i++) {
      const a = rnd() * TAU;
      const r = 22 + rnd() * 26;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (z < -14 && Math.abs(x) < 22) continue;
      P.push({ kind: 'tree', x, z, s: 0.7 + rnd() * 0.6 });
    }

    P.push({ kind: 'well', x: -3.5, z: 8.5 });
    this.obstacles.push({ x: -3.5, z: 8.5, r: 1.7 });

    for (const [x, z] of [[-5, 8], [5, 8], [-5, -2], [5, -2], [-2, -16], [2, -16]]) {
      P.push({ kind: 'lamp', x, z });
    }

    P.push({ kind: 'board', x: 4.5, z: 11.5 });
    P.push({ kind: 'sign', x: 6, z: -16, text: '슬라임 사냥터 →' });

    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU;
      const r = 19 + rnd() * 3;
      P.push({ kind: 'rock', x: Math.cos(a) * r, z: -34 + Math.sin(a) * r, s: 0.8 + rnd() * 0.8 });
    }

    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * TAU;
      const r = 52 + rnd() * 6;
      P.push({ kind: 'hill', x: Math.cos(a) * r, z: Math.sin(a) * r, h: 3 + rnd() * 4, tone: i % 3 === 0 });
    }

    P.push({ kind: 'chief', x: 2.4, z: 7.4, yaw: -0.6 });

    this.decals = [
      { kind: 'circle', x: 0, z: 3, r: 11, color: '#cdb891' },
      { kind: 'circle', x: 0, z: -34, r: 19, color: '#a4906a' },
    ];
    for (let i = 0; i < 9; i++) {
      this.decals.push({ kind: 'rect', x: (i % 2 ? 0.5 : -0.5), z: -10 - i * 3, w: 3.4, d: 4.4, color: '#cdb891' });
    }
  }

  // ── 슬라임 ──
  makeSlime(type, level) {
    const water = type === 'water';
    const hp = 38 + (level - 1) * 8;
    return {
      group: { position: new THREE.Vector3() },
      hp, maxHp: hp, level, type,
      element: water ? 'water' : 'fire',
      alive: true, respawn: 0, hop: Math.random() * TAU,
      home: new THREE.Vector3(), flash: 0, phase: Math.random() * TAU,
      bounce: 0, squash: 1,
    };
  }

  spawnSlime(slime, x, z) {
    slime.group.position.set(x, 0, z);
    slime.home.set(x, 0, z);
    slime.hp = slime.maxHp;
    slime.alive = true;
    slime.respawn = 0;
  }

  spawnInitialSlimes() {
    const spots = [
      [-8, -30], [7, -31], [-3, -37], [10, -39], [-12, -40], [2, -44], [-6, -46], [12, -46],
      [-15, -33], [15, -34],
    ];
    spots.forEach((p, i) => {
      const level = 1 + (i % 3);
      const type = i % 4 === 3 ? 'fire' : 'water';
      const slime = this.makeSlime(type, level);
      this.spawnSlime(slime, p[0], p[1]);
      this.slimes.push(slime);
    });
  }

  closestSlime(vec, maxDist) {
    let best = null;
    let bestD = maxDist == null ? 99 : maxDist;
    for (const s of this.slimes) {
      if (!s.alive) continue;
      const d = s.group.position.distanceTo(vec);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  // ── 플레이어 ──
  setPlayerPosition(x, z, yaw, moving, y = 0) {
    this.playerPos.set(x, 0, z);
    this.playerHeight = Math.max(0, y || 0);
    this.player.position.copy(this.playerPos);
    this.player.position.y = this.playerHeight;
    this.player.rotation.y = yaw;
    this.playerYaw = yaw;
    this.moving = !!moving;
  }

  playCast() {
    this.attackPose = 0.24;
    this.castRing.material.opacity = 0.9;
    this.castRing.scale.setScalar(0.6);
  }

  // ── 스킬 ──
  castBolt(origin, dir, attrId, damage, speed, size, tint) {
    const attr = ATTRIBUTES[attrId] || ATTRIBUTES.water;
    this.projectiles.push({
      pos: origin.clone(),
      dir: dir.clone().normalize(),
      speed: speed || 26,
      damage,
      attrId,
      color: tint || attr.color,
      size: size || 0.26,
      life: 2.4,
      trail: 0,
    });
  }

  castNova(center, attrId, damage, radius, tint) {
    const attr = ATTRIBUTES[attrId] || ATTRIBUTES.water;
    const color = tint || attr.color;
    const rad = radius || 5.5;
    this.rings.push({ kind: 'ring', x: center.x, z: center.z, t: 0, life: 0.55, radius: rad, color });
    this.rings.push({ kind: 'pillar', x: center.x, z: center.z, t: 0, life: 0.55, radius: rad, color });
    for (const s of this.slimes) {
      if (!s.alive) continue;
      const d = Math.hypot(s.group.position.x - center.x, s.group.position.z - center.z);
      if (d <= rad) this.hitSlime(s, damage, attrId);
    }
    this.burst(new THREE.Vector3(center.x, 0.8, center.z), color, 14, 5);
  }

  hitSlime(slime, damage, attrId) {
    if (!slime.alive) return;
    const mult = attrId ? elementMultiplier(attrId, slime.element) : 1;
    const total = damage * mult;
    slime.hp -= total;
    slime.flash = 0.18;
    if (this.onDamage) this.onDamage(slime, Math.round(total), mult);
    if (slime.hp <= 0) {
      slime.alive = false;
      slime.respawn = 5 + Math.random() * 3;
      this.burst(slime.group.position.clone().setY(0.6), slime.type === 'water' ? '#8fe8d8' : '#ffb27a', 16, 6);
      if (this.onSlimeDie) this.onSlimeDie(slime);
    }
  }

  burst(pos, color, count, spread) {
    const n = count || 10;
    const sp = spread || 4;
    for (let i = 0; i < n; i++) {
      this.particles.push({
        x: pos.x, y: pos.y, z: pos.z,
        vx: (Math.random() - 0.5) * sp,
        vy: Math.random() * sp * 0.8 + 1.5,
        vz: (Math.random() - 0.5) * sp,
        life: 0.5 + Math.random() * 0.3,
        t: 0,
        size: 0.1 + Math.random() * 0.14,
        color,
      });
    }
  }

  setRemotePlayers(players) {
    if (!players) return;
    const seen = new Set();
    for (const p of players) {
      const id = p.id;
      seen.add(id);
      let rp = this.remote.get(id);
      const tx = p.pos ? p.pos.x : 0;
      const tz = p.pos ? p.pos.z : 0;
      if (!rp) {
        rp = {
          pos: new THREE.Vector3(tx, 0, tz),
          target: new THREE.Vector3(tx, 0, tz),
          yaw: p.yaw || 0,
          name: p.name || '?',
          level: p.level || 1,
          cfg: p.avatar || DEFAULT_AVATAR,
        };
        this.remote.set(id, rp);
      } else {
        rp.target.set(tx, 0, tz);
        rp.yaw = p.yaw || rp.yaw;
        rp.name = p.name || rp.name;
        rp.level = p.level || rp.level;
        if (p.avatar) rp.cfg = p.avatar;
      }
    }
    for (const [id] of this.remote) {
      if (!seen.has(id)) this.remote.delete(id);
    }
  }

  // ── 갱신 ──
  update(dt) {
    this.clock += dt;
    const t = this.clock;
    if (this.attackPose > 0) this.attackPose = Math.max(0, this.attackPose - dt);

    // 슬라임
    for (const s of this.slimes) {
      if (!s.alive) {
        s.respawn -= dt;
        if (s.respawn <= 0) {
          const a = Math.random() * TAU;
          const r = Math.random() * 13;
          this.spawnSlime(s, Math.cos(a) * r, -34 + Math.sin(a) * r);
        }
        continue;
      }
      s.phase += dt;
      const dx = this.playerPos.x - s.group.position.x;
      const dz = this.playerPos.z - s.group.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 15 && this.alive) {
        const nx = dist > 0.0001 ? dx / dist : 0;
        const nz = dist > 0.0001 ? dz / dist : 0;
        const speed = s.type === 'water' ? 2.1 : 2.7;
        if (dist > 1.4) {
          s.group.position.x += nx * speed * dt;
          s.group.position.z += nz * speed * dt;
        } else if (s.phase > 1.1) {
          s.phase = 0;
          if (this.onPlayerHit) this.onPlayerHit(s.type === 'water' ? 6 : 8, s);
        }
      }
      const hop = Math.abs(Math.sin(t * 4 + s.hop));
      s.bounce = hop * 0.32;
      s.squash = hop;
      if (s.flash > 0) s.flash -= dt;
    }

    // 투사체
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.pos.addScaledVector(p.dir, p.speed * dt);
      p.trail -= dt;
      if (p.trail <= 0) {
        p.trail = 0.035;
        this.particles.push({
          x: p.pos.x, y: p.pos.y, z: p.pos.z,
          vx: 0, vy: 0.4, vz: 0,
          life: 0.24, t: 0,
          size: 0.1,
          color: p.color,
          glow: true,
        });
      }
      let dead = p.life <= 0;
      if (!dead) {
        for (const s of this.slimes) {
          if (!s.alive) continue;
          const d = Math.hypot(p.pos.x - s.group.position.x, p.pos.z - s.group.position.z);
          if (d < 1.2 && p.pos.y > 0.1 && p.pos.y < 1.9) {
            this.hitSlime(s, p.damage, p.attrId);
            this.burst(p.pos.clone(), p.color, 8, 3.5);
            dead = true;
            break;
          }
        }
      }
      if (dead) this.projectiles.splice(i, 1);
    }

    // 링/기둥
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      if (r.t >= r.life) this.rings.splice(i, 1);
    }

    // 파편
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.t += dt;
      p.vy -= 9 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0) { p.y = 0; p.vy = 0; p.vx *= 0.6; p.vz *= 0.6; }
      if (p.t >= p.life) this.particles.splice(i, 1);
    }

    // 다른 플레이어
    for (const [, rp] of this.remote) {
      rp.pos.lerp(rp.target, Math.min(1, dt * 9));
    }

    // 마법진
    const ringMat = this.castRing.material;
    ringMat.opacity = Math.max(0, ringMat.opacity - dt * 3.2);
    this.castRing.scale.setScalar(Math.min(1.4, this.castRing.scale.v + dt * 2));
  }

  updateCamera(camera, yaw, pitch, dist, shiftLock = false) {
    this.camYaw = yaw;
    this.camPitch = pitch;
    this.camDist = dist;
    this.view.pitch = pitch;
    this.view.follow(this.playerPos.x, this.playerPos.z, yaw, pitch, dist, 0.35, this.playerHeight, shiftLock);
  }

  // ── 그리기 ──
  render() {
    const ctx = this.renderer.ctx;
    const view = this.view;
    view.sync();
    drawSkyGround(ctx, view);

    for (const d of this.decals) {
      d._d = (d.x - view.camera.position.x) ** 2 + (d.z - view.camera.position.z) ** 2;
    }
    this.decals.sort((m, n) => n._d - m._d);
    for (const d of this.decals) this.drawDecal(ctx, view, d);

    const items = [];
    const a = {};
    for (const p of this.props) {
      view.project(p.x, 0, p.z, a);
      if (a.behind || a.dist > 90) continue;
      items.push({ kind: p.kind, p, d: a.dist, x: a.x, y: a.y, s: a.scale });
    }
    for (const s of this.slimes) {
      if (!s.alive) continue;
      view.project(s.group.position.x, 0, s.group.position.z, a);
      if (a.behind || a.dist > 70) continue;
      items.push({ kind: 'slime', p: s, d: a.dist, x: a.x, y: a.y, s: a.scale });
    }
    for (const [, rp] of this.remote) {
      view.project(rp.pos.x, 0, rp.pos.z, a);
      if (a.behind) continue;
      items.push({ kind: 'remote', p: rp, d: a.dist, x: a.x, y: a.y, s: a.scale });
    }
    view.project(this.playerPos.x, 0, this.playerPos.z, a);
    items.push({ kind: 'player', p: null, d: a.dist, x: a.x, y: a.y, s: a.scale });

    items.sort((m, n) => n.d - m.d);
    for (const it of items) this.drawItem(ctx, it);

    this.drawEffects(ctx, view);
  }

  drawDecal(ctx, view, d) {
    const W = view.W, H = view.H;
    const sq = this.view.squash;
    if (d.kind === 'circle') {
      const a = view.project(d.x, 0.02, d.z);
      // 지금 서 있는 구역인지는 '플레이어' 기준으로 정한다 (카메라 기준으로 하면
      // 걸어서 중심을 지나는 순간 구역이 통째로 사라진다)
      const inside = Math.hypot(this.playerPos.x - d.x, this.playerPos.z - d.z) < d.r;
      if (!inside) {
        // 카메라가 바깥: 원 전체가 화면 안에 들어오므로 타원 근사로 충분하다
        if (a.behind) return;
        ellipseFill(ctx, a.x, a.y, d.r * a.scale, d.r * a.scale * sq, d.color);
        return;
      }
      // 지금 서 있는 구역: 먼 쪽 가장자리를 투영해 그 아래 화면 끝까지 칠한다.
      // (지면의 원을 단순 타원으로 그리면 가까운 쪽이 이상하게 부풀어 오른다)
      const cam = view.camera;
      let dx = d.x - cam.position.x;
      let dz = d.z - cam.position.z;
      let l = Math.hypot(dx, dz);
      if (l < 0.01) {
        _q.set(0, 0, -1).applyQuaternion(cam.quaternion);
        dx = _q.x;
        dz = _q.z;
        l = Math.hypot(dx, dz) || 1;
      }
      const far = view.project(d.x + (dx / l) * d.r, 0.02, d.z + (dz / l) * d.r);
      if (far.behind) {
        ctx.fillStyle = d.color;
        ctx.fillRect(0, 0, W, H);
        return;
      }
      const rx = Math.max(far.scale * d.r * 1.15, W * 0.75);
      const ry = Math.max(6, rx * sq * 0.5);
      ellipseFill(ctx, far.x, far.y, rx, ry, d.color);
      const top = far.y + ry * 0.2;
      if (top < H) ctx.fillRect(0, top, W, H - top);
      return;
    }
    // 마을 → 사냥터 길 조각: 네 모서리를 투영해 사각형으로 칠한다
    const hw = d.w / 2, hd = d.d / 2;
    const scr = [];
    for (const [x, z] of [[d.x - hw, d.z - hd], [d.x + hw, d.z - hd], [d.x + hw, d.z + hd], [d.x - hw, d.z + hd]]) {
      const p = view.project(x, 0.02, z);
      if (p.behind) return;
      scr.push([p.x, p.y]);
    }
    polyFill(ctx, scr, d.color);
  }

  drawItem(ctx, it) {
    const x = it.x, y = it.y, u = it.s;
    switch (it.kind) {
      case 'house': {
        const p = it.p;
        const w = 5.4 * u, h = 3.2 * u;
        ellipseFill(ctx, x, y, w * 0.6, w * 0.22 * this.view.squash, 'rgba(20,30,18,.20)');
        // 옆면(깊이)
        const sw = Math.max(2, w * 0.18);
        polyFill(ctx, [[x + w / 2, y], [x + w / 2 + sw, y - sw * 0.6], [x + w / 2 + sw, y - h - sw * 0.6], [x + w / 2, y - h]], shade(p.wall, -0.2));
        // 앞면
        box(ctx, x - w / 2, y - h, w, h, p.wall);
        // 지붕
        polyFill(ctx, [[x - w * 0.56, y - h], [x + w * 0.56 + sw, y - h - sw * 0.6], [x + w * 0.06 + sw * 0.5, y - h - 2.3 * u]], p.roof);
        polyFill(ctx, [[x - w * 0.56, y - h], [x + w * 0.56, y - h], [x + w * 0.02, y - h - 2.2 * u]], shade(p.roof, 0.08));
        // 문·창
        box(ctx, x + 0.35 * u, y - 1.95 * u, 1.1 * u, 1.95 * u, '#5b3b22');
        box(ctx, x - 1.95 * u, y - 2.45 * u, 0.9 * u, 0.7 * u, '#ffe8a8');
        box(ctx, x + 1.35 * u, y - 2.45 * u, 0.9 * u, 0.7 * u, '#ffe8a8');
        break;
      }
      case 'tree': {
        const p = it.p;
        const s = p.s * u;
        ellipseFill(ctx, x, y, s * 1.3, s * 1.3 * this.view.squash, 'rgba(20,30,18,.16)');
        box(ctx, x - 0.3 * s, y - 2.4 * s, 0.6 * s, 2.4 * s, '#6b4a2f');
        box(ctx, x - 1.3 * s, y - 4.2 * s, 2.6 * s, 1.6 * s, '#3f7a3f');
        box(ctx, x - 0.95 * s, y - 5.2 * s, 1.9 * s, 1.2 * s, '#4b8f47');
        box(ctx, x - 0.55 * s, y - 5.9 * s, 1.1 * s, 0.9 * s, '#57a050');
        break;
      }
      case 'well': {
        const w = u;
        ellipseFill(ctx, x, y, w * 1.3, w * 1.3 * this.view.squash, 'rgba(20,30,18,.18)');
        polyFill(ctx, [[x - 1.2 * w, y], [x + 1.2 * w, y], [x + 1.05 * w, y - 1.0 * w], [x - 1.05 * w, y - 1.0 * w]], '#9a9a9a');
        box(ctx, x - 1.3 * w, y - 2.3 * w, 2.6 * w, 0.2 * w, '#6b4a2f');
        box(ctx, x - 1.1 * w, y - 2.2 * w, 0.2 * w, 1.2 * w, '#6b4a2f');
        box(ctx, x + 0.9 * w, y - 2.2 * w, 0.2 * w, 1.2 * w, '#6b4a2f');
        break;
      }
      case 'lamp': {
        const w = u;
        box(ctx, x - 0.11 * w, y - 3.0 * w, 0.22 * w, 3.0 * w, '#5b4326');
        const g = ctx.createRadialGradient(x, y - 3.2 * w, 0, x, y - 3.2 * w, 1.4 * w);
        g.addColorStop(0, 'rgba(255,224,150,.55)');
        g.addColorStop(1, 'rgba(255,224,150,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y - 3.2 * w, 1.4 * w, 0, TAU);
        ctx.fill();
        box(ctx, x - 0.22 * w, y - 3.4 * w, 0.44 * w, 0.5 * w, '#ffdf9a');
        break;
      }
      case 'board': {
        const w = u;
        box(ctx, x - 1.1 * w, y - 2.6 * w, 0.24 * w, 2.6 * w, '#6b4a2f');
        box(ctx, x + 0.86 * w, y - 2.6 * w, 0.24 * w, 2.6 * w, '#6b4a2f');
        box(ctx, x - 1.4 * w, y - 2.9 * w, 2.8 * w, 1.8 * w, '#8a6238');
        box(ctx, x - 1.2 * w, y - 2.7 * w, 2.4 * w, 1.4 * w, '#f0e2c0');
        break;
      }
      case 'sign': {
        const w = u;
        box(ctx, x - 0.13 * w, y - 3.2 * w, 0.26 * w, 3.2 * w, '#6b4a2f');
        box(ctx, x - 0.7 * w, y - 3.35 * w, 2.6 * w, 0.9 * w, '#8a6238');
        label(ctx, x + 0.6 * w, y - 4.1 * w, it.p.text, { size: 0.34 * u, bg: 'rgba(255,231,168,.94)', w: this.view.W });
        break;
      }
      case 'rock': {
        const s = it.p.s * u;
        ellipseFill(ctx, x, y, s * 0.9, s * 0.9 * this.view.squash, 'rgba(20,30,18,.15)');
        polyFill(ctx, [[x - s * 0.6, y], [x + s * 0.6, y], [x + s * 0.5, y - s * 0.7], [x + s * 0.1, y - s * 0.95], [x - s * 0.45, y - s * 0.6]], '#8e8d84');
        polyFill(ctx, [[x - s * 0.45, y - s * 0.6], [x + s * 0.1, y - s * 0.95], [x + s * 0.05, y - s * 0.55]], '#a3a29a');
        break;
      }
      case 'hill': {
        const p = it.p;
        const h = p.h * u;
        const w = 4 * u;
        polyFill(ctx, [[x - w, y], [x + w, y], [x, y - h]], p.tone ? '#6b9b58' : '#5e8d4e');
        break;
      }
      case 'chief': {
        const p = it.p;
        const rel = normAngle(p.yaw - this.camYaw);
        const facing = Math.abs(rel) > Math.PI - 0.7 ? 'front' : Math.abs(rel) < 0.7 ? 'back' : rel > 0 ? 'right' : 'left';
        drawAvatar(ctx, x, y, u, { body: 1, skin: 4, hairStyle: 1, hairColor: 5, eyes: 1, mouth: 0, cloth: '#7a6a4a', bookColor: '#5a4a2a' }, { facing, swing: 0, bob: Math.sin(this.clock * 2.2) * u * 0.01 });
        label(ctx, x, y - u * 2.15, '여기서 나가면 진짜 시작이야.', { size: u * 0.3, bg: 'rgba(255,243,207,.94)', w: this.view.W });
        break;
      }
      case 'slime': {
        drawSlime(ctx, x, y - (it.p.bounce || 0) * u, u, it.p, it.p.squash);
        break;
      }
      case 'remote': {
        const rp = it.p;
        const rel = normAngle(rp.yaw - this.camYaw);
        const facing = Math.abs(rel) > Math.PI - 0.7 ? 'front' : Math.abs(rel) < 0.7 ? 'back' : rel > 0 ? 'right' : 'left';
        drawAvatar(ctx, x, y, u, rp.cfg, { facing, swing: 0, bob: 0 });
        label(ctx, x, y - u * 2.1, rp.name + ' Lv.' + rp.level, { size: u * 0.28, bg: 'rgba(232,244,255,.92)', w: this.view.W });
        break;
      }
      case 'player': {
        const rel = normAngle(this.playerYaw - this.camYaw);
        const facing = Math.abs(rel) > Math.PI - 0.7 ? 'front' : Math.abs(rel) < 0.7 ? 'back' : rel > 0 ? 'right' : 'left';
        const swing = this.moving ? Math.sin(this.clock * 11) : Math.sin(this.clock * 2.2) * 0.12;
        const bob = this.moving ? Math.abs(Math.sin(this.clock * 11)) * u * 0.05 : Math.sin(this.clock * 2.2) * u * 0.015;
        drawAvatar(ctx, x, y, u, this.avatarCfg, {
          facing,
          swing,
          bob,
          lift: this.playerHeight * u,   // 점프: 몸만 뜨고 그림자는 지면에
          raise: this.attackPose > 0 ? 1 : 0,
        });
        break;
      }
      default:
        break;
    }
  }

  drawEffects(ctx, view) {
    const a = {};
    // 발밑 마법진 (점프하면 캐릭터를 따라 뜨다)
    if (this.castRing.material.opacity > 0.02) {
      view.project(this.playerPos.x, 0.04 + this.playerHeight, this.playerPos.z, a);
      if (!a.behind) {
        const k = this.castRing.scale.v;
        const rx = 0.85 * a.scale * k;
        ctx.strokeStyle = rgba(this.attr.color, this.castRing.material.opacity);
        ctx.lineWidth = Math.max(1.5, a.scale * 0.12);
        ctx.beginPath();
        ctx.ellipse(a.x, a.y, rx, rx * this.view.squash, 0, 0, TAU);
        ctx.stroke();
      }
    }

    // 바닥 링 / 기둥
    for (const r of this.rings) {
      const k = Math.min(1, r.t / r.life);
      view.project(r.x, r.kind === 'pillar' ? 0 : 0.06, r.z, a);
      if (a.behind) continue;
      if (r.kind === 'ring') {
        const rad = r.radius * (0.6 + k * 0.6) * a.scale;
        ctx.strokeStyle = rgba(r.color, 0.75 * (1 - k));
        ctx.lineWidth = Math.max(2, a.scale * 0.4);
        ctx.beginPath();
        ctx.ellipse(a.x, a.y, rad, rad * this.view.squash, 0, 0, TAU);
        ctx.stroke();
      } else {
        const w = r.radius * (1 + k * 0.5) * a.scale;
        const h = 3.2 * (1 + k * 0.8) * a.scale;
        const g = ctx.createLinearGradient(0, a.y, 0, a.y - h);
        g.addColorStop(0, rgba(r.color, 0.3 * (1 - k)));
        g.addColorStop(1, rgba(r.color, 0));
        ctx.fillStyle = g;
        ctx.fillRect(a.x - w / 2, a.y - h, w, h);
      }
    }

    // 투사체
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.projectiles) {
      view.project(p.pos.x, p.pos.y, p.pos.z, a);
      if (a.behind) continue;
      const s = Math.max(2, p.size * a.scale);
      ctx.fillStyle = rgba(p.color, 0.25);
      ctx.fillRect(a.x - s * 1.4, a.y - s * 1.4, s * 2.8, s * 2.8);
      ctx.fillStyle = rgba(p.color, 0.95);
      ctx.fillRect(a.x - s, a.y - s, s * 2, s * 2);
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.fillRect(a.x - s * 0.5, a.y - s * 0.5, s, s);
    }

    // 파편
    for (const p of this.particles) {
      view.project(p.x, p.y, p.z, a);
      if (a.behind) continue;
      const k = p.t / p.life;
      const s = Math.max(1.2, p.size * a.scale * (1 - k));
      ctx.fillStyle = rgba(p.color, (p.glow ? 0.7 : 0.95) * (1 - k));
      ctx.fillRect(a.x - s / 2, a.y - s / 2, s, s);
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}

// ───────── 도입 연출 (대도서관) ─────────
export class Intro2D {
  constructor(renderer) {
    this.renderer = renderer;
    this.view = new View(renderer);
    this.view.fov = 55; // 3D Intro와 같은 화각
    this.t = 0;
    this.buildProps();
    this.updateCamera(0);
  }

  buildProps() {
    const rnd = rng(777001);
    // 서가 (3겹 원형)
    this.shelves = [];
    for (let ring = 0; ring < 3; ring++) {
      const radius = 9 + ring * 4.2;
      const count = 10 + ring * 3;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * TAU + ring * 0.3;
        this.shelves.push({
          x: Math.cos(a) * radius,
          z: Math.sin(a) * radius,
          h: 9 + ring * 4,
          tone: (i + ring) % 5,
        });
      }
    }
    // 떠다니는 열람대
    this.desks = [];
    for (let i = 0; i < 7; i++) {
      this.desks.push({
        phase: rnd() * TAU,
        radius: 6 + rnd() * 4,
        speed: 0.1 + rnd() * 0.15,
        height: 4 + rnd() * 5,
        x: 0, z: 0, y: 0,
      });
    }
    // 먼지
    this.dust = [];
    for (let i = 0; i < 120; i++) {
      this.dust.push({
        x: (rnd() - 0.5) * 34,
        y: rnd() * 20,
        z: (rnd() - 0.5) * 34,
        s: 0.05 + rnd() * 0.06,
      });
    }
    this.book = { x: 0, y: 2.0, z: -16, rot: 0, glow: 0 };
    this.elderY = 3;
  }

  update(dt) {
    this.t += dt;
    const t = this.t;
    for (const d of this.desks) {
      d.phase += dt * d.speed;
      d.x = Math.cos(d.phase) * d.radius;
      d.z = Math.sin(d.phase) * d.radius;
      d.y = d.height + Math.sin(d.phase * 2) * 0.3;
    }
    for (const p of this.dust) {
      p.y += dt * 0.18;
      if (p.y > 22) p.y = 0;
      p.x += Math.sin((t + p.y) * 0.3) * dt * 0.05;
    }
    if (t > 2.5) this.elderY = Math.max(0, this.elderY - dt * 0.6);

    // 마도서 비행: 4.2초 호명 → 6.1초 도착 (카메라 바로 앞까지 오지 않게 조금 앞에서 멈춘다)
    if (t > 4.2) {
      const k = clamp01((t - 4.2) / 1.9);
      const ease = 1 - Math.pow(1 - k, 3);
      this.book.z = -16 + ease * 13.5;
      this.book.y = 2.0 + Math.sin(k * Math.PI) * 2.0;
      this.book.rot = (1 - ease) * TAU * 0.35;
      this.book.glow = ease;
      if (k >= 1) {
        this.book.rot = Math.sin(t * 1.2) * 0.35;
        this.book.y = 2.0 + Math.sin(t * 2) * 0.08;
        this.book.glow = 1;
      }
    }
    this.updateCamera(t);
  }

  updateCamera(t) {
    const cam = this.view.camera;
    if (t < 1.6) {
      const k = easeInOut(t / 1.6);
      cam.position.set(0, 1.6 + k * 0.3, 6.4 - k * 0.5);
      cam.lookAt(0, 2.4 + k * 2.0, -2);
    } else if (t < 4.0) {
      const k = easeInOut((t - 1.6) / 2.4);
      cam.position.set(0, 1.9 + k * 6.3, 5.9 - k * 1.3);
      cam.lookAt(0, 4.4 + k * 6.4, -3.2);
    } else if (t < 6.0) {
      const k = easeInOut((t - 4.0) / 2.0);
      cam.position.set(0, 8.2 - k * 5.8, 4.6 - k * 0.7);
      cam.lookAt(0, 10.8 - k * 9.0, -0.6);
    } else {
      cam.position.set(0, 2.4, 3.9);
      cam.lookAt(0, 2.05, 0.4);
    }
    this.view.sync();
  }

  render() {
    const ctx = this.renderer.ctx;
    const view = this.view;
    const W = view.W, H = view.H;
    view.sync();

    // 어두운 대도서관
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#05070c');
    bg.addColorStop(0.55, '#0b1119');
    bg.addColorStop(1, '#101720');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // 바닥
    const floor = view.project(0, 0, 0);
    const fr = 17 * floor.scale;
    ellipseFill(ctx, floor.x, floor.y, fr, fr * 0.5, '#20242e');

    // 바닥 마법진
    for (const [rad, alpha, width] of [[3.5, 0.5, 0.16], [4.55, 0.28, 0.1]]) {
      const c = view.project(0, 0.02, 0);
      ctx.strokeStyle = 'rgba(111,211,216,' + alpha + ')';
      ctx.lineWidth = Math.max(1.5, c.scale * width);
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, rad * c.scale, rad * c.scale * 0.5, 0, 0, TAU);
      ctx.stroke();
    }
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * TAU;
      const p = view.project(Math.cos(ang) * 3.9, 0.03, Math.sin(ang) * 3.9);
      if (p.behind) continue;
      const s = Math.max(1.5, 0.34 * p.scale);
      ctx.fillStyle = 'rgba(143,230,230,.45)';
      ctx.fillRect(p.x - s / 2, p.y - s / 6, s, s / 3);
    }

    // 서가 — 먼 것부터
    const list = [];
    const a = {};
    for (const sh of this.shelves) {
      view.project(sh.x, 0, sh.z, a);
      if (a.behind || a.dist > 34) continue;
      list.push({ d: a.dist, kind: 'shelf', p: sh, x: a.x, y: a.y, s: a.scale });
    }
    for (const d of this.desks) {
      view.project(d.x, d.y, d.z, a);
      if (a.behind) continue;
      list.push({ d: a.dist, kind: 'desk', p: d, x: a.x, y: a.y, s: a.scale });
    }
    for (const p of this.dust) {
      view.project(p.x, p.y, p.z, a);
      if (a.behind) continue;
      list.push({ d: a.dist, kind: 'dust', p, x: a.x, y: a.y, s: a.scale });
    }
    view.project(0, this.elderY, -1.3, a);
    if (!a.behind) list.push({ d: a.dist, kind: 'elder', p: null, x: a.x, y: a.y, s: a.scale });
    view.project(this.book.x, this.book.y, this.book.z, a);
    if (!a.behind) list.push({ d: a.dist, kind: 'book', p: null, x: a.x, y: a.y, s: a.scale });

    list.sort((m, n) => n.d - m.d);
    for (const it of list) {
      switch (it.kind) {
        case 'shelf': {
          const sh = it.p;
          const w = 3.4 * it.s;
          const h = sh.h * it.s;
          if (h < 4) break;
          box(ctx, it.x - w / 2, it.y - h, w, h, '#2a211c');
          const cols = ['#7a3f3f', '#3f5a7a', '#5a7a3f', '#7a6a3f', '#4a3f6a'];
          const rows = 6;
          const bh = h / (rows + 1.5);
          for (let r = 0; r < rows; r++) {
            const by = it.y - h + bh * (r + 0.6);
            for (let k = 0; k < 5; k++) {
              ctx.fillStyle = cols[(r + k + sh.tone) % 5];
              ctx.fillRect(it.x - w * 0.42 + k * w * 0.17, by, w * 0.13, bh * 0.85);
            }
          }
          const g = ctx.createLinearGradient(it.x, it.y - h, it.x, it.y);
          g.addColorStop(0, 'rgba(5,7,12,.85)');
          g.addColorStop(0.5, 'rgba(5,7,12,.25)');
          g.addColorStop(1, 'rgba(5,7,12,.7)');
          ctx.fillStyle = g;
          ctx.fillRect(it.x - w / 2, it.y - h, w, h);
          break;
        }
        case 'desk': {
          const w = 1.7 * it.s;
          const h = 0.2 * it.s;
          if (w < 2) break;
          ellipseFill(ctx, it.x, it.y + h, w * 0.8, w * 0.25, 'rgba(127,224,232,.12)');
          box(ctx, it.x - w / 2, it.y - h, w, h, '#6b4a2f');
          box(ctx, it.x - w * 0.16, it.y - h * 2.2, w * 0.32, h * 1.4, '#efe3c4');
          break;
        }
        case 'dust': {
          const s = Math.max(1, it.p.s * it.s);
          ctx.fillStyle = 'rgba(191,230,255,.5)';
          ctx.fillRect(it.x, it.y, s, s);
          break;
        }
        case 'elder': {
          drawElder(ctx, it.x, it.y, it.s * 0.92, this.t);
          break;
        }
        case 'book': {
          drawBook(ctx, it.x, it.y, it.s, this.book.rot, this.book.glow, this.t);
          break;
        }
        default:
          break;
      }
    }

    // 비네트
    const vg = ctx.createRadialGradient(W / 2, H * 0.5, Math.min(W, H) * 0.25, W / 2, H * 0.5, Math.max(W, H) * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,.62)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }
}

function drawElder(ctx, x, y, u, t) {
  const H = 2.2 * u;
  if (H < 4) return;
  const bob = Math.sin(t * 0.6) * u * 0.02;
  ctx.save();
  ctx.translate(x, y - bob);
  // 로브
  polyFill(ctx, [[-0.52 * u, 0], [0.52 * u, 0], [0.36 * u, -H * 0.72], [-0.36 * u, -H * 0.72]], '#2b2a3a');
  box(ctx, -0.5 * u, -H * 0.28, u * 1.0, H * 0.28, '#232231');
  // 팔
  box(ctx, -0.62 * u, -H * 0.66, 0.2 * u, H * 0.4, '#2b2a3a');
  box(ctx, 0.42 * u, -H * 0.66, 0.2 * u, H * 0.4, '#2b2a3a');
  // 머리·수염
  box(ctx, -0.19 * u, -H * 0.98, 0.38 * u, H * 0.28, '#e8c9a8');
  box(ctx, -0.17 * u, -H * 0.82, 0.34 * u, H * 0.1, '#e8e8ee');
  box(ctx, -0.13 * u, -H * 0.76, 0.26 * u, H * 0.12, '#e8e8ee');
  box(ctx, -0.12 * u, -H * 0.94, 0.05 * u, 0.05 * u, '#2a2a33');
  box(ctx, 0.07 * u, -H * 0.94, 0.05 * u, 0.05 * u, '#2a2a33');
  // 지팡이
  box(ctx, 0.72 * u, -H * 1.25, 0.1 * u, H * 1.25, '#6b4a2f');
  const og = ctx.createRadialGradient(0.77 * u, -H * 1.3, 0, 0.77 * u, -H * 1.3, 0.55 * u);
  og.addColorStop(0, 'rgba(159,232,255,.8)');
  og.addColorStop(1, 'rgba(159,232,255,0)');
  ctx.fillStyle = og;
  ctx.beginPath();
  ctx.arc(0.77 * u, -H * 1.3, 0.55 * u, 0, TAU);
  ctx.fill();
  box(ctx, 0.71 * u, -H * 1.36, 0.13 * u, 0.13 * u, '#9fe8ff');
  ctx.restore();
}

function drawBook(ctx, x, y, u, rot, glow, t) {
  const w = 1.6 * u;
  const h = 2.0 * u;
  if (w < 2) return;
  const squash = Math.cos(rot) * 0.5 + 0.5;
  ctx.save();
  ctx.translate(x, y);
  // 후광
  if (glow > 0.02) {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 2.1);
    g.addColorStop(0, 'rgba(143,224,255,' + (0.5 * glow) + ')');
    g.addColorStop(1, 'rgba(143,224,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, w * 2.1, 0, TAU);
    ctx.fill();
  }
  const bw = w * Math.max(0.18, Math.abs(squash));
  // 표지
  box(ctx, -bw / 2, -h / 2, bw, h, '#2f5140');
  box(ctx, -bw / 2, -h / 2, bw * 0.16, h, '#c9a227');
  box(ctx, -bw * 0.2, -h * 0.32, bw * 0.4, h * 0.64, '#1f3a2c');
  // 네 잎 클로버
  if (Math.abs(squash) > 0.5) {
    const r = Math.min(bw, h) * 0.1;
    const a = Math.sin(t * 1.6) * 0.1;
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      ellipseFill(ctx, dx * r * 1.35, dy * r * 1.35 + a * r, r, r, '#7fe0a0');
    }
    ellipseFill(ctx, 0, a * r, r * 0.45, r * 0.45, '#e8cf8a');
  }
  // 페이지
  box(ctx, bw / 2 - bw * 0.02, -h * 0.46, bw * 0.1, h * 0.92, '#efe3c4');
  ctx.restore();
}

// ───────── 아바타 미리보기 ─────────
export class Preview2D {
  constructor(renderer) {
    this.renderer = renderer;
    this.view = new View(renderer);
    this.view.fov = 30; // 3D Preview와 같은 화각 — 아바타가 크게 보여야 한다
    this.t = 0;
    this.cfg = null;
    this.camera = this.view.camera;
    this.view.camera.position.set(0, 1.55, 10.6);
    this.view.camera.lookAt(0, -0.25, 0);
    this.view.sync();
  }

  setAvatar(cfg) { this.cfg = cfg; }

  update(dt) { this.t += dt; this.view.sync(); }

  render() {
    const ctx = this.renderer.ctx;
    const view = this.view;
    const W = view.W, H = view.H;
    view.sync();

    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#2b3d2c');
    bg.addColorStop(1, '#1b2620');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // 받침대
    const disc = view.project(0, -0.15, 0);
    const r = 1.55 * disc.scale;
    ellipseFill(ctx, disc.x, disc.y, r, r * 0.42, '#3e5a3c');
    ctx.strokeStyle = 'rgba(201,162,39,.6)';
    ctx.lineWidth = Math.max(2, disc.scale * 0.09);
    ctx.beginPath();
    ctx.ellipse(disc.x, disc.y, r * 1.12, r * 1.12 * 0.42, 0, 0, TAU);
    ctx.stroke();

    if (this.cfg) {
      const feet = view.project(0, 0, 0);
      const turn = Math.sin(this.t * 0.5) * 0.9;
      const s = Math.sin(this.t * 2.4) * 0.1;
      drawAvatar(ctx, feet.x, feet.y, feet.scale, this.cfg, {
        facing: 'front',
        turn,
        swing: s * 0.4,
        bob: Math.sin(this.t * 1.8) * feet.scale * 0.012,
      });
    }
  }
}

function easeInOut(t) { return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; }
