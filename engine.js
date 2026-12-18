// 클로버 그리모어 — Three.js 3D 월드/연출 (퀄리티 업)
//
// 기획서 18.2: WebGL, 스타일라이즈드 + 토온 셰이딩, 네모난 블록 형태, 코드로 만든 지오메트리.
//
// 2026-12-17 퀄리티 업에서 크게 바뀐 것
//   1) 캐릭터를 '관절 리그'로 다시 만들었다 — 어깨·팔꿈치·엉덩이·무릎이 분리되어 걷기·달리기·
//      점프·공중·대시·시전·기본공격마다 팔다리가 실제로 접히고 흔들린다. 망토와 마도서도 흔들린다.
//   2) 마도서가 허리 옆에 떠다니다가 시전하면 앞으로 펼쳐지며 빛난다 (손에 붙박이 아님).
//   3) 하늘 돔 그라데이션·구름·해, 마을 디테일(울타리·연못·화단·현수막·연기 나는 굴뚝),
//      땅의 잔디 결, 슬라임 엘리트/왕 변주, HP 바, 타격 섬광·파편·화면 흔들림.
//   4) 속성마다 스킬 이펙트 모양이 다르다 (fx: flame·shard·petal·ring·bone·void…).
import * as THREE from './three.module.js';
import { attrOf, BODY_TYPES, SKIN_TONES, HAIR_COLORS, elementMultiplier } from './data.js';

// ---------- 공용 ----------
const GEO = new Map();
const MAT = new Map();
let GRAD = null;

function gradient() {
  if (GRAD) return GRAD;
  const data = new Uint8Array([90, 150, 205, 245, 255]);
  const tex = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  GRAD = tex;
  return tex;
}

export function box(w, h, d) {
  const key = w + '|' + h + '|' + d;
  let g = GEO.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(w, h, d);
    GEO.set(key, g);
  }
  return g;
}

export function mat(color, opts = {}) {
  const key = color + '|' + JSON.stringify(opts);
  let m = MAT.get(key);
  if (!m) {
    m = new THREE.MeshToonMaterial({ color, gradientMap: gradient(), ...opts });
    MAT.set(key, m);
  }
  return m;
}

export function glowMat(color, opacity = 1) {
  const key = 'glow|' + color + '|' + opacity;
  let m = MAT.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
    MAT.set(key, m);
  }
  return m;
}

function cube(w, h, d, color, x = 0, y = 0, z = 0, parent = null, opts = {}) {
  const m = new THREE.Mesh(box(w, h, d), mat(color, opts));
  m.position.set(x, y, z);
  if (parent) parent.add(m);
  return m;
}

function glowCube(w, h, d, color, x = 0, y = 0, z = 0, parent = null, opacity = 1) {
  const m = new THREE.Mesh(box(w, h, d), glowMat(color, opacity));
  m.position.set(x, y, z);
  if (parent) parent.add(m);
  return m;
}

function shadowDisc(radius, opacity = 0.22) {
  const g = new THREE.CircleGeometry(radius, 16);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x101a10, transparent: true, opacity, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.03;
  return m;
}

function radialTexture(inner, outer, size = 128) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let GLOW_TEX = null;
function glowSprite(color, scale = 1, opacity = 0.8) {
  if (!GLOW_TEX) GLOW_TEX = radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)');
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: GLOW_TEX, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  s.scale.setScalar(scale);
  return s;
}

// WebGL 렌더러를 만든다. 안드로이드 WebView에서는 아래 중 하나만 걸려도 컨텍스트가 안 열린다.
//   · 캔버스가 0x0일 때   · antialias/high-performance 요청   · WebGL2만 기본으로 시도할 때
// 그래서 (1) 캔버스 크기를 먼저 확보하고 (2) 옵션을 단계적으로 낮춰 가며 시도하고
// (3) 그래도 안 되면 webgl1 컨텍스트를 직접 얻어 넘긴다. 전부 실패하면 던진다(→ game.js가 2D 폴백).
function ensureCanvasSize(canvas) {
  const w = Math.max(1, canvas.clientWidth || canvas.width || window.innerWidth || 360);
  const h = Math.max(1, canvas.clientHeight || canvas.height || window.innerHeight || 640);
  if (!canvas.width || canvas.width < 2) canvas.width = Math.round(w);
  if (!canvas.height || canvas.height < 2) canvas.height = Math.round(h);
  return { w, h };
}

// 렌더러가 만들어져도 셰이더 컴파일이 깨졌거나 '검은 화면만 그리는' 기기가 있다.
// 한 장을 실제로 그려서 가운데 팩셀까지 확인한 뒤 통과시킨다.
function smokeTest(renderer) {
  const gl = renderer.getContext();
  if (!gl) throw new Error('GL 컨텍스트 없음');
  if (gl.isContextLost && gl.isContextLost()) throw new Error('GL 컨텍스트 손실');
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 10);
  camera.position.z = 3;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), new THREE.MeshBasicMaterial({ color: 0x33cc55 }));
  scene.add(mesh);
  renderer.render(scene, camera);
  const w = gl.drawingBufferWidth || 1;
  const h = gl.drawingBufferHeight || 1;
  const px = new Uint8Array(4);
  let painted = false;
  try {
    gl.readPixels(Math.floor(w / 2), Math.floor(h / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    painted = px[0] + px[1] + px[2] > 8 && px[1] > px[0]; // 초록 박스가 보여야 한다
  } catch (e) {
    painted = true; // 픽셀 읽기가 막힌 브라우저도 있다 — 렌더 자체는 성공했으므로 넘긴다
  }
  mesh.geometry.dispose();
  mesh.material.dispose();
  renderer.clear();
  if (!painted) {
    throw new Error('그림이 그려지지 않습니다 (팩셀 확인: ' + px[0] + ',' + px[1] + ',' + px[2] + ',' + px[3] + ')');
  }
}

function finishRenderer(renderer, canvas) {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const { w, h } = ensureCanvasSize(canvas);
  renderer.setSize(w, h, false);
  return renderer;
}

export function createRenderer(canvas) {
  ensureCanvasSize(canvas);
  const tried = [];

  const attempt = (label, factory) => {
    let renderer = null;
    try {
      renderer = factory();
      smokeTest(renderer);
      return finishRenderer(renderer, canvas);
    } catch (e) {
      tried.push(label + ': ' + ((e && e.message) || e));
      try { if (renderer && renderer.dispose) renderer.dispose(); } catch (e2) { /* 무시 */ }
      return null;
    }
  };

  const base = { canvas, powerPreference: 'default', failIfMajorPerformanceCaveat: false };
  let renderer = attempt('antialias', () => new THREE.WebGLRenderer({ ...base, antialias: true }));
  if (!renderer) renderer = attempt('no-antialias', () => new THREE.WebGLRenderer({ ...base, antialias: false }));
  if (!renderer) renderer = attempt('basic', () => new THREE.WebGLRenderer({
    ...base, antialias: false, alpha: false, stencil: false, preserveDrawingBuffer: false,
  }));
  if (!renderer) {
    // three.js는 webgl2 → webgl1 순으로 시도하지만, WebGL2만 거부되는 WebView가 있어 한 번 더 직접 얻어 본다
    for (const type of ['webgl2', 'webgl', 'experimental-webgl']) {
      renderer = attempt(type, () => {
        const ctx = canvas.getContext(type, {
          alpha: true, depth: true, stencil: false, antialias: false,
          premultipliedAlpha: true, preserveDrawingBuffer: false,
          powerPreference: 'default', failIfMajorPerformanceCaveat: false,
        });
        if (!ctx) throw new Error('컨텍스트를 얻지 못함');
        return new THREE.WebGLRenderer({ canvas, context: ctx, antialias: false });
      });
      if (renderer) break;
    }
  }
  if (!renderer) {
    const err = new Error('WebGL 컨텍스트를 열지 못했습니다. (' + tried.join(' / ') + ')');
    err.attempts = tried;
    throw err;
  }
  return renderer;
}

// sRGB 값 그대로 밝기를 올리고 내린다.
// (three.js Color의 HSL은 선형 공간이라 어두운 남색에서 -0.2만 해도 새까맣게 죽는다)
function shade(hex, amount) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  if (Number.isNaN(n)) return hex;
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let sat = 0;
  let l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  l = Math.max(0.07, Math.min(0.97, l + amount));
  const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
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

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function easeInOut(t) { return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; }
function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

// ---------- 아바타 (네모난 블록 피규어 · 관절 리그) ----------
// parts:
//   figure(전체 스케일·기울기) · pelvis · legL/legR{hip,knee} · armL/armR{shoulder,elbow}
//   torso · head(고개) · hair · cape{a,b,c} · book{rig,left,right,glow,pages} · wand · shadow
export function buildAvatar(cfg = {}) {
  const bodyType = BODY_TYPES[cfg.body] || BODY_TYPES[1];
  const skin = SKIN_TONES[cfg.skin] || SKIN_TONES[0];
  const skinDark = shade(skin, -0.12);
  const hair = HAIR_COLORS[cfg.hairColor] || HAIR_COLORS[0];
  const hairDark = shade(hair, -0.18);
  const cloth = cfg.cloth || '#2f5f8f';
  const clothDark = shade(cloth, -0.22);
  const clothLight = shade(cloth, 0.14);
  const gold = '#e8cf8a';
  const leather = '#5b4326';

  const root = new THREE.Group();
  const figure = new THREE.Group();
  root.add(figure);

  // ── 다리 (엉덩이 → 무릎) ──
  const legs = {};
  for (const side of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(0.145 * side, 0.84, 0);
    cube(0.23, 0.08, 0.28, clothDark, 0, 0.02, 0, hip);           // 허벅지 윗단
    cube(0.22, 0.3, 0.26, clothDark, 0, -0.15, 0, hip);            // 허벅지
    const knee = new THREE.Group();
    knee.position.set(0, -0.3, 0);
    cube(0.21, 0.3, 0.24, cloth, 0, -0.15, 0, knee);               // 정강이
    cube(0.215, 0.07, 0.25, clothLight, 0, -0.02, 0, knee);        // 무릎 장식
    cube(0.235, 0.14, 0.32, leather, 0, -0.34, 0.035, knee);       // 부츠
    cube(0.235, 0.05, 0.34, shade(leather, 0.12), 0, -0.27, 0.035, knee);
    hip.add(knee);
    figure.add(hip);
    legs[side === -1 ? 'L' : 'R'] = { hip, knee };
  }

  // ── 골반 ──
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.88, 0);
  cube(0.5, 0.14, 0.32, clothDark, 0, 0, 0, pelvis);
  figure.add(pelvis);

  // ── 몸통 ──
  const torso = new THREE.Group();
  torso.position.set(0, 0.9, 0);
  cube(0.56, 0.5, 0.34, cloth, 0, 0.3, 0, torso);                  // 가슴
  cube(0.58, 0.12, 0.36, clothDark, 0, 0.05, 0, torso);            // 허리
  cube(0.6, 0.09, 0.37, leather, 0, 0.02, 0, torso);               // 벨트
  cube(0.12, 0.11, 0.39, gold, 0, 0.02, 0, torso);                 // 버클
  cube(0.2, 0.36, 0.06, clothLight, 0, 0.32, 0.18, torso);         // 앞 여밈
  // V자 옷깃 (금장) — 가로 막대 하나로 두면 어깨를 가로지르는 판처럼 보인다
  const lapelL = cube(0.08, 0.28, 0.07, gold, -0.09, 0.44, 0.17, torso);
  lapelL.rotation.z = 0.42;
  const lapelR = cube(0.08, 0.28, 0.07, gold, 0.09, 0.44, 0.17, torso);
  lapelR.rotation.z = -0.42;
  cube(0.1, 0.1, 0.08, '#e8cf8a', 0, 0.32, 0.19, torso);            // 가슴 장식
  // 로브 자락 — 짧게 잘라 다리가 보이게 하고, 옆자락만 길게 늘어뜨린다
  cube(0.64, 0.2, 0.34, clothDark, 0, -0.05, 0, torso);
  cube(0.14, 0.4, 0.26, clothDark, -0.3, -0.18, -0.02, torso);
  cube(0.14, 0.4, 0.26, clothDark, 0.3, -0.18, -0.02, torso);
  cube(0.26, 0.34, 0.08, cloth, -0.16, -0.2, 0.16, torso);
  cube(0.26, 0.34, 0.08, cloth, 0.16, -0.2, 0.16, torso);
  // 어깨 장식
  for (const side of [-1, 1]) {
    const pad = new THREE.Group();
    pad.position.set(0.33 * side, 0.55, 0);
    cube(0.2, 0.12, 0.34, clothLight, 0, 0, 0, pad);
    cube(0.16, 0.05, 0.3, gold, 0, 0.07, 0, pad);
    torso.add(pad);
  }
  // 목 뒤 후드 (로브의 깃)
  cube(0.34, 0.18, 0.2, shade(cloth, -0.18), 0, 0.56, -0.16, torso);
  figure.add(torso);

  // ── 망토 (3마디) ──
  const capeA = new THREE.Group();
  capeA.position.set(0, 1.44, -0.2);
  cube(0.52, 0.24, 0.06, shade(cloth, -0.06), 0, -0.12, 0, capeA);   // 어깨 망토
  cube(0.56, 0.045, 0.09, gold, 0, 0, 0, capeA);                     // 금장 고리
  cube(0.1, 0.1, 0.1, '#e8cf8a', 0, -0.01, 0.06, capeA);             // 클로버 장식
  const capeB = new THREE.Group();
  capeB.position.set(0, -0.24, 0);
  cube(0.46, 0.24, 0.05, shade(cloth, -0.18), 0, -0.12, 0, capeB);
  cube(0.44, 0.035, 0.05, gold, 0, -0.22, 0, capeB);
  const capeC = new THREE.Group();
  capeC.position.set(0, -0.24, 0);
  cube(0.4, 0.22, 0.045, shade(cloth, -0.26), 0, -0.11, 0, capeC);
  cube(0.38, 0.03, 0.05, gold, 0, -0.21, 0, capeC);
  capeB.add(capeC);
  capeA.add(capeB);
  figure.add(capeA);

  // ── 팔 (어깨 → 팔꿈치) ──
  const arms = {};
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(0.36 * side, 1.42, 0);
    cube(0.19, 0.28, 0.23, cloth, 0, -0.14, 0, shoulder);          // 위팔
    cube(0.2, 0.06, 0.24, clothLight, 0, -0.02, 0, shoulder);      // 소매 단
    const elbow = new THREE.Group();
    elbow.position.set(0, -0.28, 0);
    cube(0.17, 0.24, 0.2, clothDark, 0, -0.12, 0, elbow);          // 아래팔
    cube(0.185, 0.06, 0.21, gold, 0, -0.24, 0, elbow);             // 손목 장식
    cube(0.16, 0.14, 0.17, skin, 0, -0.33, 0, elbow);              // 손
    shoulder.add(elbow);
    figure.add(shoulder);
    arms[side === -1 ? 'L' : 'R'] = { shoulder, elbow };
  }

  // ── 오른손의 작은 마법 결정 (시전하면 빛난다) ──
  const wand = new THREE.Group();
  wand.position.set(0.02, -0.42, 0.06);
  cube(0.09, 0.12, 0.09, gold, 0, 0.06, 0, wand);
  const wandGem = glowCube(0.11, 0.13, 0.11, cfg.bookColor || '#7fe0a0', 0, 0.16, 0, wand, 0.9);
  const wandGlow = glowSprite(cfg.bookColor || '#7fe0a0', 0.55, 0.0);
  wandGlow.position.set(0, 0.16, 0);
  wand.add(wandGlow);
  arms.R.elbow.add(wand);

  // ── 머리 ──
  const head = new THREE.Group();
  head.position.set(0, 1.58, 0);
  head.scale.setScalar(bodyType.head * 0.94);
  cube(0.17, 0.1, 0.17, skinDark, 0, -0.24, 0, head);              // 목
  cube(0.5, 0.46, 0.46, skin, 0, 0, 0, head);                      // 얼굴
  cube(0.06, 0.14, 0.1, skinDark, -0.26, 0.02, 0, head);           // 귀
  cube(0.06, 0.14, 0.1, skinDark, 0.26, 0.02, 0, head);
  // 눈 (흰자 + 눈동자)
  const eyes = new THREE.Group();
  const eyeY = 0.055;
  let ew = 0.09, eh = 0.1;
  if (cfg.eyes === 1) { ew = 0.12; eh = 0.05; }
  if (cfg.eyes === 2) { ew = 0.11; eh = 0.06; }
  if (cfg.eyes === 3) { ew = 0.13; eh = 0.14; }
  for (const side of [-1, 1]) {
    cube(ew + 0.025, eh + 0.025, 0.02, '#f8f4ea', 0.12 * side, eyeY, 0.232, eyes);
    cube(ew, eh, 0.03, '#1d1d22', 0.12 * side, eyeY, 0.238, eyes);
    cube(ew * 0.34, eh * 0.34, 0.02, '#ffffff', 0.12 * side + 0.025, eyeY + eh * 0.24, 0.252, eyes);
  }
  if (cfg.eyes === 2) {
    cube(0.14, 0.026, 0.03, '#3a2a20', -0.12, eyeY + 0.1, 0.238, eyes);
    cube(0.14, 0.026, 0.03, '#3a2a20', 0.12, eyeY + 0.1, 0.238, eyes);
  } else {
    cube(0.12, 0.022, 0.02, shade(hair, -0.1), -0.12, eyeY + 0.09, 0.238, eyes);
    cube(0.12, 0.022, 0.02, shade(hair, -0.1), 0.12, eyeY + 0.09, 0.238, eyes);
  }
  head.add(eyes);
  // 입
  if (cfg.mouth === 0) cube(0.13, 0.03, 0.03, '#7a3f34', 0, -0.11, 0.236, head);
  if (cfg.mouth === 1) {
    cube(0.15, 0.035, 0.03, '#7a3f34', 0, -0.1, 0.236, head);
    cube(0.026, 0.05, 0.03, '#7a3f34', -0.08, -0.08, 0.236, head);
    cube(0.026, 0.05, 0.03, '#7a3f34', 0.08, -0.08, 0.236, head);
  }
  if (cfg.mouth === 2) cube(0.1, 0.09, 0.03, '#5e2b25', 0, -0.12, 0.236, head);
  if (cfg.mouth === 3) cube(0.09, 0.035, 0.03, '#7a3f34', 0.02, -0.1, 0.236, head);

  // 헤어 (블록 층으로 입체감)
  const hairGroup = new THREE.Group();
  hairGroup.position.set(0, 0.23, 0);
  const style = cfg.hairStyle | 0;
  cube(0.54, 0.1, 0.5, hair, 0, 0.04, -0.01, hairGroup);
  cube(0.56, 0.04, 0.5, hairDark, 0, 0.1, -0.01, hairGroup);
  cube(0.44, 0.05, 0.4, shade(hair, 0.16), 0, 0.1, 0.02, hairGroup);
  if (style === 0) {
    cube(0.4, 0.05, 0.38, hairDark, 0, -0.04, 0, hairGroup);
  } else if (style === 1) {
    cube(0.55, 0.2, 0.51, hair, 0, -0.05, -0.02, hairGroup);
    cube(0.56, 0.26, 0.14, hairDark, 0, -0.2, -0.22, hairGroup);
    cube(0.11, 0.2, 0.44, hair, -0.25, -0.13, -0.02, hairGroup);
    cube(0.11, 0.2, 0.44, hair, 0.25, -0.13, -0.02, hairGroup);
  } else if (style === 2) {
    cube(0.53, 0.17, 0.12, hair, 0, -0.01, 0.225, hairGroup);
    cube(0.17, 0.12, 0.08, hair, -0.17, -0.09, 0.235, hairGroup);
    cube(0.13, 0.1, 0.08, hair, 0.18, -0.08, 0.235, hairGroup);
  } else if (style === 3) {
    cube(0.2, 0.2, 0.2, hair, 0, 0.04, -0.26, hairGroup);
    cube(0.16, 0.44, 0.14, hairDark, 0, -0.12, -0.27, hairGroup);
    cube(0.55, 0.17, 0.51, hair, 0, -0.03, -0.03, hairGroup);
    cube(0.06, 0.06, 0.06, gold, 0.02, 0.13, -0.28, hairGroup);
  } else if (style === 4) {
    cube(0.12, 0.14, 0.12, hair, -0.17, 0.15, 0.02, hairGroup);
    cube(0.12, 0.2, 0.12, hair, 0.02, 0.18, -0.04, hairGroup);
    cube(0.12, 0.12, 0.12, hairDark, 0.17, 0.13, 0.06, hairGroup);
    cube(0.24, 0.06, 0.12, hair, -0.04, 0.1, -0.2, hairGroup);
  } else if (style === 5) {
    cube(0.55, 0.16, 0.51, hair, 0, -0.03, -0.03, hairGroup);
    cube(0.53, 0.54, 0.14, hairDark, 0, -0.32, -0.25, hairGroup);
    cube(0.11, 0.42, 0.46, hair, -0.26, -0.22, -0.02, hairGroup);
    cube(0.11, 0.42, 0.46, hair, 0.26, -0.22, -0.02, hairGroup);
    cube(0.3, 0.06, 0.12, hairDark, 0, -0.55, -0.24, hairGroup);
  }
  head.add(hairGroup);
  figure.add(head);

  // ── 떠다니는 마도서 ──
  const bookRig = new THREE.Group();
  bookRig.position.set(-0.66, 1.06, 0.12);
  const cover = cfg.bookColor || '#3c6a4a';
  const coverDark = shade(cover, -0.2);
  const bookLeft = new THREE.Group();
  cube(0.22, 0.38, 0.08, coverDark, -0.11, 0, 0, bookLeft);
  cube(0.19, 0.34, 0.085, '#efe3c4', 0.02, 0, 0, bookLeft);
  cube(0.05, 0.38, 0.09, gold, -0.21, 0, 0, bookLeft);
  const bookRight = new THREE.Group();
  cube(0.22, 0.38, 0.08, coverDark, 0.11, 0, 0, bookRight);
  cube(0.19, 0.34, 0.085, '#efe3c4', -0.02, 0, 0, bookRight);
  cube(0.05, 0.38, 0.09, gold, 0.21, 0, 0, bookRight);
  const bookSpine = cube(0.07, 0.4, 0.1, gold, 0, 0, 0, bookRig);
  bookRig.add(bookLeft);
  bookRig.add(bookRight);
  const bookGlow = glowSprite(cfg.bookColor || '#7fe0a0', 1.2, 0.55);
  bookRig.add(bookGlow);
  const runeRing = new THREE.Mesh(
    new THREE.RingGeometry(0.17, 0.2, 20),
    new THREE.MeshBasicMaterial({ color: cfg.bookColor || '#7fe0a0', transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })
  );
  bookRig.add(runeRing);
  const bookPages = [];
  for (let i = 0; i < 3; i++) {
    const pg = cube(0.17, 0.3, 0.012, '#fff8e8', 0, 0, 0.01 + i * 0.008, bookRig);
    bookPages.push(pg);
  }
  figure.add(bookRig);

  // 파트별로 같은 재질의 블록을 합친다 — 관절 그룹(hip·knee·shoulder·elbow)은 그대로 살아 있다.
  compactDeep(torso);
  compact(pelvis);
  compact(legs.L.hip);
  compact(legs.R.hip);
  compactDeep(legs.L.knee);
  compactDeep(legs.R.knee);
  compact(arms.L.shoulder);
  compact(arms.R.shoulder);
  compact(arms.L.elbow);
  compact(arms.R.elbow);      // 오른팔의 지팡이는 따로 (보석이 빛나야 한다)
  compact(head);
  compact(eyes);
  compactDeep(hairGroup);
  compactDeep(capeA);
  compactDeep(capeB);
  compactDeep(capeC);
  compactDeep(bookLeft);
  compactDeep(bookRight);

  figure.scale.setScalar(bodyType.scale);
  // 그림자는 parts.shadow로 따로 들고 있는다 — 점프로 몸이 떠도 그림자는 지면(y=0)에 남아야 한다
  const shadow = shadowDisc(0.46, 0.24);
  root.add(shadow);

  return {
    root,
    parts: {
      figure, pelvis, head, torso, shadow,
      legL: legs.L, legR: legs.R,
      armL: arms.L, armR: arms.R,
      shoulderL: arms.L.shoulder, shoulderR: arms.R.shoulder,
      kneeL: legs.L.knee, kneeR: legs.R.knee,
      elbowL: arms.L.elbow, elbowR: arms.R.elbow,
      cape: { a: capeA, b: capeB, c: capeC },
      book: { rig: bookRig, left: bookLeft, right: bookRight, glow: bookGlow, ring: runeRing, pages: bookPages, spine: bookSpine },
      wand, wandGem, wandGlow, eyes, hair: hairGroup,
    },
  };
}


// ---------- 지오메트리 병합 · 인스턴싱 (드로우콜 줄이기) ----------
// 블록은 색만 다른 작은 상자가 많다. 같은 재질끼리 하나의 지오메트리로 합치면
// 화면은 그대로인데 draw call이 크게 줄어 모바일·소프트웨어 렌더러에서 훨씬 부드럽다.

function mergeGeometryList(geos) {
  let verts = 0;
  let indices = 0;
  for (const g of geos) {
    verts += g.attributes.position.count;
    indices += g.index ? g.index.count : 0;
  }
  if (!verts) return null;
  const pos = new Float32Array(verts * 3);
  const norm = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const idx = new Uint32Array(indices);
  let vo = 0;
  let io = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, vo * 3);
    if (g.attributes.normal) norm.set(g.attributes.normal.array, vo * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, vo * 2);
    if (g.index) {
      const gi = g.index.array;
      for (let i = 0; i < gi.length; i++) idx[io + i] = gi[i] + vo;
      io += gi.length;
    }
    vo += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (indices) out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

const _m4 = new THREE.Matrix4();
const _inv = new THREE.Matrix4();

// group의 직계 자식 Mesh들을 재질별로 합친다 (애니메이션이 걸린 자식 그룹은 건드리지 않는다).
function compact(group) {
  if (!group) return group;
  group.updateMatrixWorld(true);
  _inv.copy(group.matrixWorld).invert();
  const buckets = new Map();
  const drop = [];
  for (const child of [...group.children]) {
    if (!child.isMesh || child.isInstancedMesh) continue;
    const mat = child.material;
    if (!mat) continue;
    const key = mat.uuid;
    let b = buckets.get(key);
    if (!b) { b = { mat, geos: [] }; buckets.set(key, b); }
    child.updateMatrix();
    const g = child.geometry.clone();
    g.applyMatrix4(child.matrix);
    b.geos.push(g);
    drop.push(child);
  }
  for (const c of drop) group.remove(c);
  for (const b of buckets.values()) {
    const merged = mergeGeometryList(b.geos);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, b.mat);
    mesh.frustumCulled = true;
    group.add(mesh);
    for (const g of b.geos) g.dispose();
  }
  return group;
}

// group 아래 모든 Mesh를 (group 기준 좌표로) 재질별로 합친다 — 움직이지 않는 배경용.
function compactDeep(group) {
  if (!group) return group;
  group.updateMatrixWorld(true);
  _inv.copy(group.matrixWorld).invert();
  const buckets = new Map();
  const drop = [];
  group.traverse((node) => {
    if (node === group) return;
    if (!node.isMesh || node.isInstancedMesh) return;
    const mat = node.material;
    if (!mat) return;
    const key = mat.uuid;
    let b = buckets.get(key);
    if (!b) { b = { mat, geos: [] }; buckets.set(key, b); }
    _m4.multiplyMatrices(_inv, node.matrixWorld);
    const g = node.geometry.clone();
    g.applyMatrix4(_m4);
    b.geos.push(g);
    drop.push(node);
  });
  for (const node of drop) {
    if (node.parent) node.parent.remove(node);
  }
  for (const b of buckets.values()) {
    const merged = mergeGeometryList(b.geos);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, b.mat);
    group.add(mesh);
    for (const g of b.geos) g.dispose();
  }
  return group;
}

// 인스턴싱 — 같은 모양 수백 개를 draw call 하나로
function instanced(geo, material, items) {
  if (!items || !items.length) return null;
  const mesh = new THREE.InstancedMesh(geo, material, items.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();
  let tinted = false;
  items.forEach((it, i) => {
    e.set(it.rx || 0, it.ry || 0, it.rz || 0);
    q.setFromEuler(e);
    p.set(it.x || 0, it.y || 0, it.z || 0);
    sc.set(it.sx == null ? 1 : it.sx, it.sy == null ? 1 : it.sy, it.sz == null ? 1 : it.sz);
    m.compose(p, q, sc);
    mesh.setMatrixAt(i, m);
    if (it.color) { mesh.setColorAt(i, col.set(it.color)); tinted = true; }
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (tinted && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  // InstancedMesh의 기본 boundingSphere는 원래 지오메트리(원점) 기준이라
  // 멀리 있는 인스턴스가 통째로 사라진다 → 컬링을 끈다 (draw call은 이미 1개)
  mesh.frustumCulled = false;
  if (mesh.computeBoundingSphere) mesh.computeBoundingSphere();
  return mesh;
}

// ---------- 속성별 스킬 이펙트 ----------
// fx 하나로 '투사체 모양'과 '광역 파편'이 함께 갈린다 (두 엔진이 같은 이름을 쓴다).
function fxKind(attr) {
  return (attr && attr.fx) || 'cube';
}

function buildBolt(attr, size) {
  const color = attr.color;
  const glow = attr.glow || attr.color;
  const kind = fxKind(attr);
  const g = new THREE.Group();
  const s = size;
  const add = (mesh, opacity) => { g.add(mesh); return mesh; };
  switch (kind) {
    case 'flame': {
      add(glowCube(s * 1.1, s * 2.0, s * 1.1, color, 0, 0, 0, null, 0.95));
      add(glowCube(s * 1.7, s * 1.2, s * 1.7, glow, 0, 0.35 * s, 0, null, 0.55));
      add(glowCube(s * 0.7, s * 1.4, s * 0.7, '#fff3c0', 0, -0.4 * s, 0, null, 0.8));
      break;
    }
    case 'shard': {
      const a = add(new THREE.Mesh(box(s * 0.5, s * 3.0, s * 0.5), glowMat(glow, 0.9)));
      a.rotation.z = 0.25;
      const b = add(new THREE.Mesh(box(s * 0.4, s * 2.0, s * 0.4), glowMat(color, 0.85)));
      b.position.set(s * 0.5, 0, -s * 0.2); b.rotation.z = -0.4;
      add(glowCube(s * 1.1, s * 1.1, s * 1.1, '#ffffff', 0, 0, 0, null, 0.7));
      break;
    }
    case 'petal': {
      for (let i = 0; i < 4; i++) {
        const p = add(new THREE.Mesh(box(s * 1.5, s * 0.12, s * 0.8), glowMat(i % 2 ? glow : color, 0.9)));
        p.position.set((i - 1.5) * s * 0.7, (i % 2 ? 1 : -1) * s * 0.6, 0);
        p.rotation.set(Math.random(), Math.random(), Math.random());
      }
      break;
    }
    case 'ring': {
      const r = add(new THREE.Mesh(new THREE.RingGeometry(s * 0.9, s * 1.5, 16), glowMat(glow, 0.85)));
      g.add(r);
      const r2 = add(new THREE.Mesh(new THREE.RingGeometry(s * 0.35, s * 0.7, 12), glowMat('#ffffff', 0.9)));
      r2.rotation.y = Math.PI / 2;
      break;
    }
    case 'cross': {
      add(glowCube(s * 1.6, s * 0.35, s * 0.35, glow, 0, 0, 0, null, 0.95));
      add(glowCube(s * 0.35, s * 1.6, s * 0.35, color, 0, 0, 0, null, 0.9));
      add(glowCube(s * 0.8, s * 0.8, s * 0.8, '#ffffff', 0, 0, 0, null, 0.85));
      break;
    }
    case 'bone': {
      const shaft = add(new THREE.Mesh(box(s * 0.35, s * 2.6, s * 0.35), mat('#efe8d8')));
      shaft.material = glowMat('#efe8d8', 0.95);
      add(glowCube(s * 1.0, s * 0.5, s * 0.5, '#d8d0bc', 0, s * 1.2, 0, null, 1));
      add(glowCube(s * 1.0, s * 0.5, s * 0.5, '#d8d0bc', 0, -s * 1.2, 0, null, 1));
      add(glowSprite(glow, s * 3, 0.4));
      break;
    }
    case 'panel': {
      const p = add(new THREE.Mesh(box(s * 2.2, s * 2.2, s * 0.12), glowMat(glow, 0.6)));
      p.rotation.z = Math.PI / 4;
      add(glowCube(s * 0.4, s * 0.4, s * 0.4, '#ffffff', 0, 0, 0, null, 0.9));
      break;
    }
    case 'blob': {
      add(glowCube(s * 1.5, s * 1.5, s * 1.5, color, 0, 0, 0, null, 0.95));
      add(glowCube(s * 2.0, s * 2.0, s * 2.0, glow, 0, 0, 0, null, 0.3));
      for (let i = 0; i < 3; i++) {
        add(glowCube(s * 0.5, s * 0.5, s * 0.5, glow, (i - 1) * s * 1.1, (i % 2 ? 0.7 : -0.7) * s, 0, null, 0.7));
      }
      break;
    }
    case 'void': {
      add(new THREE.Mesh(box(s * 1.5, s * 1.5, s * 1.5), new THREE.MeshBasicMaterial({ color: 0x0b0510 })));
      const r = add(new THREE.Mesh(new THREE.RingGeometry(s * 1.0, s * 1.5, 14), glowMat(attr.color, 0.9)));
      r.rotation.z = Math.PI / 4;
      add(glowCube(s * 2.4, s * 2.4, s * 2.4, attr.color, 0, 0, 0, null, 0.22));
      add(glowSprite(attr.glow || '#ff6a5a', s * 4, 0.5));
      break;
    }
    case 'spark': {
      for (let i = 0; i < 3; i++) {
        const seg = add(new THREE.Mesh(box(s * 0.35, s * 2.4, s * 0.35), glowMat(i === 1 ? '#ffffff' : glow, 0.95)));
        seg.position.set((i - 1) * s * 0.45, (i - 1) * s * 0.25, 0);
        seg.rotation.z = (i - 1) * 0.35;
      }
      break;
    }
    case 'wave': {
      for (let i = 0; i < 3; i++) {
        const w = add(new THREE.Mesh(box(s * 2.6 - i * s * 0.7, s * 0.5, s * 0.3), glowMat(i % 2 ? '#ffffff' : glow, 0.85)));
        w.position.set(0, (i - 1) * s * 0.55, 0);
      }
      break;
    }
    case 'leaf': {
      for (let i = 0; i < 3; i++) {
        const l = add(new THREE.Mesh(box(s * 1.5, s * 0.14, s * 0.7), glowMat(i % 2 ? glow : '#5fd06a', 0.95)));
        l.position.set((i - 1) * s * 0.5, (i - 1) * s * 0.5, 0);
        l.rotation.z = (i - 1) * 0.5;
      }
      break;
    }
    case 'rock': {
      const r = add(new THREE.Mesh(box(s * 1.6, s * 1.3, s * 1.4), mat('#9a8a72')));
      r.rotation.set(0.3, 0.5, 0.2);
      add(glowCube(s * 2.0, s * 1.6, s * 1.8, attr.color, 0, 0, 0, null, 0.18));
      break;
    }
    case 'metal': {
      const m = add(new THREE.Mesh(box(s * 1.5, s * 0.9, s * 1.5), mat('#b8c2cc')));
      m.rotation.z = 0.4;
      add(glowCube(s * 0.4, s * 0.4, s * 0.4, '#ffffff', 0, 0, s * 0.8, null, 0.9));
      break;
    }
    case 'mist': {
      for (let i = 0; i < 4; i++) {
        add(glowCube(s * (1.6 + i * 0.4), s * (1.4 + i * 0.3), s * (1.6 + i * 0.4), i % 2 ? attr.color : glow,
          (i % 2 ? 1 : -1) * s * 0.3, i * s * 0.2, 0, null, 0.22));
      }
      break;
    }
    default: {
      add(glowCube(s * 1.2, s * 1.2, s * 1.2, '#ffffff', 0, 0, 0, null, 0.95));
      add(glowCube(s * 2.3, s * 2.3, s * 2.3, color, 0, 0, 0, null, 0.3));
      break;
    }
  }
  return g;
}

function boltTrailKind(attr) {
  const k = fxKind(attr);
  if (k === 'petal') return 'petal';
  if (k === 'blob' || k === 'void') return 'drop';
  if (k === 'bone') return 'bone';
  if (k === 'flame') return 'flame';
  return 'spark';
}

// ---------- 월드 ----------
export class World {
  constructor(renderer, avatarCfg, attrId) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#bfe0f2');
    this.scene.fog = new THREE.Fog('#cfe8f5', 62, 150);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 420);
    this.attr = attrOf(attrId);
    this.attrId = attrId;
    this.clock = 0;
    this.slimes = [];
    this.projectiles = [];
    this.particles = [];
    this.rings = [];
    this.onDamage = null;
    this.onPlayerHit = null;
    this.onSlimeDie = null;
    this.playerPos = new THREE.Vector3(0, 0, 6);
    this.playerYaw = Math.PI;
    this.playerHeight = 0;   // 점프 높이. playerPos.y는 0으로 둔다 — 거리 계산이 2D와 같아야 한다
    this.camTargetY = 1.5;   // 카메라가 보는 높이 (점프하면 부드럽게 따라 올라간다)
    this.alive = true;
    this.obstacles = [];
    this.remote = new Map();
    this.shakeAmt = 0;
    this.shakeT = 0;
    // 캐릭터 애니메이션 상태
    this.anim = {
      phase: 0, speed: 0, air: 0, airBlend: 0, lean: 0, dash: 0, cast: 0, attack: 0,
      land: 0, prevY: 0, vy: 0, blink: 0, blinkTimer: 2.5, castSide: 1,
    };
    this.fx = [];
    this.clouds = [];

    this.setupLights();
    this.buildSky();
    this.buildGround();
    this.buildVillage();
    this.buildField();
    this.buildPlayer(avatarCfg, attrId);
    this.spawnInitialSlimes();
  }

  setupLights() {
    this.scene.add(new THREE.HemisphereLight(0xdff1ff, 0x5d6b46, 1.35));
    const sun = new THREE.DirectionalLight(0xfff4dc, 2.1);
    sun.position.set(18, 30, 12);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0x9fc4e8, 0.85);
    fill.position.set(-14, 10, -18);
    this.scene.add(fill);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.42));
  }

  // 하늘 돔(꼭대기에서 지평선으로 밝아지는 그라데이션) + 해 + 구름
  buildSky() {
    const geo = new THREE.SphereGeometry(190, 24, 16);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const top = new THREE.Color('#5fa8e8');
    const mid = new THREE.Color('#a8d4f0');
    const bottom = new THREE.Color('#e8f4fb');
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 190; // -1 ~ 1
      const k = clamp01(y * 0.5 + 0.5);
      if (k < 0.5) c.copy(bottom).lerp(mid, k * 2);
      else c.copy(mid).lerp(top, (k - 0.5) * 2);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const dome = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    dome.position.y = -10;
    this.scene.add(dome);

    const sunSprite = glowSprite('#fff6d8', 46, 0.85);
    sunSprite.position.set(95, 78, -70);
    this.scene.add(sunSprite);
    const sunCore = glowSprite('#ffffff', 18, 0.95);
    sunCore.position.copy(sunSprite.position);
    this.scene.add(sunCore);

    for (let i = 0; i < 16; i++) {
      const g = new THREE.Group();
      const puffs = 3 + Math.floor(Math.random() * 3);
      for (let p = 0; p < puffs; p++) {
        const w = 5 + Math.random() * 7;
        const m = new THREE.Mesh(box(w, 1.6 + Math.random() * 1.4, 4 + Math.random() * 4),
          new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.82, depthWrite: false }));
        m.position.set(p * 3.4 - puffs * 1.6, Math.random() * 1.2, Math.random() * 2);
        g.add(m);
      }
      const a = Math.random() * Math.PI * 2;
      const r = 55 + Math.random() * 70;
      g.position.set(Math.cos(a) * r, 26 + Math.random() * 16, Math.sin(a) * r);
      this.scene.add(g);
      this.clouds.push({ g, speed: 0.25 + Math.random() * 0.4 });
    }
  }

  buildGround() {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), mat('#7fb069'));
    ground.rotation.x = -Math.PI / 2;
    this.scene.add(ground);

    // 잔디 결 — 판 하나하나의 톤을 달리해 넓은 바닥이 밋밋하지 않게 (인스턴싱 1 draw call)
    const tones = ['#86b872', '#78a864', '#8fc07a', '#6f9f5d', '#93c47e'];
    const patches = [];
    for (let i = 0; i < 54; i++) {
      const r = 16 + Math.random() * 38;
      const a = Math.random() * Math.PI * 2;
      const w = 2.4 + Math.random() * 4.2;
      patches.push({
        x: Math.cos(a) * r, y: 0.012, z: Math.sin(a) * r,
        rx: -Math.PI / 2, rz: Math.random() * Math.PI, sx: w, sy: w, sz: w,
        color: tones[i % tones.length],
      });
    }
    const patchMesh = instanced(new THREE.CircleGeometry(1, 7), new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 }), patches);
    if (patchMesh) this.scene.add(patchMesh);

    // 마을 광장 (흙) + 돌 테두리
    const plaza = new THREE.Mesh(new THREE.CircleGeometry(11, 32), mat('#cdb891'));
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.set(0, 0.07, 3);
    this.scene.add(plaza);
    // 바깥 테두리는 두지 않는다 — 스폰 카메라 바로 아래에 걸려 바닥 판처럼 보인다.
    // (광장 안쪽 두 겹의 돌 테두리는 buildVillage에서 만든다)
    // 광장 중앙의 네잎 문양
    const emblem = new THREE.Group();
    emblem.position.set(0, 0.11, 3);
    for (const [dx, dz] of [[0, 0.9], [0.9, 0], [0, -0.9], [-0.9, 0]]) {
      const leaf = new THREE.Mesh(new THREE.CircleGeometry(0.8, 14), mat('#a8c98a'));
      leaf.rotation.x = -Math.PI / 2;
      leaf.scale.set(1, 0.7, 1);
      leaf.position.set(dx, 0, dz);
      emblem.add(leaf);
    }
    this.scene.add(emblem);

    // 사냥터 (흙바닥)
    const field = new THREE.Mesh(new THREE.CircleGeometry(19, 36), mat('#a4906a'));
    field.rotation.x = -Math.PI / 2;
    field.position.set(0, 0.07, -34);
    this.scene.add(field);
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 16;
      const crack = new THREE.Mesh(new THREE.CircleGeometry(0.8 + Math.random() * 1.6, 5), mat('#8e7c58'));
      crack.rotation.x = -Math.PI / 2;
      crack.rotation.z = Math.random() * Math.PI;
      crack.position.set(Math.cos(a) * r, 0.09, -34 + Math.sin(a) * r);
      this.scene.add(crack);
    }

    // 마을 → 사냥터 길
    for (let i = 0; i < 9; i++) {
      const seg = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 4.4), mat('#c2ad86'));
      seg.rotation.x = -Math.PI / 2;
      seg.position.set((i % 2 ? 0.5 : -0.5), 0.06, -10 - i * 3);
      this.scene.add(seg);
    }

    // 풀숲 · 꽃 — 인스턴싱으로 수백 개를 몇 번의 draw call에
    const tufts = [];
    for (let i = 0; i < 110; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 8 + Math.random() * 42;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (z < -16 && Math.abs(x) < 20) continue;
      if (Math.hypot(x, z - 3) < 12 && i % 4 !== 0) continue;
      for (let b = 0; b < 3; b++) {
        const h = 0.3 + Math.random() * 0.35;
        tufts.push({
          x: x + (b - 1) * 0.11, y: h / 2, z: z + Math.random() * 0.1,
          ry: Math.random() * Math.PI, sx: 1, sy: h, sz: 1,
          color: i % 3 ? '#5f9a4a' : '#6fae55',
        });
      }
    }
    const tuftMesh = instanced(box(0.07, 1, 0.07), new THREE.MeshLambertMaterial({ color: 0xffffff }), tufts);
    if (tuftMesh) this.scene.add(tuftMesh);

    const flowerColors = ['#ffd457', '#ff8fb0', '#b98fff', '#fff1a8', '#ff7a5c'];
    const stems = [];
    const heads = [];
    for (let i = 0; i < 44; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 13 + Math.random() * 26;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (z < -16) continue;
      for (let f = 0; f < 3; f++) {
        const fx = x + (Math.random() - 0.5) * 1.6;
        const fz = z + (Math.random() - 0.5) * 1.6;
        stems.push({ x: fx, y: 0.12, z: fz, color: '#4f8a3f' });
        heads.push({ x: fx, y: 0.27, z: fz, ry: Math.random() * 2, color: flowerColors[(i + f) % flowerColors.length] });
      }
    }
    const stemMesh = instanced(box(0.04, 0.24, 0.04), new THREE.MeshLambertMaterial({ color: 0xffffff }), stems);
    if (stemMesh) this.scene.add(stemMesh);
    const headMesh = instanced(box(0.13, 0.13, 0.13), new THREE.MeshLambertMaterial({ color: 0xffffff }), heads);
    if (headMesh) this.scene.add(headMesh);

    // 경계 언덕 + 먼 산 (눈 덮인 봉우리) — 인스턴싱
    const hills = [];
    const caps = [];
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2;
      const r = 54 + Math.random() * 8;
      const h = 3.4 + Math.random() * 4.6;
      const rad = 4.6 + Math.random() * 3.4;
      const ry = Math.random() * Math.PI;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      hills.push({ x, y: h / 2 - 0.4, z, ry, sx: rad, sy: h, sz: rad, color: i % 3 === 0 ? '#6b9b58' : '#5e8d4e' });
      if (i % 4 === 0) caps.push({ x, y: h - h * 0.16 - 0.4, z, ry, sx: 2.2, sy: h * 0.32, sz: 2.2, color: '#eef6ff' });
    }
    const hillMesh = instanced(new THREE.ConeGeometry(1, 1, 4), new THREE.MeshLambertMaterial({ color: 0xffffff }), hills);
    if (hillMesh) this.scene.add(hillMesh);
    const capMesh = instanced(new THREE.ConeGeometry(1, 1, 4), new THREE.MeshLambertMaterial({ color: 0xffffff }), caps);
    if (capMesh) this.scene.add(capMesh);

    const mountains = [];
    const mcaps = [];
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 88 + Math.random() * 30;
      const h = 18 + Math.random() * 22;
      const rad = 11 + Math.random() * 8;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      mountains.push({ x, y: h / 2 - 3, z, ry: Math.random(), sx: rad, sy: h, sz: rad, color: '#8fb0b8' });
      mcaps.push({ x, y: h - h * 0.15 - 3, z, ry: Math.random(), sx: 4.6, sy: h * 0.3, sz: 4.6, color: '#f4fbff' });
    }
    const mountMesh = instanced(new THREE.ConeGeometry(1, 1, 5), new THREE.MeshLambertMaterial({ color: 0xffffff }), mountains);
    if (mountMesh) this.scene.add(mountMesh);
    const mcapMesh = instanced(new THREE.ConeGeometry(1, 1, 5), new THREE.MeshLambertMaterial({ color: 0xffffff }), mcaps);
    if (mcapMesh) this.scene.add(mcapMesh);
  }

  house(x, z, rot, wall, roof, parent = null) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    const wallDark = shade(wall, -0.14);
    // 돌 기단
    cube(5.8, 0.4, 5.0, '#9a9488', 0, 0.2, 0, g);
    cube(5.4, 3.2, 4.6, wall, 0, 1.8, 0, g);
    // 모서리 기둥
    for (const sx of [-2.6, 2.6]) {
      for (const sz of [-2.2, 2.2]) cube(0.28, 3.3, 0.28, wallDark, sx, 1.8, sz, g);
    }
    // 창 · 문
    cube(1.1, 1.9, 0.16, '#5b3b22', 0.7, 1.15, 2.33, g);
    cube(1.3, 0.12, 0.2, '#6b4a2f', 0.7, 2.14, 2.33, g);
    cube(0.9, 0.72, 0.14, '#ffe8a8', -1.7, 2.3, 2.33, g);
    cube(0.9, 0.72, 0.14, '#ffe8a8', 1.95, 2.3, 2.33, g);
    for (const wx of [-1.7, 1.95]) {
      cube(0.08, 0.76, 0.16, '#6b4a2f', wx, 2.3, 2.34, g);
      cube(0.94, 0.08, 0.16, '#6b4a2f', wx, 2.3, 2.34, g);
      // 창가 화단
      cube(1.0, 0.22, 0.3, '#6b4a2f', wx, 1.86, 2.42, g);
      cube(0.16, 0.16, 0.16, '#e05a7a', wx, 2.02, 2.42, g);
    }
    // 목재 골조 — 벽에 기둥·가로대·사선 버팀목을 덧대 목조 가옥처럼
    const timber = '#6b4a2f';
    for (const zf of [2.34, -2.34]) {
      cube(5.4, 0.16, 0.08, timber, 0, 1.15, zf, g);
      cube(5.4, 0.16, 0.08, timber, 0, 2.75, zf, g);
      for (const sx of [-1.9, 0, 1.9]) cube(0.14, 3.0, 0.08, timber, sx, 1.9, zf, g);
    }
    for (const xf of [2.72, -2.72]) {
      cube(0.08, 0.16, 4.6, timber, xf, 1.15, 0, g);
      cube(0.08, 0.16, 4.6, timber, xf, 2.75, 0, g);
      for (const sz of [-1.5, 0, 1.5]) cube(0.08, 3.0, 0.14, timber, xf, 1.9, sz, g);
    }
    // 기단의 돌
    for (let sIdx = 0; sIdx < 7; sIdx++) {
      cube(0.66, 0.34, 0.2, sIdx % 2 ? '#a8a196' : '#918a80', -2.3 + sIdx * 0.76, 0.24, 2.52, g);
    }
    // 문 위 차양 (줄무늬)
    cube(1.7, 0.1, 0.9, '#b5533c', 0.7, 2.55, 2.7, g, {});
    cube(0.33, 0.1, 0.9, '#f2e8d2', 0.35, 2.56, 2.7, g);
    cube(0.33, 0.1, 0.9, '#f2e8d2', 1.05, 2.56, 2.7, g);
    cube(0.12, 0.3, 0.12, timber, -0.05, 2.4, 2.85, g);
    cube(0.12, 0.3, 0.12, timber, 1.45, 2.4, 2.85, g);
    // 문 옆 간판
    cube(0.1, 0.1, 0.5, timber, 1.6, 2.2, 2.5, g);
    cube(0.1, 0.5, 0.8, '#8a6238', 1.6, 1.85, 2.6, g);
    cube(0.06, 0.36, 0.62, '#f0e2c0', 1.64, 1.85, 2.6, g);
    // 문턱 · 손잡이
    cube(1.4, 0.12, 0.5, '#9a9488', 0.7, 0.1, 2.5, g);
    cube(0.1, 0.1, 0.08, '#d8b45a', 1.05, 1.15, 2.42, g);
    // 창 덧창
    for (const wx of [-1.7, 1.95]) {
      cube(0.12, 0.8, 0.12, '#6b4a2f', wx - 0.5, 2.3, 2.36, g);
      cube(0.12, 0.8, 0.12, '#6b4a2f', wx + 0.5, 2.3, 2.36, g);
    }
    // 지붕 (네모 피라미드 + 용마루)
    const r = new THREE.Mesh(new THREE.ConeGeometry(4.3, 2.4, 4), mat(roof));
    r.rotation.y = Math.PI / 4;
    r.position.y = 4.55;
    g.add(r);
    cube(5.9, 0.2, 5.1, shade(roof, -0.2), 0, 3.4, 0, g);
    cube(0.24, 0.24, 5.2, shade(roof, 0.1), 0, 5.7, 0, g);
    // 지붕 능선 기와 결
    for (let b = 0; b < 3; b++) {
      cube(4.8 - b * 1.1, 0.08, 4.8 - b * 1.1, shade(roof, -0.12), 0, 3.55 + b * 0.62, 0, g);
    }
    cube(0.3, 0.5, 0.3, '#d8b45a', 0, 5.95, 0, g);
    // 지붕 위 작은 깃대
    cube(0.1, 1.1, 0.1, '#6b4a2f', 1.4, 5.9, -1.2, g);
    cube(0.7, 0.44, 0.06, '#c23a44', 1.78, 6.2, -1.2, g);
    // 굴뚝 + 연기
    cube(0.7, 1.3, 0.7, '#9a8a7a', -1.9, 5.3, -0.8, g);
    for (let i = 0; i < 4; i++) {
      const puff = new THREE.Mesh(box(0.6 + i * 0.2, 0.6 + i * 0.2, 0.6 + i * 0.2),
        new THREE.MeshBasicMaterial({ color: '#e8e8ee', transparent: true, opacity: 0.4 - i * 0.07, depthWrite: false }));
      puff.position.set(-1.9 + i * 0.12, 6.2 + i * 0.7, -0.8);
      g.add(puff);
    }
    // 처마 밑 등롱
    const lantern = glowCube(0.34, 0.44, 0.34, '#ffcf7a', 2.2, 2.9, 2.35, g, 0.9);
    lantern.material = glowMat('#ffdf9a', 0.95);
    g.add(glowSprite('#ffcf7a', 1.5, 0.45));
    this.obstacles.push({ x, z, r: 3.4, hw: 2.9, hd: 2.5, rot });
    (parent || this.scene).add(g);
    return g;
  }

  // 나무 — 인스턴싱으로 전부 합친다 (수십 그루를 8 draw call로)
  buildTrees(items) {
    const trunks = [];
    const layers = [[], [], [], []];
    const pineTrunks = [];
    const pineTiers = [];
    const shadows = [];
    for (const it of items) {
      const s0 = it.s;
      const ry = Math.random() * Math.PI;
      if (it.pine) {
        pineTrunks.push({ x: it.x, y: 1.1 * s0, z: it.z, ry, sx: 0.5 * s0, sy: 2.2 * s0, sz: 0.5 * s0, color: '#5b4028' });
        for (let i = 0; i < 4; i++) {
          const r = (1.9 - i * 0.36) * s0;
          pineTiers.push({ x: it.x, y: (2.0 + i * 1.0) * s0, z: it.z, ry: Math.PI / 4, sx: r, sy: 1.7 * s0, sz: r, color: i % 2 ? '#3f7a45' : '#4a8c50' });
        }
      } else {
        trunks.push({ x: it.x, y: 1.3 * s0, z: it.z, ry, sx: 0.62 * s0, sy: 2.6 * s0, sz: 0.62 * s0, color: '#6b4a2f' });
        layers[0].push({ x: it.x, y: 3.0 * s0, z: it.z, ry, sx: 2.7 * s0, sy: 1.5 * s0, sz: 2.7 * s0, color: '#3f7a3f' });
        layers[1].push({ x: it.x + 0.15 * s0, y: 4.05 * s0, z: it.z - 0.1 * s0, ry, sx: 2.0 * s0, sy: 1.2 * s0, sz: 2.0 * s0, color: '#4b8f47' });
        layers[2].push({ x: it.x + 0.05 * s0, y: 4.9 * s0, z: it.z + 0.05 * s0, ry, sx: 1.2 * s0, sy: 0.9 * s0, sz: 1.2 * s0, color: '#57a050' });
        layers[3].push({ x: it.x + 0.3 * s0, y: 5.5 * s0, z: it.z - 0.2 * s0, ry, sx: 0.6 * s0, sy: 0.5 * s0, sz: 0.6 * s0, color: '#63b45a' });
      }
      shadows.push({ x: it.x, y: 0.028, z: it.z, rx: -Math.PI / 2, sx: 1.35 * s0, sy: 1.35 * s0, sz: 1 });
    }
    const leafMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const parts = [];
    parts.push(instanced(box(1, 1, 1), trunkMat, trunks));
    for (const list of layers) parts.push(instanced(box(1, 1, 1), leafMat, list));
    parts.push(instanced(box(1, 1, 1), trunkMat, pineTrunks));
    parts.push(instanced(new THREE.ConeGeometry(1, 1, 4), leafMat, pineTiers));
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0x101a10, transparent: true, opacity: 0.17, depthWrite: false });
    parts.push(instanced(new THREE.CircleGeometry(1, 14), shadowMat, shadows));
    for (const m of parts) if (m) this.scene.add(m);
  }

  tree(x, z, s = 1, kind = 0) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = Math.random() * Math.PI;
    if (kind === 1) {
      // 침엽수
      cube(0.5 * s, 2.2 * s, 0.5 * s, '#5b4028', 0, 1.1 * s, 0, g);
      for (let i = 0; i < 4; i++) {
        const tier = new THREE.Mesh(new THREE.ConeGeometry((1.9 - i * 0.36) * s, 1.7 * s, 4), mat(i % 2 ? '#3f7a45' : '#4a8c50'));
        tier.position.y = (2.0 + i * 1.1) * s;
        tier.rotation.y = Math.PI / 4;
        g.add(tier);
      }
    } else {
      cube(0.62 * s, 2.6 * s, 0.62 * s, '#6b4a2f', 0, 1.3 * s, 0, g);
      cube(0.9 * s, 0.24 * s, 0.9 * s, '#5b4028', 0, 0.12 * s, 0, g);   // 뿌리
      cube(2.7 * s, 1.5 * s, 2.7 * s, '#3f7a3f', 0, 3.0 * s, 0, g);
      cube(2.0 * s, 1.2 * s, 2.0 * s, '#4b8f47', 0.15 * s, 4.05 * s, -0.1 * s, g);
      cube(1.2 * s, 0.9 * s, 1.2 * s, '#57a050', 0.05 * s, 4.9 * s, 0.05 * s, g);
      cube(0.6 * s, 0.5 * s, 0.6 * s, '#63b45a', 0.3 * s, 5.5 * s, -0.2 * s, g);
      // 이파리 결
      cube(0.5 * s, 0.5 * s, 2.8 * s, '#356b36', 1.2 * s, 3.3 * s, 0, g);
      cube(0.5 * s, 0.5 * s, 2.8 * s, '#356b36', -1.2 * s, 3.3 * s, 0, g);
    }
    const sh = shadowDisc(1.35 * s, 0.17);
    g.add(sh);
    this.scene.add(g);
    return g;
  }

  buildVillage() {
    // 움직이지 않는 마을 물건은 한 그룹에 모아 재질별로 합친다 (draw call 절약)
    const statics = new THREE.Group();

    this.house(-9, 2, 0.25, '#efe4cd', '#b5533c', statics);
    this.house(-8, -8, -0.1, '#e8dcc2', '#9c4a35', statics);
    this.house(9, 1, -0.3, '#f2e8d2', '#a85a3a', statics);
    this.house(10, -9, 0.15, '#e6d9be', '#8f4632', statics);
    this.house(-1, 16.5, Math.PI, '#efe4cd', '#b5533c', statics);

    // 나무 (인스턴싱)
    const trees = [];
    let ti = 0;
    for (const [x, z, s0] of [[-16, 6, 1], [-17, -4, 0.9], [16, 6, 1.05], [17, -5, 0.95], [-14, 14, 1.1], [14, 15, 1]]) {
      trees.push({ x, z, s: s0, pine: (ti++ % 2) === 1 });
    }
    for (let k = 0; k < 26; k++) {
      const a = Math.random() * Math.PI * 2;
      const r = 22 + Math.random() * 26;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (z < -14 && Math.abs(x) < 22) continue;
      trees.push({ x, z, s: 0.7 + Math.random() * 0.6, pine: k % 3 === 0 });
    }
    this.buildTrees(trees);

    // 연못
    const pond = new THREE.Group();
    pond.position.set(14.5, 0, 9.5);
    const water = new THREE.Mesh(new THREE.CircleGeometry(3.2, 20), new THREE.MeshBasicMaterial({ color: '#5fb0d8', transparent: true, opacity: 0.85 }));
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.06;
    pond.add(water);
    for (let st = 0; st < 16; st++) {
      const a = (st / 16) * Math.PI * 2;
      const stone = new THREE.Mesh(box(0.9, 0.3, 0.7), mat(st % 2 ? '#a8a49a' : '#918d84'));
      stone.position.set(Math.cos(a) * 3.3, 0.15, Math.sin(a) * 3.3);
      stone.rotation.y = -a;
      pond.add(stone);
    }
    for (let pad = 0; pad < 4; pad++) {
      const a = pad * 1.7;
      const leaf = new THREE.Mesh(new THREE.CircleGeometry(0.42, 10), mat('#6fa84a'));
      leaf.rotation.x = -Math.PI / 2;
      leaf.position.set(Math.cos(a) * 1.5, 0.09, Math.sin(a) * 1.5);
      pond.add(leaf);
    }
    statics.add(pond);
    this.obstacles.push({ x: 14.5, z: 9.5, r: 3.5 });

    // 우물
    const well = new THREE.Group();
    well.position.set(-3.5, 0, 8.5);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.2, 1.0, 10), mat('#9a9a9a'));
    base.position.y = 0.5;
    well.add(base);
    const inner = new THREE.Mesh(new THREE.CircleGeometry(0.85, 12), new THREE.MeshBasicMaterial({ color: '#3a6b8a' }));
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.92;
    well.add(inner);
    cube(2.6, 0.2, 2.6, '#6b4a2f', 0, 2.2, 0, well);
    cube(0.2, 2.2, 0.2, '#6b4a2f', -1.1, 1.1, 0, well);
    cube(0.2, 2.2, 0.2, '#6b4a2f', 1.1, 1.1, 0, well);
    cube(1.8, 0.14, 0.14, '#8a6238', 0, 1.9, 0, well);
    statics.add(well);
    this.obstacles.push({ x: -3.5, z: 8.5, r: 1.6 });

    // 등불
    for (const [x, z] of [[-5, 8], [5, 8], [-5, -2], [5, -2], [-2, -16], [2, -16]]) {
      const post = new THREE.Group();
      post.position.set(x, 0, z);
      cube(0.22, 3.0, 0.22, '#5b4326', 0, 1.5, 0, post);
      cube(0.36, 0.12, 0.36, '#5b4326', 0, 3.05, 0, post);
      const lamp = cube(0.44, 0.5, 0.44, '#ffe6a0', 0, 3.35, 0, post);
      lamp.material = glowMat('#ffdf9a');
      const halo = glowSprite('#ffcf7a', 2.4, 0.5);
      halo.position.set(0, 3.4, 0);
      post.add(halo);
      compact(post);
      statics.add(post);
    }

    // 울타리 — 광장 가장자리와 길 양옆 (한 그룹으로 합친다)
    const fence = new THREE.Group();
    const addFence = (x1, z1, x2, z2) => {
      const len = Math.hypot(x2 - x1, z2 - z1);
      const n = Math.max(1, Math.round(len / 1.6));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const x = lerp(x1, x2, t);
        const z = lerp(z1, z2, t);
        cube(0.16, 0.9, 0.16, '#8a6238', x, 0.45, z, fence);
      }
      const cx = (x1 + x2) / 2;
      const cz = (z1 + z2) / 2;
      const bar = cube(Math.abs(x2 - x1) + 0.16, 0.12, Math.abs(z2 - z1) + 0.16, '#9c7246', cx, 0.72, cz, fence);
      bar.rotation.y = Math.atan2(z2 - z1, x2 - x1);
    };
    addFence(-2.6, -6, -2.6, -16);
    addFence(2.6, -6, 2.6, -16);
    addFence(-10.6, 16, -7, 12.6);
    addFence(7, 12.6, 10.6, 16);
    addFence(-9.5, 1.0, -6.6, 1.0);
    addFence(6.6, 1.0, 9.5, 1.0);
    statics.add(fence);

    // 의뢰 게시판
    const board = new THREE.Group();
    board.position.set(-7.6, 0, 1.4);
    board.rotation.y = 0.5;
    cube(0.24, 2.6, 0.24, '#6b4a2f', -1.1, 1.3, 0, board);
    cube(0.24, 2.6, 0.24, '#6b4a2f', 1.1, 1.3, 0, board);
    cube(2.8, 1.8, 0.18, '#8a6238', 0, 2.0, 0, board);
    cube(2.4, 1.4, 0.06, '#f0e2c0', 0, 2.0, 0.12, board);
    for (let p = 0; p < 3; p++) {
      cube(0.5, 0.6, 0.03, '#fffaf0', -0.7 + p * 0.7, 2.15, 0.17, board);
      cube(0.1, 0.1, 0.04, '#c23a44', -0.7 + p * 0.7, 2.4, 0.18, board);
    }
    statics.add(board);

    // 노점 2 · 벤치 · 화분 · 나무 상자
    this.stall(7.9, 4.2, -1.0, '#b5533c', '#f2e8d2', statics);
    this.stall(-7.9, 4.2, 1.0, '#3f5f8f', '#e8f0f8', statics);
    for (const [bx, bz, brot] of [[-5.6, 6.2, 0.3], [6.4, 5.4, -0.2], [-9.2, 0.8, 1.2]]) {
      const bench = new THREE.Group();
      bench.position.set(bx, 0, bz);
      bench.rotation.y = brot;
      cube(1.8, 0.12, 0.5, '#8a6238', 0, 0.46, 0, bench);
      cube(1.8, 0.5, 0.1, '#7a5432', 0, 0.7, -0.2, bench);
      for (const px of [-0.75, 0.75]) {
        cube(0.12, 0.46, 0.42, '#5b4326', px, 0.23, 0, bench);
      }
      statics.add(bench);
    }
    for (const [px, pz] of [[-5.5, 1.6], [5.5, 1.6], [-10.5, 7.5], [10.5, 7.5]]) {
      cube(0.7, 0.5, 0.7, '#9c7246', px, 0.25, pz, statics);
      cube(0.5, 0.3, 0.5, '#5b4326', px, 0.55, pz, statics);
      cube(0.16, 0.5, 0.16, '#4f8a3f', px, 0.85, pz, statics);
      cube(0.34, 0.24, 0.34, '#ff8fb0', px, 1.15, pz, statics);
    }
    // 광장 안쪽 돌 테두리 — 납작한 고리 두 겹 (돌을 하나씩 놓으면 카메라 앞에서 판처럼 보인다)
    for (const [ringR, width, tone] of [[7.2, 0.34, '#b8a684'], [4.4, 0.24, '#a89573']]) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(ringR - width, ringR + width, 64),
        new THREE.MeshLambertMaterial({ color: tone, transparent: true, opacity: 0.9 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(0, 0.085, 3);
      statics.add(ring);
    }
    // 테두리를 따라 낮은 조약돌 (가까이서도 판처럼 보이지 않게 작게)
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const r = 8.6 + Math.sin(i * 2.3) * 0.3;
      const st = cube(0.32, 0.12, 0.26, i % 2 ? '#b0a084' : '#9c8c70', Math.cos(a) * r, 0.06, 3 + Math.sin(a) * r, statics);
      st.rotation.y = -a;
    }

    // 정적 물건을 재질별로 합쳐 장면에 붙인다
    this.scene.add(statics);
    compactDeep(statics);

    // 현수막 — 천이 살랑거리므로 따로 둔다
    this.banners = [];
    for (const [x, z, rot, color] of [[-6.4, 0.2, 0.4, '#b5533c'], [6.4, 0.2, -0.4, '#3f5f8f'], [-10.8, 3.2, 1.2, '#8a6a3a'], [10.8, 3.2, -1.2, '#4a6b3a']]) {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rot;
      cube(0.16, 4.0, 0.16, '#6b4a2f', 0, 2.0, 0, g);
      cube(0.6, 0.2, 0.6, '#e8cf8a', 0, 4.05, 0, g);
      const clothG = new THREE.Group();
      clothG.position.set(0, 3.8, 0);
      cube(1.5, 1.1, 0.06, color, 0.75, -0.55, 0, clothG);
      cube(0.1, 1.2, 0.08, '#e8cf8a', 0.02, -0.6, 0.02, clothG);
      compact(clothG);
      g.add(clothG);
      this.scene.add(g);
      this.banners.push({ cloth: clothG, phase: Math.random() * 6 });
    }

    // 촌장 (NPC)
    const chief = buildAvatar({ body: 1, skin: 4, hairStyle: 1, hairColor: 5, eyes: 1, mouth: 0, cloth: '#7a6a4a', bookColor: '#5a4a2a' });
    this.chief = chief.root;
    this.chief.position.set(-2.6, 0, 3.4);
    this.chief.rotation.y = 0.78;
    this.scene.add(this.chief);
    this.chiefParts = chief.parts;
    this.chiefPhase = 0;
    this.chiefBubble = this.makeLabel('여기서 나가면 진짜 시작이야.', '#fff3cf');
    this.chiefBubble.position.set(-2.6, 2.3, 3.4);
    this.chiefBubble.scale.set(3.0, 0.57, 1);
    this.scene.add(this.chiefBubble);
  }

  // 시장 노점 — 마을 광장에 살아 있는 느낌을 준다
  stall(x, z, rot, awning, strip, parent) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    const wood = '#7a5a3a';
    for (const [px, pz] of [[-1.2, -1.0], [1.2, -1.0], [-1.2, 1.0], [1.2, 1.0]]) {
      cube(0.16, 2.4, 0.16, wood, px, 1.2, pz, g);
    }
    // 차양
    for (let i = 0; i < 4; i++) {
      cube(0.85, 0.1, 2.4, i % 2 ? strip : awning, -1.28 + i * 0.86, 2.5 - i * 0.06, 0, g);
    }
    cube(3.6, 0.12, 0.14, wood, 0, 2.42, 1.05, g);
    cube(3.6, 0.12, 0.14, wood, 0, 2.42, -1.05, g);
    // 판매대
    cube(2.6, 0.16, 1.0, wood, 0, 1.0, 0.55, g);
    cube(2.4, 0.5, 0.9, shade(wood, -0.18), 0, 0.72, 0.55, g);
    // 진열물
    const goods = ['#e0574c', '#f0c04a', '#6fae55', '#c98c5c', '#b06fd8'];
    for (let i = 0; i < 5; i++) {
      cube(0.28, 0.28, 0.28, goods[i], -1.0 + i * 0.5, 1.2, 0.55, g);
    }
    // 상자 · 통
    cube(0.7, 0.7, 0.7, '#9c7246', 1.7, 0.35, 0.4, g);
    cube(0.72, 0.12, 0.72, '#6b4a2f', 1.7, 0.46, 0.4, g);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.4, 0.8, 10), mat('#8a6238'));
    barrel.position.set(-1.7, 0.4, 0.5);
    g.add(barrel);
    cube(0.8, 0.08, 0.8, '#5b4326', -1.7, 0.55, 0.5, g, {});
    // hanging lamp
    cube(0.1, 0.5, 0.1, '#5b4326', 1.2, 2.2, -0.9, g);
    const lamp = cube(0.26, 0.3, 0.26, '#ffe6a0', 1.2, 1.9, -0.9, g);
    lamp.material = glowMat('#ffdf9a', 0.95);
    (parent || this.scene).add(g);
    return g;
  }

  makeLabel(text, bg, color = '#3a2a18', scale = 1) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bg;
    roundRect(ctx, 8, 8, 496, 80, 18);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.font = 'bold 40px Pretendard, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 50);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: true }));
    sprite.scale.set(3.6 * scale, 0.68 * scale, 1);
    return sprite;
  }

  buildField() {
    // 사냥터 표지판
    const post = new THREE.Group();
    post.position.set(6, 0, -16);
    cube(0.26, 3.2, 0.26, '#6b4a2f', 0, 1.6, 0, post);
    cube(2.6, 0.9, 0.16, '#8a6238', 0.6, 2.9, 0, post);
    cube(2.2, 0.6, 0.04, '#f0e2c0', 0.6, 2.9, 0.1, post);
    compact(post);
    this.scene.add(post);
    this.fieldSign = this.makeLabel('슬라임 사냥터 →', '#ffe7a8');
    this.fieldSign.position.set(6.8, 3.5, -16);
    this.scene.add(this.fieldSign);

    // 바위 (인스턴싱)
    const rocks = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const r = 19 + Math.random() * 3;
      rocks.push({
        x: Math.cos(a) * r, y: 0.4, z: -34 + Math.sin(a) * r,
        ry: Math.random() * Math.PI, sx: 1 + Math.random(), sy: 0.8 + Math.random() * 0.8, sz: 1 + Math.random(),
        color: i % 3 ? '#8e8d84' : '#a3a29a',
      });
    }
    const rockMesh = instanced(box(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), rocks);
    if (rockMesh) this.scene.add(rockMesh);

    // 마른 나무 (인스턴싱)
    const trunks = [];
    const branches = [];
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 8 + Math.random() * 10;
      const x = Math.cos(a) * r;
      const z = -34 + Math.sin(a) * r;
      const ry = Math.random() * Math.PI;
      trunks.push({ x, y: 1.1, z, ry, sx: 0.4, sy: 2.2, sz: 0.4, color: '#6b5236' });
      branches.push({ x: x + 0.5, y: 1.7, z, ry, sx: 1.2, sy: 0.16, sz: 0.16, color: '#6b5236' });
    }
    const deadTrunk = instanced(box(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), trunks);
    if (deadTrunk) this.scene.add(deadTrunk);
    const deadBranch = instanced(box(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), branches);
    if (deadBranch) this.scene.add(deadBranch);

    // 버섯 (인스턴싱)
    const stems = [];
    const caps = [];
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 15;
      const x = Math.cos(a) * r;
      const z = -34 + Math.sin(a) * r;
      stems.push({ x, y: 0.12, z, color: '#e8e2d0' });
      caps.push({ x, y: 0.28, z, ry: Math.random(), sx: 0.26 + Math.random() * 0.1, sy: 0.12, sz: 0.26, color: i % 2 ? '#c23a44' : '#8a5f3a' });
    }
    const stemMesh = instanced(box(0.1, 0.24, 0.1), new THREE.MeshLambertMaterial({ color: 0xffffff }), stems);
    if (stemMesh) this.scene.add(stemMesh);
    const capMesh = instanced(box(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), caps);
    if (capMesh) this.scene.add(capMesh);
  }

  buildPlayer(cfg, attrId) {
    const attr = attrOf(attrId);
    const built = buildAvatar({ ...cfg, bookColor: attr.dark });
    this.player = built.root;
    this.playerParts = built.parts;
    this.player.position.copy(this.playerPos);
    this.scene.add(this.player);

    // 발밑 마법진 — 두 겹 고리 + 룬
    const ringGroup = new THREE.Group();
    const color = attr.color;
    const r1 = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.92, 32), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    r1.rotation.x = -Math.PI / 2;
    ringGroup.add(r1);
    const r2 = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 24), new THREE.MeshBasicMaterial({ color: attr.glow, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    r2.rotation.x = -Math.PI / 2;
    ringGroup.add(r2);
    const runes = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rune = new THREE.Mesh(box(0.16, 0.02, 0.06), new THREE.MeshBasicMaterial({ color: attr.glow, transparent: true, opacity: 0, depthWrite: false }));
      rune.position.set(Math.cos(a) * 0.82, 0.01, Math.sin(a) * 0.82);
      rune.rotation.y = -a;
      ringGroup.add(rune);
      runes.push(rune);
    }
    const halo = glowSprite(attr.color, 2.2, 0);
    halo.position.y = 0.02;
    ringGroup.add(halo);
    ringGroup.rotation.x = 0;
    this.castRingObj = ringGroup;
    this.castRing = { material: r1.material, scale: { v: 1, setScalar(v) { this.v = v; } }, group: ringGroup, r1, r2, runes, halo };
    ringGroup.position.set(this.playerPos.x, 0.04, this.playerPos.z);
    this.scene.add(ringGroup);

    // 시전하면 손에서 새어 나오는 빛
    this.handGlow = glowSprite(attr.glow, 0.9, 0);
    this.scene.add(this.handGlow);
  }

  // y(기본 0)는 점프 높이다. 몸은 y만큼 뜨고, 그림자는 지면에 남아 작아지고 옅어진다.
  // opts: { speed, vy, dash, cast, attack, landing } — game.js가 넘겨 주는 애니메이션 힌트
  setPlayerPosition(x, z, yaw, moving, y = 0, opts = {}) {
    const dx = x - this.playerPos.x;
    const dz = z - this.playerPos.z;
    const dist = Math.hypot(dx, dz);
    this.playerPos.set(x, 0, z);
    // 발걸음 위상은 '실제로 움직인 거리'로만 진행한다 — 제자리에서 다리가 헛도는 일이 없다
    this.anim.phase += dist * 4.6;
    this.anim.speed = moving ? clamp(opts.speed == null ? 1 : opts.speed, 0, 1.4) : 0;
    this.anim.moving = !!moving;
    this.anim.prevY = this.playerHeight;
    this.playerHeight = Math.max(0, y || 0);
    this.anim.vy = opts.vy || 0;
    this.anim.dash = opts.dash ? 1 : 0;
    this.anim.cast = opts.cast || 0;
    this.anim.attack = opts.attack || 0;
    if (this.anim.prevY > 0.06 && this.playerHeight <= 0.01) {
      this.anim.land = Math.min(1, 0.35 + Math.abs(this.anim.vy) * 0.06);
      this.burst(new THREE.Vector3(x, 0.15, z), '#d8f0c8', 8, 2.6);
      for (let i = 0; i < 3; i++) this.dust(x, z, '#d6c9a8', 0.13, 0.5);
    }
    // 걸을 때 발밑 먼지 · 대시할 때 잔상 먼지
    if (moving && this.playerHeight <= 0.05) {
      this._dustAcc = (this._dustAcc || 0) + dist;
      if (this._dustAcc > (opts.dash ? 0.28 : 1.15)) {
        this._dustAcc = 0;
        this.dust(x, z, opts.dash ? '#e8f2ff' : '#d6c9a8', opts.dash ? 0.15 : 0.09 + Math.random() * 0.04, opts.dash ? 0.7 : 0.35);
      }
    } else {
      this._dustAcc = 0;
    }
    this.player.position.set(x, this.playerHeight, z);
    this.player.rotation.y = yaw;
    this.playerYaw = yaw;
  }

  // 로블록스식 관절 애니메이션
  animatePlayer(dt, t) {
    const a = this.anim;
    const p = this.playerParts;
    const sp = clamp(a.speed, 0, 1.2);
    const ph = a.phase;
    const airTarget = a.playerHeight > 0.05 ? 1 : 0;
    a.airBlend += (airTarget - a.airBlend) * Math.min(1, dt * 9);
    const air = a.airBlend;
    const dash = a.dash ? 1 : 0;
    const castT = clamp01(a.cast);
    const atkT = clamp01(a.attack);
    a.land = Math.max(0, a.land - dt * 3.2);

    const swing = Math.sin(ph);
    const swing2 = Math.sin(ph * 2);
    const walkAmp = 0.8 * sp;
    const idle = Math.sin(t * 1.8) * 0.03;

    // 다리 — 걷기: 앞뒤 스윙 + 뒤로 갈 때 무릎이 접힌다
    let hipL = swing * walkAmp;
    let hipR = -swing * walkAmp;
    let kneeL = Math.max(0, -swing) * 1.0 * sp;
    let kneeR = Math.max(0, swing) * 1.0 * sp;
    // 공중: 앞다리 들고 뒷다리 차는 자세
    const rise = clamp(a.vy * 0.06, -1, 1);
    hipL = lerp(hipL, -0.42 - rise * 0.2, air);
    hipR = lerp(hipR, 0.34 + rise * 0.15, air);
    kneeL = lerp(kneeL, 1.1, air);
    kneeR = lerp(kneeR, 0.45, air);
    // 대시: 두 다리를 뒤로
    hipL = lerp(hipL, 0.5, dash);
    hipR = lerp(hipR, -0.15, dash);
    kneeL = lerp(kneeL, 0.7, dash);
    kneeR = lerp(kneeR, 0.25, dash);
    p.legL.hip.rotation.x = hipL;
    p.legR.hip.rotation.x = hipR;
    p.legL.knee.rotation.x = kneeL;
    p.legR.knee.rotation.x = kneeR;
    // 다리 좌우 벌어짐
    p.legL.hip.rotation.z = 0.04 + air * 0.08;
    p.legR.hip.rotation.z = -0.04 - air * 0.08;

    // 팔 — 반대로 흔들리고, 시전하면 오른팔을 앞으로 뻗는다
    let armLx = -swing * walkAmp * 0.85;
    let armRx = swing * walkAmp * 0.85;
    let armLz = 0.07;
    let armRz = -0.07;
    let elbowL = 0.12 + Math.max(0, swing) * 0.25 * sp;
    let elbowR = 0.12 + Math.max(0, -swing) * 0.25 * sp;
    if (air > 0.01) {
      armLx = lerp(armLx, -0.5 - rise * 0.2, air);
      armRx = lerp(armRx, -0.5 - rise * 0.2, air);
      armLz = lerp(armLz, 0.75, air);
      armRz = lerp(armRz, -0.75, air);
      elbowL = lerp(elbowL, 0.5, air);
      elbowR = lerp(elbowR, 0.5, air);
    }
    if (dash > 0) {
      armLx = lerp(armLx, 0.9, dash);
      armRx = lerp(armRx, 0.9, dash);
      elbowL = lerp(elbowL, 0.4, dash);
      elbowR = lerp(elbowR, 0.4, dash);
    }
    // 시전: 오른팔을 앞·위로, 손목을 펴고
    armRx = lerp(armRx, -1.85 - Math.sin(t * 26) * 0.05, castT);
    elbowR = lerp(elbowR, 0.25, castT);
    armRz = lerp(armRz, -0.28, castT);
    armLx = lerp(armLx, -0.55, castT);
    // 기본공격: 짧게 앞으로 찌른다
    armRx = lerp(armRx, -1.45, atkT);
    elbowR = lerp(elbowR, 0.15 + atkT * 0.2, atkT);
    p.armL.shoulder.rotation.x = armLx;
    p.armR.shoulder.rotation.x = armRx;
    p.armL.shoulder.rotation.z = armLz;
    p.armR.shoulder.rotation.z = armRz;
    p.armL.elbow.rotation.x = elbowL;
    p.armR.elbow.rotation.x = elbowR;

    // 몸통 — 속도에 따라 앞으로 기울고, 걸을 때 좌우로 살짝 흔들린다
    const lean = 0.04 + sp * 0.14 + dash * 0.34 - castT * 0.06;
    p.torso.rotation.x = lean;
    p.torso.rotation.z = swing2 * 0.035 * sp;
    p.torso.rotation.y = -swing * 0.09 * sp;
    p.pelvis.rotation.z = -swing2 * 0.03 * sp;
    p.head.rotation.x = -lean * 0.75 + idle * 0.4;
    p.head.rotation.z = -swing * 0.04 * sp;

    // 걷기 상하 바운스 + 착지 스쿼시
    const bounce = Math.abs(Math.cos(ph)) * 0.045 * sp;
    const land = a.land;
    const sq = 1 - land * 0.14;
    p.figure.position.y = bounce * (1 - air) + idle * 0.02;
    p.figure.scale.set(1 + land * 0.1, sq, 1 + land * 0.1);
    p.pelvis.position.y = 0.88 - land * 0.06;

    // 망토 — 뒤로 흐르고, 시전하면 살짝 들린다
    const capeFlow = -0.12 - sp * 0.55 - air * 0.5 - dash * 0.5;
    p.cape.a.rotation.x = capeFlow + Math.sin(t * 5.2) * 0.05 + castT * 0.25;
    p.cape.b.rotation.x = Math.sin(t * 5.2 + 0.6) * 0.09 + sp * 0.12;
    p.cape.c.rotation.x = Math.sin(t * 5.2 + 1.2) * 0.12 + sp * 0.18;
    p.cape.a.rotation.z = swing * 0.05;
    p.cape.b.rotation.z = -swing * 0.06;

    // 눈 깜빡임
    a.blinkTimer -= dt;
    if (a.blinkTimer <= 0) { a.blink = 0.14; a.blinkTimer = 2.4 + Math.random() * 3.4; }
    if (a.blink > 0) {
      a.blink -= dt;
      const k = a.blink > 0 ? 0.18 : 1;
      p.eyes.scale.y = k;
    } else {
      p.eyes.scale.y = 1;
    }

    // 마도서 — 허리 옆에 떠다니다가 시전하면 앞으로 펼쳐진다
    const book = p.book;
    const hover = {
      x: -0.66, y: 1.06 + Math.sin(t * 1.7) * 0.05, z: 0.12 + Math.sin(t * 1.1) * 0.02,
      ry: Math.sin(t * 0.9) * 0.35, rz: Math.sin(t * 1.3) * 0.08, open: 0.12, scale: 1,
    };
    const castPose = {
      x: -0.18, y: 1.3 + Math.sin(t * 8) * 0.03, z: 0.62, ry: 0, rz: -0.14, open: 1.25, scale: 1.16,
    };
    const k = Math.max(castT, atkT * 0.85);
    book.rig.position.set(lerp(hover.x, castPose.x, k), lerp(hover.y, castPose.y, k), lerp(hover.z, castPose.z, k));
    book.rig.rotation.y = lerp(hover.ry, castPose.ry, k);
    book.rig.rotation.z = lerp(hover.rz, castPose.rz, k);
    book.rig.rotation.x = -0.2 + k * 0.4;
    book.rig.scale.setScalar(lerp(hover.scale, castPose.scale, k) * (1 + Math.sin(t * 3) * 0.02));
    const open = lerp(hover.open, castPose.open, k);
    book.left.rotation.y = -open;
    book.right.rotation.y = open;
    book.glow.material.opacity = 0.35 + k * 0.6;
    book.glow.scale.setScalar(1.1 + k * 0.7 + Math.sin(t * 4) * 0.06);
    book.ring.material.opacity = 0.35 + k * 0.5;
    book.ring.rotation.z += dt * (1.2 + k * 4);
    for (let i = 0; i < book.pages.length; i++) {
      book.pages[i].rotation.y = Math.sin(t * (3 + i) + i) * 0.25 * k;
      book.pages[i].position.z = 0.01 + i * 0.012;
    }

    // 지팡이 보석 — 시전·공격할 때 빛난다
    p.wandGlow.material.opacity = 0.15 + k * 0.85;
    p.wandGlow.scale.setScalar(0.35 + k * 0.9 + Math.sin(t * 12) * 0.05);
    p.wandGem.scale.setScalar(0.8 + k * 0.7);

    // 그림자는 늘 지면에: 몸이 뜬 만큼 아래로 내리고, 높이에 따라 작고 옅게
    const sh = p.shadow;
    if (sh) {
      const kk = clamp01(1 - this.playerHeight / 3.4);
      sh.position.y = 0.03 - this.playerHeight;
      sh.scale.setScalar(0.55 + 0.45 * kk);
      sh.material.opacity = 0.24 * (0.3 + 0.7 * kk);
    }
    return { castT, atkT };
  }

  playCast(which) {
    // 시전 동작 타이머는 game.js가 넘기지 않아도 여기서 잠깐 세운다
    this.anim.cast = Math.max(this.anim.cast, 0.85);
    this.castRing.r1.material.opacity = 0.95;
    this.castRing.r2.material.opacity = 0.9;
    this.castRing.scale.setScalar(0.55);
    this.castRing.halo.material.opacity = 0.7;
    // 마법진 잔광 — 시전이 끝난 뒤에도 발밑에 빛이 조금 남는다
    this.castGlow = Math.max(this.castGlow || 0, 1.7);
    if (which === 2) this.addShake(0.22);
  }

  addShake(amount) {
    this.shakeAmt = Math.min(1.1, this.shakeAmt + amount);
  }

  // ---------- 슬라임 ----------
  makeSlime(type, level, variant = 'normal') {
    const g = new THREE.Group();
    const water = type === 'water';
    const elite = variant === 'elite';
    const king = variant === 'king';
    const scale = king ? 1.9 : elite ? 1.35 : 1;
    const main = king ? '#8f5fd8' : elite ? (water ? '#4fe0c0' : '#ff9a4a') : (water ? '#5fc8b8' : '#f07a45');
    const dark = shade(main, -0.22);
    const base = cube(1.15 * scale, 0.5 * scale, 1.15 * scale, dark, 0, 0.26 * scale, 0, g);
    const top = cube(0.85 * scale, 0.42 * scale, 0.85 * scale, main, 0, 0.62 * scale, 0, g);
    const e1 = cube(0.13 * scale, 0.16 * scale, 0.05, '#20222a', -0.17 * scale, 0.68 * scale, 0.44 * scale, g);
    const e2 = cube(0.13 * scale, 0.16 * scale, 0.05, '#20222a', 0.17 * scale, 0.68 * scale, 0.44 * scale, g);
    const m = cube(0.16 * scale, 0.05, 0.05, '#20222a', 0, 0.5 * scale, 0.46 * scale, g);
    // 반짝임 (물방울 하이라이트)
    const shine = glowCube(0.2 * scale, 0.14 * scale, 0.04, '#ffffff', -0.16 * scale, 0.78 * scale, 0.42 * scale, g, 0.55);
    const sh = shadowDisc(0.7 * scale, 0.2);
    g.add(sh);
    // 엘리트/왕 장식
    if (elite || king) {
      const crown = king ? '#ffd75a' : '#e8cf8a';
      cube(0.5 * scale, 0.12 * scale, 0.5 * scale, crown, 0, 0.95 * scale, 0, g);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        cube(0.1 * scale, 0.22 * scale, 0.1 * scale, crown, Math.cos(a) * 0.2 * scale, 1.08 * scale, Math.sin(a) * 0.2 * scale, g);
      }
      const aura = glowSprite(king ? '#b98fff' : main, 2.2 * scale, 0.35);
      aura.position.y = 0.6 * scale;
      g.add(aura);
      cube(0.1 * scale, 0.1 * scale, 0.1 * scale, king ? '#ff3b4a' : '#7fe0ff', 0, 0.9 * scale, 0.28 * scale, g);
    }
    const baseHp = (king ? 320 : elite ? 110 : 38) + (level - 1) * (king ? 60 : elite ? 18 : 8);
    const slime = {
      group: g, base, top, e1, e2, m, shine, hp: baseHp, maxHp: baseHp, level,
      type, element: water ? 'water' : 'fire', variant, scale,
      alive: true, respawn: 0, hop: Math.random() * Math.PI * 2,
      home: new THREE.Vector3(), flash: 0, phase: Math.random() * 6.28,
      jig: 0, jigU: 0, jigW: 0,
      hpBar: null, hpBarTimer: 0,
    };
    // HP 바 (맞으면 잠깐 뜬다)
    slime.hpBar = this.makeHpBar(scale);
    slime.hpBar.position.set(0, (king ? 1.6 : 1.15) * scale, 0);
    g.add(slime.hpBar);
    return slime;
  }

  makeHpBar(scale = 1) {
    const cv = document.createElement('canvas');
    cv.width = 96;
    cv.height = 16;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, opacity: 0 }));
    sprite.scale.set(1.15 * scale, 0.2 * scale, 1);
    sprite._cv = cv;
    sprite._tex = tex;
    return sprite;
  }

  updateHpBar(slime) {
    const bar = slime.hpBar;
    if (!bar) return;
    const cv = bar._cv;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = 'rgba(10,14,18,.75)';
    roundRect(ctx, 0, 0, 96, 14, 7);
    ctx.fill();
    const k = Math.max(0, slime.hp / slime.maxHp);
    ctx.fillStyle = k > 0.5 ? '#7fe08a' : k > 0.25 ? '#ffd75a' : '#ff6a5a';
    roundRect(ctx, 2, 2, 92 * k, 10, 5);
    ctx.fill();
    bar._tex.needsUpdate = true;
    bar.material.opacity = 1;
    slime.hpBarTimer = 2.2;
  }

  spawnSlime(slime, x, z) {
    slime.group.position.set(x, 0, z);
    slime.home.set(x, 0, z);
    slime.hp = slime.maxHp;
    slime.alive = true;
    slime.group.visible = true;
    slime.respawn = 0;
    if (slime.hpBar) slime.hpBar.material.opacity = 0;
    if (!slime.group.parent) this.scene.add(slime.group);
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
    // 엘리트 2 + 왕 1 — 사냥터 안쪽에서 만난다
    const eliteSpots = [[-9, -38, 'elite'], [9, -41, 'elite'], [0, -36.5, 'king']];
    eliteSpots.forEach(([x, z, variant], i) => {
      const slime = this.makeSlime(i === 1 ? 'fire' : 'water', variant === 'king' ? 6 : 4, variant);
      this.spawnSlime(slime, x, z);
      this.slimes.push(slime);
    });
  }

  closestSlime(vec, maxDist = 99) {
    let best = null;
    let bestD = maxDist;
    for (const s of this.slimes) {
      if (!s.alive) continue;
      const d = s.group.position.distanceTo(vec);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  // ---------- 스킬 ----------
  // source: 'attack'(기본 공격) | 'skill'(속성 스킬) — 퀘스트(스킬로 처치) 판정에 쓰인다
  castBolt(origin, dir, attrId, damage, speed = 26, size = 0.26, tint = null, source = 'attack') {
    const attr = attrOf(attrId);
    const g = tint ? buildBolt({ ...attr, color: tint, glow: tint }, size) : buildBolt(attr, size);
    g.position.copy(origin);
    this.scene.add(g);
    const halo = glowSprite(attr.glow || attr.color, size * 5, 0.55);
    g.add(halo);
    this.projectiles.push({
      group: g, dir: dir.clone().normalize(), speed, damage, attrId, life: 2.4, radius: 0.9, trail: 0,
      kind: boltTrailKind(attr), color: attr.color, glow: attr.glow || attr.color, spin: (Math.random() - 0.5) * 8,
      source,
    });
  }

  castNova(center, attrId, damage, radius = 5.5, tint = null, source = 'skill') {
    const attr = attrOf(attrId);
    const color = tint || attr.color;
    const glow = attr.glow || color;
    const kind = fxKind(attr);
    // 바닥 고리
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.55, radius, 40),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(center.x, 0.06, center.z);
    this.scene.add(ring);
    this.rings.push({ mesh: ring, t: 0, life: 0.55, radius });
    // 두 번째 고리 (색이 다른 얇은 고리)
    const ring2 = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.2, radius * 0.32, 32),
      new THREE.MeshBasicMaterial({ color: glow, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })
    );
    ring2.rotation.x = -Math.PI / 2;
    ring2.position.set(center.x, 0.08, center.z);
    this.scene.add(ring2);
    this.rings.push({ mesh: ring2, t: 0, life: 0.75, radius });
    // 기둥
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius * 0.9, 3.4, 28, 1, true),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.26, side: THREE.DoubleSide, depthWrite: false })
    );
    pillar.position.set(center.x, 1.7, center.z);
    this.scene.add(pillar);
    this.rings.push({ mesh: pillar, t: 0, life: 0.55, radius, pillar: true });

    // 속성별 추가 연출
    if (kind === 'petal') {
      for (let i = 0; i < 22; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = radius * (0.2 + Math.random() * 0.8);
        const petal = new THREE.Mesh(box(0.34, 0.04, 0.2), glowMat(i % 2 ? color : glow, 0.9));
        petal.position.set(center.x + Math.cos(a) * r, 0.3 + Math.random() * 1.6, center.z + Math.sin(a) * r);
        petal.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        this.scene.add(petal);
        this.particles.push({
          mesh: petal, life: 0.9 + Math.random() * 0.4, t: 0,
          v: new THREE.Vector3(Math.cos(a) * 2.4, 2.2 + Math.random() * 2.4, Math.sin(a) * 2.4), grav: 3.2, spin: 6,
        });
      }
    } else if (kind === 'bone') {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const r = radius * (0.25 + Math.random() * 0.6);
        const spike = new THREE.Mesh(box(0.2, 1.4, 0.2), mat('#efe8d8'));
        spike.position.set(center.x + Math.cos(a) * r, 0.1, center.z + Math.sin(a) * r);
        spike.rotation.set((Math.random() - 0.5) * 0.4, Math.random() * 3, (Math.random() - 0.5) * 0.4);
        this.scene.add(spike);
        this.rings.push({ mesh: spike, t: 0, life: 0.8, rise: true });
      }
    } else if (kind === 'ring' || kind === 'void') {
      for (let i = 0; i < 3; i++) {
        const halo = new THREE.Mesh(new THREE.RingGeometry(radius * (0.6 + i * 0.15), radius * (0.66 + i * 0.15), 36),
          new THREE.MeshBasicMaterial({ color: i === 1 ? glow : color, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
        halo.rotation.x = -Math.PI / 2;
        halo.position.set(center.x, 0.1 + i * 0.4, center.z);
        this.scene.add(halo);
        this.rings.push({ mesh: halo, t: 0, life: 0.7 + i * 0.12, radius });
      }
    } else if (kind === 'cross') {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const ray = new THREE.Mesh(box(0.16, 0.16, radius * 1.4), glowMat(color, 0.55));
        ray.position.set(center.x + Math.cos(a) * radius * 0.7, 0.5, center.z + Math.sin(a) * radius * 0.7);
        ray.rotation.y = -a;
        this.scene.add(ray);
        this.particles.push({ mesh: ray, life: 0.6, t: 0, v: new THREE.Vector3(Math.cos(a) * 5, 0.6, Math.sin(a) * 5), grav: 0, spin: 0, fade: true });
      }
    }
    this.burst(new THREE.Vector3(center.x, 0.8, center.z), color, 18, 5.4);
    this.burst(new THREE.Vector3(center.x, 1.2, center.z), glow, 8, 3.2);
    this.addShake(0.35);
    for (const s of this.slimes) {
      if (!s.alive) continue;
      const d = Math.hypot(s.group.position.x - center.x, s.group.position.z - center.z);
      if (d <= radius) this.hitSlime(s, damage, attrId, source);
    }
  }

  hitSlime(slime, damage, attrId, source = 'attack') {
    if (!slime.alive) return;
    const mult = attrId ? elementMultiplier(attrId, slime.element) : 1;
    const total = damage * mult;
    slime.hp -= total;
    slime.killedBy = source;
    slime.flash = 0.15;
    // 적중 피드백 — 흰 섬광 + 쫀득하게 찌그러졌다 돌아오는 몸
    slime.jig = Math.min(1.5, (slime.jig || 0) + 0.85);
    slime.jigU = 0;
    this.updateHpBar(slime);
    const hitPos = slime.group.position.clone().setY(0.7 * slime.scale);
    this.burst(hitPos, (attrOf(attrId).glow || '#ffffff'), 6, 2.6);
    this.impactRing(hitPos, mult > 1 ? '#fff3c4' : '#ffffff');
    this.addShake(mult > 1 ? 0.16 : 0.07);
    if (this.onDamage) this.onDamage(slime, Math.round(total), mult);
    if (slime.hp <= 0) {
      slime.alive = false;
      slime.group.visible = false;
      slime.respawn = slime.variant === 'king' ? 22 : slime.variant === 'elite' ? 11 : 5 + Math.random() * 3;
      const pos = slime.group.position.clone().setY(0.6 * slime.scale);
      this.burst(pos, slime.type === 'water' ? '#8fe8d8' : '#ffb27a', slime.variant === 'king' ? 34 : 18, 6.5);
      this.burst(pos, '#ffe08a', 8, 3.4);
      this.addShake(slime.variant === 'king' ? 0.55 : 0.2);
      if (this.onSlimeDie) this.onSlimeDie(slime);
    }
  }

  // 적중 지점에 짧게 번지는 고리 — 타격이 '닿았다'는 느낌을 준다 (지오메트리는 하나를 돌려 쓴다)
  impactRing(pos, color) {
    if (!this._hitRingGeo) this._hitRingGeo = new THREE.RingGeometry(0.26, 0.44, 16);
    const m = new THREE.Mesh(this._hitRingGeo, new THREE.MeshBasicMaterial({
      color: color || '#ffffff', transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false,
    }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(pos.x, Math.max(0.07, pos.y - 0.5), pos.z);
    this.scene.add(m);
    this.rings.push({ mesh: m, t: 0, life: 0.28, radius: 1, shared: true });
  }

  // 발밑 먼지 — 공용 상자 16개를 돌려 쓴다 (매번 지오메트리를 만들지 않는다)
  initDust() {
    this.dustGeo = new THREE.BoxGeometry(1, 1, 1);
    this.dustPool = [];
    for (let i = 0; i < 16; i++) {
      const m = new THREE.Mesh(this.dustGeo, new THREE.MeshBasicMaterial({
        color: '#d9cdb0', transparent: true, opacity: 0, depthWrite: false,
      }));
      m.visible = false;
      this.scene.add(m);
      this.dustPool.push({ mesh: m, t: 0, life: 0.5, v: new THREE.Vector3(), size: 0.12 });
    }
    this.dustIdx = 0;
  }

  dust(x, z, color, size, up) {
    if (!this.dustPool) this.initDust();
    const d = this.dustPool[this.dustIdx++ % this.dustPool.length];
    d.mesh.position.set(x + (Math.random() - 0.5) * 0.35, 0.05, z + (Math.random() - 0.5) * 0.35);
    d.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    d.size = size || 0.11;
    d.mesh.scale.setScalar(d.size);
    d.mesh.material.color.set(color || '#d9cdb0');
    d.mesh.material.opacity = 0.45;
    d.mesh.visible = true;
    d.v.set((Math.random() - 0.5) * 0.8, (up == null ? 0.45 : up) + Math.random() * 0.35, (Math.random() - 0.5) * 0.8);
    d.t = 0;
    d.life = 0.42 + Math.random() * 0.25;
  }

  updateDust(dt) {
    if (!this.dustPool) return;
    for (const d of this.dustPool) {
      if (!d.mesh.visible) continue;
      d.t += dt;
      const k = d.t / d.life;
      if (k >= 1) { d.mesh.visible = false; continue; }
      d.v.y -= 0.8 * dt;
      d.mesh.position.addScaledVector(d.v, dt);
      d.mesh.rotation.x += dt * 2.2;
      d.mesh.scale.setScalar(d.size * (1 + k * 1.7));
      d.mesh.material.opacity = 0.45 * (1 - k);
    }
  }

  burst(pos, color, count = 10, spread = 4) {
    for (let i = 0; i < count; i++) {
      const size = 0.1 + Math.random() * 0.14;
      const m = new THREE.Mesh(box(size, size, size), glowMat(color));
      m.position.copy(pos);
      this.scene.add(m);
      this.particles.push({
        mesh: m, life: 0.5 + Math.random() * 0.3, t: 0,
        v: new THREE.Vector3((Math.random() - 0.5) * spread, Math.random() * spread * 0.8 + 1.5, (Math.random() - 0.5) * spread),
        grav: 9, spin: 8,
      });
    }
  }

  trailParticle(pos, color, kind) {
    let mesh;
    if (kind === 'petal') mesh = new THREE.Mesh(box(0.18, 0.03, 0.12), glowMat(color, 0.8));
    else if (kind === 'flame') mesh = new THREE.Mesh(box(0.14, 0.22, 0.14), glowMat(color, 0.85));
    else if (kind === 'bone') mesh = new THREE.Mesh(box(0.08, 0.24, 0.08), glowMat(color, 0.85));
    else mesh = new THREE.Mesh(box(0.1, 0.1, 0.1), glowMat(color, 0.7));
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.particles.push({
      mesh, life: kind === 'flame' ? 0.3 : 0.42, t: 0,
      v: new THREE.Vector3((Math.random() - 0.5) * 0.7, kind === 'flame' ? 1.2 : 0.35, (Math.random() - 0.5) * 0.7),
      grav: kind === 'flame' ? -2 : 1.4, spin: 5,
    });
  }

  update(dt) {
    this.clock += dt;
    const t = this.clock;

    if (this.anim.cast > 0) this.anim.cast = Math.max(0, this.anim.cast - dt * 3.6);
    if (this.anim.attack > 0) this.anim.attack = Math.max(0, this.anim.attack - dt * 7);

    const pose = this.animatePlayer(dt, t);

    // 구름
    for (const c of this.clouds) {
      c.g.position.x += c.speed * dt;
      if (c.g.position.x > 130) c.g.position.x = -130;
    }
    // 현수막
    for (const b of this.banners) {
      b.cloth.rotation.y = Math.sin(t * 2.1 + b.phase) * 0.18;
      b.cloth.rotation.x = Math.sin(t * 1.6 + b.phase) * 0.08;
    }
    // 촌장 (숨쉬기 + 마도서)
    if (this.chiefParts) {
      const cp = this.chiefParts;
      const b = Math.sin(t * 1.7) * 0.02;
      cp.figure.position.y = b;
      cp.head.rotation.y = Math.sin(t * 0.5) * 0.25;
      cp.book.rig.position.y = 1.12 + Math.sin(t * 1.4) * 0.04;
      cp.book.rig.rotation.y = Math.sin(t * 0.8) * 0.4;
      cp.book.ring.rotation.z += dt * 0.8;
    }

    // 슬라임
    for (const s of this.slimes) {
      if (s.hpBarTimer > 0) {
        s.hpBarTimer -= dt;
        if (s.hpBarTimer <= 0 && s.hpBar) s.hpBar.material.opacity = 0;
      }
      if (!s.alive) {
        s.respawn -= dt;
        if (s.respawn <= 0) {
          if (s.variant === 'king') this.spawnSlime(s, 0, -36.5);
          else if (s.variant === 'elite') {
            const a = Math.random() * Math.PI * 2;
            const r = 6 + Math.random() * 8;
            this.spawnSlime(s, Math.cos(a) * r, -38 + Math.sin(a) * r);
          } else {
            const a = Math.random() * Math.PI * 2;
            const r = Math.random() * 13;
            this.spawnSlime(s, Math.cos(a) * r, -34 + Math.sin(a) * r);
          }
        }
        continue;
      }
      s.phase += dt;
      const toPlayer = new THREE.Vector3().subVectors(this.playerPos, s.group.position);
      const dist = toPlayer.length();
      if (dist < 17 && this.alive) {
        toPlayer.y = 0;
        toPlayer.normalize();
        const speed = (s.type === 'water' ? 2.1 : 2.7) * (s.variant === 'king' ? 0.7 : s.variant === 'elite' ? 0.9 : 1);
        if (dist > (s.variant === 'king' ? 2.2 : 1.4)) {
          s.group.position.addScaledVector(toPlayer, speed * dt);
          s.group.rotation.y = Math.atan2(toPlayer.x, toPlayer.z);
        } else if (s.phase > 1.1) {
          s.phase = 0;
          s.lunge = 0.28;
          if (this.onPlayerHit) this.onPlayerHit((s.type === 'water' ? 6 : 8) * (s.variant === 'king' ? 2.2 : s.variant === 'elite' ? 1.5 : 1), s);
        }
      }
      // 통통 튀기 + 찌그러짐
      const hop = Math.abs(Math.sin(t * (s.variant === 'king' ? 2.6 : 4) + s.hop));
      s.group.position.y = hop * 0.32 * s.scale;
      // 맞은 직후 — 납작해졌다가 통통 튀어 돌아온다 (감쇠하는 흔들림)
      if (s.jig > 0) {
        s.jig = Math.max(0, s.jig - dt * 3.0);
        s.jigU += dt;
      }
      const wob = s.jig > 0.01 ? Math.sin(s.jigU * 30) * s.jig : 0;
      s.jigW = wob;   // 테스트·진단용
      const sx = 1 + (1 - hop) * 0.09 + wob * 0.26;
      const sy = 1 - (1 - hop) * 0.14 - wob * 0.34;
      s.base.scale.set(sx, sy, sx);
      s.top.scale.set(1 + (1 - hop) * 0.05 + wob * 0.2, sy * 1.04, 1 + (1 - hop) * 0.05 + wob * 0.2);
      // 눈이 플레이어 쪽을 본다
      if (dist < 17) {
        const look = Math.hypot(toPlayer.x, toPlayer.z) || 1;
        s.e1.position.x = (-0.17 + toPlayer.x / look * 0.03) * s.scale;
        s.e2.position.x = (0.17 + toPlayer.x / look * 0.03) * s.scale;
      }
      if (s.flash > 0) {
        s.flash -= dt;
        const on = s.flash > 0;
        const main = s.variant === 'king' ? '#8f5fd8' : s.variant === 'elite' ? (s.type === 'water' ? '#4fe0c0' : '#ff9a4a') : (s.type === 'water' ? '#5fc8b8' : '#f07a45');
        s.top.material = on ? glowMat('#ffffff') : mat(main);
        s.base.material = on ? glowMat('#ffffff') : mat(shade(main, -0.22));
      }
    }

    // 투사체
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.group.position.addScaledVector(p.dir, p.speed * dt);
      p.group.rotation.x += dt * 6;
      p.group.rotation.y += dt * p.spin;
      p.group.rotation.z += dt * 3;
      p.trail -= dt;
      if (p.trail <= 0) {
        p.trail = 0.035;
        this.trailParticle(p.group.position, p.glow, p.kind);
      }
      let dead = p.life <= 0;
      if (!dead) {
        for (const s of this.slimes) {
          if (!s.alive) continue;
          const d = p.group.position.distanceTo(new THREE.Vector3(s.group.position.x, p.group.position.y, s.group.position.z));
          if (d < 1.15 * s.scale) {
            this.hitSlime(s, p.damage, p.attrId, p.source);
            this.burst(p.group.position.clone(), p.color, 8, 3.5);
            dead = true;
            break;
          }
        }
      }
      if (dead) {
        this.scene.remove(p.group);
        this.projectiles.splice(i, 1);
      }
    }

    // 링/기둥/뼈
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      const k = Math.min(1, r.t / r.life);
      if (r.rise) {
        r.mesh.position.y = -0.9 + k * 2.0;
        r.mesh.material.opacity = 0.95 * (1 - k * 0.6);
      } else if (r.pillar) {
        r.mesh.scale.set(1 + k * 0.5, 1 + k * 0.8, 1 + k * 0.5);
        r.mesh.material.opacity = 0.3 * (1 - k);
      } else {
        r.mesh.scale.setScalar(0.62 + k * 0.62);
        r.mesh.material.opacity = 0.75 * (1 - k);
        r.mesh.rotation.z += dt * 0.8;
      }
      if (k >= 1) {
        this.scene.remove(r.mesh);
        if (r.mesh.geometry && !r.shared) r.mesh.geometry.dispose();
        if (r.mesh.material) r.mesh.material.dispose();
        this.rings.splice(i, 1);
      }
    }

    // 파편
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.t += dt;
      p.v.y -= (p.grav == null ? 9 : p.grav) * dt;
      p.mesh.position.addScaledVector(p.v, dt);
      if (p.spin) {
        p.mesh.rotation.x += dt * p.spin;
        p.mesh.rotation.y += dt * p.spin * 0.7;
      }
      const k = p.t / p.life;
      p.mesh.scale.setScalar(Math.max(0.01, 1 - k));
      if (p.t >= p.life) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
      }
    }

    // 발밑 먼지
    this.updateDust(dt);

    // 같은 방의 다른 플레이어
    for (const [, rp] of this.remote) {
      const before = rp.group.position.clone();
      rp.group.position.lerp(rp.target, Math.min(1, dt * 9));
      rp.group.rotation.y = rp.targetYaw;
      const moved = rp.group.position.distanceTo(before) / Math.max(0.0001, dt);
      rp.phase = (rp.phase || 0) + moved * dt * 4.6;
      const pp = rp.parts;
      const sp = clamp(moved / 5.4, 0, 1.2);
      const sw = Math.sin(rp.phase) * 0.8 * sp;
      pp.legL.hip.rotation.x = sw;
      pp.legR.hip.rotation.x = -sw;
      pp.legL.knee.rotation.x = Math.max(0, -Math.sin(rp.phase)) * sp;
      pp.legR.knee.rotation.x = Math.max(0, Math.sin(rp.phase)) * sp;
      pp.armL.shoulder.rotation.x = -sw * 0.85;
      pp.armR.shoulder.rotation.x = sw * 0.85;
      pp.figure.position.y = Math.abs(Math.cos(rp.phase)) * 0.045 * sp;
      pp.cape.a.rotation.x = -0.12 - sp * 0.5 + Math.sin(t * 5 + rp.phase) * 0.05;
      pp.book.rig.position.y = 1.12 + Math.sin(t * 1.7 + rp.phase) * 0.05;
      pp.book.ring.rotation.z += dt;
      if (rp.label) rp.label.position.set(rp.group.position.x, 2.3, rp.group.position.z);
    }

    // 마법진 — 시전·대시·이동 중에만 은은하게
    const ring = this.castRing;
    const active = Math.max(pose.castT, this.anim.dash, this.anim.speed * 0.4);
    if (this.castGlow > 0) this.castGlow = Math.max(0, this.castGlow - dt * 1.1);
    // 시전 직후에는 잔광이 천천히 사라진다 (예전에는 0.4초면 사라졌다)
    ring.r1.material.opacity = Math.max(0, ring.r1.material.opacity - dt * (this.castGlow > 0 ? 1.1 : 2.4));
    ring.r2.material.opacity = Math.max(0, ring.r2.material.opacity - dt * (this.castGlow > 0 ? 0.9 : 2.0));
    ring.halo.material.opacity = Math.max(0.06, 0.08 + active * 0.25 + (this.castGlow || 0) * 0.13);
    const breath = 1 + Math.sin(t * 2.2) * 0.03;
    const scale = Math.min(1.4, ring.scale.v + dt * 2);
    ring.scale.v = scale;
    ring.group.position.set(this.playerPos.x, 0.04 + this.playerHeight, this.playerPos.z);
    ring.group.scale.setScalar(0.9 * breath + (scale - 1) * 0.12);
    ring.group.rotation.y += dt * (0.5 + active * 2.6);
    ring.r2.rotation.z -= dt * (1.2 + active * 3);
    for (let i = 0; i < ring.runes.length; i++) {
      ring.runes[i].material.opacity = 0.18 + active * 0.6;
      ring.runes[i].position.y = 0.01 + Math.sin(t * 2 + i)   * 0.01;
    }
    // 손끝 빛
    if (this.handGlow) {
      const p = this.playerParts;
      this.handGlow.position.set(
        this.playerPos.x + Math.sin(this.playerYaw) * 0.42,
        1.05 + this.playerHeight,
        this.playerPos.z + Math.cos(this.playerYaw) * 0.42
      );
      this.handGlow.material.opacity = 0.25 + pose.castT * 0.7 + pose.atkT * 0.5;
    }
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 2.6);
  }

  setRemotePlayers(players) {
    if (!players) return;
    const seen = new Set();
    for (const p of players) {
      const id = p.id;
      seen.add(id);
      let rp = this.remote.get(id);
      const target = new THREE.Vector3(p.pos ? p.pos.x : 0, 0, p.pos ? p.pos.z : 0);
      if (!rp) {
        const attr = attrOf(p.attr);
        const built = buildAvatar({ ...(p.avatar || { body: 1, skin: 0, hairStyle: 1, hairColor: 0, eyes: 0, mouth: 1, cloth: '#2f5f8f' }), bookColor: attr.dark });
        built.root.position.copy(target);
        this.scene.add(built.root);
        const label = this.makeLabel(p.name + ' Lv.' + p.level, '#e8f4ff');
        label.position.set(target.x, 2.3, target.z);
        this.scene.add(label);
        rp = { group: built.root, target, targetYaw: p.yaw || 0, label, parts: built.parts, phase: 0 };
        this.remote.set(id, rp);
      } else {
        rp.target.copy(target);
        rp.targetYaw = p.yaw || rp.targetYaw;
      }
    }
    for (const [id, rp] of this.remote) {
      if (!seen.has(id)) {
        this.scene.remove(rp.group);
        if (rp.label) this.scene.remove(rp.label);
        this.remote.delete(id);
      }
    }
  }

  // shiftLock이 켜지면 카메라와 조준점을 오른쪽 어깨만큼 나란히 비켜서,
  // 캐릭터가 화면 한가운데 조준선을 가리지 않게 한다(로블록스 시프트락).
  updateCamera(camera, yaw, pitch, dist, shiftLock = false, dt = 0.016) {
    camera.aspect = this.renderer.domElement.clientWidth / Math.max(1, this.renderer.domElement.clientHeight);
    camera.fov = camera.aspect < 1 ? 64 : 55;
    camera.updateProjectionMatrix();
    // 카메라가 보는 높이는 점프를 부드럽게 따라간다
    const wantY = 1.5 + this.playerHeight * 0.45;
    this.camTargetY += (wantY - this.camTargetY) * Math.min(1, dt * 12);
    const target = new THREE.Vector3(this.playerPos.x, this.camTargetY, this.playerPos.z);
    if (shiftLock) {
      const off = Math.min(1.15, dist * 0.15);
      target.x += -Math.cos(yaw) * off;
      target.z += Math.sin(yaw) * off;
    }
    // 이동 방향으로 아주 살짝 시선을 앞당긴다 (달리면 앞이 더 보인다)
    const look = Math.sin(yaw) * 0 + 0;
    const offset = new THREE.Vector3(
      Math.sin(yaw) * Math.cos(pitch) * -dist,
      Math.sin(pitch) * dist + 0.55,
      Math.cos(yaw) * Math.cos(pitch) * -dist + look
    );
    const pos = target.clone().add(offset);
    pos.y = Math.max(0.6, pos.y);
    // 화면 흔들림
    if (this.shakeAmt > 0.001) {
      this.shakeT += dt * 38;
      const s = this.shakeAmt * 0.28;
      pos.x += Math.sin(this.shakeT * 1.7) * s;
      pos.y += Math.cos(this.shakeT * 2.1) * s * 0.8;
      pos.z += Math.sin(this.shakeT * 1.3 + 1) * s;
    }
    camera.position.lerp(pos, Math.min(1, dt * 14));
    camera.lookAt(target);
  }

  render(renderer) {
    renderer.render(this.scene, this.camera);
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------- 대도서관 도입 연출 ----------
export class Intro {
  constructor(renderer) {
    this.renderer = renderer;
    this.t = 0;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#05070c');
    this.scene.fog = new THREE.FogExp2('#060a10', 0.021);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 300);
    this.camera.position.set(0, 1.7, 6.4);
    this.camera.lookAt(0, 1.6, -2);
    this.build();
  }

  build() {
    const scene = this.scene;
    scene.add(new THREE.HemisphereLight(0x8fb6d8, 0x1a1a22, 0.9));
    const key = new THREE.DirectionalLight(0xcfe4ff, 1.5);
    key.position.set(4, 12, 8);
    scene.add(key);
    const warm = new THREE.PointLight(0xffb066, 60, 26);
    warm.position.set(0, 3.2, 6);
    scene.add(warm);

    // 바닥
    const floor = new THREE.Mesh(new THREE.CylinderGeometry(16, 16, 0.5, 40), mat('#20242e'));
    floor.position.y = -0.25;
    scene.add(floor);

    // 바닥 마법진
    const ring1 = new THREE.Mesh(new THREE.RingGeometry(3.2, 3.5, 48), glowMat('#6fd3d8', 0.55));
    ring1.rotation.x = -Math.PI / 2;
    ring1.position.y = 0.02;
    scene.add(ring1);
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(4.4, 4.55, 48), glowMat('#6fd3d8', 0.3));
    ring2.rotation.x = -Math.PI / 2;
    ring2.position.y = 0.02;
    scene.add(ring2);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const rune = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), glowMat('#8fe6e6', 0.5));
      rune.rotation.x = -Math.PI / 2;
      rune.position.set(Math.cos(a) * 3.9, 0.03, Math.sin(a) * 3.9);
      scene.add(rune);
    }

    // 서가 (원형으로 겹겹이)
    this.shelfGroups = [];
    for (let ringIdx = 0; ringIdx < 3; ringIdx++) {
      const radius = 9 + ringIdx * 4.2;
      const count = 10 + ringIdx * 3;
      const g = new THREE.Group();
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + ringIdx * 0.3;
        const unit = new THREE.Group();
        unit.position.set(Math.cos(a) * radius, 0, Math.sin(a) * radius);
        unit.rotation.y = -a + Math.PI / 2;
        const tall = 9 + ringIdx * 4;
        cube(3.4, tall, 1.6, '#2a211c', 0, tall / 2, 0, unit);
        for (let row = 0; row < 6; row++) {
          for (let k = 0; k < 5; k++) {
            const c = ['#7a3f3f', '#3f5a7a', '#5a7a3f', '#7a6a3f', '#4a3f6a'][(row + k + i) % 5];
            cube(0.5, 1.0, 0.12, c, -1.2 + k * 0.6, 1.1 + row * 1.35, 0.86, unit);
          }
        }
        g.add(unit);
      }
      compactDeep(g);
      scene.add(g);
      this.shelfGroups.push({ group: g, rot: 0, speed: 0.012 + ringIdx * 0.006 });
    }

    // 떠다니는 열람대
    this.desks = [];
    for (let i = 0; i < 7; i++) {
      const d = new THREE.Group();
      cube(1.6, 0.16, 1.1, '#6b4a2f', 0, 0, 0, d);
      cube(0.5, 0.06, 0.36, '#efe3c4', 0, 0.12, 0, d);
      const glow = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.9, 18), glowMat('#7fe0e8', 0.35));
      glow.rotation.x = -Math.PI / 2;
      glow.position.y = -0.1;
      d.add(glow);
      d.position.set(Math.cos(i * 0.9) * 7, 4 + Math.random() * 5, Math.sin(i * 0.9) * 7);
      compact(d);
      scene.add(d);
      this.desks.push({ mesh: d, phase: Math.random() * 6.28, radius: 6 + Math.random() * 4, speed: 0.1 + Math.random() * 0.15, height: d.position.y });
    }

    // 떠다니는 책장 조각과 촛불
    this.candles = [];
    for (let i = 0; i < 14; i++) {
      const g = new THREE.Group();
      cube(0.12, 0.5, 0.12, '#efe3c4', 0, 0.25, 0, g);
      const flame = glowCube(0.14, 0.22, 0.14, '#ffd28a', 0, 0.62, 0, g, 0.9);
      const halo = glowSprite('#ffb066', 1.6, 0.6);
      halo.position.y = 0.65;
      g.add(halo);
      const a = Math.random() * Math.PI * 2;
      const r = 7 + Math.random() * 8;
      g.position.set(Math.cos(a) * r, 1.6 + Math.random() * 6, Math.sin(a) * r);
      scene.add(g);
      this.candles.push({ g, flame, phase: Math.random() * 6 });
    }

    // 먼지/마나 입자
    const dustGeo = new THREE.BufferGeometry();
    const count = 600;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 36;
      pos[i * 3 + 1] = Math.random() * 22;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 36;
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
      color: 0xbfe6ff, size: 0.09, transparent: true, opacity: 0.75, depthWrite: false,
    }));
    scene.add(this.dust);

    // 원로 사서
    const elder = new THREE.Group();
    elder.position.set(0, 0, -0.4);
    const robe = '#2b2a3a';
    cube(1.0, 1.7, 0.6, robe, 0, 0.85, 0, elder);
    cube(1.1, 0.5, 0.66, '#232231', 0, 0.3, 0, elder);
    cube(0.36, 0.34, 0.38, '#e8c9a8', 0, 1.9, 0, elder);
    cube(0.34, 0.12, 0.4, '#e8e8ee', 0, 1.82, 0.06, elder); // 수염
    cube(0.28, 0.24, 0.3, '#e8e8ee', 0, 1.6, 0.12, elder);
    cube(0.05, 0.05, 0.03, '#2a2a33', -0.09, 1.95, 0.2, elder);
    cube(0.05, 0.05, 0.03, '#2a2a33', 0.09, 1.95, 0.2, elder);
    cube(0.22, 0.9, 0.22, robe, -0.6, 1.2, 0, elder);
    cube(0.22, 0.9, 0.22, robe, 0.6, 1.2, 0, elder);
    cube(0.12, 2.8, 0.12, '#6b4a2f', 0.78, 1.4, 0.1, elder);
    const orb = cube(0.26, 0.26, 0.26, '#9fe8ff', 0.78, 2.9, 0.1, elder);
    orb.material = glowMat('#9fe8ff');
    elder.add(glowSprite('#9fe8ff', 2.4, 0.55).translateY(2.9));
    this.elder = elder;
    scene.add(elder);

    // 마도서
    const book = new THREE.Group();
    cube(1.5, 1.9, 0.34, '#2f5140', 0, 0, 0, book);
    cube(1.62, 2.0, 0.12, '#c9a227', 0, 0, 0.18, book);
    cube(1.4, 1.8, 0.02, '#1f3a2c', 0, 0, 0.26, book);
    cube(0.14, 2.0, 0.36, '#c9a227', -0.7, 0, 0, book);
    // 네 잎 클로버 문양
    const clover = new THREE.Group();
    clover.position.set(0, 0.1, 0.28);
    const leafMat = glowMat('#7fe0a0', 0.95);
    for (const [dx, dy] of [[0, 0.16], [0.16, 0], [0, -0.16], [-0.16, 0]]) {
      const leaf = new THREE.Mesh(new THREE.CircleGeometry(0.15, 12), leafMat);
      leaf.position.set(dx, dy, 0);
      clover.add(leaf);
    }
    book.add(clover);
    const halo = glowSprite('#8fe0ff', 6, 0.6);
    book.add(halo);
    this.book = book;
    book.position.set(0, 2.0, -16);
    book.visible = true;
    scene.add(book);
    this.bookGlow = new THREE.PointLight(0x8fe0ff, 0, 12);
    this.bookGlow.position.copy(book.position);
    scene.add(this.bookGlow);
  }

  render(renderer) {
    renderer.render(this.scene, this.camera);
  }

  update(dt) {
    this.t += dt;
    const t = this.t;
    // 서가 회전
    for (const s of this.shelfGroups) {
      s.group.rotation.y += s.speed * dt;
    }
    // 열람대
    for (const d of this.desks) {
      d.phase += dt * d.speed;
      d.mesh.position.x = Math.cos(d.phase) * d.radius;
      d.mesh.position.z = Math.sin(d.phase) * d.radius;
      d.mesh.position.y = d.height + Math.sin(d.phase * 2) * 0.3;
      d.mesh.rotation.y = d.phase;
    }
    // 촛불
    for (const c of this.candles) {
      c.phase += dt * (3 + Math.random() * 0.2);
      const f = 0.8 + Math.sin(c.phase) * 0.2;
      c.flame.scale.set(1, f, 1);
      c.flame.material.opacity = 0.7 + Math.sin(c.phase * 1.7) * 0.2;
      c.g.position.y += Math.sin(c.phase * 0.5) * dt * 0.05;
    }
    // 먼지
    const arr = this.dust.geometry.attributes.position.array;
    for (let i = 0; i < arr.length; i += 3) {
      arr[i + 1] += dt * 0.18;
      if (arr[i + 1] > 24) arr[i + 1] = 0;
      arr[i] += Math.sin((t + i) * 0.3) * dt * 0.05;
    }
    this.dust.geometry.attributes.position.needsUpdate = true;

    // 카메라 타임라인 (도입 10초)
    const cam = this.camera;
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
    cam.aspect = this.renderer.domElement.clientWidth / Math.max(1, this.renderer.domElement.clientHeight);
    cam.updateProjectionMatrix();

    // 원로 등장 애니메이션
    if (t > 2.5) {
      this.elder.position.y = Math.max(0, this.elder.position.y - dt * 0.6);
    }
    // 마도서 비행: 4.2초에 호명 → 6.1초 도착
    if (t > 4.2) {
      const k = clamp01((t - 4.2) / 1.9);
      const ease = easeOutCubic(k);
      const z = -16 + ease * 18.2;
      this.book.position.set(0, 2.0 + Math.sin(k * Math.PI) * 2.0, z);
      this.book.rotation.y = (1 - ease) * Math.PI * 2.2;
      this.book.rotation.z = Math.sin(t * 2) * 0.08;
      this.bookGlow.intensity = 18 * ease;
      this.bookGlow.position.copy(this.book.position);
      if (k >= 1) {
        this.book.rotation.y = Math.sin(t * 1.2) * 0.35;
        this.book.position.y = 2.0 + Math.sin(t * 2) * 0.08;
        this.bookGlow.intensity = 22;
      }
    }
    this.elder.rotation.y = Math.sin(t * 0.6) * 0.05;
  }
}

// ---------- 아바타 미리보기 ----------
export class Preview {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#243326');
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
    this.scene.add(new THREE.HemisphereLight(0xdff1ff, 0x40503a, 1.6));
    const key = new THREE.DirectionalLight(0xfff2d8, 2.0);
    key.position.set(3, 6, 5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x8fd8ff, 0.9);
    rim.position.set(-4, 3, -5);
    this.scene.add(rim);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.5));

    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.6, 0.3, 24), mat('#3e5a3c'));
    disc.position.y = -0.15;
    this.scene.add(disc);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.7, 1.85, 48), glowMat('#c9a227', 0.6));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    this.scene.add(ring);
    this.ring = ring;

    // 발밑 두 번째 룬 고리
    this.runeRing = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.12, 48), glowMat('#8fe0a0', 0.5));
    this.runeRing.rotation.x = -Math.PI / 2;
    this.runeRing.position.y = 0.02;
    this.scene.add(this.runeRing);
    this.sparks = [];
    for (let i = 0; i < 14; i++) {
      const sp = glowSprite(i % 3 === 0 ? '#ffe9a8' : '#8fe0a0', 0.12 + Math.random() * 0.1, 0.7);
      const a = Math.random() * Math.PI * 2;
      const r = 0.6 + Math.random() * 1.4;
      sp.position.set(Math.cos(a) * r, 0.1 + Math.random() * 2.2, Math.sin(a) * r);
      this.scene.add(sp);
      this.sparks.push({ sp, a, r, y: sp.position.y, speed: 0.15 + Math.random() * 0.35 });
    }

    this.holder = new THREE.Group();
    this.scene.add(this.holder);
    this.avatar = null;
    this.t = 0;
    this.camera.position.set(0, 1.5, 8.7);
    this.camera.lookAt(0, -0.1, 0);
  }

  setAvatar(cfg) {
    if (this.avatar) {
      this.holder.remove(this.avatar.root);
    }
    const built = buildAvatar(cfg);
    this.avatar = built;
    this.holder.add(built.root);
  }

  update(dt) {
    this.t += dt;
    const t = this.t;
    this.holder.rotation.y = Math.sin(t * 0.5) * 0.9;
    this.ring.rotation.z += dt * 0.4;
    this.runeRing.rotation.z -= dt * 0.8;
    this.runeRing.material.opacity = 0.35 + Math.sin(t * 1.8) * 0.12;
    for (const s2 of this.sparks) {
      s2.a += dt * s2.speed;
      s2.sp.position.set(Math.cos(s2.a) * s2.r, s2.y + Math.sin(t * 0.9 + s2.a) * 0.12, Math.sin(s2.a) * s2.r);
    }
    if (this.avatar) {
      const parts = this.avatar.parts;
      const s = Math.sin(t * 2.4) * 0.1;
      const breathe = Math.sin(t * 1.8) * 0.02;
      parts.figure.position.y = breathe;
      parts.figure.scale.set(1 + breathe * 0.2, 1 - breathe * 0.3, 1 + breathe * 0.2);
      parts.armL.shoulder.rotation.x = s * 0.7;
      parts.armR.shoulder.rotation.x = -s * 0.7;
      parts.armL.shoulder.rotation.z = 0.08 + Math.sin(t * 1.4) * 0.03;
      parts.armR.shoulder.rotation.z = -0.08 - Math.sin(t * 1.4) * 0.03;
      parts.legL.hip.rotation.x = Math.sin(t * 1.4) * 0.04;
      parts.legR.hip.rotation.x = -Math.sin(t * 1.4) * 0.04;
      parts.head.rotation.y = Math.sin(t * 0.7) * 0.25;
      parts.head.rotation.x = Math.sin(t * 1.1) * 0.04;
      parts.cape.a.rotation.x = -0.12 + Math.sin(t * 2.2) * 0.05;
      parts.cape.b.rotation.x = Math.sin(t * 2.2 + 0.6) * 0.08;
      const book = parts.book;
      book.rig.position.y = 1.12 + Math.sin(t * 1.7) * 0.06;
      book.rig.rotation.y = Math.sin(t * 0.9) * 0.5;
      book.rig.rotation.z = Math.sin(t * 1.3) * 0.1;
      book.ring.rotation.z += dt * 1.4;
      book.glow.material.opacity = 0.4 + Math.sin(t * 2.4) * 0.15;
    }
    this.camera.aspect = this.renderer.domElement.clientWidth / Math.max(1, this.renderer.domElement.clientHeight);
    this.camera.updateProjectionMatrix();
  }

  render(renderer) {
    renderer.render(this.scene, this.camera);
  }
}
