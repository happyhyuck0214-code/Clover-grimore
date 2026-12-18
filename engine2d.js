// 클로버 그리모어 — 2D(2.5D) 폴백 렌더러 (퀄리티 업)
//
// WebGL 컨텍스트를 아예 열 수 없는 기기에서도 게임을 끝까지 플레이하기 위한 경로다.
// (구형 안드로이드 WebView, GPU 블랙리스트, 하드웨어 가속이 꺼진 브라우저, 원격 데스크톱 등)
//
// three.js는 여전히 쓴다. WebGL만 못 쓰는 것이므로 Vector3·PerspectiveCamera의 수학은 그대로
// 쓸 수 있다. 월드 좌표를 PerspectiveCamera로 투영해 2.5D 원근을 유지하고,
// 캐릭터·건물·슬라임은 네모 블록으로 Canvas 2D에 그린다. (WebGL 텍스처/셰이더 없음)
//
// 2026-12-17: 3D와 같은 관절 리그·걷기/점프/대시/시전 모션, 떠다니는 마도서, 그림자, 속성별
// 스킬 이펙트, 화면 흔들림, 엘리트/왕 슬라임, HP 바를 2D에서도 똑같이 그린다.
//
// game.js가 World에게 요구하는 인터페이스(생성자, player, obstacles, slimes, castRing,
// setPlayerPosition, playCast, castBolt, castNova, update, updateCamera, render,
// setRemotePlayers, onDamage/onPlayerHit/onSlimeDie, addShake)를 3D 버전과 똑같이 제공한다.

import * as THREE from './three.module.js';
import { attrOf, BODY_TYPES, SKIN_TONES, HAIR_COLORS, elementMultiplier } from './data.js';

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
  l = Math.max(0.07, Math.min(0.97, l + amount));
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
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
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
  follow(px, pz, yaw, pitch, dist, lerpK, py, shiftLock) {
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
    const k = lerpK == null ? 1 : lerpK;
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

// ───────── 하늘 · 지면 ─────────
function drawSkyGround(ctx, view, t) {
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
    sky.addColorStop(0, '#5fa8e8');
    sky.addColorStop(0.55, '#a8d4f0');
    sky.addColorStop(0.9, '#dcefff');
    sky.addColorStop(1, '#eef8ff');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, Math.min(H, hy));
    // 해
    const sun = ctx.createRadialGradient(W * 0.78, hy - H * 0.42, 0, W * 0.78, hy - H * 0.42, Math.max(W, H) * 0.22);
    sun.addColorStop(0, 'rgba(255,250,220,.95)');
    sun.addColorStop(0.25, 'rgba(255,244,196,.55)');
    sun.addColorStop(1, 'rgba(255,244,196,0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, W, Math.min(H, hy));
    // 구름 (천천히 흐른다)
    ctx.globalAlpha = 0.85;
    for (let i = 0; i < 7; i++) {
      const speed = 6 + i * 2;
      const cx = ((i * 137 + t * speed) % (W + 260)) - 130;
      const cy = hy - H * (0.18 + (i % 3) * 0.09);
      const s = 0.7 + (i % 3) * 0.25;
      ctx.fillStyle = '#ffffff';
      for (let p = 0; p < 3; p++) {
        roundRect(ctx, cx + p * 26 * s, cy + (p % 2 ? -6 : 0) * s, 40 * s, 16 * s, 8 * s);
      }
    }
    ctx.globalAlpha = 1;
  }
  if (hy < H) {
    const top = Math.max(0, hy);
    const gnd = ctx.createLinearGradient(0, hy, 0, H);
    gnd.addColorStop(0, '#9cc880');
    gnd.addColorStop(0.28, '#7fb069');
    gnd.addColorStop(1, '#4f7f43');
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
// opts: facing('front'|'back'|'left'|'right') · phase · speed · air · vy · dash · cast · attack
//       · lift(점프 픽셀) · turn · alpha · land
function drawAvatar(ctx, sx, sy, u, cfg, opts) {
  const o = opts || {};
  const facing = o.facing || 'front';
  const bt = BODY_TYPES[cfg.body] || BODY_TYPES[1];
  const H = 2.0 * u * bt.scale;
  if (H < 3) return;

  const time = o.time || 0;
  const phase = o.phase == null ? (o.swing || 0) * Math.PI : o.phase;
  const sp = clamp(o.speed == null ? 0 : o.speed, 0, 1.2);
  const air = clamp01(o.air || 0);
  const dash = clamp01(o.dash || 0);
  const cast = clamp01(o.cast || 0);
  const atk = clamp01(o.attack || 0);
  const land = clamp01(o.land || 0);
  const lift = Math.max(0, o.lift || 0);
  const turn = clamp(o.turn || 0, -1, 1);
  const alpha = o.alpha == null ? 1 : o.alpha;
  const bob = o.bob || 0;

  const style = cfg.hairStyle | 0;
  const cloth = cfg.cloth || '#2f5f8f';
  const cDark = shade(cloth, -0.22);
  const cLight = shade(cloth, 0.14);
  const skin = SKIN_TONES[cfg.skin] || SKIN_TONES[0];
  const skinD = shade(skin, -0.13);
  const hair = HAIR_COLORS[cfg.hairColor] || HAIR_COLORS[0];
  const hairD = shade(hair, -0.18);
  const gold = '#e8cf8a';
  const bookColor = cfg.bookColor || '#3c6a4a';
  const bookGlow = o.bookGlow || '#7fe0a0';

  // 비율 (H = 2.0 월드 단위)
  const legH = H * 0.40;
  const legW = H * 0.115;
  const hipW = H * 0.15;
  const torH = H * 0.32;
  const torW = H * 0.31;
  const armW = H * 0.095;
  const armH = H * 0.30;
  const headH = H * 0.27 * (bt.head || 1);
  const headW = headH * 1.04;

  const bodyY = sy - lift - bob;
  const hipY = bodyY - legH;
  const torTopY = hipY - torH;
  const shoulderY = torTopY + torH * 0.14;
  const headTopY = torTopY - headH * 0.92;
  const side = facing === 'left' || facing === 'right';
  const back = facing === 'back';

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(sx, 0);
  if (facing === 'left') ctx.scale(-1, 1);

  // 착지 스쿼시 (발을 기준으로 눌린다)
  if (land > 0.01) {
    ctx.translate(0, sy);
    ctx.scale(1 + land * 0.10, 1 - land * 0.14);
    ctx.translate(0, -sy);
  }

  // ── 그림자 ──
  {
    const k = clamp01(1 - lift / (H * 2.4));
    const sh = 0.55 + 0.45 * k;
    ellipseFill(ctx, 0, sy, H * 0.2 * sh, H * 0.06 * sh, 'rgba(16,26,16,' + (0.26 * (0.3 + 0.7 * k)).toFixed(3) + ')');
  }

  // ── 망토 (몸 뒤) ──
  {
    const flow = sp * 0.5 + air * 0.5 + dash * 0.5 + cast * 0.2;
    const sway = Math.sin(phase * 0.9 + time * 2.4) * 0.1;
    const w = torW * 1.0;
    const topY = torTopY + torH * 0.1;
    const len = torH * (1.15 + flow * 0.5);
    polyFill(ctx, [
      [-w * 0.52, topY],
      [w * 0.52, topY],
      [w * 0.62 + sway * 10, topY + len],
      [w * 0.1 + sway * 6, topY + len * 0.92],
      [-w * 0.5 + sway * 6, topY + len * 0.96],
    ], shade(cloth, -0.32));
    polyFill(ctx, [
      [-w * 0.5, topY],
      [w * 0.4, topY],
      [w * 0.48 + sway * 8, topY + len * 0.55],
      [-w * 0.44 + sway * 5, topY + len * 0.6],
    ], shade(cloth, -0.4));
    // 망토 금장 고리
    box(ctx, -w * 0.5, topY - H * 0.012, w, H * 0.022, gold);
  }

  // ── 다리 (두 마디) ──
  const stride = H * 0.09;
  const sinP = Math.sin(phase);
  const legLiftL = Math.max(0, -sinP) * stride * (sp > 0.05 ? 1 : 0) + air * H * 0.06;
  const legLiftR = Math.max(0, sinP) * stride * (sp > 0.05 ? 1 : 0) + air * H * 0.02;
  const drawLeg = (dir, liftAmt, backLeg) => {
    const hipX = dir * hipW;
    const kneeBend = (liftAmt / (stride + 0.001)) * H * 0.05;
    const kx = hipX + dir * H * 0.012 + sinP * dir * H * 0.012 * sp;
    const ky = hipY + legH * 0.52 - liftAmt * 0.55;
    const fx = kx + sinP * dir * H * 0.01 * sp - kneeBend * dir * 0.3;
    const fy = hipY + legH - liftAmt;
    const col = backLeg ? cDark : cloth;
    box(ctx, hipX - legW / 2, hipY, legW, legH * 0.56 - liftAmt * 0.5, shade(col, backLeg ? -0.08 : 0));
    box(ctx, kx - legW * 0.46, ky, legW * 0.92, legH * 0.48, col);
    // 부츠
    box(ctx, fx - legW * 0.55, fy - H * 0.045, legW * 1.15, H * 0.05, '#43301f');
    box(ctx, fx - legW * 0.55, fy - H * 0.075, legW * 1.15, H * 0.02, '#5b4326');
  };
  drawLeg(-1, legLiftL, true);
  drawLeg(1, legLiftR, false);

  // ── 뒤쪽 팔 ──
  const armSwing = -sinP * H * 0.055 * sp;
  const drawArm = (dir, isFront) => {
    const shX = dir * (torW * 0.5 + armW * 0.35);
    const shY = shoulderY;
    let elbowX = shX + dir * armW * 0.25;
    let elbowY = shY + armH * 0.5 + armSwing * (isFront ? -1 : 1);
    let handX = elbowX + dir * armW * 0.15;
    let handY = elbowY + armH * 0.5;
    if (isFront && cast > 0.02) {
      // 시전: 팔을 앞·위로 든다
      elbowX = shX + dir * armW * 0.5;
      elbowY = shY - armH * 0.35 * cast + armH * 0.5 * (1 - cast);
      handX = elbowX + dir * armW * 0.9 * cast;
      handY = elbowY - armH * 0.55 * cast;
    }
    if (isFront && atk > 0.02 && cast < 0.3) {
      elbowX = shX + dir * armW * (0.4 + atk * 0.8);
      elbowY = shY + armH * 0.35;
      handX = elbowX + dir * armW * 1.0 * atk;
      handY = elbowY + armH * 0.1;
    }
    if (air > 0.05) {
      elbowX = shX + dir * armW * (0.4 + air * 0.5);
      elbowY = shY + armH * 0.35;
      handX = elbowX + dir * armW * (0.4 + air * 0.6);
      handY = elbowY - armH * 0.1 * air;
    }
    const armCol = isFront ? cloth : cDark;
    // 위팔
    polyFill(ctx, [
      [shX - armW * 0.5, shY],
      [shX + armW * 0.5, shY],
      [elbowX + armW * 0.45, elbowY],
      [elbowX - armW * 0.45, elbowY],
    ], armCol);
    // 아래팔
    polyFill(ctx, [
      [elbowX - armW * 0.45, elbowY],
      [elbowX + armW * 0.45, elbowY],
      [handX + armW * 0.4, handY],
      [handX - armW * 0.4, handY],
    ], isFront ? cloth : cDark);
    box(ctx, handX - armW * 0.46, handY - H * 0.005, armW * 0.92, H * 0.014, gold);
    box(ctx, handX - armW * 0.42, handY + H * 0.008, armW * 0.84, H * 0.05, isFront ? skin : skinD);
    // 손에 든 지팡이 + 보석
    if (isFront) {
      const gx = handX + armW * 0.55;
      const gy = handY + H * 0.02;
      ctx.save();
      ctx.translate(gx, gy);
      ctx.rotate(-0.25 - cast * 0.5 - atk * 0.4);
      box(ctx, -H * 0.012, -H * 0.28, H * 0.024, H * 0.3, '#6b4a2f');
      box(ctx, -H * 0.02, -H * 0.305, H * 0.04, H * 0.03, gold);
      const gemA = 0.5 + cast * 0.5 + atk * 0.5;
      const gg = ctx.createRadialGradient(0, -H * 0.33, 0, 0, -H * 0.33, H * 0.09);
      gg.addColorStop(0, rgba(bookGlow, gemA));
      gg.addColorStop(1, rgba(bookGlow, 0));
      ctx.fillStyle = gg;
      ctx.beginPath();
      ctx.arc(0, -H * 0.33, H * 0.09, 0, TAU);
      ctx.fill();
      box(ctx, -H * 0.022, -H * 0.352, H * 0.044, H * 0.044, bookGlow);
      ctx.restore();
    }
    return { handX, handY };
  };
  drawArm(-1, false);

  // ── 몸통 ──
  box(ctx, -torW / 2, torTopY, torW, torH, cloth);
  box(ctx, -torW * 0.5, torTopY, torW * 0.16, torH * 0.95, cLight);          // 앞 여밈
  box(ctx, -torW * 0.52, torTopY + torH * 0.02, torW * 1.04, torH * 0.1, cLight); // 옷깃
  box(ctx, -torW * 0.54, torTopY + torH * 0.62, torW * 1.08, torH * 0.1, '#5b4326'); // 벨트
  box(ctx, -torW * 0.09, torTopY + torH * 0.6, torW * 0.18, torH * 0.14, gold);      // 버클
  // 어깨 장식
  for (const dir of [-1, 1]) {
    box(ctx, dir * torW * 0.5 - torW * 0.09, torTopY + torH * 0.02, torW * 0.18, torH * 0.1, cLight);
    box(ctx, dir * torW * 0.5 - torW * 0.06, torTopY - torH * 0.005, torW * 0.12, torH * 0.02, gold);
  }
  // 로브 자락
  box(ctx, -torW * 0.6, torTopY + torH * 0.72, torW * 0.24, torH * 0.4, cDark);
  box(ctx, torW * 0.36, torTopY + torH * 0.72, torW * 0.24, torH * 0.4, cDark);

  // ── 떠다니는 마도서 (허리 옆 → 시전하면 앞으로) ──
  {
    const k = Math.max(cast, atk * 0.8);
    const hoverX = -torW * 0.95 + Math.sin(time * 1.1) * H * 0.01;
    const hoverY = torTopY + torH * 0.45 + Math.sin(time * 1.7) * H * 0.012;
    const bx = lerp(hoverX, -torW * 0.2, k);
    const by = lerp(hoverY, torTopY + torH * 0.15, k);
    const open = lerp(0.18, 1.2, k);
    const bw = H * 0.12 * (1 + k * 0.25);
    const bh = H * 0.19 * (1 + k * 0.2);
    // 후광
    const gg = ctx.createRadialGradient(bx, by, 0, bx, by, bw * 4);
    gg.addColorStop(0, rgba(bookGlow, 0.35 + k * 0.4));
    gg.addColorStop(1, rgba(bookGlow, 0));
    ctx.fillStyle = gg;
    ctx.beginPath();
    ctx.arc(bx, by, bw * 4, 0, TAU);
    ctx.fill();
    // 표지 두 쪽이 열린다
    const wing = Math.sin(open) * bw * 1.1;
    polyFill(ctx, [[bx, by - bh / 2], [bx - bw * 0.5 - wing, by - bh * 0.36], [bx - bw * 0.5 - wing, by + bh * 0.46], [bx, by + bh / 2]], bookColor);
    polyFill(ctx, [[bx, by - bh / 2], [bx + bw * 0.5 + wing, by - bh * 0.36], [bx + bw * 0.5 + wing, by + bh * 0.46], [bx, by + bh / 2]], shade(bookColor, -0.1));
    box(ctx, bx - bw * 0.5 - wing + bw * 0.08, by - bh * 0.3, bw * 0.4, bh * 0.68, '#efe3c4');
    box(ctx, bx + bw * 0.5 + wing - bw * 0.48, by - bh * 0.3, bw * 0.4, bh * 0.68, '#efe3c4');
    box(ctx, bx - bw * 0.04, by - bh * 0.52, bw * 0.08, bh * 1.04, gold);
    // 룬 고리
    ctx.strokeStyle = rgba(bookGlow, 0.45 + k * 0.45);
    ctx.lineWidth = Math.max(1, H * 0.008);
    ctx.beginPath();
    ctx.ellipse(bx, by, bw * 1.5, bw * 0.52, Math.sin(time * 1.3) * 0.3, 0, TAU);
    ctx.stroke();
  }

  // ── 앞쪽 팔 ──
  const armR = drawArm(1, true);

  // ── 목 · 머리 ──
  box(ctx, -headW * 0.17, torTopY - headH * 0.1, headW * 0.34, headH * 0.12, skinD);
  box(ctx, -headW / 2, headTopY, headW, headH, back ? hair : skin);
  // 귀
  if (!side) {
    box(ctx, -headW * 0.55, headTopY + headH * 0.42, headW * 0.06, headH * 0.22, skinD);
    box(ctx, headW * 0.49, headTopY + headH * 0.42, headW * 0.06, headH * 0.22, skinD);
  }
  // 얼굴
  if (!back) {
    const ex = headW * 0.19;
    const shift = side ? 0 : turn * headW * 0.26;
    const ey = headTopY + headH * 0.44;
    let ew = headW * 0.14, eh = headH * 0.17;
    if (cfg.eyes === 1) { eh = headH * 0.06; }
    else if (cfg.eyes === 2) { eh = headH * 0.08; ew = headW * 0.16; }
    else if (cfg.eyes === 3) { eh = headH * 0.22; ew = headW * 0.17; }
    const blink = o.blink == null ? 1 : o.blink;
    if (side) {
      box(ctx, ex * 0.5, ey, ew, eh * blink, '#ffffff');
      box(ctx, ex * 0.5 + ew * 0.1, ey + eh * 0.1, ew * 0.7, eh * 0.8 * blink, '#1d1d22');
      box(ctx, headW * 0.35, ey + headH * 0.08, headW * 0.1, headH * 0.1, skinD);
    } else {
      for (const dir of [-1, 1]) {
        if (dir < 0 && turn > 0.6) continue;
        if (dir > 0 && turn < -0.6) continue;
        const x = dir * ex - ew / 2 + shift;
        box(ctx, x - ew * 0.12, ey - eh * 0.12, ew * 1.24, eh * 1.24 * blink, '#f8f4ea');
        box(ctx, x, ey, ew, eh * blink, '#1d1d22');
        if (blink > 0.4) box(ctx, x + ew * 0.5, ey + eh * 0.2, ew * 0.24, eh * 0.3, '#ffffff');
        // 눈썹
        box(ctx, x, ey - eh * 0.55, ew, headH * 0.025, shade(hair, -0.1));
      }
      if (Math.abs(turn) > 0.35) box(ctx, shift + turn * headW * 0.1, ey + headH * 0.1, headW * 0.07, headH * 0.09, skinD);
    }
    const my = headTopY + headH * 0.74;
    const mshift = side ? 0 : shift * 0.7;
    if (side) box(ctx, ex * 0.5 - ew * 0.3, my, ew * 0.8, headH * 0.04, '#7a3f34');
    else if (cfg.mouth === 0) box(ctx, mshift - headW * 0.1, my, headW * 0.2, headH * 0.032, '#7a3f34');
    else if (cfg.mouth === 1) {
      box(ctx, mshift - headW * 0.12, my, headW * 0.24, headH * 0.045, '#7a3f34');
      box(ctx, mshift - headW * 0.14, my - headH * 0.02, headW * 0.04, headH * 0.05, '#7a3f34');
      box(ctx, mshift + headW * 0.1, my - headH * 0.02, headW * 0.04, headH * 0.05, '#7a3f34');
    } else if (cfg.mouth === 2) box(ctx, mshift - headW * 0.08, my - headH * 0.01, headW * 0.16, headH * 0.09, '#5e2b25');
    else box(ctx, mshift - headW * 0.02, my, headW * 0.1, headH * 0.035, '#7a3f34');
  }

  // 헤어
  const capH = headH * (style === 0 ? 0.22 : 0.34);
  box(ctx, -headW * 0.54, headTopY - headH * 0.03, headW * 1.08, capH, hair);
  box(ctx, -headW * 0.54, headTopY - headH * 0.05, headW * 1.08, headH * 0.06, hairD);
  box(ctx, -headW * 0.44, headTopY - headH * 0.04, headW * 0.88, headH * 0.05, shade(hair, 0.16));
  if (style === 1) {
    box(ctx, -headW * 0.56, headTopY + capH * 0.5, headW * 0.1, headH * 0.5, hairD);
    box(ctx, headW * 0.46, headTopY + capH * 0.5, headW * 0.1, headH * 0.5, hairD);
    box(ctx, -headW * 0.52, headTopY + headH * 0.32, headW * 1.04, headH * 0.2, hairD);
  } else if (style === 2) {
    box(ctx, -headW * 0.5, headTopY, headW * 0.64, headH * 0.2, hair);
    box(ctx, headW * 0.16, headTopY, headW * 0.3, headH * 0.14, hairD);
  } else if (style === 3) {
    box(ctx, -headW * 0.13, headTopY - headH * 0.28, headW * 0.3, headH * 0.32, hairD);
    box(ctx, -headW * 0.05, headTopY - headH * 0.3, headW * 0.1, headH * 0.1, gold);
  } else if (style === 4) {
    box(ctx, -headW * 0.44, headTopY - headH * 0.2, headW * 0.17, headH * 0.24, hair);
    box(ctx, -headW * 0.08, headTopY - headH * 0.28, headW * 0.17, headH * 0.32, hair);
    box(ctx, headW * 0.27, headTopY - headH * 0.18, headW * 0.17, headH * 0.22, hairD);
  } else if (style === 5) {
    box(ctx, -headW * 0.58, headTopY + capH * 0.2, headW * 0.18, headH * 0.8, hair);
    box(ctx, headW * 0.4, headTopY + capH * 0.2, headW * 0.18, headH * 0.8, hairD);
    box(ctx, -headW * 0.5, headTopY + headH * 0.35, headW, headH * 0.55, hairD);
  }
  if (back) box(ctx, -headW * 0.5, headTopY + capH * 0.5, headW, headH * 0.5, hairD);

  ctx.restore();
  ctx.globalAlpha = 1;
  return armR;
}

// 슬라임 — 발 위치 기준
function drawSlime(ctx, sx, sy, u, s, squash) {
  const scale = s.scale || 1;
  const jw = s.jigW || 0;                       // 적중 찌그러짐 (맞으면 옆으로 퍼지고 납작해진다)
  const baseW = u * 1.2 * scale;
  const w = baseW * (1 + jw * 0.3);
  if (w < 2) return;
  const water = s.type === 'water';
  const elite = s.variant === 'elite';
  const king = s.variant === 'king';
  const main = king ? '#8f5fd8' : elite ? (water ? '#4fe0c0' : '#ff9a4a') : (water ? '#5fc8b8' : '#f07a45');
  const dark = shade(main, -0.24);
  const hop = squash == null ? 1 : squash;
  const hh = baseW * (0.5 + 0.16 * (1 - hop)) * (1 - jw * 0.35);
  const flash = s.flash > 0;

  ellipseFill(ctx, sx, sy, w * 0.46, w * 0.15, 'rgba(16,26,16,.24)');
  const y = sy - hh;
  if (elite || king) {
    // 오라
    const g = ctx.createRadialGradient(sx, y + hh * 0.4, 0, sx, y + hh * 0.4, w * 1.1);
    g.addColorStop(0, rgba(king ? '#b98fff' : main, 0.3));
    g.addColorStop(1, rgba(king ? '#b98fff' : main, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(sx, y + hh * 0.4, w * 1.1, 0, TAU);
    ctx.fill();
  }
  roundBox(ctx, sx - w / 2, y, w, hh, w * 0.22, flash ? '#ffffff' : dark);
  const tw = w * 0.74;
  const th = hh * 0.62;
  roundBox(ctx, sx - tw / 2, y - th * 0.1, tw, th, w * 0.2, flash ? '#ffffff' : main);
  // 하이라이트
  if (!flash) {
    ctx.globalAlpha = 0.55;
    roundBox(ctx, sx - tw * 0.3, y - th * 0.02, tw * 0.22, th * 0.2, tw * 0.1, '#ffffff');
    ctx.globalAlpha = 1;
  }
  if (flash) return;
  // 눈·입
  const ey = y - th * 0.02 + th * 0.34;
  box(ctx, sx - w * 0.17, ey, w * 0.1, w * 0.13, '#20222a');
  box(ctx, sx + w * 0.07, ey, w * 0.1, w * 0.13, '#20222a');
  box(ctx, sx - w * 0.16, ey + w * 0.02, w * 0.03, w * 0.04, '#ffffff');
  box(ctx, sx + w * 0.08, ey + w * 0.02, w * 0.03, w * 0.04, '#ffffff');
  box(ctx, sx - w * 0.06, y + th * 0.1, w * 0.12, w * 0.045, '#20222a');
  // 왕관
  if (elite || king) {
    const crown = king ? '#ffd75a' : '#e8cf8a';
    const cy = y - th * 0.1 - w * 0.05;
    box(ctx, sx - w * 0.2, cy, w * 0.4, w * 0.07, crown);
    for (let i = 0; i < 4; i++) {
      box(ctx, sx - w * 0.2 + i * w * 0.11, cy - w * 0.1, w * 0.05, w * 0.11, crown);
    }
  }
  // HP 바
  if (s.hpBarTimer > 0 && s.hpBarTimer !== undefined) {
    const k = clamp(s.hp / s.maxHp, 0, 1);
    const bw = w * 0.86;
    const by = y - w * 0.34;
    ctx.globalAlpha = Math.min(1, s.hpBarTimer * 2);
    roundBox(ctx, sx - bw / 2, by, bw, w * 0.07, w * 0.035, 'rgba(10,14,18,.75)');
    roundBox(ctx, sx - bw / 2 + 1, by + 1, (bw - 2) * k, w * 0.07 - 2, w * 0.03, k > 0.5 ? '#7fe08a' : k > 0.25 ? '#ffd75a' : '#ff6a5a');
    ctx.globalAlpha = 1;
  }
}

// ───────── 월드 (마을·사냥터·전투) ─────────
const DEFAULT_AVATAR = { body: 1, skin: 0, hairStyle: 1, hairColor: 0, eyes: 0, mouth: 1, cloth: '#2f5f8f' };

export class World2D {
  constructor(renderer, avatarCfg, attrId) {
    this.renderer = renderer;
    this.view = new View(renderer);
    this.camera = this.view.camera;
    this.attr = attrOf(attrId);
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
    this.castPose = 0;
    this.anim = { phase: 0, speed: 0, air: 0, dash: 0, land: 0, prevY: 0, vy: 0, blink: 0, blinkTimer: 2.4 };
    this.alive = true;
    this.obstacles = [];
    this.remote = new Map();
    this.props = [];
    this.decals = [];
    this.camYaw = Math.PI;
    this.camPitch = 0.32;
    this.camDist = 7;
    this.shakeAmt = 0;
    this.shakeT = 0;
    // game.js가 3D의 mesh/property를 쓰는 자리 — 같은 모양의 가벼운 객체로 대신한다
    this.player = { position: this.playerPos, rotation: { y: Math.PI } };
    this.castRing = { material: { opacity: 0 }, scale: { v: 1, setScalar(v) { this.v = v; } } };

    this.buildProps();
    this.view.follow(this.playerPos.x, this.playerPos.z, this.camYaw, this.camPitch, this.camDist, 1);
    this.spawnInitialSlimes();
  }

  addShake(amount) { this.shakeAmt = Math.min(1.1, this.shakeAmt + amount); }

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
      this.obstacles.push({ x, z, r: 3.4, hw: 2.9, hd: 2.5, rot });
    }

    let ti = 0;
    for (const [x, z, s] of [[-16, 6, 1], [-17, -4, 0.9], [16, 6, 1.05], [17, -5, 0.95], [-14, 14, 1.1], [14, 15, 1]]) {
      P.push({ kind: 'tree', x, z, s, pine: (ti++ % 2) === 1 });
    }
    for (let i = 0; i < 30; i++) {
      const a = rnd() * TAU;
      const r = 22 + rnd() * 26;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (z < -14 && Math.abs(x) < 22) continue;
      P.push({ kind: 'tree', x, z, s: 0.7 + rnd() * 0.6, pine: i % 3 === 0 });
    }

    P.push({ kind: 'well', x: -3.5, z: 8.5 });
    this.obstacles.push({ x: -3.5, z: 8.5, r: 1.6 });

    P.push({ kind: 'pond', x: 14.5, z: 9.5 });
    this.obstacles.push({ x: 14.5, z: 9.5, r: 3.5 });

    for (const [x, z] of [[-5, 8], [5, 8], [-5, -2], [5, -2], [-2, -16], [2, -16]]) {
      P.push({ kind: 'lamp', x, z });
    }

    P.push({ kind: 'board', x: -7.6, z: 1.4, rot: 0.5 });
    P.push({ kind: 'stall', x: 7.9, z: 4.2, rot: -1.0, color: '#b5533c', strip: '#f2e8d2' });
    P.push({ kind: 'stall', x: -7.9, z: 4.2, rot: 1.0, color: '#3f5f8f', strip: '#e8f0f8' });
    P.push({ kind: 'sign', x: 6, z: -16, text: '슬라임 사냥터 →' });

    for (const [x, z, rot, color] of [[-6.4, 0.2, 0.4, '#b5533c'], [6.4, 0.2, -0.4, '#3f5f8f'], [-10.8, 3.2, 1.2, '#8a6a3a'], [10.8, 3.2, -1.2, '#4a6b3a']]) {
      P.push({ kind: 'banner', x, z, color, phase: rnd() * 6 });
    }
    P.push({ kind: 'fence', x1: -2.6, z1: -6, x2: -2.6, z2: -16 });
    P.push({ kind: 'fence', x1: 2.6, z1: -6, x2: 2.6, z2: -16 });
    P.push({ kind: 'fence', x1: -7, z1: 12.6, x2: 7, z2: 12.6 });

    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      const r = 19 + rnd() * 3;
      P.push({ kind: 'rock', x: Math.cos(a) * r, z: -34 + Math.sin(a) * r, s: 0.8 + rnd() * 0.8 });
    }
    for (let i = 0; i < 7; i++) {
      const a = rnd() * TAU;
      const r = 8 + rnd() * 10;
      P.push({ kind: 'deadTree', x: Math.cos(a) * r, z: -34 + Math.sin(a) * r });
    }
    for (let i = 0; i < 14; i++) {
      const a = rnd() * TAU;
      const r = rnd() * 15;
      P.push({ kind: 'mushroom', x: Math.cos(a) * r, z: -34 + Math.sin(a) * r, red: i % 2 === 0 });
    }
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * TAU;
      const r = 52 + rnd() * 6;
      P.push({ kind: 'hill', x: Math.cos(a) * r, z: Math.sin(a) * r, h: 3 + rnd() * 4, tone: i % 3 === 0 });
    }

    P.push({ kind: 'chief', x: -2.6, z: 3.4, yaw: 0.78 });

    this.decals = [
      { kind: 'circle', x: 0, z: 3, r: 11, color: '#cdb891' },
      { kind: 'circle', x: 0, z: -34, r: 19, color: '#a4906a' },
    ];
    for (let i = 0; i < 9; i++) {
      this.decals.push({ kind: 'rect', x: (i % 2 ? 0.5 : -0.5), z: -10 - i * 3, w: 3.4, d: 4.4, color: 'rgba(198,178,140,.92)' });
    }
    // 잔디 결 · 꽃 (투영 없이 지면 색만 살짝)
    this.grassSpots = [];
    for (let i = 0; i < 60; i++) {
      const a = rnd() * TAU;
      const r = 8 + rnd() * 40;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (z < -16 && Math.abs(x) < 20) continue;
      this.grassSpots.push({ x, z, s: 0.6 + rnd() * 0.8, tone: i % 3 });
    }
    this.flowers = [];
    for (let i = 0; i < 44; i++) {
      const a = rnd() * TAU;
      const r = 13 + rnd() * 26;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (z < -16) continue;
      this.flowers.push({ x, z, c: ['#ffd457', '#ff8fb0', '#b98fff', '#fff1a8', '#ff7a5c'][i % 5] });
    }
  }

  // ── 슬라임 ──
  makeSlime(type, level, variant = 'normal') {
    const water = type === 'water';
    const king = variant === 'king';
    const elite = variant === 'elite';
    const baseHp = (king ? 320 : elite ? 110 : 38) + (level - 1) * (king ? 60 : elite ? 18 : 8);
    return {
      group: { position: new THREE.Vector3() },
      hp: baseHp, maxHp: baseHp, level, type, variant,
      scale: king ? 1.9 : elite ? 1.35 : 1,
      element: water ? 'water' : 'fire',
      alive: true, respawn: 0, hop: Math.random() * TAU,
      home: new THREE.Vector3(), flash: 0, phase: Math.random() * TAU,
      bounce: 0, squash: 1, hpBarTimer: 0, lunge: 0, jig: 0, jigU: 0, jigW: 0,
    };
  }

  spawnSlime(slime, x, z) {
    slime.group.position.set(x, 0, z);
    slime.home.set(x, 0, z);
    slime.hp = slime.maxHp;
    slime.alive = true;
    slime.respawn = 0;
    slime.hpBarTimer = 0;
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
    const eliteSpots = [[-9, -38, 'elite'], [9, -41, 'elite'], [0, -36.5, 'king']];
    eliteSpots.forEach(([x, z, variant], i) => {
      const slime = this.makeSlime(i === 1 ? 'fire' : 'water', variant === 'king' ? 6 : 4, variant);
      this.spawnSlime(slime, x, z);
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
  setPlayerPosition(x, z, yaw, moving, y = 0, opts = {}) {
    const dx = x - this.playerPos.x;
    const dz = z - this.playerPos.z;
    this.anim.phase += Math.hypot(dx, dz) * 4.6;
    this.playerPos.set(x, 0, z);
    this.anim.prevY = this.playerHeight;
    this.playerHeight = Math.max(0, y || 0);
    this.anim.vy = opts.vy || 0;
    this.anim.speed = moving ? clamp(opts.speed == null ? 1 : opts.speed, 0, 1.4) : 0;
    this.anim.dash = opts.dash ? 1 : 0;
    this.castPose = Math.max(this.castPose, opts.cast || 0);
    this.attackPose = Math.max(this.attackPose, opts.attack || 0);
    if (this.anim.prevY > 0.06 && this.playerHeight <= 0.01) {
      this.anim.land = Math.min(1, 0.35 + Math.abs(this.anim.vy) * 0.06);
      this.burst(new THREE.Vector3(x, 0.15, z), '#d8f0c8', 8, 2.6);
      for (let i = 0; i < 3; i++) this.puff(x, z, '#d6c9a8', 0.13, 0.5);
    }
    // 걸을 때 발밑 먼지 · 대시할 때 잔상 먼지 (2D)
    if (moving && this.playerHeight <= 0.05) {
      this._dustAcc = (this._dustAcc || 0) + Math.hypot(dx, dz);
      if (this._dustAcc > (opts.dash ? 0.3 : 1.2)) {
        this._dustAcc = 0;
        this.puff(x, z, opts.dash ? '#e8f2ff' : '#d6c9a8', opts.dash ? 0.14 : 0.1, opts.dash ? 0.7 : 0.35);
      }
    } else {
      this._dustAcc = 0;
    }
    this.player.position.copy(this.playerPos);
    this.player.position.y = this.playerHeight;
    this.player.rotation.y = yaw;
    this.playerYaw = yaw;
    this.moving = !!moving;
  }

  playCast() {
    this.castPose = Math.max(this.castPose, 0.85);
    this.castRing.material.opacity = 0.9;
    this.castRing.scale.setScalar(0.55);
    // 마법진 잔광
    this.castGlow = 1.7;
  }

  // 발밑 먼지 한 덩이 (빛나지 않는 파편 — 2D는 파편 배열을 그대로 쓴다)
  puff(x, z, color, size, up) {
    this.particles.push({
      x: x + (Math.random() - 0.5) * 0.3, y: 0.05, z: z + (Math.random() - 0.5) * 0.3,
      vx: (Math.random() - 0.5) * 0.8,
      vy: (up == null ? 0.45 : up) + Math.random() * 0.35,
      vz: (Math.random() - 0.5) * 0.8,
      life: 0.42 + Math.random() * 0.25, t: 0,
      size: size || 0.1, color: color || '#d6c9a8', grav: 0.8, glow: false,
    });
  }

  // ── 스킬 ──
  // source: 'attack'(기본 공격) | 'skill'(속성 스킬) — 퀘스트(스킬로 처치) 판정에 쓰인다
  castBolt(origin, dir, attrId, damage, speed, size, tint, source) {
    const attr = attrOf(attrId);
    this.projectiles.push({
      pos: origin.clone(),
      dir: dir.clone().normalize(),
      speed: speed || 26,
      damage,
      attrId,
      color: tint || attr.color,
      glow: attr.glow || attr.color,
      fx: attr.fx || 'cube',
      size: size || 0.26,
      life: 2.4,
      trail: 0,
      source: source || 'attack',
    });
  }

  castNova(center, attrId, damage, radius, tint, source) {
    const attr = attrOf(attrId);
    const color = tint || attr.color;
    const glow = attr.glow || color;
    const rad = radius || 5.5;
    this.rings.push({ kind: 'ring', x: center.x, z: center.z, t: 0, life: 0.55, radius: rad, color });
    this.rings.push({ kind: 'ring2', x: center.x, z: center.z, t: 0, life: 0.75, radius: rad, color: glow });
    this.rings.push({ kind: 'pillar', x: center.x, z: center.z, t: 0, life: 0.55, radius: rad, color });
    const fx = attr.fx || 'cube';
    if (fx === 'petal') {
      for (let i = 0; i < 20; i++) {
        const a = Math.random() * TAU;
        this.particles.push({
          x: center.x + Math.cos(a) * rad * 0.6, y: 0.4 + Math.random() * 1.4, z: center.z + Math.sin(a) * rad * 0.6,
          vx: Math.cos(a) * 2.4, vy: 2.4 + Math.random() * 2, vz: Math.sin(a) * 2.4,
          life: 1.1, t: 0, size: 0.16, color: i % 2 ? color : glow, grav: 3.2, shape: 'petal',
        });
      }
    } else if (fx === 'bone') {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        const r = rad * (0.25 + Math.random() * 0.6);
        this.rings.push({ kind: 'bone', x: center.x + Math.cos(a) * r, z: center.z + Math.sin(a) * r, t: 0, life: 0.8, radius: 0.3, color: '#efe8d8' });
      }
    } else if (fx === 'cross') {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        this.particles.push({
          x: center.x + Math.cos(a) * rad * 0.5, y: 0.5, z: center.z + Math.sin(a) * rad * 0.5,
          vx: Math.cos(a) * 5, vy: 0.6, vz: Math.sin(a) * 5,
          life: 0.6, t: 0, size: 0.2, color, grav: 0, shape: 'ray',
        });
      }
    } else if (fx === 'ring' || fx === 'void') {
      for (let i = 0; i < 3; i++) {
        this.rings.push({ kind: 'ring', x: center.x, z: center.z, t: -i * 0.08, life: 0.7 + i * 0.12, radius: rad * (0.6 + i * 0.15), color: i === 1 ? glow : color });
      }
    }
    this.burst(new THREE.Vector3(center.x, 0.8, center.z), color, 18, 5.2);
    this.burst(new THREE.Vector3(center.x, 1.2, center.z), glow, 8, 3.2);
    this.addShake(0.35);
    for (const s of this.slimes) {
      if (!s.alive) continue;
      const d = Math.hypot(s.group.position.x - center.x, s.group.position.z - center.z);
      if (d <= rad) this.hitSlime(s, damage, attrId, source || 'skill');
    }
  }

  hitSlime(slime, damage, attrId, source) {
    if (!slime.alive) return;
    const mult = attrId ? elementMultiplier(attrId, slime.element) : 1;
    const total = damage * mult;
    slime.hp -= total;
    slime.killedBy = source || 'attack';
    slime.flash = 0.15;
    // 적중 피드백 — 흰 섬광 + 쫀득한 찌그러짐 + 적중 지점의 짧은 고리
    slime.jig = Math.min(1.5, (slime.jig || 0) + 0.85);
    slime.jigU = 0;
    slime.hpBarTimer = 2.2;
    this.burst(slime.group.position.clone().setY(0.7 * slime.scale), attrOf(attrId).glow || '#ffffff', 6, 2.6);
    this.rings.push({ kind: 'ring', x: slime.group.position.x, z: slime.group.position.z, t: 0, life: 0.26, radius: 0.85 * slime.scale, color: mult > 1 ? '#fff3c4' : '#ffffff' });
    this.addShake(mult > 1 ? 0.16 : 0.07);
    if (this.onDamage) this.onDamage(slime, Math.round(total), mult);
    if (slime.hp <= 0) {
      slime.alive = false;
      slime.respawn = slime.variant === 'king' ? 22 : slime.variant === 'elite' ? 11 : 5 + Math.random() * 3;
      const pos = slime.group.position.clone().setY(0.6 * slime.scale);
      this.burst(pos, slime.type === 'water' ? '#8fe8d8' : '#ffb27a', slime.variant === 'king' ? 34 : 18, 6.5);
      this.burst(pos, '#ffe08a', 8, 3.4);
      this.addShake(slime.variant === 'king' ? 0.55 : 0.2);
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
        grav: 9,
        glow: true,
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
          cfg: { ...(p.avatar || DEFAULT_AVATAR), bookColor: attrOf(p.attr).dark },
          glow: attrOf(p.attr).glow,
          phase: 0,
          speed: 0,
        };
        this.remote.set(id, rp);
      } else {
        rp.target.set(tx, 0, tz);
        rp.yaw = p.yaw || rp.yaw;
        rp.name = p.name || rp.name;
        rp.level = p.level || rp.level;
        if (p.avatar) rp.cfg = { ...p.avatar, bookColor: attrOf(p.attr).dark };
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
    if (this.attackPose > 0) this.attackPose = Math.max(0, this.attackPose - dt * 7);
    if (this.castPose > 0) this.castPose = Math.max(0, this.castPose - dt * 3.6);
    this.anim.land = Math.max(0, this.anim.land - dt * 3.2);
    this.anim.blinkTimer -= dt;
    if (this.anim.blinkTimer <= 0) { this.anim.blink = 0.14; this.anim.blinkTimer = 2.4 + Math.random() * 3.4; }
    if (this.anim.blink > 0) this.anim.blink -= dt;
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 2.6);

    // 슬라임
    for (const s of this.slimes) {
      if (s.hpBarTimer > 0) s.hpBarTimer -= dt;
      if (!s.alive) {
        s.respawn -= dt;
        if (s.respawn <= 0) {
          if (s.variant === 'king') this.spawnSlime(s, 0, -36.5);
          else if (s.variant === 'elite') {
            const a = Math.random() * TAU;
            const r = 6 + Math.random() * 8;
            this.spawnSlime(s, Math.cos(a) * r, -38 + Math.sin(a) * r);
          } else {
            const a = Math.random() * TAU;
            const r = Math.random() * 13;
            this.spawnSlime(s, Math.cos(a) * r, -34 + Math.sin(a) * r);
          }
        }
        continue;
      }
      s.phase += dt;
      const dx = this.playerPos.x - s.group.position.x;
      const dz = this.playerPos.z - s.group.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 17 && this.alive) {
        const nx = dist > 0.0001 ? dx / dist : 0;
        const nz = dist > 0.0001 ? dz / dist : 0;
        const speed = (s.type === 'water' ? 2.1 : 2.7) * (s.variant === 'king' ? 0.7 : s.variant === 'elite' ? 0.9 : 1);
        if (dist > (s.variant === 'king' ? 2.2 : 1.4)) {
          s.group.position.x += nx * speed * dt;
          s.group.position.z += nz * speed * dt;
        } else if (s.phase > 1.1) {
          s.phase = 0;
          s.lunge = 0.26;
          if (this.onPlayerHit) this.onPlayerHit((s.type === 'water' ? 6 : 8) * (s.variant === 'king' ? 2.2 : s.variant === 'elite' ? 1.5 : 1), s);
        }
      }
      if (s.lunge > 0) s.lunge = Math.max(0, s.lunge - dt);
      const hop = Math.abs(Math.sin(t * (s.variant === 'king' ? 2.6 : 4) + s.hop));
      s.bounce = hop * 0.32 * s.scale;
      s.squash = hop;
      if (s.jig > 0) {
        s.jig = Math.max(0, s.jig - dt * 3.0);
        s.jigU += dt;
      }
      s.jigW = s.jig > 0.01 ? Math.sin(s.jigU * 30) * s.jig : 0;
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
          vx: 0, vy: p.fx === 'flame' ? 1.2 : 0.4, vz: 0,
          life: 0.26, t: 0,
          size: p.size * (p.fx === 'petal' ? 0.7 : 0.5),
          color: p.glow,
          grav: p.fx === 'flame' ? -2 : 1,
          glow: true,
          shape: p.fx === 'petal' ? 'petal' : undefined,
        });
      }
      let dead = p.life <= 0;
      if (!dead) {
        for (const s of this.slimes) {
          if (!s.alive) continue;
          const d = Math.hypot(p.pos.x - s.group.position.x, p.pos.z - s.group.position.z);
          if (d < 1.2 * s.scale && p.pos.y > 0.1 && p.pos.y < 2.2) {
            this.hitSlime(s, p.damage, p.attrId, p.source);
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
      p.vy -= (p.grav == null ? 9 : p.grav) * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0) { p.y = 0; p.vy = 0; p.vx *= 0.6; p.vz *= 0.6; }
      if (p.t >= p.life) this.particles.splice(i, 1);
    }

    // 다른 플레이어
    for (const [, rp] of this.remote) {
      const before = rp.pos.clone();
      rp.pos.lerp(rp.target, Math.min(1, dt * 9));
      rp.speed = rp.pos.distanceTo(before) / Math.max(0.0001, dt);
      rp.phase += rp.speed * dt * 4.6;
    }

    // 마법진 — 시전 직후에는 잔광이 천천히 사라진다
    const ringMat = this.castRing.material;
    if (this.castGlow > 0) this.castGlow = Math.max(0, this.castGlow - dt * 1.1);
    ringMat.opacity = Math.max(0, ringMat.opacity - dt * (this.castGlow > 0 ? 1.1 : 2.4));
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
    const t = this.clock;

    ctx.save();
    if (this.shakeAmt > 0.001) {
      this.shakeT += 0.6;
      const s = this.shakeAmt * Math.min(view.W, view.H) * 0.008;
      ctx.translate(Math.sin(this.shakeT * 1.7) * s, Math.cos(this.shakeT * 2.1) * s * 0.8);
    }

    drawSkyGround(ctx, view, t);

    for (const d of this.decals) {
      d._d = (d.x - view.camera.position.x) ** 2 + (d.z - view.camera.position.z) ** 2;
    }
    this.decals.sort((m, n) => n._d - m._d);
    for (const d of this.decals) this.drawDecal(ctx, view, d);

    // 잔디 · 꽃 (지면 디테일)
    const a = {};
    for (const g of this.grassSpots) {
      view.project(g.x, 0.01, g.z, a);
      if (a.behind || a.dist > 46) continue;
      const s = g.s * a.scale;
      if (s < 2) continue;
      ctx.globalAlpha = 0.5;
      ellipseFill(ctx, a.x, a.y, s * 1.6, s * 0.5, g.tone === 0 ? '#6f9f5d' : g.tone === 1 ? '#86b872' : '#93c47e');
      ctx.globalAlpha = 1;
    }
    for (const f of this.flowers) {
      view.project(f.x, 0.02, f.z, a);
      if (a.behind || a.dist > 34) continue;
      const s = Math.max(1.6, a.scale * 0.09);
      box(ctx, a.x - s * 0.3, a.y - s * 2.4, s * 0.6, s * 2.4, '#4f8a3f');
      box(ctx, a.x - s, a.y - s * 3.2, s * 2, s * 1.6, f.c);
    }

    const items = [];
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
    for (const it of items) this.drawItem(ctx, it, t);

    this.drawEffects(ctx, view);
    ctx.restore();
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
      // 먼 쪽 가장자리를 경계로 화면 아래까지 칠한다. (타원을 덧그리면 경계가 판처럼 보인다)
      const top = far.y;
      if (top < H) {
        // 경계를 부드럽게
        const fade = Math.max(10, H * 0.05);
        const g = ctx.createLinearGradient(0, top - fade, 0, top + fade);
        g.addColorStop(0, rgba(d.color, 0));
        g.addColorStop(0.5, rgba(d.color, 0.9));
        g.addColorStop(1, d.color);
        ctx.fillStyle = d.color;
        ctx.fillRect(0, top + fade * 0.5, W, H - top - fade * 0.5);
        ctx.fillStyle = g;
        ctx.fillRect(0, top - fade, W, fade * 2);
      }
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

  drawItem(ctx, it, t) {
    if (window.CG2D_SKIP === it.kind) return;
    const x = it.x, y = it.y, u = it.s;
    switch (it.kind) {
      case 'house': {
        const p = it.p;
        const w = 5.4 * u, h = 3.2 * u;
        // 기단
        ellipseFill(ctx, x, y, w * 0.66, w * 0.24 * this.view.squash, 'rgba(20,30,18,.20)');
        // 옆면(깊이)
        const sw = Math.max(2, w * 0.18);
        polyFill(ctx, [[x + w / 2, y], [x + w / 2 + sw, y - sw * 0.6], [x + w / 2 + sw, y - h - sw * 0.6], [x + w / 2, y - h]], shade(p.wall, -0.2));
        // 앞면
        box(ctx, x - w / 2, y - h, w, h, p.wall);
        box(ctx, x - w / 2, y - 0.4 * u, w, 0.4 * u, '#9a9488');
        // 모서리 기둥
        box(ctx, x - w * 0.5, y - h, w * 0.05, h, shade(p.wall, -0.14));
        box(ctx, x + w * 0.45, y - h, w * 0.05, h, shade(p.wall, -0.14));
        // 지붕
        polyFill(ctx, [[x - w * 0.58, y - h], [x + w * 0.58 + sw, y - h - sw * 0.6], [x + w * 0.06 + sw * 0.5, y - h - 2.4 * u]], p.roof);
        polyFill(ctx, [[x - w * 0.58, y - h], [x + w * 0.58, y - h], [x + w * 0.02, y - h - 2.3 * u]], shade(p.roof, 0.08));
        box(ctx, x - w * 0.6, y - h - 0.12 * u, w * 1.2, 0.14 * u, shade(p.roof, -0.2));
        // 문·창
        box(ctx, x + 0.35 * u, y - 1.95 * u, 1.1 * u, 1.95 * u, '#5b3b22');
        box(ctx, x + 0.2 * u, y - 2.12 * u, 1.4 * u, 0.14 * u, '#6b4a2f');
        box(ctx, x - 1.95 * u, y - 2.45 * u, 0.9 * u, 0.7 * u, '#ffe8a8');
        box(ctx, x + 1.35 * u, y - 2.45 * u, 0.9 * u, 0.7 * u, '#ffe8a8');
        box(ctx, x - 1.5 * u, y - 2.5 * u, 0.06 * u, 0.8 * u, '#6b4a2f');
        box(ctx, x + 1.8 * u, y - 2.5 * u, 0.06 * u, 0.8 * u, '#6b4a2f');
        // 창가 화단
        box(ctx, x - 2.0 * u, y - 1.7 * u, 1.0 * u, 0.18 * u, '#6b4a2f');
        box(ctx, x - 1.75 * u, y - 1.85 * u, 0.18 * u, 0.18 * u, '#e05a7a');
        box(ctx, x - 1.45 * u, y - 1.85 * u, 0.18 * u, 0.18 * u, '#ffd457');
        // 굴뚝 연기
        box(ctx, x - 2.2 * u, y - h - 1.6 * u, 0.6 * u, 1.4 * u, '#9a8a7a');
        for (let i = 0; i < 3; i++) {
          ctx.globalAlpha = 0.32 - i * 0.08;
          roundBox(ctx, x - 2.3 * u + Math.sin(t + i) * 0.1 * u, y - h - 1.9 * u - i * 0.7 * u, 0.8 * u + i * 0.2 * u, 0.6 * u, 0.3 * u, '#e8e8ee');
          ctx.globalAlpha = 1;
        }
        break;
      }
      case 'tree': {
        const p = it.p;
        const s = p.s * u;
        ellipseFill(ctx, x, y, s * 1.35, s * 1.35 * this.view.squash, 'rgba(20,30,18,.16)');
        if (p.pine) {
          box(ctx, x - 0.26 * s, y - 2.2 * s, 0.52 * s, 2.2 * s, '#5b4028');
          for (let i = 0; i < 4; i++) {
            const tw = (1.9 - i * 0.36) * s;
            polyFill(ctx, [[x - tw, y - (2.0 + i * 1.0) * s], [x + tw, y - (2.0 + i * 1.0) * s], [x, y - (3.0 + i * 1.0) * s]], i % 2 ? '#3f7a45' : '#4a8c50');
          }
        } else {
          box(ctx, x - 0.3 * s, y - 2.4 * s, 0.6 * s, 2.4 * s, '#6b4a2f');
          box(ctx, x - 0.45 * s, y - 0.18 * s, 0.9 * s, 0.2 * s, '#5b4028');
          box(ctx, x - 1.3 * s, y - 4.2 * s, 2.6 * s, 1.6 * s, '#3f7a3f');
          box(ctx, x - 0.95 * s, y - 5.2 * s, 1.9 * s, 1.2 * s, '#4b8f47');
          box(ctx, x - 0.55 * s, y - 5.9 * s, 1.1 * s, 0.9 * s, '#57a050');
          box(ctx, x + 0.1 * s, y - 4.6 * s, 0.5 * s, 0.5 * s, '#63b45a');
        }
        break;
      }
      case 'well': {
        const w = u;
        ellipseFill(ctx, x, y, w * 1.3, w * 1.3 * this.view.squash, 'rgba(20,30,18,.18)');
        polyFill(ctx, [[x - 1.2 * w, y], [x + 1.2 * w, y], [x + 1.05 * w, y - 1.0 * w], [x - 1.05 * w, y - 1.0 * w]], '#9a9a9a');
        ellipseFill(ctx, x, y - 1.0 * w, 1.05 * w, 0.34 * w, '#3a6b8a');
        box(ctx, x - 1.3 * w, y - 2.3 * w, 2.6 * w, 0.2 * w, '#6b4a2f');
        box(ctx, x - 1.1 * w, y - 2.2 * w, 0.2 * w, 1.2 * w, '#6b4a2f');
        box(ctx, x + 0.9 * w, y - 2.2 * w, 0.2 * w, 1.2 * w, '#6b4a2f');
        box(ctx, x - 0.9 * w, y - 2.0 * w, 1.8 * w, 0.1 * w, '#8a6238');
        break;
      }
      case 'pond': {
        const w = u;
        ellipseFill(ctx, x, y, 3.3 * w, 3.3 * w * this.view.squash, '#a8a49a');
        ellipseFill(ctx, x, y - 0.12 * w, 3.1 * w, 3.1 * w * this.view.squash, '#5fb0d8');
        ctx.globalAlpha = 0.5;
        ellipseFill(ctx, x - 0.6 * w, y - 0.4 * w, 1.4 * w, 0.5 * w * this.view.squash, '#9fdcf0');
        ctx.globalAlpha = 1;
        for (let i = 0; i < 3; i++) {
          ellipseFill(ctx, x + Math.cos(i * 2.1) * 1.4 * w, y - 0.3 * w + Math.sin(i * 2.1) * 0.7 * w, 0.4 * w, 0.16 * w, '#6fa84a');
        }
        break;
      }
      case 'lamp': {
        const w = u;
        box(ctx, x - 0.11 * w, y - 3.0 * w, 0.22 * w, 3.0 * w, '#5b4326');
        const g = ctx.createRadialGradient(x, y - 3.3 * w, 0, x, y - 3.3 * w, 1.6 * w);
        g.addColorStop(0, 'rgba(255,224,150,.6)');
        g.addColorStop(1, 'rgba(255,224,150,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y - 3.3 * w, 1.6 * w, 0, TAU);
        ctx.fill();
        box(ctx, x - 0.24 * w, y - 3.55 * w, 0.48 * w, 0.55 * w, '#ffdf9a');
        box(ctx, x - 0.3 * w, y - 3.65 * w, 0.6 * w, 0.12 * w, '#5b4326');
        break;
      }
      case 'board': {
        const w = u;
        // 회전은 생략 (블록 가구라 정면으로 그린다)
        box(ctx, x - 1.1 * w, y - 2.6 * w, 0.24 * w, 2.6 * w, '#6b4a2f');
        box(ctx, x + 0.86 * w, y - 2.6 * w, 0.24 * w, 2.6 * w, '#6b4a2f');
        box(ctx, x - 1.4 * w, y - 2.9 * w, 2.8 * w, 1.8 * w, '#8a6238');
        box(ctx, x - 1.2 * w, y - 2.7 * w, 2.4 * w, 1.4 * w, '#f0e2c0');
        for (let i = 0; i < 3; i++) {
          box(ctx, x - 0.9 * w + i * 0.7 * w, y - 2.5 * w, 0.5 * w, 0.6 * w, '#fffaf0');
          box(ctx, x - 0.9 * w + i * 0.7 * w, y - 2.55 * w, 0.1 * w, 0.1 * w, '#c23a44');
        }
        break;
      }
      case 'sign': {
        const w = u;
        box(ctx, x - 0.13 * w, y - 3.2 * w, 0.26 * w, 3.2 * w, '#6b4a2f');
        box(ctx, x - 0.7 * w, y - 3.35 * w, 2.6 * w, 0.9 * w, '#8a6238');
        box(ctx, x - 0.5 * w, y - 3.2 * w, 2.2 * w, 0.6 * w, '#f0e2c0');
        label(ctx, x + 0.6 * w, y - 4.1 * w, it.p.text, { size: 0.34 * u, bg: 'rgba(255,231,168,.94)', w: this.view.W });
        break;
      }
      case 'banner': {
        const w = u;
        box(ctx, x - 0.08 * w, y - 4.0 * w, 0.16 * w, 4.0 * w, '#6b4a2f');
        box(ctx, x - 0.3 * w, y - 4.15 * w, 0.6 * w, 0.16 * w, '#e8cf8a');
        const sway = Math.sin(t * 2.1 + it.p.phase) * 0.12 * w;
        polyFill(ctx, [[x, y - 3.9 * w], [x + 1.4 * w + sway, y - 3.75 * w], [x + 1.4 * w + sway, y - 2.8 * w], [x, y - 3.0 * w]], it.p.color);
        box(ctx, x - 0.04 * w, y - 3.95 * w, 0.1 * w, 1.0 * w, '#e8cf8a');
        break;
      }
      case 'fence': {
        const p = it.p;
        const len = Math.hypot(p.x2 - p.x1, p.z2 - p.z1);
        const n = Math.max(1, Math.round(len / 1.6));
        const s0 = viewPt(this.view, p.x1, 0, p.z1);
        const s1 = viewPt(this.view, p.x2, 0, p.z2);
        if (!s0 || !s1) break;
        for (let k = 0; k <= n; k++) {
          const kk = k / n;
          const px = lerp(s0.x, s1.x, kk);
          const py = lerp(s0.y, s1.y, kk);
          const h = 0.9 * u;
          box(ctx, px - 0.08 * u, py - h, 0.16 * u, h, '#8a6238');
        }
        ctx.strokeStyle = '#9c7246';
        ctx.lineWidth = Math.max(1, 0.12 * u);
        ctx.beginPath();
        ctx.moveTo(s0.x, s0.y - 0.72 * u);
        ctx.lineTo(s1.x, s1.y - 0.72 * u);
        ctx.stroke();
        break;
      }
      case 'rock': {
        const s = it.p.s * u;
        ellipseFill(ctx, x, y, s * 0.9, s * 0.9 * this.view.squash, 'rgba(20,30,18,.15)');
        polyFill(ctx, [[x - s * 0.6, y], [x + s * 0.6, y], [x + s * 0.5, y - s * 0.7], [x + s * 0.1, y - s * 0.95], [x - s * 0.45, y - s * 0.6]], '#8e8d84');
        polyFill(ctx, [[x - s * 0.45, y - s * 0.6], [x + s * 0.1, y - s * 0.95], [x + s * 0.05, y - s * 0.55]], '#a3a29a');
        break;
      }
      case 'deadTree': {
        const s = u;
        box(ctx, x - 0.18 * s, y - 2.2 * s, 0.36 * s, 2.2 * s, '#6b5236');
        box(ctx, x, y - 1.7 * s, 0.9 * s, 0.14 * s, '#6b5236');
        box(ctx, x - 0.7 * s, y - 1.4 * s, 0.14 * s, 0.14 * s, '#6b5236');
        break;
      }
      case 'mushroom': {
        const s = u * 0.12;
        box(ctx, x - s * 0.4, y - s * 2, s * 0.8, s * 2, '#e8e2d0');
        box(ctx, x - s * 1.1, y - s * 3.1, s * 2.2, s * 1.1, it.p.red ? '#c23a44' : '#8a5f3a');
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
        drawAvatar(ctx, x, y, u, { body: 1, skin: 4, hairStyle: 1, hairColor: 5, eyes: 1, mouth: 0, cloth: '#7a6a4a', bookColor: '#5a4a2a' }, {
          facing, phase: t * 1.2, speed: 0, land: 0, time: t,
          bob: Math.sin(t * 2.2) * u * 0.01, bookGlow: '#c9a227',
        });
        label(ctx, x, y - u * 2.15, '여기서 나가면 진짜 시작이야.', { size: u * 0.3, bg: 'rgba(255,243,207,.94)', w: this.view.W });
        break;
      }
      case 'stall': {
        const p = it.p;
        const w = u * 3.2;
        const h = u * 2.5;
        ellipseFill(ctx, x, y, w * 0.7, w * 0.24 * this.view.squash, 'rgba(20,30,18,.2)');
        // 기둥
        for (const px of [-1.15, 1.15]) {
          box(ctx, x + px * u - 0.08 * u, y - h, 0.16 * u, h, '#7a5a3a');
        }
        // 차양 (줄무늬)
        for (let i = 0; i < 4; i++) {
          polyFill(ctx, [
            [x - w * 0.6 + i * w * 0.3, y - h],
            [x - w * 0.6 + (i + 1) * w * 0.3, y - h],
            [x - w * 0.55 + (i + 1) * w * 0.28, y - h - 0.7 * u],
            [x - w * 0.55 + i * w * 0.28, y - h - 0.7 * u],
          ], i % 2 ? p.strip : p.color);
        }
        // 판매대 + 물건
        box(ctx, x - w * 0.42, y - 1.0 * u, w * 0.84, 0.5 * u, '#7a5a3a');
        box(ctx, x - w * 0.46, y - 1.08 * u, w * 0.92, 0.12 * u, '#9c7246');
        const goods = ['#e0574c', '#f0c04a', '#6fae55', '#c98c5c', '#b06fd8'];
        for (let i = 0; i < 5; i++) box(ctx, x - w * 0.34 + i * w * 0.16, y - 1.32 * u, 0.22 * u, 0.22 * u, goods[i]);
        // 상자
        box(ctx, x + w * 0.5, y - 0.7 * u, 0.7 * u, 0.7 * u, '#9c7246');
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
        drawAvatar(ctx, x, y, u, rp.cfg, {
          facing, phase: rp.phase || 0, speed: clamp((rp.speed || 0) / 5.4, 0, 1.2), time: t, bookGlow: rp.glow,
        });
        label(ctx, x, y - u * 2.1, rp.name + ' Lv.' + rp.level, { size: u * 0.28, bg: 'rgba(232,244,255,.92)', w: this.view.W });
        break;
      }
      case 'player': {
        const rel = normAngle(this.playerYaw - this.camYaw);
        const facing = Math.abs(rel) > Math.PI - 0.7 ? 'front' : Math.abs(rel) < 0.7 ? 'back' : rel > 0 ? 'right' : 'left';
        drawAvatar(ctx, x, y, u, this.avatarCfg, {
          facing,
          phase: this.anim.phase,
          speed: this.anim.speed,
          air: this.playerHeight > 0.05 ? 1 : 0,
          vy: this.anim.vy,
          dash: this.anim.dash,
          cast: this.castPose,
          attack: this.attackPose,
          land: this.anim.land,
          lift: this.playerHeight * u,   // 점프: 몸만 뜨고 그림자는 지면에
          blink: this.anim.blink > 0 ? 0.15 : 1,
          time: t,
          bookGlow: this.attr.glow,
        });
        break;
      }
      default:
        break;
    }
  }

  drawEffects(ctx, view) {
    const a = {};
    const sq = this.view.squash;
    // 발밑 마법진 (점프하면 캐릭터를 따라 뜬다)
    const ringActive = Math.max(this.castRing.material.opacity / 0.9, this.anim.dash, this.anim.speed * 0.3);
    {
      view.project(this.playerPos.x, 0.04 + this.playerHeight, this.playerPos.z, a);
      if (!a.behind) {
        const k = this.castRing.scale.v;
        const rx = 0.86 * a.scale * (k + Math.sin(this.clock * 2.2) * 0.02);
        const alpha = 0.16 + ringActive * 0.5;
        ctx.strokeStyle = rgba(this.attr.color, alpha);
        ctx.lineWidth = Math.max(1.5, a.scale * 0.1);
        ctx.beginPath();
        ctx.ellipse(a.x, a.y, rx, rx * sq, 0, 0, TAU);
        ctx.stroke();
        ctx.strokeStyle = rgba(this.attr.glow, alpha * 0.8);
        ctx.lineWidth = Math.max(1, a.scale * 0.05);
        ctx.beginPath();
        ctx.ellipse(a.x, a.y, rx * 0.55, rx * 0.55 * sq, 0, 0, TAU);
        ctx.stroke();
        // 룬 틱
        const rot = this.clock * (0.6 + ringActive * 2.4);
        for (let i = 0; i < 8; i++) {
          const ang = rot + (i / 8) * TAU;
          const px = a.x + Math.cos(ang) * rx * 0.86;
          const py = a.y + Math.sin(ang) * rx * 0.86 * sq;
          ctx.fillStyle = rgba(this.attr.glow, alpha);
          ctx.fillRect(px - a.scale * 0.03, py - a.scale * 0.015, a.scale * 0.06, a.scale * 0.03);
        }
      }
    }

    // 바닥 링 / 기둥 / 뼈
    for (const r of this.rings) {
      const k = Math.min(1, Math.max(0, r.t / r.life));
      if (r.kind === 'bone') {
        view.project(r.x, 0, r.z, a);
        if (a.behind) continue;
        const h = (0.4 + k * 1.3) * a.scale;
        box(ctx, a.x - a.scale * 0.09, a.y - h, a.scale * 0.18, h, '#efe8d8');
        box(ctx, a.x - a.scale * 0.16, a.y - h - a.scale * 0.1, a.scale * 0.32, a.scale * 0.12, '#d8d0bc');
        continue;
      }
      view.project(r.x, r.kind === 'pillar' ? 0 : 0.06, r.z, a);
      if (a.behind) continue;
      if (r.kind === 'ring' || r.kind === 'ring2') {
        const rad = r.radius * (0.6 + k * 0.6) * a.scale;
        ctx.strokeStyle = rgba(r.color, 0.8 * (1 - k));
        ctx.lineWidth = Math.max(2, a.scale * (r.kind === 'ring2' ? 0.22 : 0.4));
        ctx.beginPath();
        ctx.ellipse(a.x, a.y, rad, rad * sq, 0, 0, TAU);
        ctx.stroke();
      } else if (r.kind === 'pillar') {
        const w = r.radius * (1 + k * 0.5) * a.scale;
        const h = 3.4 * (1 + k * 0.8) * a.scale;
        const g = ctx.createLinearGradient(0, a.y, 0, a.y - h);
        g.addColorStop(0, rgba(r.color, 0.3 * (1 - k)));
        g.addColorStop(1, rgba(r.color, 0));
        ctx.fillStyle = g;
        ctx.fillRect(a.x - w / 2, a.y - h, w, h);
      }
    }

    // 투사체 — 속성 모양
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.projectiles) {
      view.project(p.pos.x, p.pos.y, p.pos.z, a);
      if (a.behind) continue;
      const s = Math.max(2, p.size * a.scale);
      drawBolt2D(ctx, a.x, a.y, s, p);
    }

    // 파편
    for (const p of this.particles) {
      view.project(p.x, p.y, p.z, a);
      if (a.behind) continue;
      const k = p.t / p.life;
      const s = Math.max(1.2, p.size * a.scale * (1 - k * 0.7));
      ctx.fillStyle = rgba(p.color, (p.glow ? 0.75 : 0.95) * (1 - k));
      if (p.shape === 'petal') {
        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.rotate(p.t * 6 + p.x);
        ctx.fillRect(-s * 1.4, -s * 0.4, s * 2.8, s * 0.8);
        ctx.restore();
      } else if (p.shape === 'ray') {
        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.rotate(Math.atan2(p.vz, p.vx));
        ctx.fillRect(-s * 3, -s * 0.5, s * 6, s);
        ctx.restore();
      } else {
        ctx.fillRect(a.x - s / 2, a.y - s / 2, s, s);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}

function viewPt(view, x, y, z) {
  const p = view.project(x, y, z);
  return p.behind ? null : p;
}

// 속성별 투사체 모양 (2D)
function drawBolt2D(ctx, x, y, s, p) {
  const color = p.color;
  const glow = p.glow || color;
  switch (p.fx) {
    case 'flame':
      ctx.fillStyle = rgba(color, 0.95);
      ctx.fillRect(x - s, y - s * 1.8, s * 2, s * 3.4);
      ctx.fillStyle = rgba(glow, 0.7);
      ctx.fillRect(x - s * 0.6, y - s * 1.2, s * 1.2, s * 2.2);
      ctx.fillStyle = 'rgba(255,243,192,.85)';
      ctx.fillRect(x - s * 0.3, y - s * 0.4, s * 0.6, s * 1.2);
      break;
    case 'shard':
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(0.5);
      ctx.fillStyle = rgba(color, 0.9);
      ctx.fillRect(-s * 0.35, -s * 1.9, s * 0.7, s * 3.8);
      ctx.fillStyle = rgba(glow, 0.7);
      ctx.fillRect(-s * 0.18, -s * 1.4, s * 0.36, s * 2.8);
      ctx.restore();
      break;
    case 'petal':
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.translate(x + (i - 1.5) * s * 0.8, y + (i % 2 ? 1 : -1) * s * 0.6);
        ctx.rotate(i * 1.3 + p.pos.x);
        ctx.fillStyle = rgba(i % 2 ? glow : color, 0.9);
        ctx.fillRect(-s * 0.9, -s * 0.22, s * 1.8, s * 0.44);
        ctx.restore();
      }
      break;
    case 'ring':
      ctx.strokeStyle = rgba(glow, 0.85);
      ctx.lineWidth = Math.max(1.5, s * 0.35);
      ctx.beginPath();
      ctx.arc(x, y, s * 1.2, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.fillRect(x - s * 0.3, y - s * 0.3, s * 0.6, s * 0.6);
      break;
    case 'cross':
      ctx.fillStyle = rgba(glow, 0.95);
      ctx.fillRect(x - s * 2, y - s * 0.3, s * 4, s * 0.6);
      ctx.fillRect(x - s * 0.3, y - s * 2, s * 0.6, s * 4);
      ctx.fillStyle = 'rgba(255,255,255,.95)';
      ctx.fillRect(x - s * 0.55, y - s * 0.55, s * 1.1, s * 1.1);
      break;
    case 'bone':
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(0.4);
      ctx.fillStyle = '#efe8d8';
      ctx.fillRect(-s * 0.22, -s * 1.9, s * 0.44, s * 3.8);
      ctx.fillRect(-s * 0.55, -s * 2.1, s * 1.1, s * 0.5);
      ctx.restore();
      break;
    case 'panel':
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = rgba(glow, 0.5);
      ctx.fillRect(-s * 1.2, -s * 1.2, s * 2.4, s * 2.4);
      ctx.fillStyle = rgba('#ffffff', 0.9);
      ctx.fillRect(-s * 0.3, -s * 0.3, s * 0.6, s * 0.6);
      ctx.restore();
      break;
    case 'void':
      ctx.fillStyle = 'rgba(10,4,14,.95)';
      ctx.fillRect(x - s, y - s, s * 2, s * 2);
      ctx.strokeStyle = rgba(color, 0.9);
      ctx.lineWidth = Math.max(1.5, s * 0.3);
      ctx.beginPath();
      ctx.arc(x, y, s * 1.5, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = rgba(glow, 0.4);
      ctx.fillRect(x - s * 1.8, y - s * 1.8, s * 3.6, s * 3.6);
      break;
    case 'spark':
      ctx.fillStyle = rgba(glow, 0.95);
      for (let i = 0; i < 3; i++) {
        ctx.fillRect(x - s * 0.2 + (i - 1) * s, y - s * 1.6 + (i - 1) * s * 0.6, s * 0.4, s * 3.2);
      }
      break;
    case 'wave':
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = rgba(i % 2 ? '#ffffff' : glow, 0.85);
        ctx.fillRect(x - s * 1.6 + i * s * 0.4, y - s * 0.7 + (i - 1) * s * 0.8, s * 3.2 - i * s * 0.8, s * 0.5);
      }
      break;
    case 'leaf':
      for (let i = 0; i < 3; i++) {
        ctx.save();
        ctx.translate(x + (i - 1) * s * 0.5, y + (i - 1) * s * 0.5);
        ctx.rotate((i - 1) * 0.5);
        ctx.fillStyle = rgba(i % 2 ? glow : '#5fd06a', 0.95);
        ctx.fillRect(-s * 0.8, -s * 0.12, s * 1.6, s * 0.24);
        ctx.restore();
      }
      break;
    case 'rock':
      ctx.fillStyle = '#9a8a72';
      ctx.fillRect(x - s, y - s * 0.8, s * 2, s * 1.6);
      ctx.fillStyle = rgba(color, 0.35);
      ctx.fillRect(x - s * 1.3, y - s * 1.1, s * 2.6, s * 2.2);
      break;
    case 'metal':
      ctx.fillStyle = '#b8c2cc';
      ctx.fillRect(x - s * 0.9, y - s * 0.6, s * 1.8, s * 1.2);
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.fillRect(x + s * 0.2, y - s * 0.4, s * 0.4, s * 0.4);
      break;
    case 'mist':
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = rgba(i % 2 ? color : glow, 0.22);
        ctx.fillRect(x - s * (1 + i * 0.3), y - s * (0.8 + i * 0.2), s * (2 + i * 0.6), s * (1.6 + i * 0.4));
      }
      break;
    default:
      ctx.fillStyle = rgba(color, 0.95);
      ctx.fillRect(x - s, y - s, s * 2, s * 2);
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.fillRect(x - s * 0.45, y - s * 0.45, s * 0.9, s * 0.9);
      ctx.fillStyle = rgba(glow, 0.25);
      ctx.fillRect(x - s * 1.6, y - s * 1.6, s * 3.2, s * 3.2);
      break;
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
    // 촛불
    this.candles = [];
    for (let i = 0; i < 12; i++) {
      const a = rnd() * TAU;
      const r = 7 + rnd() * 8;
      this.candles.push({ x: Math.cos(a) * r, y: 1.6 + rnd() * 6, z: Math.sin(a) * r, phase: rnd() * TAU });
    }
    // 먼지
    this.dust = [];
    for (let i = 0; i < 140; i++) {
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
      const k = t < 0.8 ? 2 * (t / 1.6) ** 2 : 1 - ((-2 * t / 1.6 + 2) ** 2) / 2;
      cam.position.set(0, 1.6 + k * 0.3, 6.4 - k * 0.5);
      cam.lookAt(0, 2.4 + k * 2.0, -2);
    } else if (t < 4.0) {
      const k = ((t - 1.6) / 2.4);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      cam.position.set(0, 1.9 + e * 6.3, 5.9 - e * 1.3);
      cam.lookAt(0, 4.4 + e * 6.4, -3.2);
    } else if (t < 6.0) {
      const k = ((t - 4.0) / 2.0);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      cam.position.set(0, 8.2 - e * 5.8, 4.6 - e * 0.7);
      cam.lookAt(0, 10.8 - e * 9.0, -0.6);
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
    for (const c of this.candles) {
      view.project(c.x, c.y, c.z, a);
      if (a.behind) continue;
      list.push({ d: a.dist, kind: 'candle', p: c, x: a.x, y: a.y, s: a.scale });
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
        case 'candle': {
          const c = it.p;
          const s = it.s;
          box(ctx, it.x - 0.06 * s, it.y - 0.5 * s, 0.12 * s, 0.5 * s, '#efe3c4');
          const g = ctx.createRadialGradient(it.x, it.y - 0.62 * s, 0, it.x, it.y - 0.62 * s, 1.3 * s);
          g.addColorStop(0, 'rgba(255,200,130,.45)');
          g.addColorStop(1, 'rgba(255,200,130,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(it.x, it.y - 0.62 * s, 1.3 * s, 0, TAU);
          ctx.fill();
          const fl = 0.8 + Math.sin(this.t * 3 + c.phase) * 0.2;
          box(ctx, it.x - 0.06 * s, it.y - (0.62 + 0.1 * fl) * s, 0.12 * s, 0.22 * fl * s, '#ffd28a');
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
      drawAvatar(ctx, feet.x, feet.y, feet.scale, this.cfg, {
        facing: 'front',
        phase: this.t * 3.2,
        speed: 0.12,
        turn: Math.sin(this.t * 0.5) * 0.9,
        time: this.t,
        bookGlow: '#7fe0a0',
        blink: (this.t % 4.2) < 0.14 ? 0.15 : 1,
      });
    }
  }
}
