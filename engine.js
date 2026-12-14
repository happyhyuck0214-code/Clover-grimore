// 클로버 그리모어 — Three.js 3D 연출/월드
// 기획서 18.2: WebGL, 스타일라이즈드 + 토온 셰이딩, 네모난 블록 형태, 코드로 만든 지오메트리.
import * as THREE from './three.module.js';
import { ATTRIBUTES, BODY_TYPES, SKIN_TONES, HAIR_COLORS, elementMultiplier } from './data.js';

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

function shadowDisc(radius, opacity = 0.22) {
  const g = new THREE.CircleGeometry(radius, 16);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x101a10, transparent: true, opacity, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.03;
  return m;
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

// ---------- 아바타 (네모난 블록 피규어) ----------
export function buildAvatar(cfg) {
  const bodyType = BODY_TYPES[cfg.body] || BODY_TYPES[1];
  const skin = SKIN_TONES[cfg.skin] || SKIN_TONES[0];
  const hair = HAIR_COLORS[cfg.hairColor] || HAIR_COLORS[0];
  const cloth = cfg.cloth || '#2f5f8f';
  const clothDark = shade(cloth, -0.18);

  const root = new THREE.Group();
  const figure = new THREE.Group();
  root.add(figure);

  // 다리
  const legL = new THREE.Group();
  legL.position.set(-0.15, 0.68, 0);
  const legLMesh = cube(0.22, 0.6, 0.24, clothDark, 0, -0.3, 0, legL);
  cube(0.25, 0.16, 0.3, '#43301f', 0, -0.58, 0.02, legL);
  figure.add(legL);

  const legR = new THREE.Group();
  legR.position.set(0.15, 0.68, 0);
  cube(0.22, 0.6, 0.24, clothDark, 0, -0.3, 0, legR);
  cube(0.25, 0.16, 0.3, '#43301f', 0, -0.58, 0.02, legR);
  figure.add(legR);

  // 몸통
  const torso = new THREE.Group();
  torso.position.set(0, 1.02, 0);
  cube(0.56, 0.62, 0.34, cloth, 0, 0, 0, torso);
  cube(0.58, 0.1, 0.36, '#4a3423', 0, -0.28, 0, torso); // 벨트
  cube(0.1, 0.1, 0.38, '#d8b45a', 0, -0.28, 0, torso); // 버클
  // 로브 자락 (뒤)
  cube(0.5, 0.52, 0.1, clothDark, 0, -0.34, -0.2, torso);
  figure.add(torso);

  // 팔
  const armL = new THREE.Group();
  armL.position.set(-0.36, 1.26, 0);
  cube(0.19, 0.56, 0.22, cloth, 0, -0.26, 0, armL);
  cube(0.18, 0.16, 0.22, skin, 0, -0.6, 0, armL);
  figure.add(armL);

  const armR = new THREE.Group();
  armR.position.set(0.36, 1.26, 0);
  cube(0.19, 0.56, 0.22, cloth, 0, -0.26, 0, armR);
  cube(0.18, 0.16, 0.22, skin, 0, -0.6, 0, armR);
  figure.add(armR);

  // 머리
  const head = new THREE.Group();
  head.position.set(0, 1.56, 0);
  head.scale.setScalar(bodyType.head);
  cube(0.18, 0.08, 0.18, skin, 0, -0.26, 0, head); // 목
  cube(0.5, 0.46, 0.46, skin, 0, 0, 0, head);
  // 눈
  const eyeY = 0.02;
  let ew = 0.09, eh = 0.11;
  if (cfg.eyes === 1) { ew = 0.11; eh = 0.045; }
  if (cfg.eyes === 2) { ew = 0.1; eh = 0.06; }
  if (cfg.eyes === 3) { ew = 0.12; eh = 0.14; }
  cube(ew, eh, 0.03, '#1d1d22', -0.12, eyeY, 0.235, head);
  cube(ew, eh, 0.03, '#1d1d22', 0.12, eyeY, 0.235, head);
  if (cfg.eyes === 2) {
    cube(0.13, 0.03, 0.03, '#3a2a20', -0.12, eyeY + 0.1, 0.235, head);
    cube(0.13, 0.03, 0.03, '#3a2a20', 0.12, eyeY + 0.1, 0.235, head);
  }
  // 입
  if (cfg.mouth === 0) cube(0.13, 0.035, 0.03, '#7a3f34', 0, -0.13, 0.235, head);
  if (cfg.mouth === 1) {
    cube(0.15, 0.04, 0.03, '#7a3f34', 0, -0.13, 0.235, head);
    cube(0.03, 0.05, 0.03, '#7a3f34', -0.08, -0.11, 0.235, head);
    cube(0.03, 0.05, 0.03, '#7a3f34', 0.08, -0.11, 0.235, head);
  }
  if (cfg.mouth === 2) cube(0.1, 0.09, 0.03, '#5e2b25', 0, -0.14, 0.235, head);
  if (cfg.mouth === 3) cube(0.09, 0.04, 0.03, '#7a3f34', 0.02, -0.12, 0.235, head);

  // 헤어
  const hairGroup = new THREE.Group();
  hairGroup.position.set(0, 0.235, 0);
  const style = cfg.hairStyle | 0;
  cube(0.54, 0.12, 0.5, hair, 0, 0.02, -0.01, hairGroup);
  if (style === 1) {
    cube(0.54, 0.18, 0.5, hair, 0, -0.02, -0.02, hairGroup);
    cube(0.54, 0.24, 0.12, hair, 0, -0.16, -0.22, hairGroup);
  } else if (style === 2) {
    cube(0.52, 0.14, 0.08, hair, 0, 0.0, 0.235, hairGroup);
    cube(0.16, 0.1, 0.06, hair, -0.16, -0.08, 0.24, hairGroup);
  } else if (style === 3) {
    cube(0.2, 0.2, 0.2, hair, 0, 0.02, -0.26, hairGroup);
    cube(0.16, 0.5, 0.14, hair, 0, -0.2, -0.26, hairGroup);
    cube(0.54, 0.16, 0.5, hair, 0, -0.02, -0.03, hairGroup);
  } else if (style === 4) {
    cube(0.12, 0.14, 0.12, hair, -0.16, 0.14, 0.02, hairGroup);
    cube(0.12, 0.18, 0.12, hair, 0.02, 0.16, -0.04, hairGroup);
    cube(0.12, 0.12, 0.12, hair, 0.16, 0.12, 0.06, hairGroup);
  } else if (style === 5) {
    cube(0.54, 0.14, 0.5, hair, 0, -0.02, -0.03, hairGroup);
    cube(0.52, 0.56, 0.12, hair, 0, -0.32, -0.25, hairGroup);
    cube(0.1, 0.4, 0.46, hair, -0.26, -0.22, -0.02, hairGroup);
    cube(0.1, 0.4, 0.46, hair, 0.26, -0.22, -0.02, hairGroup);
  }
  head.add(hairGroup);
  figure.add(head);

  // 마도서 (왼손에 든 책)
  const book = new THREE.Group();
  book.position.set(0, -0.66, 0.1);
  const coverColor = cfg.bookColor || '#3c6a4a';
  cube(0.24, 0.3, 0.07, coverColor, 0, 0, 0, book);
  cube(0.2, 0.26, 0.075, '#efe3c4', 0.03, 0, 0, book);
  cube(0.235, 0.3, 0.02, coverColor, -0.01, 0, 0.04, book);
  armL.add(book);

  figure.scale.setScalar(bodyType.scale);
  // 그림자는 parts.shadow로 따로 들고 있는다 — 점프로 몸이 떠도 그림자는 지면(y=0)에 남아야 한다
  const shadow = shadowDisc(0.45);
  root.add(shadow);

  return {
    root,
    parts: { legL, legR, armL, armR, head, torso, figure, book, shadow },
  };
}

function shade(hex, amount) {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l + amount)));
  return '#' + c.getHexString();
}

// ---------- 월드 ----------
export class World {
  constructor(renderer, avatarCfg, attrId) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#bfe0f2');
    this.scene.fog = new THREE.Fog('#bfe0f2', 55, 130);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 400);
    this.attr = ATTRIBUTES[attrId] || ATTRIBUTES.water;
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
    this.playerHeight = 0;   // 점프 높이 (발이 지면에서 뜬 만큼). playerPos.y는 0으로 둔다 — 거리 계산이 2D와 같아야 한다
    this.camTargetY = 1.5;   // 카메라가 보는 높이 (점프하면 부드럽게 따라 올라간다)
    this.alive = true;
    this.obstacles = [];
    this.remote = new Map();

    this.setupLights();
    this.buildGround();
    this.buildVillage();
    this.buildField();
    this.buildPlayer(avatarCfg, attrId);
    this.spawnInitialSlimes();
  }

  setupLights() {
    this.scene.add(new THREE.HemisphereLight(0xdff1ff, 0x5d6b46, 1.5));
    const sun = new THREE.DirectionalLight(0xfff4dc, 2.2);
    sun.position.set(18, 30, 12);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0x9fc4e8, 0.9);
    fill.position.set(-14, 10, -18);
    this.scene.add(fill);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.45));
  }

  buildGround() {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(220, 220), mat('#7fb069'));
    ground.rotation.x = -Math.PI / 2;
    this.scene.add(ground);

    // 마을 광장 (흙)
    const plaza = new THREE.Mesh(new THREE.CircleGeometry(11, 24), mat('#cdb891'));
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.set(0, 0.02, 3);
    this.scene.add(plaza);

    // 사냥터 (흙바닥)
    const field = new THREE.Mesh(new THREE.CircleGeometry(19, 28), mat('#a4906a'));
    field.rotation.x = -Math.PI / 2;
    field.position.set(0, 0.03, -34);
    this.scene.add(field);

    // 마을 → 사냥터 길
    for (let i = 0; i < 9; i++) {
      const seg = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 4.4), mat('#cdb891'));
      seg.rotation.x = -Math.PI / 2;
      seg.position.set((i % 2 ? 0.5 : -0.5), 0.025, -10 - i * 3);
      this.scene.add(seg);
    }

    // 경계 언덕
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * Math.PI * 2;
      const r = 52 + Math.random() * 6;
      const h = 3 + Math.random() * 4;
      const hill = new THREE.Mesh(
        new THREE.ConeGeometry(4 + Math.random() * 3, h, 4),
        mat(i % 3 === 0 ? '#6b9b58' : '#5e8d4e')
      );
      hill.position.set(Math.cos(a) * r, h / 2 - 0.3, Math.sin(a) * r);
      hill.rotation.y = Math.random() * Math.PI;
      this.scene.add(hill);
    }
  }

  house(x, z, rot, wall, roof) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    cube(5.4, 3.2, 4.6, wall, 0, 1.6, 0, g);
    const r = new THREE.Mesh(new THREE.ConeGeometry(4.3, 2.3, 4), mat(roof));
    r.rotation.y = Math.PI / 4;
    r.position.y = 4.35;
    g.add(r);
    cube(1.1, 1.9, 0.16, '#5b3b22', 0.6, 0.95, 2.33, g); // 문
    cube(0.9, 0.7, 0.12, '#ffe8a8', -1.5, 2.1, 2.33, g); // 창
    cube(0.9, 0.7, 0.12, '#ffe8a8', 1.9, 2.1, 2.33, g);
    cube(5.6, 0.28, 0.28, '#6b4a2f', 0, 3.1, 2.3, g);
    cube(0.28, 3.2, 0.28, '#6b4a2f', -2.6, 1.6, 2.3, g);
    cube(0.28, 3.2, 0.28, '#6b4a2f', 2.6, 1.6, 2.3, g);
    this.obstacles.push({ x, z, r: 3.9 });
    this.scene.add(g);
    return g;
  }

  tree(x, z, s = 1) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    cube(0.6 * s, 2.4 * s, 0.6 * s, '#6b4a2f', 0, 1.2 * s, 0, g);
    cube(2.6 * s, 1.4 * s, 2.6 * s, '#3f7a3f', 0, 2.9 * s, 0, g);
    cube(1.9 * s, 1.1 * s, 1.9 * s, '#4b8f47', 0, 3.9 * s, 0, g);
    cube(1.1 * s, 0.8 * s, 1.1 * s, '#57a050', 0, 4.7 * s, 0, g);
    g.add(shadowDisc(1.3 * s, 0.16));
    this.scene.add(g);
  }

  buildVillage() {
    this.house(-9, 2, 0.25, '#efe4cd', '#b5533c');
    this.house(-8, -8, -0.1, '#e8dcc2', '#9c4a35');
    this.house(9, 1, -0.3, '#f2e8d2', '#a85a3a');
    this.house(10, -9, 0.15, '#e6d9be', '#8f4632');
    this.house(-1, 16.5, Math.PI, '#efe4cd', '#b5533c');

    for (const [x, z, s] of [[-16, 6, 1], [-17, -4, 0.9], [16, 6, 1.05], [17, -5, 0.95], [-14, 14, 1.1], [14, 15, 1]]) {
      this.tree(x, z, s);
    }
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 22 + Math.random() * 26;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (z < -14 && Math.abs(x) < 22) continue;
      this.tree(x, z, 0.7 + Math.random() * 0.6);
    }

    // 우물
    const well = new THREE.Group();
    well.position.set(-3.5, 0, 8.5);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.2, 1.0, 8), mat('#9a9a9a'));
    base.position.y = 0.5;
    well.add(base);
    cube(2.6, 0.2, 2.6, '#6b4a2f', 0, 2.2, 0, well);
    cube(0.2, 2.2, 0.2, '#6b4a2f', -1.1, 1.1, 0, well);
    cube(0.2, 2.2, 0.2, '#6b4a2f', 1.1, 1.1, 0, well);
    this.obstacles.push({ x: -3.5, z: 8.5, r: 1.7 });
    this.scene.add(well);

    // 등불
    for (const [x, z] of [[-5, 8], [5, 8], [-5, -2], [5, -2], [-2, -16], [2, -16]]) {
      const post = new THREE.Group();
      post.position.set(x, 0, z);
      cube(0.22, 3.0, 0.22, '#5b4326', 0, 1.5, 0, post);
      const lamp = cube(0.44, 0.5, 0.44, '#ffe6a0', 0, 3.1, 0, post);
      lamp.material = glowMat('#ffdf9a');
      this.scene.add(post);
    }

    // 의뢰 게시판
    const board = new THREE.Group();
    board.position.set(4.5, 0, 11.5);
    cube(0.24, 2.6, 0.24, '#6b4a2f', -1.1, 1.3, 0, board);
    cube(0.24, 2.6, 0.24, '#6b4a2f', 1.1, 1.3, 0, board);
    cube(2.8, 1.8, 0.18, '#8a6238', 0, 2.0, 0, board);
    cube(2.4, 1.4, 0.06, '#f0e2c0', 0, 2.0, 0.12, board);
    this.scene.add(board);

    // 촌장 (NPC)
    this.chief = buildAvatar({ body: 1, skin: 4, hairStyle: 1, hairColor: 5, eyes: 1, mouth: 0, cloth: '#7a6a4a', bookColor: '#5a4a2a' }).root;
    this.chief.position.set(2.4, 0, 7.4);
    this.chief.rotation.y = -0.6;
    this.scene.add(this.chief);
    this.chiefBubble = this.makeLabel('여기서 나가면 진짜 시작이야.', '#fff3cf');
    this.chiefBubble.position.set(2.4, 2.5, 7.4);
    this.scene.add(this.chiefBubble);
  }

  makeLabel(text, bg) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bg;
    roundRect(ctx, 8, 8, 496, 80, 18);
    ctx.fill();
    ctx.fillStyle = '#3a2a18';
    ctx.font = 'bold 40px Pretendard, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 50);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: true }));
    sprite.scale.set(3.6, 0.68, 1);
    return sprite;
  }

  buildField() {
    // 사냥터 표지판
    const post = new THREE.Group();
    post.position.set(6, 0, -16);
    cube(0.26, 3.2, 0.26, '#6b4a2f', 0, 1.6, 0, post);
    cube(2.6, 0.9, 0.16, '#8a6238', 0.6, 2.9, 0, post);
    this.scene.add(post);
    this.fieldSign = this.makeLabel('슬라임 사냥터 →', '#ffe7a8');
    this.fieldSign.position.set(6.8, 3.5, -16);
    this.scene.add(this.fieldSign);

    // 바위
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const r = 19 + Math.random() * 3;
      const rock = new THREE.Mesh(box(1 + Math.random(), 0.8 + Math.random() * 0.8, 1 + Math.random()), mat('#8e8d84'));
      rock.position.set(Math.cos(a) * r, 0.4, -34 + Math.sin(a) * r);
      rock.rotation.y = Math.random() * Math.PI;
      this.scene.add(rock);
    }
  }

  buildPlayer(cfg, attrId) {
    const { root, parts } = buildAvatar({ ...cfg, bookColor: (ATTRIBUTES[attrId] || ATTRIBUTES.water).dark });
    this.player = root;
    this.playerParts = parts;
    this.player.position.copy(this.playerPos);
    this.scene.add(this.player);

    // 발밑 마법진 (속성 색)
    const attr = ATTRIBUTES[attrId] || ATTRIBUTES.water;
    this.castRing = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 0.95, 24),
      new THREE.MeshBasicMaterial({ color: attr.color, transparent: true, opacity: 0.0, side: THREE.DoubleSide })
    );
    this.castRing.rotation.x = -Math.PI / 2;
    this.castRing.position.y = 0.04;
    this.scene.add(this.castRing);
  }

  // y(기본 0)는 점프 높이다. 몸은 y만큼 뜨고, 그림자는 지면에 남아 작아지고 옅어진다.
  setPlayerPosition(x, z, yaw, moving, y = 0) {
    this.playerPos.set(x, 0, z);
    this.playerHeight = Math.max(0, y || 0);
    this.player.position.set(x, this.playerHeight, z);
    this.player.rotation.y = yaw;
    const t = this.clock;
    const swing = moving ? Math.sin(t * 11) * 0.7 : Math.sin(t * 2.2) * 0.06;
    const parts = this.playerParts;
    parts.legL.rotation.x = swing;
    parts.legR.rotation.x = -swing;
    parts.armL.rotation.x = -swing * 0.75;
    parts.armR.rotation.x = swing * 0.75;
    parts.figure.position.y = moving ? Math.abs(Math.sin(t * 11)) * 0.06 : Math.sin(t * 2.2) * 0.02;
    // 그림자는 늘 지면에: 몸이 뜬 만큼 아래로 내리고, 높이에 따라 작고 옅게
    const sh = parts.shadow;
    if (sh) {
      const k = clamp01(1 - this.playerHeight / 3.2);
      sh.position.y = 0.03 - this.playerHeight;
      sh.scale.setScalar(0.55 + 0.45 * k);
      sh.material.opacity = 0.22 * (0.35 + 0.65 * k);
    }
  }

  playCast(which) {
    // 시전 동작: 오른팔을 든다
    const parts = this.playerParts;
    parts.armR.rotation.x = -2.1;
    parts.armR.rotation.z = -0.3;
    this.castRing.material.opacity = 0.9;
    this.castRing.scale.setScalar(0.6);
    setTimeout(() => {
      parts.armR.rotation.set(0, 0, 0);
    }, 220);
  }

  // ---------- 슬라임 ----------
  makeSlime(type, level) {
    const g = new THREE.Group();
    const water = type === 'water';
    const main = water ? '#5fc8b8' : '#f07a45';
    const dark = water ? '#2f9a8c' : '#c25021';
    const base = cube(1.15, 0.5, 1.15, dark, 0, 0.26, 0, g);
    const top = cube(0.85, 0.42, 0.85, main, 0, 0.62, 0, g);
    const e1 = cube(0.13, 0.16, 0.05, '#20222a', -0.17, 0.68, 0.44, g);
    const e2 = cube(0.13, 0.16, 0.05, '#20222a', 0.17, 0.68, 0.44, g);
    const m = cube(0.16, 0.05, 0.05, '#20222a', 0, 0.5, 0.46, g);
    g.add(shadowDisc(0.7, 0.2));
    const hp = 38 + (level - 1) * 8;
    const slime = {
      group: g, base, top, e1, e2, m, hp, maxHp: hp, level,
      type, element: water ? 'water' : 'fire',
      alive: true, respawn: 0, hop: Math.random() * Math.PI * 2,
      home: new THREE.Vector3(), flash: 0, phase: Math.random() * 6.28,
    };
    return slime;
  }

  spawnSlime(slime, x, z) {
    slime.group.position.set(x, 0, z);
    slime.home.set(x, 0, z);
    slime.hp = slime.maxHp;
    slime.alive = true;
    slime.group.visible = true;
    slime.respawn = 0;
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
  castBolt(origin, dir, attrId, damage, speed = 26, size = 0.26, tint = null) {
    const attr = ATTRIBUTES[attrId] || ATTRIBUTES.water;
    const color = tint || attr.color;
    const g = new THREE.Group();
    const core = cube(size, size, size, color, 0, 0, 0, g);
    core.material = glowMat(color);
    const halo = cube(size * 2.2, size * 2.2, size * 2.2, color, 0, 0, 0, g);
    halo.material = glowMat(color, 0.22);
    g.position.copy(origin);
    this.scene.add(g);
    this.projectiles.push({
      group: g, dir: dir.clone().normalize(), speed, damage, attrId, life: 2.4, radius: 0.9, trail: 0,
    });
  }

  castNova(center, attrId, damage, radius = 5.5, tint = null) {
    const attr = ATTRIBUTES[attrId] || ATTRIBUTES.water;
    const color = tint || attr.color;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.55, radius, 32),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(center.x, 0.06, center.z);
    this.scene.add(ring);
    this.rings.push({ mesh: ring, t: 0, life: 0.55, radius });

    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius * 0.9, 3.2, 24, 1, true),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false })
    );
    pillar.position.set(center.x, 1.6, center.z);
    this.scene.add(pillar);
    this.rings.push({ mesh: pillar, t: 0, life: 0.55, radius, pillar: true });

    for (const s of this.slimes) {
      if (!s.alive) continue;
      const d = Math.hypot(s.group.position.x - center.x, s.group.position.z - center.z);
      if (d <= radius) this.hitSlime(s, damage, attrId);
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
      slime.group.visible = false;
      slime.respawn = 5 + Math.random() * 3;
      this.burst(slime.group.position.clone().setY(0.6), slime.type === 'water' ? '#8fe8d8' : '#ffb27a', 16, 6);
      if (this.onSlimeDie) this.onSlimeDie(slime);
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
      });
    }
  }

  update(dt) {
    this.clock += dt;
    const t = this.clock;

    // 슬라임
    for (const s of this.slimes) {
      if (!s.alive) {
        s.respawn -= dt;
        if (s.respawn <= 0) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * 13;
          this.spawnSlime(s, Math.cos(a) * r, -34 + Math.sin(a) * r);
        }
        continue;
      }
      s.phase += dt;
      const toPlayer = new THREE.Vector3().subVectors(this.playerPos, s.group.position);
      const dist = toPlayer.length();
      if (dist < 15 && this.alive) {
        toPlayer.y = 0;
        toPlayer.normalize();
        const speed = s.type === 'water' ? 2.1 : 2.7;
        if (dist > 1.4) {
          s.group.position.addScaledVector(toPlayer, speed * dt);
          s.group.rotation.y = Math.atan2(toPlayer.x, toPlayer.z);
        } else if (s.phase > 1.1) {
          s.phase = 0;
          if (this.onPlayerHit) this.onPlayerHit(s.type === 'water' ? 6 : 8, s);
        }
      }
      // 통통 튀기
      const hop = Math.abs(Math.sin(t * 4 + s.hop));
      s.group.position.y = hop * 0.32;
      s.base.scale.set(1 + (1 - hop) * 0.08, 1 - (1 - hop) * 0.12, 1 + (1 - hop) * 0.08);
      s.top.scale.set(1, 1 - (1 - hop) * 0.1, 1);
      if (s.flash > 0) {
        s.flash -= dt;
        const on = s.flash > 0;
        s.top.material = on ? glowMat('#ffffff') : mat(s.type === 'water' ? '#5fc8b8' : '#f07a45');
        s.base.material = on ? glowMat('#ffffff') : mat(s.type === 'water' ? '#2f9a8c' : '#c25021');
      }
    }

    // 투사체
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.group.position.addScaledVector(p.dir, p.speed * dt);
      p.group.rotation.x += dt * 6;
      p.group.rotation.y += dt * 4;
      p.trail -= dt;
      if (p.trail <= 0) {
        p.trail = 0.03;
        const spark = new THREE.Mesh(box(0.1, 0.1, 0.1), glowMat((ATTRIBUTES[p.attrId] || ATTRIBUTES.water).color, 0.7));
        spark.position.copy(p.group.position);
        this.scene.add(spark);
        this.particles.push({ mesh: spark, life: 0.25, t: 0, v: new THREE.Vector3(0, 0.4, 0) });
      }
      let dead = p.life <= 0;
      if (!dead) {
        for (const s of this.slimes) {
          if (!s.alive) continue;
          const d = p.group.position.distanceTo(new THREE.Vector3(s.group.position.x, p.group.position.y, s.group.position.z));
          if (d < 1.15) {
            this.hitSlime(s, p.damage, p.attrId);
            this.burst(p.group.position.clone(), (ATTRIBUTES[p.attrId] || ATTRIBUTES.water).color, 8, 3.5);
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

    // 링/기둥
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      const k = Math.min(1, r.t / r.life);
      if (r.pillar) {
        r.mesh.scale.set(1 + k * 0.5, 1 + k * 0.8, 1 + k * 0.5);
        r.mesh.material.opacity = 0.3 * (1 - k);
      } else {
        r.mesh.scale.setScalar(0.6 + k * 0.6);
        r.mesh.material.opacity = 0.7 * (1 - k);
      }
      if (k >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        r.mesh.material.dispose();
        this.rings.splice(i, 1);
      }
    }

    // 파편
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.t += dt;
      p.v.y -= 9 * dt;
      p.mesh.position.addScaledVector(p.v, dt);
      p.mesh.rotation.x += dt * 8;
      const k = p.t / p.life;
      p.mesh.scale.setScalar(Math.max(0.01, 1 - k));
      if (p.t >= p.life) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
      }
    }

    // 같은 방의 다른 플레이어 (파티 협동이 붙으면 여기로 들어온다)
    for (const [, rp] of this.remote) {
      rp.group.position.lerp(rp.target, Math.min(1, dt * 9));
      rp.group.rotation.y = rp.targetYaw;
      if (rp.label) rp.label.position.set(rp.group.position.x, 2.3, rp.group.position.z);
    }

    // 마법진
    const ringMat = this.castRing.material;
    ringMat.opacity = Math.max(0, ringMat.opacity - dt * 3.2);
    this.castRing.scale.setScalar(Math.min(1.4, this.castRing.scale.x + dt * 2));
    this.castRing.rotation.z += dt * 0.6;
    this.castRing.position.set(this.playerPos.x, 0.04, this.playerPos.z);
    // 점프 중에는 마법진도 캐릭터를 따라 살짝 떠오른다
    this.castRing.position.y = 0.04 + this.playerHeight;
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
        const built = buildAvatar(p.avatar || { body: 1, skin: 0, hairStyle: 1, hairColor: 0, eyes: 0, mouth: 1, cloth: '#2f5f8f' });
        built.root.position.copy(target);
        this.scene.add(built.root);
        const label = this.makeLabel(p.name + ' Lv.' + p.level, '#e8f4ff');
        label.position.set(target.x, 2.3, target.z);
        this.scene.add(label);
        rp = { group: built.root, target, targetYaw: p.yaw || 0, label, parts: built.parts };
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
  updateCamera(camera, yaw, pitch, dist, shiftLock = false) {
    camera.aspect = this.renderer.domElement.clientWidth / Math.max(1, this.renderer.domElement.clientHeight);
    camera.fov = camera.aspect < 1 ? 64 : 55;
    camera.updateProjectionMatrix();
    // 카메라가 보는 높이는 점프를 부드럽게 따라간다 (로블록스처럼 시선이 캐릭터를 놓치지 않게)
    const wantY = 1.5 + this.playerHeight * 0.45;
    this.camTargetY += (wantY - this.camTargetY) * 0.35;
    const target = new THREE.Vector3(this.playerPos.x, this.camTargetY, this.playerPos.z);
    if (shiftLock) {
      const off = Math.min(1.15, dist * 0.15);
      target.x += -Math.cos(yaw) * off;
      target.z += Math.sin(yaw) * off;
    }
    const offset = new THREE.Vector3(
      Math.sin(yaw) * Math.cos(pitch) * -dist,
      Math.sin(pitch) * dist + 0.55,
      Math.cos(yaw) * Math.cos(pitch) * -dist
    );
    const pos = target.clone().add(offset);
    pos.y = Math.max(0.6, pos.y);
    camera.position.lerp(pos, 0.35);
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
      scene.add(d);
      this.desks.push({ mesh: d, phase: Math.random() * 6.28, radius: 6 + Math.random() * 4, speed: 0.1 + Math.random() * 0.15, height: d.position.y });
    }

    // 먼지/마나 입자
    const dustGeo = new THREE.BufferGeometry();
    const count = 500;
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
    this.elder = elder;
    scene.add(elder);

    // 마도서
    const book = new THREE.Group();
    const cover = cube(1.5, 1.9, 0.34, '#2f5140', 0, 0, 0, book);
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

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function easeInOut(t) { return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; }
function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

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
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.5));

    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.6, 0.3, 20), mat('#3e5a3c'));
    disc.position.y = -0.15;
    this.scene.add(disc);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.7, 1.85, 40), glowMat('#c9a227', 0.6));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    this.scene.add(ring);

    this.holder = new THREE.Group();
    this.scene.add(this.holder);
    this.avatar = null;
    this.t = 0;
    this.camera.position.set(0, 1.55, 10.6);
    this.camera.lookAt(0, -0.25, 0);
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
    this.holder.rotation.y = Math.sin(this.t * 0.5) * 0.9;
    if (this.avatar) {
      const parts = this.avatar.parts;
      const s = Math.sin(this.t * 2.4) * 0.08;
      parts.armL.rotation.x = s;
      parts.armR.rotation.x = -s;
      parts.figure.position.y = Math.sin(this.t * 1.8) * 0.02;
    }
    this.camera.aspect = this.renderer.domElement.clientWidth / Math.max(1, this.renderer.domElement.clientHeight);
    this.camera.updateProjectionMatrix();
  }

  render(renderer) {
    renderer.render(this.scene, this.camera);
  }
}
