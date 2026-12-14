// 클로버 그리모어 — 1차 플레이 슬라이스 클라이언트
// 기획서 18.1: 플레이어 상태는 서버가 소유, 클라이언트는 입력과 표시만 한다.
// 이 파일의 Net.tick()이 매 초 정본 상태를 받아오는 자리이고, 파티 협동이 붙으면
// 이 호출이 WebSocket push로 바뀐다. (ARCHITECTURE.md 참고)
import * as THREE from './three.module.js';
import { localApi } from './local-api.js';
import { createRenderer, World, Intro, Preview } from './engine.js';
import * as E2 from './engine2d.js';
import * as D from './data.js';

const $ = (sel) => document.querySelector(sel);
const canvas = $('#view');

// WebGL 렌더러는 처음 필요할 때 만든다. 모듈이 읽히는 순간에 만들면,
// 이 기기에서 3D 컨텍스트를 얻지 못할 때 로그인 화면의 버튼까지 전부 죽는다.
// 3D를 아예 열 수 없는 기기(구형 안드로이드 WebView 등)에서는 Canvas 2D 폴백으로
// 도입·아바타 미리보기·마을/전투를 끝까지 플레이한다.
let renderer = null;
let compatMode = false;   // 2D 호환 모드로 실행 중인가
let rendererError = null; // 3D를 포기한 이유 (fatal3D 진단 표시에 쓴다)

function markCompatMode() {
  const badge = document.getElementById('mode-badge');
  if (badge) badge.hidden = false;
  document.body.classList.add('compat-2d');
}

function getRenderer() {
  if (renderer) return renderer;
  if (!compatMode) {
    try {
      renderer = createRenderer(canvas);
    } catch (err) {
      console.warn('[clover] WebGL을 열지 못해 2D 호환 모드로 실행합니다.', err);
      rendererError = err;
      compatMode = true;
    }
  }
  if (!renderer) {
    renderer = new E2.Renderer2D(canvas);
    markCompatMode();
  }
  resize(); // 만든 직후 캔버스 크기를 실제 화면에 맞춘다
  return renderer;
}

function makeWorld(view, avatar, attr) {
  return compatMode ? new E2.World2D(view, avatar, attr) : new World(view, avatar, attr);
}
function makeIntro(view) {
  return compatMode ? new E2.Intro2D(view) : new Intro(view);
}
function makePreview(view) {
  return compatMode ? new E2.Preview2D(view) : new Preview(view);
}

// 아바타 미리보기 장면을 (필요하면) 만든다. 3D가 실패하면 2D로 바꿔서라도 보여 준다.
function ensurePreview() {
  if (previewStage) return previewStage;
  try {
    previewStage = makePreview(getRenderer());
  } catch (err) {
    console.error(err);
    if (!compatMode) {
      degradeTo2D('아바타 미리보기 3D 장면을 만들지 못했습니다.');
      if (previewStage) return previewStage;
    }
    return null;
  }
  return previewStage;
}

// 3D 렌더러가 만들어지더라도 실제로 그리다 실패하거나 컨텍스트를 잃는 기기가 있다.
// (안드로이드 WebView에서 흔하다) 그때는 지금 화면을 2D로 다시 만들어 이어 간다.
let degradeTimer = 0;
let renderFails = 0;

function degradeTo2D(reason) {
  if (compatMode) return;
  compatMode = true;
  if (!rendererError) rendererError = new Error(reason || '3D 렌더링 실패');
  console.warn('[clover] ' + (reason || '3D 렌더링 실패') + ' → 2D 호환 모드로 전환합니다.');
  try { if (renderer && renderer.dispose) renderer.dispose(); } catch (e) { /* 무시 */ }
  renderer = null;
  getRenderer();
  renderFails = 0;
  try {
    if (stage && stage.type === 'world') {
      createWorldStage();
    } else if (stage && stage.type === 'intro') {
      const t = stage.obj ? stage.obj.t : 0;
      const intro = makeIntro(renderer);
      intro.t = t;
      stage = { type: 'intro', obj: intro, line: -1, t };
      introMounted();
    } else if (stage && stage.type === 'preview') {
      previewStage = makePreview(renderer);
      previewStage.setAvatar(Draw.avatar);
      stage = { type: 'preview', obj: previewStage };
    }
  } catch (err) {
    console.error(err);
    fatal3D(err);
  }
}

// 그리다가 오류가 반복되면(블랙 스크린) 3D를 포기하고 2D로 간다.
function noteRenderFail(err) {
  renderFails++;
  if (renderFails >= 4 && !compatMode) {
    degradeTo2D('3D 화면을 그리는 중 오류가 반복되었습니다: ' + ((err && err.message) || err));
  }
}

// WebGL 컨텍스트를 잃으면 1.2초 안에 돌아오는지 본다. 안 돌아오면 2D로 간다.
canvas.addEventListener('webglcontextlost', () => {
  clearTimeout(degradeTimer);
  degradeTimer = setTimeout(() => degradeTo2D('WebGL 컨텍스트가 끊겼습니다.'), 1200);
});
canvas.addEventListener('webglcontextrestored', () => { clearTimeout(degradeTimer); });

// localStorage가 막힌 환경(일부 웹뷰 설정)에서도 모듈이 죽지 않게
function storeGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
function storeSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* 저장 못 해도 플레이는 계속된다 */ }
}
function storeRemove(key) {
  try { localStorage.removeItem(key); } catch (e) { /* 무시 */ }
}

// ───────── 상태 ─────────
// 웹 버전(GitHub Pages)에는 Flask 서버가 없다. api/*는 local-api.js가 브라우저
// localStorage 안에서 서버(app.py)와 같은 규칙으로 판정해서 돌려준다.
const Net = {
  token: storeGet('cg_token') || '',
  async call(path, body) {
    return localApi(path, body, this.token);
  },
  async tick(body) {
    return localApi('tick', body, this.token);
  },
};

const P = {
  loggedIn: false,
  guest: false,
  username: '',
  name: '',
  grade: 'seip',
  attr: 'water',
  avatar: { body: 1, skin: 0, hairStyle: 1, hairColor: 0, eyes: 0, mouth: 1, cloth: '#2f5f8f' },
  level: 1,
  xp: 0,
  coins: 0,
  sp: 0,
  stats: { hp: 0, mag: 0, atk: 0, spd: 0, focus: 0 },
  derived: null,
  room: 'village-1',
};

const R = {
  world: null,
  keys: Object.create(null),
  joy: { x: 0, y: 0, active: false },
  yaw: Math.PI,
  pitch: 0.32,
  dist: 7.0,
  pos: new THREE.Vector3(0, 0, 6),
  facing: Math.PI,
  turn: Math.PI,
  moveMag: 0,
  posY: 0,          // 점프 높이 (지면 = 0)
  velY: 0,          // 수직 속도
  jumpHeld: false,  // Space·점프 버튼을 누르고 있는가 (로블록스식 연속 점프)
  shiftLock: false, // 시프트락 켜짐
  pointerLock: false,
  hp: 100,
  mp: 100,
  cds: { s1: 0, s2: 0, q: 0, basic: 0 },
  dashTime: 0,
  dashDir: new THREE.Vector3(0, 0, -1),
  kills: [],
  seq: 0,
  tickAcc: 0,
  tickBusy: false,
  running: false,
  zone: '',
  dead: false,
  hurtFlash: 0,
};

let stage = null;
let previewStage = null;
let lastFrame = performance.now();
let introDone = false;

// ───────── 유틸 ─────────
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
// 두 각도 사이를 최단 경로로 잇는다 (−π~π 차이로 정규화)
function shortAngle(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
// 프레임레이트와 무관한 지수 보간 — dt가 커도 한 번에 목표에 튀지 않는다
function angleLerp(cur, target, k) {
  return cur + shortAngle(cur, target) * clamp(k, 0, 1);
}

function showScreen(id) {
  document.querySelectorAll('.screen').forEach((el) => el.classList.remove('show'));
  if (id) $('#scr-' + id).classList.add('show');
}

function api(path, body) { return Net.call(path, body); }

function fmt(n) { return Math.round(n).toLocaleString('ko-KR'); }

function computeDerived() {
  const s = P.stats;
  const cap = { hp: 40, mag: 30, atk: 30, spd: 25, focus: 25 };
  const eff = (v, per, c) => Math.min(v, c) * per + Math.max(0, v - c) * per / 2;
  const g = D.GRADES[P.grade] || D.GRADES.seip;
  return {
    maxHp: 100 + eff(s.hp, 14, cap.hp),
    maxMp: g.mana,
    magMul: 1 + eff(s.mag, 0.026, cap.mag),
    atkMul: 1 + eff(s.atk, 0.022, cap.atk),
    moveMul: 1 + eff(s.spd, 0.010, cap.spd),
    cdMul: 1 - eff(s.spd, 0.0015, cap.spd),
    manaRegen: 1 + eff(s.focus, 0.015, cap.focus),
    manaCost: 1 - eff(s.focus, 0.010, cap.focus),
    power: g.power,
    xpToNext: D.xpToNext(P.level),
  };
}

// ───────── WebAudio 임시 효과음 ─────────
let actx = null;
let muted = false;
function audio() {
  if (!('AudioContext' in window) && !('webkitAudioContext' in window)) return null;
  if (!actx) {
    try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; }
  }
  if (actx.state === 'suspended') actx.resume().catch(() => {});
  return actx;
}

function sfx(kind) {
  if (muted) return;
  const ctx = audio();
  if (!ctx) return;
  const now = ctx.currentTime;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.connect(g);
  g.connect(ctx.destination);
  const table = {
    cast: { type: 'triangle', f0: 420, f1: 700, d: 0.16, vol: 0.07 },
    hit: { type: 'square', f0: 220, f1: 90, d: 0.1, vol: 0.05 },
    coin: { type: 'sine', f0: 880, f1: 1320, d: 0.12, vol: 0.05 },
    level: { type: 'sine', f0: 520, f1: 1040, d: 0.45, vol: 0.08 },
    hurt: { type: 'sawtooth', f0: 180, f1: 70, d: 0.2, vol: 0.06 },
    ui: { type: 'sine', f0: 660, f1: 880, d: 0.08, vol: 0.04 },
    dash: { type: 'triangle', f0: 300, f1: 90, d: 0.18, vol: 0.05 },
  };
  const t = table[kind] || table.ui;
  o.type = t.type;
  o.frequency.setValueAtTime(t.f0, now);
  o.frequency.exponentialRampToValueAtTime(Math.max(40, t.f1), now + t.d);
  g.gain.setValueAtTime(t.vol, now);
  g.gain.exponentialRampToValueAtTime(0.0001, now + t.d);
  o.start(now);
  o.stop(now + t.d + 0.02);
}

// ───────── 렌더 루프 ─────────
function resize() {
  if (!renderer) return;
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  renderer.setSize(w, h, false);
}

function frame(now) {
  const dt = Math.min(0.05, Math.max(0.0001, (now - lastFrame) / 1000));
  lastFrame = now;
  if (stage && stage.obj && renderer) {
    const obj = stage.obj;
    try {
      if (stage.type === 'intro') {
        obj.update(dt);
        stage.t = obj.t;
        updateIntro();
      } else if (stage.type === 'preview') {
        obj.update(dt);
      } else if (stage.type === 'world') {
        updateGame(dt);
      }
    } catch (err) {
      console.error(err);
    }
    // 그리기 실패만 2D 전환 판단에 쓴다 (updateIntro가 stage를 바꾸는 경우가 있다)
    const target = stage && stage.obj ? stage.obj : obj;
    try {
      if (target.render) target.render(renderer);
      else renderer.render(target.scene, target.camera);
      renderFails = 0;
    } catch (err) {
      console.error(err);
      noteRenderFail(err);
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.addEventListener('resize', () => { resize(); });
setTimeout(resize, 60);

// ───────── 로그인 ─────────
let authMode = 'login';

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    authMode = tab.dataset.mode;
    $('#btn-auth').textContent = authMode === 'login' ? '로그인' : '계정 만들기';
    $('#auth-error').textContent = '';
  });
});

$('#btn-auth').addEventListener('click', () => { doAuth(); });

async function doAuth() {
  const username = $('#in-user').value.trim();
  const password = $('#in-pass').value;
  const errEl = $('#auth-error');
  errEl.textContent = '';
  if (!username || !password) { errEl.textContent = '아이디와 비밀번호를 적어 주세요.'; return; }
  const btn = $('#btn-auth');
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const res = await api(authMode === 'login' ? 'login' : 'signup', { username, password });
    if (!res.ok) { errEl.textContent = res.error || '들어가지 못했습니다.'; return; }
    Net.token = res.token;
    storeSet('cg_token', res.token);
    P.loggedIn = true;
    P.guest = false;
    P.username = res.username;
    sfx('ui');
    if (res.char) {
      enterWorld(res.char);
    } else {
      startIntro();
    }
  } catch (e) {
    errEl.textContent = '서버에 닿지 못했습니다. 잠깐 뒤 다시 시도해 주세요.';
  } finally {
    btn.disabled = false;
    btn.textContent = authMode === 'login' ? '로그인' : '계정 만들기';
  }
}

function startGuest() {
  P.loggedIn = false;
  P.guest = true;
  P.username = '비회원';
  Net.token = '';
  sfx('ui');
  startIntro();
}

$('#btn-guest').addEventListener('click', () => { startGuest(); });

// ───────── 도입 연출 ─────────
const INTRO_END = 10;
const INTRO_LINES = [
  [0.2, '클로버 왕국 · 왕도 클로버하트 — 대도서관'],
  [1.8, '천장이 보이지 않을 만큼 높은 서가가 겹겹이 서 있다.'],
  [4.2, '원로 사서 — “왔구나. 네 책의 이름을 부르마.”'],
  [5.6, '이름이 불리자, 마도서가 스스로 날아온다.'],
  [7.6, '원로 사서 — “그 책이 너를 고른 거야.”'],
  [9.0, '— 이 책은 바꿀 수 없다. 이름도, 속성도, 등급도.'],
];

let introToken = 0;

function startIntro() {
  showScreen(null);
  const ui = $('#intro-ui');
  ui.classList.add('show');
  // 3D 장면을 만드는 동안(폰에서 수백 ms) 검은 화면으로 멈춘 것처럼 보이지 않게
  // 먼저 도입 화면 배경과 안내를 그리고, 장면은 다음 프레임에 만든다.
  ui.classList.add('loading');
  const cap = $('#intro-caption');
  cap.textContent = '마도서를 펼치는 중…';
  cap.classList.add('show');
  $('#intro-progress').style.width = '0%';
  introDone = false;
  const myToken = ++introToken;
  stage = { type: 'intro', obj: null, line: -1, t: 0 };
  sfx('level');
  // 두 번의 rAF: 첫 번째에 배경이 실제로 그려진 뒤, 두 번째에 무거운 장면 생성을 한다
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (myToken !== introToken || introDone) return;
    let intro;
    try {
      intro = makeIntro(getRenderer());
    } catch (err) {
      console.error(err);
      if (!compatMode) degradeTo2D('도입 3D 장면을 만들지 못했습니다.');
      if (stage && stage.type === 'intro' && stage.obj) {
        introMounted();
        return;
      }
      fatal3D(err);
      return;
    }
    if (myToken !== introToken || introDone) return;
    stage = { type: 'intro', obj: intro, line: -1, t: 0 };
    introMounted();
  }));
}

// 도입 장면이 실제로 붙었을 때 안내 문구와 로딩 표시를 지운다
function introMounted() {
  const ui = $('#intro-ui');
  const cap = $('#intro-caption');
  if (cap) { cap.textContent = ''; cap.classList.remove('show'); }
  if (ui) ui.classList.remove('loading');
  resize();
}

// 3D도 2D도 시작할 수 없을 때만 불리는 마지막 자리.
// 실제 오류 메시지를 작게 같이 보여 주어야 다음에 무슨 문제였는지 알 수 있다.
function fatal3D(err) {
  stage = null;
  $('#intro-ui').classList.remove('show');
  $('#intro-ui').classList.remove('loading');
  const boot = $('#boot');
  const p = boot.querySelector('p');
  if (p) p.textContent = '화면을 시작하지 못했습니다.';
  const sub = $('#boot-sub');
  if (sub) {
    const msg = err && err.message ? String(err.message) : (rendererError && rendererError.message ? String(rendererError.message) : '');
    sub.textContent = msg ? '진단: ' + msg.slice(0, 240) : '페이지를 다시 열어 주세요.';
  }
  const retry = $('#boot-retry');
  if (retry) retry.hidden = false;
  boot.classList.add('show');
}

function updateIntro() {
  const t = stage.obj.t;
  let line = -1;
  for (let i = 0; i < INTRO_LINES.length; i++) if (t >= INTRO_LINES[i][0]) line = i;
  if (line !== stage.line) {
    stage.line = line;
    const el = $('#intro-caption');
    if (line >= 0) {
      el.textContent = INTRO_LINES[line][1];
      el.classList.add('show');
    } else {
      el.classList.remove('show');
    }
  }
  $('#intro-progress').style.width = Math.min(100, (t / INTRO_END) * 100) + '%';
  if (t >= INTRO_END && !introDone) endIntro();
}

function endIntro() {
  if (introDone) return;
  introDone = true;
  introToken++; // 아직 만들어지지 않은 도입 장면이 나중에 끼어들지 않게
  stage = null;
  $('#intro-ui').classList.remove('show');
  $('#intro-ui').classList.remove('loading');
  startDraw();
}

$('#btn-skip').addEventListener('click', () => { sfx('ui'); endIntro(); });

// ───────── 마도서 뽑기 ─────────
const Draw = {
  step: 0,
  grade: null,
  attr: null,
  name: '',
  busy: false,
  avatar: { body: 1, skin: 0, hairStyle: 1, hairColor: 0, eyes: 0, mouth: 1, cloth: '#2f5f8f' },
};

function startDraw() {
  Draw.step = 0;
  Draw.grade = null;
  Draw.attr = null;
  Draw.name = '';
  showScreen('draw');
  $('#scr-draw').classList.remove('avatar-step');
  $('#css-book').classList.remove('open');
  $('#book-grade').textContent = '';
  $('#book-name').textContent = '';
  $('#book-glow').style.opacity = '.55';
  $('#draw-title').textContent = '마도서가 눈앞에 떠 있다';
  $('#draw-sub').textContent = '표지를 열면 등급이, 페이지를 넘기면 속성이 정해진다.';
  renderDraw();
}

function renderDraw() {
  const body = $('#draw-body');
  if (Draw.step === 0) {
    body.innerHTML = `
      <p class="step-note">원로 사서가 한 걸음 물러난다. 책은 이미 너를 고른 뒤다. 표지에 새겨질 등급부터 확인하자.</p>
      <button class="btn btn-primary" id="d-open">표지 열기</button>
      <p class="fine">등급과 속성은 무작위로 정해집니다. 정해진 뒤에는 이름도, 속성도, 등급도 바꿀 수 없습니다.</p>`;
    $('#d-open').addEventListener('click', beginRoll);
  } else if (Draw.step === 1) {
    const g = D.GRADES[Draw.grade];
    body.innerHTML = `
      <div class="reveal">
        <div class="grade-big" style="color:${g.color};text-shadow:0 0 30px ${g.glow}">${g.label}</div>
        <div class="grade-hint">${g.hint}</div>
        <div class="grade-stats">
          <span class="stat-pill">최대 마나 <b>${g.mana}</b></span>
          <span class="stat-pill">마법 위력 <b>×${g.power}</b></span>
        </div>
      </div>
      <button class="btn btn-primary" id="d-attr" style="margin-top:14px">속성 뽑기</button>
      <p class="fine">등급은 출발선이다. 세잎도 마법제에 닿을 수 있다.</p>`;
    $('#d-attr').addEventListener('click', rollAttribute);
  } else if (Draw.step === 2) {
    const a = D.ATTRIBUTES[Draw.attr];
    body.innerHTML = `
      <div class="attr-spin">
        <div class="hanja-wheel landed" style="color:${a.color};border-color:${a.color}">${a.hanja}</div>
        <div class="grade-big" style="font-size:26px;margin-top:10px;color:${a.color}">${a.name}</div>
        <div class="grade-hint">${a.line !== a.id ? D.ATTRIBUTES[a.line].name + ' 계통' : '사원소'} · 상성은 모태 원소를 따른다</div>
      </div>
      <div class="skill-preview">
        ${a.skills.map((s, i) => `
          <div class="skill-row">
            <span class="skill-keycap">${i + 1}</span>
            <span class="skill-txt"><b>${s.name}</b><span class="temp">임시 이름</span><br>${s.desc}</span>
          </div>`).join('')}
      </div>
      <button class="btn btn-primary" id="d-name" style="margin-top:14px">이름 짓기</button>`;
    $('#d-name').addEventListener('click', () => { Draw.step = 3; sfx('ui'); renderDraw(); });
  } else if (Draw.step === 3) {
    body.innerHTML = `
      <p class="step-note">표지에 이름을 새긴다. 깃펜이 글자를 따라가며 금빛으로 새겨진다. <b>2~8자</b>.</p>
      <div class="name-row">
        <input id="d-input" type="text" maxlength="8" placeholder="이름" value="${escapeHtml(Draw.name)}" autocomplete="off">
        <span class="counter" id="d-count">${[...Draw.name].length}/8</span>
      </div>
      <div class="warn-box">이름은 마도서에 새겨지면 바꿀 수 없습니다.</div>
      <button class="btn btn-primary" id="d-next" style="margin-top:12px">이름 각인</button>
      <p class="fine" id="d-err"></p>`;
    const input = $('#d-input');
    input.addEventListener('input', () => {
      Draw.name = input.value;
      $('#d-count').textContent = [...input.value].length + '/8';
    });
    setTimeout(() => input.focus(), 120);
    $('#d-next').addEventListener('click', () => {
      const name = $('#d-input').value.trim();
      if ([...name].length < 2 || [...name].length > 8) {
        $('#d-err').textContent = '이름은 2~8자로 지어 주세요.';
        return;
      }
      Draw.name = name;
      $('#book-name').textContent = name;
      Draw.step = 4;
      sfx('coin');
      renderDraw();
    });
  } else if (Draw.step === 4) {
    renderAvatarStep(body);
  } else if (Draw.step === 5) {
    const g = D.GRADES[Draw.grade];
    const a = D.ATTRIBUTES[Draw.attr];
    body.innerHTML = `
      <p class="step-note">원로 사서가 고개를 끄덕인다. 이제 되돌릴 수 없다.</p>
      <div class="final-list">
        <div class="final-row"><span>등급</span><b style="color:${g.color}">${g.label}</b></div>
        <div class="final-row"><span>속성</span><b style="color:${a.color}">${a.hanja} ${a.name}</b></div>
        <div class="final-row"><span>이름</span><b>${escapeHtml(Draw.name)}</b></div>
        <div class="final-row"><span>체형</span><b>${D.BODY_TYPES[Draw.avatar.body].name}</b></div>
      </div>
      <div class="warn-box">“이 마도서는 바꿀 수 없습니다. 이름도, 속성도, 등급도.”</div>
      <button class="btn btn-primary" id="d-finish" style="margin-top:12px">이대로 받아들인다</button>
      <p class="fine" id="d-err2"></p>`;
    $('#d-finish').addEventListener('click', finishCreation);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function beginRoll() {
  if (Draw.busy) return;
  Draw.busy = true;
  sfx('level');
  $('#css-book').classList.add('open');
  $('#book-glow').style.opacity = '1';
  $('#draw-title').textContent = '표지의 봉인이 풀린다';
  $('#draw-sub').textContent = '등급이 드러나고 있다…';
  try {
    let grade, attr;
    if (P.loggedIn && !P.guest) {
      const res = await api('begin', {});
      if (!res.ok) throw new Error(res.error || '뽑기에 실패했습니다.');
      grade = res.grade; attr = res.attr;
    } else {
      const r = Math.random();
      grade = r < 0.75 ? 'seip' : r < 0.98 ? 'neip' : 'jaseonnim';
      attr = D.ATTR_POOL[Math.floor(Math.random() * D.ATTR_POOL.length)];
    }
    Draw.grade = grade;
    Draw.attr = attr;
    await sleep(850);
    const g = D.GRADES[grade];
    $('#book-grade').textContent = g.hanja || g.name;
    $('#book-grade').style.color = g.color;
    $('#draw-title').textContent = '등급이 정해졌다';
    $('#draw-sub').textContent = g.hint;
    Draw.step = 1;
    renderDraw();
  } catch (e) {
    $('#draw-sub').textContent = e.message || '뽑기에 실패했습니다.';
    $('#css-book').classList.remove('open');
  } finally {
    Draw.busy = false;
  }
}

async function rollAttribute() {
  if (Draw.busy) return;
  Draw.busy = true;
  sfx('cast');
  const a = D.ATTRIBUTES[Draw.attr];
  const body = $('#draw-body');
  body.innerHTML = `
    <div class="attr-spin">
      <div class="hanja-wheel rolling" id="wheel">${a.hanja}</div>
      <div class="grade-hint" style="margin-top:10px">사원소 · 파생 17종에서 뽑는다</div>
    </div>`;
  const wheel = $('#wheel');
  const pool = D.ATTR_POOL;
  const started = performance.now();
  const spin = setInterval(() => {
    const pick = D.ATTRIBUTES[pool[Math.floor(Math.random() * pool.length)]];
    wheel.textContent = pick.hanja;
    wheel.style.color = pick.color;
    wheel.style.borderColor = pick.color;
  }, 70);
  await sleep(1750);
  clearInterval(spin);
  wheel.classList.remove('rolling');
  wheel.classList.add('landed');
  wheel.textContent = a.hanja;
  wheel.style.color = a.color;
  wheel.style.borderColor = a.color;
  sfx('level');
  $('#book-glow').style.background = `radial-gradient(circle, ${hexA(a.color, .55)}, rgba(0,0,0,0) 68%)`;
  await sleep(420);
  Draw.step = 2;
  Draw.busy = false;
  renderDraw();
}

function renderAvatarStep(body) {
  $('#scr-draw').classList.add('avatar-step');
  $('#draw-title').textContent = '변두리 여행자 복을 꺼내 입는다';
  $('#draw-sub').textContent = '직업은 없다. 전투 성향은 속성과 스탯으로만 갈린다.';
  if (!previewStage) {
    const pv = ensurePreview();
    if (pv) {
      pv.setAvatar(Draw.avatar);
      stage = { type: 'preview', obj: pv };
    }
  } else {
    previewStage.setAvatar(Draw.avatar);
    stage = { type: 'preview', obj: previewStage };
  }

  const groups = [
    { label: '체형', key: 'body', items: D.BODY_TYPES.map((b, i) => ({ i, name: b.name })) },
    { label: '헤어', key: 'hairStyle', items: D.HAIR_STYLES.map((h) => ({ i: h.id, name: h.name })) },
    { label: '눈', key: 'eyes', items: D.EYES.map((n, i) => ({ i, name: n })) },
    { label: '입', key: 'mouth', items: D.MOUTHS.map((n, i) => ({ i, name: n })) },
  ];

  body.innerHTML = `
    ${groups.map((g) => `
      <div class="opt-group">
        <div class="opt-label"><span>${g.label}</span></div>
        <div class="opt-row" data-group="${g.key}">
          ${g.items.map((it) => `<button class="chip ${Draw.avatar[g.key] === it.i ? 'on' : ''}" data-key="${g.key}" data-val="${it.i}">${it.name}</button>`).join('')}
        </div>
      </div>`).join('')}
    <div class="opt-group">
      <div class="opt-label"><span>피부톤</span></div>
      <div class="opt-row" data-group="skin">
        ${D.SKIN_TONES.map((c, i) => `<button class="swatch ${Draw.avatar.skin === i ? 'on' : ''}" data-key="skin" data-val="${i}" style="background:${c}"></button>`).join('')}
      </div>
    </div>
    <div class="opt-group">
      <div class="opt-label"><span>헤어 색</span></div>
      <div class="opt-row" data-group="hairColor">
        ${D.HAIR_COLORS.map((c, i) => `<button class="swatch ${Draw.avatar.hairColor === i ? 'on' : ''}" data-key="hairColor" data-val="${i}" style="background:${c}"></button>`).join('')}
      </div>
    </div>
    <div class="opt-group">
      <div class="opt-label"><span>시작 의상 색</span></div>
      <div class="opt-row" data-group="cloth">
        ${D.CLOTH_COLORS.map((c) => `<button class="swatch ${Draw.avatar.cloth === c ? 'on' : ''}" data-key="cloth" data-val="${c}" style="background:${c}"></button>`).join('')}
      </div>
    </div>
    <button class="btn btn-primary" id="d-avatar-next" style="margin-top:6px">이 모습으로</button>`;

  body.querySelectorAll('.chip, .swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.key;
      const raw = btn.dataset.val;
      Draw.avatar[key] = key === 'cloth' ? raw : parseInt(raw, 10);
      body.querySelectorAll(`[data-key="${key}"]`).forEach((b) => b.classList.remove('on'));
      btn.classList.add('on');
      if (previewStage) previewStage.setAvatar(Draw.avatar);
      sfx('ui');
    });
  });
  $('#d-avatar-next').addEventListener('click', () => {
    Draw.step = 5;
    sfx('ui');
    renderDraw();
  });
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function hexA(hex, a) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return `rgba(${r},${g},${b},${a})`;
}

async function finishCreation() {
  if (Draw.busy) return;
  Draw.busy = true;
  const btn = $('#d-finish');
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    let char;
    if (P.loggedIn && !P.guest) {
      const res = await api('create', { name: Draw.name, avatar: Draw.avatar });
      if (!res.ok) throw new Error(res.error || '마도서를 받지 못했습니다.');
      char = res.char;
    } else {
      char = {
        name: Draw.name, grade: Draw.grade, attr: Draw.attr, avatar: Draw.avatar,
        level: 1, xp: 0, coins: 0, sp: 0, stats: { hp: 0, mag: 0, atk: 0, spd: 0, focus: 0 },
        hp: D.GRADES[Draw.grade].mana ? 100 : 100, mp: D.GRADES[Draw.grade].mana,
        pos: { x: 0, z: 6 }, yaw: Math.PI, room: 'village-1', equip: {},
      };
    }
    showScreen(null);
    enterWorld(char);
  } catch (e) {
    const err = $('#d-err2');
    if (err) err.textContent = e.message || '마도서를 받지 못했습니다.';
  } finally {
    Draw.busy = false;
    if (btn) { btn.disabled = false; btn.textContent = '이대로 받아들인다'; }
  }
}

// 마을/사냥터 화면을 만든다. 3D로 못 만들면 2D 폴백으로 한 번 더 시도한다.
// (degradeTo2D에서도 불리므로, 이 함수 안에서 다른 화면으로 넘어가지 않는다)
function createWorldStage() {
  let world;
  try {
    world = makeWorld(getRenderer(), P.avatar, P.attr);
  } catch (err) {
    console.error(err);
    if (!compatMode) {
      degradeTo2D('마을 3D 장면을 만들지 못했습니다.');
      if (stage && stage.type === 'world' && stage.obj) return true;
    }
    fatal3D(err);
    return false;
  }
  R.world = world;
  resize();
  world.player.position.set(R.pos.x, 0, R.pos.z);
  world.player.rotation.y = R.facing;
  world.onDamage = (slime, dmg, mult) => {
    showDamage(slime.group.position.clone().setY(1.4), dmg, mult);
  };
  world.onPlayerHit = (dmg) => hurtPlayer(dmg);
  world.onSlimeDie = (slime) => onSlimeDie(slime);
  world.setRemotePlayers([]);
  stage = { type: 'world', obj: world };
  R.running = true;
  introDone = true;
  return true;
}

// ───────── 월드 진입 ─────────
function applyPlayerState(s) {
  P.name = s.name;
  P.grade = s.grade;
  P.attr = s.attr;
  P.avatar = s.avatar;
  P.level = s.level;
  P.xp = s.xp;
  P.coins = s.coins;
  P.sp = s.sp;
  P.stats = s.stats;
  P.room = s.room || 'village-1';
  P.derived = s.derived || computeDerived();
  R.hp = s.hp;
  R.mp = s.mp;
}

function enterWorld(char) {
  applyPlayerState(char);
  if (!P.derived) P.derived = computeDerived();
  R.hp = char.hp != null ? char.hp : P.derived.maxHp;
  R.mp = char.mp != null ? char.mp : P.derived.maxMp;
  R.pos.set(char.pos ? char.pos.x : 0, 0, char.pos ? char.pos.z : 6);
  R.yaw = char.yaw || Math.PI;
  R.facing = R.yaw;
  R.turn = R.yaw;
  R.kills = [];
  R.seq = 0;
  R.cds = { s1: 0, s2: 0, q: 0, basic: 0 };
  R.dashTime = 0;
  R.posY = 0;
  R.velY = 0;
  R.jumpHeld = false;

  if (!createWorldStage()) return;

  showScreen('game');
  $('#zone-name').textContent = '변두리 마을';
  updateStaticHud();
  updateHud(true);
  R.zone = 'village';
  showToast(`${P.name} — ${D.GRADES[P.grade].label} · ${D.ATTRIBUTES[P.attr].hanja} ${D.ATTRIBUTES[P.attr].name}`, false, 2600);
  setTimeout(() => showToast('WASD 이동 · Space 점프 · Shift 시프트락 · 1·2 스킬 · Q 대시', false, 3200), 2700);
  if (P.guest) setTimeout(() => showToast('비회원 체험 — 이 화면을 닫으면 진행이 저장되지 않습니다', false, 3600), 6100);
  lastFrame = performance.now();
  Net.tick({ seq: 0, pos: { x: R.pos.x, z: R.pos.z }, yaw: R.yaw, hp: R.hp, mp: R.mp, kills: [] }).catch(() => {});
}


// ───────── 입력 ─────────
const MOVE_KEYS = { KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd', ArrowUp: 'w', ArrowLeft: 'a', ArrowDown: 's', ArrowRight: 'd' };

// 로블록스식 점프 수치 — 가볍고 경쾌하게 뜨는 느낌 (체공 약 0.7초, 높이 약 1.6)
const JUMP_VEL = 9.2;
const GRAVITY = 26;

function tryJump() {
  if (!R.running || R.dead) return;
  if (R.posY > 0.001 || R.velY > 0) return; // 공중에서는 다시 뛰지 않는다 (착지하면 누르고 있는 동안 또 뛴다)
  R.velY = JUMP_VEL;
  R.posY = 0.0001;
  sfx('jump');
}

// ───────── 시프트락 (로블록스 Shift Lock) ─────────
// 켜면: 십자선 · 캐릭터는 항상 카메라 정면을 봄 · 카메라는 오른쪽 어깨로 비켜남 · 마우스 포인터 잠금(가능하면)
function setShiftLock(on) {
  R.shiftLock = !!on;
  const btn = $('#btn-shiftlock');
  if (btn) {
    btn.classList.toggle('on', R.shiftLock);
    btn.setAttribute('aria-pressed', R.shiftLock ? 'true' : 'false');
  }
  const cross = $('#crosshair');
  if (cross) cross.hidden = !R.shiftLock;
  if (R.shiftLock) {
    // 켜는 순간 카메라 정면을 본다(로블록스와 같다)
    R.facing = R.yaw;
    R.turn = R.yaw;
    // 마우스를 누르지 않고도 시점이 도는 포인터 잠금을 시도한다.
    // 막혔거나(권한·모바일) ESC로 풀려도 아래 드래그로 계속 시점이 돌아간다.
    const touchOnly = document.body.classList.contains('touch');
    if (!touchOnly && document.pointerLockElement !== canvas && canvas.requestPointerLock) {
      try {
        const res = canvas.requestPointerLock();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (e) { /* 포인터 잠금을 못 해도 드래그로 동작한다 */ }
    }
  } else if (document.pointerLockElement === canvas && document.exitPointerLock) {
    try { document.exitPointerLock(); } catch (e) { /* 무시 */ }
  }
  sfx('ui');
}

function toggleShiftLock() { setShiftLock(!R.shiftLock); }

// 포인터 잠금 상태면 마우스 움직임량으로 시점을 돌린다 (드래그 없이)
document.addEventListener('pointerlockchange', () => {
  R.pointerLock = document.pointerLockElement === canvas;
});
document.addEventListener('mousemove', (e) => {
  if (!R.running || document.pointerLockElement !== canvas) return;
  R.yaw -= (e.movementX || 0) * 0.0028;
  R.pitch = clamp(R.pitch + (e.movementY || 0) * 0.0022, 0.14, 1.15);
});

window.addEventListener('keydown', (e) => {
  if (!R.running) return;
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  const k = MOVE_KEYS[e.code];
  if (k) { R.keys[k] = true; e.preventDefault(); return; }
  if (e.code === 'KeyQ') { dash(); e.preventDefault(); }
  if (e.code === 'Digit1') { useSkill(1); e.preventDefault(); }
  if (e.code === 'Digit2') { useSkill(2); e.preventDefault(); }
  if (e.code === 'KeyK') { toggleStats(); e.preventDefault(); }
  if (e.code === 'Escape') { toggleMenu(); e.preventDefault(); }
  // Space = 점프 (누르고 있으면 착지 즉시 다시 뛴다). 기본 공격은 마우스 클릭/탭이다.
  if (e.code === 'Space') { R.jumpHeld = true; tryJump(); e.preventDefault(); return; }
  // Shift(좌·우) = 시프트락 토글 — 로블록스 기본 조작과 같다
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
    if (!e.repeat) toggleShiftLock();
    e.preventDefault();
  }
});
window.addEventListener('keyup', (e) => {
  const k = MOVE_KEYS[e.code];
  if (k) R.keys[k] = false;
  if (e.code === 'Space') R.jumpHeld = false;
});
// 창을 잃으면 눌린 키를 모두 뗀 것으로 본다 — Space가 붙어 있으면 계속 점프하게 된다
window.addEventListener('blur', () => {
  for (const k of Object.keys(R.keys)) R.keys[k] = false;
  R.jumpHeld = false;
});

// 마우스/터치 카메라 — 한 손가락은 시점 회전, 두 손가락은 핀치 줌 (멀티터치 허용)
let drag = null;
let pinch = null;
const camPointers = new Map();

function camPointDist() {
  const pts = [...camPointers.values()];
  if (pts.length < 2) return 0;
  return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
}

canvas.addEventListener('pointerdown', (e) => {
  if (!R.running) return;
  camPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { canvas.setPointerCapture?.(e.pointerId); } catch (err) { /* 이미 끝난 포인터 */ }
  if (camPointers.size === 1) {
    pinch = null;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: 0, time: performance.now() };
  } else if (camPointers.size === 2) {
    drag = null;
    pinch = { d: Math.max(1, camPointDist()), dist: R.dist };
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (!camPointers.has(e.pointerId)) return;
  camPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && camPointers.size >= 2) {
    const d = Math.max(1, camPointDist());
    R.dist = clamp(pinch.dist * (pinch.d / d), 3.0, 9.5);
    return;
  }
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  drag.x = e.clientX;
  drag.y = e.clientY;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  // 터치가 무르지 답답하지 않게: 손가락은 더 크게, 마우스는 그대로. 오른쪽으로 밀면 시점이 오른쪽으로 돈다.
  const sens = e.pointerType === 'touch' ? 0.0075 : 0.0055;
  R.yaw -= dx * sens;
  R.pitch = clamp(R.pitch + dy * (e.pointerType === 'touch' ? 0.0046 : 0.004), 0.14, 1.15);
});
function camPointerEnd(e) {
  if (!camPointers.has(e.pointerId)) return;
  camPointers.delete(e.pointerId);
  if (camPointers.size < 2) pinch = null;
  if (drag && e.pointerId === drag.id) {
    const wasTap = drag.moved < 8 && performance.now() - drag.time < 320;
    drag = null;
    if (wasTap && e.pointerType === 'mouse') basicAttack();
  }
  // 핀치가 끝나고 손가락이 하나 남으면, 그 손가락으로 시점을 이어 돌린다 (각도가 튀지 않게)
  if (!drag && camPointers.size === 1) {
    const [id, p] = [...camPointers.entries()][0];
    drag = { id, x: p.x, y: p.y, sx: p.x, sy: p.y, moved: 99, time: performance.now() };
  }
}
canvas.addEventListener('pointerup', camPointerEnd);
canvas.addEventListener('pointercancel', camPointerEnd);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  if (!R.running) return;
  R.dist = clamp(R.dist + Math.sign(e.deltaY) * 0.6, 3.0, 9.5);
  e.preventDefault();
}, { passive: false });

// 조이스틱 — 로블록스식 동적 썸스틱: 왼쪽 아래 넓은 영역을 누른 자리가 중심이 된다
const joyEl = $('#joystick');
const knob = $('#joy-knob');
const moveZone = $('#move-zone');
const JOY_RADIUS = 52;   // 손가락이 중심에서 움직일 수 있는 반경(px) = 최대 속도
const JOY_DEAD = 0.14;   // 중앙 데드존 — 손떨림으로 서지 않게
let joyId = null;
let joyCx = 0, joyCy = 0;
function joyStart(e) {
  if (joyId !== null || e.pointerType === 'mouse') return;
  joyId = e.pointerId;
  joyCx = e.clientX;
  joyCy = e.clientY;
  const size = joyEl.offsetWidth || 118;
  joyEl.style.left = (joyCx - size / 2) + 'px';
  joyEl.style.top = (joyCy - size / 2) + 'px';
  joyEl.style.bottom = 'auto';
  joyEl.classList.add('active');
  R.joy.active = false;
  R.joy.x = 0; R.joy.y = 0;
  knob.style.transform = 'translate(0,0)';
  try { moveZone.setPointerCapture?.(e.pointerId); } catch (err) { /* 이미 끝난 포인터 */ }
  e.preventDefault();
}
function joyMove(e) {
  if (e.pointerId !== joyId) return;
  let dx = (e.clientX - joyCx) / JOY_RADIUS;
  let dy = (e.clientY - joyCy) / JOY_RADIUS;
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  const mag = Math.min(1, len);
  if (mag < JOY_DEAD) { dx = 0; dy = 0; }
  R.joy.active = mag >= JOY_DEAD;
  R.joy.x = dx;
  R.joy.y = dy;
  knob.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
  e.preventDefault();
}
function joyEnd(e) {
  if (e.pointerId !== joyId) return;
  joyId = null;
  R.joy.active = false;
  R.joy.x = 0; R.joy.y = 0;
  knob.style.transform = 'translate(0,0)';
  joyEl.classList.remove('active');
  joyEl.style.left = '';
  joyEl.style.top = '';
  joyEl.style.bottom = '';
}
moveZone.addEventListener('pointerdown', joyStart);
moveZone.addEventListener('pointermove', joyMove);
moveZone.addEventListener('pointerup', joyEnd);
moveZone.addEventListener('pointercancel', joyEnd);

if ('ontouchstart' in window || navigator.maxTouchPoints > 0) document.body.classList.add('touch');

$('#btn-skill1').addEventListener('click', () => useSkill(1));
$('#btn-skill2').addEventListener('click', () => useSkill(2));
$('#btn-dash').addEventListener('click', dash);
$('#slot-1').addEventListener('click', () => useSkill(1));
$('#slot-2').addEventListener('click', () => useSkill(2));
$('#slot-q').addEventListener('click', dash);

// 점프 버튼 — 누르고 있으면 착지 즉시 다시 뛴다(Space와 같은 동작)
const jumpBtn = $('#btn-jump');
if (jumpBtn) {
  const jumpDown = (e) => {
    e.preventDefault();
    R.jumpHeld = true;
    jumpBtn.classList.add('on');
    tryJump();
  };
  const jumpUp = () => {
    R.jumpHeld = false;
    jumpBtn.classList.remove('on');
  };
  jumpBtn.addEventListener('pointerdown', jumpDown);
  jumpBtn.addEventListener('pointerup', jumpUp);
  jumpBtn.addEventListener('pointercancel', jumpUp);
  jumpBtn.addEventListener('pointerleave', jumpUp);
  jumpBtn.addEventListener('contextmenu', (e) => e.preventDefault());
}

// 시프트락 토글 버튼 (모바일·PC 공용)
const shiftBtn = $('#btn-shiftlock');
if (shiftBtn) {
  shiftBtn.addEventListener('click', () => toggleShiftLock());
  shiftBtn.setAttribute('aria-pressed', 'false');
}

// ───────── 게임 루프 ─────────
const clock = new THREE.Clock();

function updateGame(dt) {
  const world = R.world;
  if (!world) return;

  // 쿨다운
  for (const k of Object.keys(R.cds)) R.cds[k] = Math.max(0, R.cds[k] - dt);

  // ── 점프 ── 로블록스처럼 Space/점프 버튼을 누르고 있으면 착지하는 순간 다시 뛴다
  if (R.jumpHeld && !R.dead && R.posY <= 0.001 && R.velY <= 0) tryJump();
  if (R.posY > 0.001 || R.velY > 0) {
    R.velY -= GRAVITY * dt;
    R.posY += R.velY * dt;
    if (R.posY <= 0) { R.posY = 0; R.velY = 0; }
  }

  // 이동 입력
  let ix = 0, iz = 0;
  if (R.keys.w) iz += 1;
  if (R.keys.s) iz -= 1;
  if (R.keys.d) ix += 1;
  if (R.keys.a) ix -= 1;
  if (R.joy.active) { ix += R.joy.x; iz -= R.joy.y; }
  const inLen = Math.hypot(ix, iz);
  const moving = inLen > 0.08;
  // 아날로그 입력 — 조이스틱을 살짝 밀면 천천히, 끝까지 밀면 전력 (키보드는 항상 1)
  const mag = Math.min(1, inLen);
  R.moveMag = moving ? mag : 0;

  const fwd = new THREE.Vector3(Math.sin(R.yaw), 0, Math.cos(R.yaw));
  // 카메라가 보는 쪽(fwd)의 화면 오른쪽 = fwd × up = (−cos, 0, sin)
  const right = new THREE.Vector3(-Math.cos(R.yaw), 0, Math.sin(R.yaw));
  const dir = new THREE.Vector3();
  if (moving) {
    dir.copy(fwd).multiplyScalar(iz).addScaledVector(right, ix).normalize();
    if (!R.shiftLock) R.turn = Math.atan2(dir.x, dir.z);
  }
  if (R.shiftLock) {
    // 시프트락: 몸은 카메라 정면(R.yaw)에 고정된다 — A/D는 게걸음, S는 뒷걸음치고
    // 기본공격·스킬은 바라보는 쪽으로 바로 나간다 (로블록스 시프트락과 같다)
    R.turn = R.yaw;
    R.facing = R.yaw;
  } else {
    // 캐릭터는 목표 방향으로 최단 각도 보간으로 돈다 (즉시 스냅하지 않음)
    R.facing = angleLerp(R.facing, R.turn, 1 - Math.exp(-14 * dt));
  }

  const speed = 5.4 * (P.derived ? P.derived.moveMul : 1);
  if (R.dashTime > 0) {
    R.dashTime -= dt;
    R.pos.addScaledVector(R.dashDir, 16 * dt);
  } else if (moving) {
    R.pos.addScaledVector(dir, speed * mag * dt);
  }

  // 경계와 건물 충돌
  R.pos.x = clamp(R.pos.x, -50, 50);
  R.pos.z = clamp(R.pos.z, -50, 50);
  for (const ob of world.obstacles) {
    const dx = R.pos.x - ob.x;
    const dz = R.pos.z - ob.z;
    const d = Math.hypot(dx, dz);
    if (d < ob.r && d > 0.001) {
      R.pos.x = ob.x + (dx / d) * ob.r;
      R.pos.z = ob.z + (dz / d) * ob.r;
    }
  }

  if (!R.dead) {
    world.setPlayerPosition(R.pos.x, R.pos.z, R.facing, moving || R.dashTime > 0, R.posY);
    world.alive = true;
  }

  // 재생
  R.mp = Math.min(P.derived.maxMp, R.mp + 4.5 * P.derived.manaRegen * dt);
  R.hp = Math.min(P.derived.maxHp, R.hp + 1.4 * dt);

  world.update(dt);
  world.updateCamera(world.camera, R.yaw, R.pitch, R.dist, R.shiftLock);

  // 서버 tick
  if (P.loggedIn && !P.guest) {
    R.tickAcc += dt;
    if (R.tickAcc >= 1 && !R.tickBusy) {
      R.tickAcc = 0;
      sendTick();
    }
  }

  updateHud(false);
  updateMinimap();
  updateZone();
}

async function sendTick() {
  if (R.tickBusy) return;
  R.tickBusy = true;
  const kills = R.kills;
  R.kills = [];
  try {
    const res = await Net.tick({
      seq: ++R.seq,
      pos: { x: R.pos.x, z: R.pos.z },
      yaw: R.yaw,
      hp: Math.max(0, R.hp),
      mp: Math.max(0, R.mp),
      kills,
    });
    if (res && res.ok && res.player) {
      const before = { level: P.level, coins: P.coins };
      applyPlayerState(res.player);
      // 서버가 판정한 레벨업은 조용히 반영 (표시는 클라이언트 예측이 먼저 한다)
      if (P.level > before.level) {
        R.hp = P.derived.maxHp;
        R.mp = P.derived.maxMp;
      }
      if (res.room) R.world.setRemotePlayers(res.room.players || []);
      updateStaticHud();
    } else if (res && res.error === '로그인이 필요합니다.') {
      R.tickBusy = false;
      return;
    } else {
      // 실패하면 처치를 다음 tick에 다시 넘긴다
      R.kills = kills.concat(R.kills);
    }
  } catch (e) {
    R.kills = kills.concat(R.kills);
  } finally {
    R.tickBusy = false;
    R.lastSync = performance.now();
  }
}

// ───────── 전투 ─────────
function useSkill(n) {
  if (!R.running || R.dead) return;
  const key = 's' + n;
  if (R.cds[key] > 0) return;
  const cost = (n === 1 ? 8 : 18) * P.derived.manaCost;
  if (R.mp < cost) {
    flashMana();
    return;
  }
  const a = D.ATTRIBUTES[P.attr];
  const base = n === 1 ? 15 : 28;
  const dmg = base * P.derived.magMul * P.derived.power;
  R.mp -= cost;

  const origin = new THREE.Vector3(R.pos.x, 1.15, R.pos.z);
  if (n === 1) {
    const dir = aimDirection();
    origin.addScaledVector(dir, 0.55);
    R.world.castBolt(origin, dir, P.attr, dmg, 26, 0.26);
    R.cds.s1 = 1.0 * P.derived.cdMul;
  } else {
    R.world.castNova(new THREE.Vector3(R.pos.x, 0, R.pos.z), P.attr, dmg, 5.2);
    R.cds.s2 = 3.2 * P.derived.cdMul;
  }
  R.world.playCast(n);
  sfx('cast');
  updateSkillBar();
}

function basicAttack() {
  if (!R.running || R.dead) return;
  if (R.cds.basic > 0) return;
  R.cds.basic = 0.42;
  const dmg = 7 * P.derived.atkMul * P.derived.power;
  const dir = aimDirection();
  const origin = new THREE.Vector3(R.pos.x, 1.15, R.pos.z).addScaledVector(dir, 0.5);
  R.world.castBolt(origin, dir, P.attr, dmg, 30, 0.18, '#ffe6b0');
  sfx('hit');
}

function aimDirection() {
  // 시야 안의 가까운 슬라임 쪽으로 살짝 보정 (모바일 조준 보조)
  const fwd = new THREE.Vector3(Math.sin(R.yaw), 0, Math.cos(R.yaw)).normalize();
  const origin = new THREE.Vector3(R.pos.x, 0, R.pos.z);
  let best = null;
  let bestScore = -1;
  for (const s of R.world.slimes) {
    if (!s.alive) continue;
    const to = new THREE.Vector3().subVectors(s.group.position, origin);
    const dist = to.length();
    if (dist > 16) continue;
    to.y = 0;
    to.normalize();
    const dot = to.dot(fwd);
    if (dot < 0.72) continue;
    const score = dot - dist * 0.012;
    if (score > bestScore) { bestScore = score; best = to; }
  }
  return best || fwd;
}

function dash() {
  if (!R.running || R.dead) return;
  if (R.cds.q > 0) return;
  R.cds.q = 4.0 * P.derived.cdMul;
  R.dashTime = 0.2;
  let ix = 0, iz = 0;
  if (R.keys.w) iz += 1;
  if (R.keys.s) iz -= 1;
  if (R.keys.d) ix += 1;
  if (R.keys.a) ix -= 1;
  if (R.joy.active) { ix += R.joy.x; iz -= R.joy.y; }
  const fwd = new THREE.Vector3(Math.sin(R.yaw), 0, Math.cos(R.yaw));
  const right = new THREE.Vector3(-Math.cos(R.yaw), 0, Math.sin(R.yaw));
  const dir = new THREE.Vector3().copy(fwd).multiplyScalar(iz).addScaledVector(right, ix);
  if (dir.lengthSq() < 0.01) dir.copy(fwd);
  R.dashDir.copy(dir.normalize());
  R.turn = Math.atan2(R.dashDir.x, R.dashDir.z);
  sfx('dash');
  const ring = R.world.castRing;
  ring.material.opacity = 1;
  ring.scale.setScalar(0.5);
}

function onSlimeDie(slime) {
  R.kills.push({ level: slime.level });
  const xpGain = 20 * slime.level;
  const coinGain = 6 + slime.level * 6;
  P.xp += xpGain;
  P.coins += coinGain;
  sfx('coin');
  showDamage(slime.group.position.clone().setY(0.9), '+' + coinGain, 1, true);
  let leveled = false;
  while (P.xp >= D.xpToNext(P.level) && P.level < 100) {
    P.xp -= D.xpToNext(P.level);
    P.level += 1;
    P.sp += 1;
    P.derived.xpToNext = D.xpToNext(P.level);
    leveled = true;
  }
  if (leveled) {
    R.hp = P.derived.maxHp;
    R.mp = P.derived.maxMp;
    sfx('level');
    showToast(`레벨 ${P.level} — 스탯 포인트 1점 (스탯 창에서 투자)`, true, 2400);
    const badge = $('#sp-badge');
    badge.hidden = false;
    badge.textContent = P.sp;
  }
  updateStaticHud();
  updateSkillBar();
}

function hurtPlayer(dmg) {
  if (R.dead) return;
  R.hp = Math.max(0, R.hp - dmg);
  sfx('hurt');
  const el = document.createElement('div');
  el.className = 'dmg hurt';
  el.textContent = '-' + dmg;
  el.style.left = '50%';
  el.style.top = '56%';
  $('#dmg-layer').appendChild(el);
  setTimeout(() => el.remove(), 800);
  if (R.hp <= 0) die();
}

function die() {
  R.dead = true;
  showToast('쓰러졌다… 변두리 마을에서 다시 일어난다', false, 2200);
  setTimeout(() => {
    R.pos.set(0, 0, 6);
    R.hp = P.derived.maxHp;
    R.mp = P.derived.maxMp;
    R.dead = false;
    R.dashTime = 0;
    R.posY = 0;
    R.velY = 0;
    sendTick();
  }, 1400);
}

function flashMana() {
  const bar = document.querySelector('.bar.mp');
  bar.classList.add('low');
  setTimeout(() => bar.classList.remove('low'), 600);
  showToast('마나가 부족합니다', false, 900);
}

// ───────── HUD ─────────
const hudEl = {
  hp: $('#hp-fill'), mp: $('#mp-fill'), xp: $('#xp-fill'),
  hpText: $('#hp-text'), mpText: $('#mp-text'), xpText: $('#xp-text'),
  lv: $('#lv-text'), name: $('#name-text'), coin: $('#coin-text'),
  grade: $('#grade-chip'),
};
let hudAcc = 0;

function updateStaticHud() {
  hudEl.lv.textContent = P.level;
  hudEl.name.textContent = P.name || '이름';
  hudEl.grade.textContent = D.GRADES[P.grade].name;
  hudEl.grade.style.color = D.GRADES[P.grade].color;
  hudEl.grade.style.borderColor = hexA(D.GRADES[P.grade].color, .4);
  hudEl.coin.textContent = fmt(P.coins);
  if (P.guest) {
    hudEl.grade.className = 'guest-chip';
    hudEl.grade.textContent = '비회원';
  }
  updateSkillBar();
}

function updateHud(force) {
  hudAcc += 1;
  if (!force && hudAcc % 6 !== 0) return;
  const d = P.derived;
  const hpPct = clamp((R.hp / d.maxHp) * 100, 0, 100);
  const mpPct = clamp((R.mp / d.maxMp) * 100, 0, 100);
  const need = D.xpToNext(P.level);
  const xpPct = clamp((P.xp / need) * 100, 0, 100);
  hudEl.hp.style.width = hpPct + '%';
  hudEl.mp.style.width = mpPct + '%';
  hudEl.xp.style.width = xpPct + '%';
  hudEl.hpText.textContent = `${Math.ceil(R.hp)} / ${Math.round(d.maxHp)}`;
  hudEl.mpText.textContent = `${Math.floor(R.mp)} / ${Math.round(d.maxMp)}`;
  hudEl.xpText.textContent = `XP ${Math.floor(P.xp)} / ${need}`;
  hudEl.coin.textContent = fmt(P.coins);
  updateSkillBar();
}

let lastSkillDraw = 0;
function updateSkillBar() {
  const now = performance.now();
  if (now - lastSkillDraw < 60) return;
  lastSkillDraw = now;
  const a = D.ATTRIBUTES[P.attr];
  $('#s1-hanja').textContent = a.hanja;
  $('#s1-hanja').style.color = a.color;
  $('#s2-hanja').textContent = a.hanja;
  $('#s2-hanja').style.color = a.color;
  $('#s1-name').textContent = a.skills[0].name;
  $('#s2-name').textContent = a.skills[1].name;
  setCd($('#s1-cd'), R.cds.s1, 1.0 * (P.derived ? P.derived.cdMul : 1));
  setCd($('#s2-cd'), R.cds.s2, 3.2 * (P.derived ? P.derived.cdMul : 1));
  setCd($('#q-cd'), R.cds.q, 4.0 * (P.derived ? P.derived.cdMul : 1));
}

function setCd(el, left, total) {
  if (!el) return;
  if (left <= 0.01) {
    el.classList.remove('on');
    el.style.setProperty('--p', '0%');
    return;
  }
  el.classList.add('on');
  el.style.setProperty('--p', Math.min(100, (left / total) * 100) + '%');
}

let toastTimer = null;
function showToast(text, levelup = false, ms = 1800) {
  const el = $('#toast');
  el.textContent = text;
  el.className = 'toast show' + (levelup ? ' levelup' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, ms);
}

function showDamage(worldPos, value, mult, isCoin) {
  if (!R.world) return;
  const v = worldPos.clone().project(R.world.camera);
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  const x = (v.x * 0.5 + 0.5) * w;
  const y = (-v.y * 0.5 + 0.5) * h;
  if (v.z > 1 || x < -40 || x > w + 40) return;
  const el = document.createElement('div');
  el.className = 'dmg' + (!isCoin && mult > 1 ? ' crit' : '');
  el.textContent = isCoin ? value : '약점 ' + value;
  if (isCoin) el.textContent = value;
  if (!isCoin && mult < 1) el.textContent = value;
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  if (isCoin) el.style.color = '#ffe08a';
  $('#dmg-layer').appendChild(el);
  setTimeout(() => el.remove(), 820);
}

// ───────── 미니맵 ─────────
const mm = $('#minimap');
const mmCtx = mm.getContext('2d');
let mapAcc = 0;
function updateMinimap() {
  mapAcc++;
  if (mapAcc % 4 !== 0) return;
  const size = mm.width;
  const half = size / 2;
  const scale = size / 120; // 120 units across
  mmCtx.clearRect(0, 0, size, size);
  mmCtx.save();
  mmCtx.beginPath();
  mmCtx.arc(half, half, half - 2, 0, Math.PI * 2);
  mmCtx.clip();
  mmCtx.fillStyle = 'rgba(24, 44, 31, .95)';
  mmCtx.fillRect(0, 0, size, size);

  const px = R.pos.x;
  const pz = R.pos.z;
  const toX = (x) => half + (x - px) * scale;
  const toY = (z) => half + (z - pz) * scale;

  // 마을 광장 / 사냥터
  mmCtx.fillStyle = 'rgba(205, 184, 145, .35)';
  mmCtx.beginPath();
  mmCtx.arc(toX(0), toY(3), 11 * scale, 0, Math.PI * 2);
  mmCtx.fill();
  mmCtx.fillStyle = 'rgba(164, 144, 106, .4)';
  mmCtx.beginPath();
  mmCtx.arc(toX(0), toY(-34), 19 * scale, 0, Math.PI * 2);
  mmCtx.fill();

  // 집
  mmCtx.fillStyle = 'rgba(216, 180, 90, .55)';
  for (const o of R.world.obstacles) {
    if (o.r < 2) continue;
    mmCtx.fillRect(toX(o.x) - 2, toY(o.z) - 2, 4, 4);
  }

  // 슬라임
  for (const s of R.world.slimes) {
    if (!s.alive) continue;
    mmCtx.fillStyle = s.type === 'water' ? '#5fc8b8' : '#f07a45';
    mmCtx.beginPath();
    mmCtx.arc(toX(s.group.position.x), toY(s.group.position.z), 2.4, 0, Math.PI * 2);
    mmCtx.fill();
  }

  // 플레이어
  mmCtx.save();
  mmCtx.translate(half, half);
  mmCtx.rotate(-R.facing + Math.PI);
  mmCtx.fillStyle = '#fff3cf';
  mmCtx.beginPath();
  mmCtx.moveTo(0, -6);
  mmCtx.lineTo(4.4, 5);
  mmCtx.lineTo(0, 2.6);
  mmCtx.lineTo(-4.4, 5);
  mmCtx.closePath();
  mmCtx.fill();
  mmCtx.restore();

  mmCtx.restore();

  // 테두리 / 북쪽
  mmCtx.strokeStyle = 'rgba(216, 180, 90, .45)';
  mmCtx.lineWidth = 2;
  mmCtx.beginPath();
  mmCtx.arc(half, half, half - 2, 0, Math.PI * 2);
  mmCtx.stroke();
  mmCtx.fillStyle = 'rgba(244, 232, 204, .75)';
  mmCtx.font = 'bold 9px Pretendard, sans-serif';
  mmCtx.textAlign = 'center';
  mmCtx.fillText('북', half, 12);
}

function updateZone() {
  const z = R.pos.z < -16 ? 'field' : 'village';
  if (z === R.zone) return;
  R.zone = z;
  $('#zone-name').textContent = z === 'field' ? '변두리 · 슬라임 사냥터' : '변두리 마을';
}

// ───────── 스탯 / 메뉴 ─────────
function toggleStats() {
  const modal = $('#modal-stats');
  if (modal.classList.contains('show')) {
    modal.classList.remove('show');
    return;
  }
  renderStats();
  modal.classList.add('show');
  sfx('ui');
}

function renderStats() {
  const rows = $('#stat-rows');
  rows.innerHTML = D.STATS.map((s) => `
    <div class="stat-line">
      <div>
        <div class="stat-name">${s.name}<span style="color:${s.color};font-size:10px;margin-left:6px">${P.stats[s.key]}</span></div>
        <div class="stat-eff">${s.effect}${P.stats[s.key] > s.cap ? ' · 캡 초과분 절반' : ''}</div>
      </div>
      <div class="stat-ctl">
        <button class="stat-btn" data-key="${s.key}" data-sign="-1" ${P.stats[s.key] <= 0 ? 'disabled' : ''}>−</button>
        <span class="stat-val">${P.stats[s.key]}</span>
        <button class="stat-btn" data-key="${s.key}" data-sign="1" ${P.sp <= 0 ? 'disabled' : ''}>+</button>
      </div>
    </div>`).join('');
  $('#sp-left').textContent = P.sp;
  rows.querySelectorAll('.stat-btn').forEach((btn) => {
    btn.addEventListener('click', () => spendStat(btn.dataset.key, parseInt(btn.dataset.sign, 10)));
  });
}

async function spendStat(key, sign) {
  if (sign > 0 && P.sp <= 0) return;
  if (sign < 0 && P.stats[key] <= 0) return;
  if (P.loggedIn && !P.guest) {
    const res = await api('stat', { key, sign, points: 1 });
    if (!res.ok) { showToast(res.error || '스탯을 바꾸지 못했습니다', false, 1400); return; }
    applyPlayerState(res.player);
  } else {
    if (sign > 0) { P.stats[key] += 1; P.sp -= 1; }
    else { P.stats[key] -= 1; P.sp += 1; }
    P.derived = computeDerived();
  }
  R.hp = Math.min(R.hp, P.derived.maxHp);
  R.mp = Math.min(R.mp, P.derived.maxMp);
  sfx('ui');
  renderStats();
  updateStaticHud();
  updateHud(true);
}

function toggleMenu() {
  const modal = $('#modal-menu');
  if (modal.classList.contains('show')) { modal.classList.remove('show'); return; }
  $('#menu-info').innerHTML = `
    <div>이름 <b>${escapeHtml(P.name)}</b> · Lv.<b>${P.level}</b></div>
    <div>마도서 <b>${D.GRADES[P.grade].label}</b> · <b>${D.ATTRIBUTES[P.attr].hanja} ${D.ATTRIBUTES[P.attr].name}</b></div>
    <div>코인 <b>${fmt(P.coins)}</b> · 스탯 포인트 <b>${P.sp}</b></div>
    <div>방 <b>${P.room}</b></div>
    <div style="margin-top:6px;color:${P.guest ? '#ffb3ae' : '#9fe0b0'}">${P.guest ? '비회원 체험 — 진행이 저장되지 않습니다' : '계정 저장 중 — 이 브라우저에 저장됩니다'}</div>`;
  modal.classList.add('show');
  sfx('ui');
}

$('#btn-stats').addEventListener('click', toggleStats);
$('#btn-close-stats').addEventListener('click', () => $('#modal-stats').classList.remove('show'));
$('#btn-menu').addEventListener('click', toggleMenu);
$('#btn-resume').addEventListener('click', () => $('#modal-menu').classList.remove('show'));
$('#btn-save').addEventListener('click', async () => {
  if (P.guest) { showToast('비회원은 저장되지 않습니다', false, 1600); return; }
  const res = await sendTick();
  showToast('저장했습니다', false, 1200);
});
$('#btn-logout').addEventListener('click', async () => {
  if (P.loggedIn && !P.guest) {
    try { await api('logout', {}); } catch (e) {}
    storeRemove('cg_token');
  }
  Net.token = '';
  P.loggedIn = false;
  P.guest = false;
  R.running = false;
  stage = null;
  R.world = null;
  $('#modal-menu').classList.remove('show');
  showScreen('login');
});

// 탭을 닫거나 가려질 때 마지막 상태 저장
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && R.running && P.loggedIn && !P.guest) {
    sendTick();
  }
});
window.addEventListener('pagehide', () => {
  if (R.running && P.loggedIn && !P.guest) {
    try {
      Net.tick({ seq: ++R.seq, pos: { x: R.pos.x, z: R.pos.z }, yaw: R.yaw, hp: R.hp, mp: R.mp, kills: R.kills });
      R.kills = [];
    } catch (e) {}
  }
});

// ───────── 진단 · 테스트용 ─────────
// 지금 상태를 읽어 볼 수 있게 열어만 둔다 (게임 로직은 이 객체를 쓰지 않는다).
window.CG = { R, P, Draw, D, state: () => ({ posY: R.posY, velY: R.velY, yaw: R.yaw, pitch: R.pitch, facing: R.facing, turn: R.turn, shiftLock: R.shiftLock, x: R.pos.x, z: R.pos.z, running: R.running, compat: compatMode }) };

// ───────── 부팅 ─────────
// 인라인 부트스트랩이 준비 전에 받아 둔 탭을 넘겨받는다(없으면 그냥 지나간다).
function gameReady(entered) {
  const S = window.CG_START;
  if (!S) return;
  S.ready();
  const pending = S.take();
  if (entered) return;
  if (pending === 'guest') startGuest();
  else if (pending === 'auth') doAuth();
}

(async function boot() {
  $('#boot').classList.add('show');
  try {
    if (Net.token) {
      const res = await api('me');
      if (res.ok) {
        P.loggedIn = true;
        P.guest = false;
        P.username = res.username;
        if (res.char) {
          $('#boot').classList.remove('show');
          enterWorld(res.char);
          gameReady(true);
          return;
        }
        // 계정은 있지만 아직 마도서를 받지 않음
        $('#boot').classList.remove('show');
        gameReady(true);
        startIntro();
        return;
      }
      if (res.error === '로그인이 필요합니다.') {
        storeRemove('cg_token');
        Net.token = '';
      }
    }
  } catch (e) {
    // 서버에 닿지 못하면 로그인 화면으로
  }
  $('#boot').classList.remove('show');
  showScreen('login');
  gameReady(false);
})();
