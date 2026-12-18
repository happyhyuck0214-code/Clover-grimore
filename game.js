// 클로버 그리모어 — 1차 플레이 슬라이스 클라이언트
// 기획서 18.1: 플레이어 상태는 서버가 소유, 클라이언트는 입력과 표시만 한다.
// 이 파일의 Net.tick()이 매 초 정본 상태를 받아오는 자리이고, 파티 협동이 붙으면
// 이 호출이 WebSocket push로 바뀐다. (ARCHITECTURE.md 참고)
import * as THREE from './three.module.js';
import { createRenderer, World, Intro, Preview } from './engine.js';
import * as E2 from './engine2d.js';
import * as D from './data.js';
import { localApi } from './local-api.js';
import { Sound } from './audio.js';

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
const Net = {
  token: storeGet('cg_token') || '',
  async call(path, body) {
    // 웹 버전(GitHub Pages)에는 Flask 서버가 없다. api/*는 local-api.js가 브라우저
    // localStorage 안에서 서버(app.py)와 같은 규칙으로 판정해서 돌려준다.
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
  joy: { x: 0, y: 0, active: false, mag: 0 },
  yaw: Math.PI,       // 시점 목표 각도 (입력이 바로 바꾼다)
  camYaw: Math.PI,    // 화면이 실제로 따라가는 각도 (부드러운 감속)
  pitch: 0.34,
  camPitch: 0.34,
  dist: 8.2,
  pos: new THREE.Vector3(0, 0, 6),
  facing: Math.PI,
  turn: Math.PI,
  moveMag: 0,
  posY: 0,          // 점프 높이 (지면 = 0)
  velY: 0,          // 수직 속도
  jumpHeld: false,  // Space·점프 버튼을 누르고 있는가 (로블록스식 연속 점프)
  jumpsLeft: 1,     // 공중에서 한 번 더 (더블 점프)
  jumpCooldown: 0,  // 착지 직후 아주 짧은 숨고르기 (연속 점프가 기계처럼 튀지 않게)
  attackHeld: false, // 공격 버튼을 누르고 있는가 (쿨다운마다 자동 연사)
  jumpLock: false,  // (예약) 점프 입력 잠금
  wasAir: false,
  shiftLock: false, // 시프트락 켜짐
  pointerLock: false,
  hp: 100,
  mp: 100,
  cds: { s1: 0, s2: 0, q: 0, basic: 0 },
  dashTime: 0,
  dashDir: new THREE.Vector3(0, 0, -1),
  iframe: 0,
  castPose: 0,
  atkPose: 0,
  target: null,     // 자동 조준이 잡은 적 (표시용)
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

// ───────── 퀘스트 · 튜토리얼 · 길안내 화살표 (2026-12-18) ─────────
const TUT_KEY = 'cg_tutorial_v1';
const QUEST_KEY = 'cg_quest_v1';
const ARROW_KEY = 'cg_arrow_v1';

const Q = {
  id: D.QUEST_CHAIN[0],
  progress: 0,
  done: false,
  claimed: {},          // 퀘스트 id -> 받은 횟수 (서버가 정본, 게스트는 로컬)
  arrow: storeGet(ARROW_KEY) !== '0',
  charKey: '',
  busy: false,          // 보상 요청이 서버 응답을 기다리는 중
};
const Tut = { open: false, step: 0 };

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

// ───────── 사운드 ─────────
// BGM·효과음은 전부 audio.js가 WebAudio로 합성한다 (오디오 파일 없음).
// 첫 입력에서 잠금이 풀리고, 그때부터 BGM이 흐른다 — audio.js의 armUnlock().
function sfx(kind, opts) { return Sound.play(kind, opts); }

// ───────── 렌더 루프 ─────────
function resize() {
  if (!renderer) return;
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  renderer.setSize(w, h, false);
}

function frame(now) {
  // 프레임이 느린 기기(소프트웨어 렌더·저사양 폰)에서도 게임 시간이 실제 시간과 어긋나지 않게,
  // 긴 프레임은 잘게 나눠 여러 번 시뮬레이션한다. (예전에는 dt를 0.05로 자르느라
  // 20fps 기기에서 점프·이동이 절반 속도로 느려졌다)
  const raw = Math.max(0.0001, (now - lastFrame) / 1000);
  lastFrame = now;
  const dt = Math.min(0.16, raw);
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
        const steps = Math.max(1, Math.min(5, Math.ceil(dt / 0.034)));
        const sub = dt / steps;
        for (let i = 0; i < steps; i++) updateGame(sub);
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
  sfx('drawOpen');
  Sound.startMusic('village');   // 도입부터 마을 BGM이 깔린다 (첫 입력에서 잠금이 풀린다)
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
    const five = !!g.nullifyOnly;
    body.innerHTML = `
      <div class="reveal">
        <div class="grade-big" style="color:${g.color};text-shadow:0 0 30px ${g.glow}">${g.label}</div>
        <div class="grade-hint">${g.hint}</div>
        <div class="grade-stats">
          <span class="stat-pill">최대 마나 <b>${g.mana}</b></span>
          <span class="stat-pill">마법 위력 <b>×${g.power}</b></span>
        </div>
        ${five ? '<div class="nullify-note">다섯 번째 잎이 돋았다 — 이 책은 속성을 갖지 않고 <b>무효화(안티 매직)</b>만을 담는다.</div>' : ''}
      </div>
      <button class="btn btn-primary ${five ? 'btn-nullify' : ''}" id="d-attr" style="margin-top:14px">${five ? '무효화 깨우기' : '속성 뽑기'}</button>
      <p class="fine">세잎 84% · 네잎 14% · 다섯잎 2%. 등급은 출발선이다 — 세잎도 마법제에 닿을 수 있다.</p>`;
    $('#d-attr').addEventListener('click', rollAttribute);
  } else if (Draw.step === 2) {
    const a = D.attrOf(Draw.attr);
    const rarity = D.rarityLabel(a.id);
    body.innerHTML = `
      <div class="attr-spin">
        <div class="hanja-wheel landed" style="color:${a.color};border-color:${a.color};box-shadow:0 0 40px ${hexA(a.glow || a.color, .5)}">${a.hanja}</div>
        <div class="grade-big" style="font-size:26px;margin-top:10px;color:${a.color}">${a.name}</div>
        <div class="attr-tags"><span class="rarity ${a.upper ? 'upper' : ''} ${a.nullify ? 'null' : ''}">${rarity}</span><span class="attr-line">${D.lineLabel(a.id)}</span></div>
      </div>
      ${a.nullify ? `<div class="nullify-note">무효화는 데미지 대신 상대의 마법을 끊는 마법이다. 이 슬라이스에서는 검붉은 반마법 참격으로 적을 벤다.</div>` : ''}
      <div class="skill-preview">
        ${a.skills.map((s, i) => `
          <div class="skill-row">
            <span class="skill-keycap">${i + 1}</span>
            <span class="skill-txt"><b>${s.name}</b><span class="temp">임시 이름</span><br>${s.desc}</span>
          </div>`).join('')}
      </div>
      <button class="btn btn-primary ${a.nullify ? 'btn-nullify' : ''}" id="d-name" style="margin-top:14px">이름 짓기</button>`;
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
    const a = D.attrOf(Draw.attr);
    body.innerHTML = `
      <p class="step-note">원로 사서가 고개를 끄덕인다. 이제 되돌릴 수 없다.</p>
      <div class="final-list">
        <div class="final-row"><span>등급</span><b style="color:${g.color}">${g.label}</b></div>
        <div class="final-row"><span>속성</span><b style="color:${a.color}">${a.hanja} ${a.name}</b></div>
        <div class="final-row"><span>분류</span><b>${D.rarityLabel(a.id)}</b></div>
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
  sfx('drawOpen');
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
      const rolled = D.rollBook();
      grade = rolled.grade;
      attr = rolled.attr;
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
  const a = D.attrOf(Draw.attr);
  sfx(a.nullify ? 'nullify' : 'cast', { attr: Draw.attr });
  const body = $('#draw-body');
  if (a.nullify) $('#scr-draw').classList.add('nullify-mode');
  body.innerHTML = `
    <div class="attr-spin">
      <div class="hanja-wheel rolling" id="wheel">${a.hanja}</div>
      <div class="grade-hint" style="margin-top:10px">${a.nullify ? '다섯잎 — 무효화가 깨어난다' : '사원소 · 파생 · 특수 · 상위 34종에서 뽑는다'}</div>
    </div>`;
  const wheel = $('#wheel');
  const pool = D.ATTR_POOL;
  const spin = setInterval(() => {
    const pick = D.attrOf(pool[Math.floor(Math.random() * pool.length)]);
    wheel.textContent = pick.hanja;
    wheel.style.color = pick.color;
    wheel.style.borderColor = pick.color;
  }, a.nullify ? 44 : 70);
  await sleep(a.nullify ? 2200 : 1750);
  clearInterval(spin);
  wheel.classList.remove('rolling');
  wheel.classList.add('landed');
  wheel.textContent = a.hanja;
  wheel.style.color = a.color;
  wheel.style.borderColor = a.color;
  wheel.style.boxShadow = `0 0 46px ${hexA(a.glow || a.color, .6)}`;
  // 속성 확정 — 속성 계열 시전음 + 등급별 뽑기 연출음
  sfx(a.nullify ? 'nullify' : 'cast', { attr: Draw.attr });
  sfx(Draw.grade === 'daseotip' ? 'drawDaseotip' : Draw.grade === 'neip' ? 'drawNeip' : 'drawSeip');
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
    // 타격음은 지금 쓰는 속성에 따라 질감이 달라지고, 상성 우위면 한 겹 더 날카롭다
    sfx('hit', { attr: P.attr, weak: mult > 1 });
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
  Sound.startMusic('village');
  $('#zone-name').textContent = '변두리 마을';
  updateStaticHud();
  updateHud(true);
  R.zone = 'village';
  questRestore(char.quests || null);
  showToast(`${P.name} — ${D.GRADES[P.grade].label} · ${D.attrOf(P.attr).hanja} ${D.attrOf(P.attr).name}`, false, 2600);
  setTimeout(() => showToast('WASD 이동 · Space 점프 · Shift 시프트락 · 클릭/공격 · 1·2 스킬 · Q 대시', false, 2800), 2700);
  if (P.guest) setTimeout(() => showToast('비회원 체험 — 이 화면을 닫으면 진행이 저장되지 않습니다', false, 3600), 6100);
  // 처음 온 사람에게는 초보자 튜토리얼을 띄운다 (건너뛰기·완료하면 localStorage에 남아 다시 안 뜬다)
  if (!tutorialDone()) setTimeout(() => { if (R.running && stage && stage.type === 'world' && !tutorialDone()) openTutorial(0); }, 700);
  lastFrame = performance.now();
  // 비회원은 서버에 올릴 것이 없다 — 부르면 401만 남는다
  if (P.loggedIn && !P.guest) Net.tick({ seq: 0, pos: { x: R.pos.x, z: R.pos.z }, yaw: R.yaw, hp: R.hp, mp: R.mp, kills: [] }).catch(() => {});
}


// ───────── 입력 ─────────
const MOVE_KEYS = { KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd', ArrowUp: 'w', ArrowLeft: 'a', ArrowDown: 's', ArrowRight: 'd' };

// 로블록스식 점프 수치 — 가볍고 경쾌하게 뜨는 느낌 (체공 약 0.7초, 높이 약 1.6)
const JUMP_VEL = 9.2;
const GRAVITY = 26;

function tryJump(isTap = false) {
  if (!R.running || R.dead) return;
  R.jumpTries = (R.jumpTries || 0) + 1;
  const grounded = R.posY <= 0.001 && R.velY <= 0;
  if (grounded) {
    R.velY = JUMP_VEL;
    R.posY = 0.0001;
    R.jumpsLeft = 1;   // 공중에서 한 번 더 (더블 점프)
    R.jumpCooldown = 0;
    sfx('jump');
    if (R.world && R.world.burst) R.world.burst(new THREE.Vector3(R.pos.x, 0.12, R.pos.z), '#e8f4d8', 5, 1.6);
    return;
  }
  // 누르고 있는 것만으로는 공중 점프가 나가지 않는다 — 새로 톡 누를 때만
  if (isTap && R.jumpsLeft > 0) {
    R.jumpsLeft -= 1;
    R.velY = JUMP_VEL * 0.92;
    R.posY = Math.max(R.posY, 0.02);
    sfx('doubleJump');
    if (R.world && R.world.burst) R.world.burst(new THREE.Vector3(R.pos.x, R.posY + 0.2, R.pos.z), '#ffffff', 8, 2.4);
  }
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
  // Space = 점프 (톡 누르면 공중에서 한 번 더, 누르고 있으면 착지 즉시 다시 뛴다).
  // 기본 공격은 마우스 클릭/공격 버튼이다.
  if (e.code === 'Space') { R.jumpHeld = true; tryJump(true); e.preventDefault(); return; }
  if (e.code === 'KeyF') { R.attackHeld = true; basicAttack(); e.preventDefault(); return; }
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
  if (e.code === 'KeyF') R.attackHeld = false;
});
// 창을 잃으면 눌린 키를 모두 뗀 것으로 본다 — Space가 붙어 있으면 계속 점프하게 된다
window.addEventListener('blur', () => {
  for (const k of Object.keys(R.keys)) R.keys[k] = false;
  R.jumpHeld = false;
  R.attackHeld = false;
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
    if (wasTap) basicAttack();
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
const JOY_RADIUS = 66;   // 손가락이 중심에서 움직일 수 있는 반경(px) = 최대 속도
const JOY_DEAD = 0.10;   // 중앙 데드존 — 손떨림으로 서지 않게 (작게 잡아 반응을 살린다)
let joyId = null;
let joyCx = 0, joyCy = 0;

function joyStart(e) {
  if (joyId !== null || e.pointerType === 'mouse') return;
  joyId = e.pointerId;
  joyCx = e.clientX;
  joyCy = e.clientY;
  const size = joyEl.offsetWidth || 150;
  joyEl.style.left = (joyCx - size / 2) + 'px';
  joyEl.style.top = (joyCy - size / 2) + 'px';
  joyEl.style.bottom = 'auto';
  joyEl.classList.add('active');
  joyEl.classList.remove('pushed');
  R.joy.active = false;
  R.joy.x = 0;
  R.joy.y = 0;
  R.joy.mag = 0;
  knob.style.transform = 'translate(0,0)';
  try { moveZone.setPointerCapture?.(e.pointerId); } catch (err) { /* 이미 끝난 포인터 */ }
  e.preventDefault();
}
function joyMove(e) {
  if (e.pointerId !== joyId) return;
  const dx = (e.clientX - joyCx) / JOY_RADIUS;
  const dy = (e.clientY - joyCy) / JOY_RADIUS;
  const len = Math.hypot(dx, dy);
  const nx = len > 0.0001 ? dx / len : 0;
  const ny = len > 0.0001 ? dy / len : 0;
  // 데드존을 뺀 나머지를 0~1로 펼친다 — 손가락을 조금만 움직여도 바로 걷기 시작한다.
  let mag = Math.min(1, len);
  if (mag < JOY_DEAD) mag = 0;
  else mag = Math.pow((mag - JOY_DEAD) / (1 - JOY_DEAD), 1.12);
  R.joy.active = mag > 0.001;
  R.joy.x = nx * mag;
  R.joy.y = ny * mag;
  R.joy.mag = mag;
  knob.style.transform = `translate(${nx * Math.min(len, 1) * 40}px, ${ny * Math.min(len, 1) * 40}px)`;
  joyEl.classList.toggle('pushed', mag > 0.72);
  e.preventDefault();
}
function joyEnd(e) {
  if (e.pointerId !== joyId) return;
  joyId = null;
  R.joy.active = false;
  R.joy.x = 0;
  R.joy.y = 0;
  R.joy.mag = 0;
  knob.style.transform = 'translate(0,0)';
  joyEl.classList.remove('active');
  joyEl.classList.remove('pushed');
  joyEl.style.left = '';
  joyEl.style.top = '';
  joyEl.style.bottom = '';
}
moveZone.addEventListener('pointerdown', joyStart);
moveZone.addEventListener('pointermove', joyMove);
moveZone.addEventListener('pointerup', joyEnd);
moveZone.addEventListener('pointercancel', joyEnd);
// 손가락이 조이스틱 영역 바깥으로 나가도 놓치지 않는다
window.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) joyMove(e); }, { passive: false });
window.addEventListener('pointerup', (e) => { if (e.pointerId === joyId) joyEnd(e); });
window.addEventListener('pointercancel', (e) => { if (e.pointerId === joyId) joyEnd(e); });

if ('ontouchstart' in window || navigator.maxTouchPoints > 0) document.body.classList.add('touch');

$('#btn-skill1').addEventListener('click', () => useSkill(1));
$('#btn-skill2').addEventListener('click', () => useSkill(2));
$('#btn-dash').addEventListener('click', dash);
$('#slot-1').addEventListener('click', () => useSkill(1));
$('#slot-2').addEventListener('click', () => useSkill(2));
$('#slot-q').addEventListener('click', dash);

// 점프 버튼 — 톡 누르면 공중에서 한 번 더(더블 점프), 누르고 있으면 착지 즉시 다시 뛴다
const jumpBtn = $('#btn-jump');
if (jumpBtn) {
  const jumpDown = (e) => {
    e.preventDefault();
    R.jumpHeld = true;
    jumpBtn.classList.add('on');
    tryJump(true);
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

// 공격 버튼 — 오른손 엄지 자리. 누르고 있으면 쿨다운마다 계속 나간다
const atkBtn = $('#btn-attack');
if (atkBtn) {
  const atkDown = (e) => {
    e.preventDefault();
    R.attackHeld = true;
    atkBtn.classList.add('on');
    basicAttack();
  };
  const atkUp = () => {
    R.attackHeld = false;
    atkBtn.classList.remove('on');
  };
  atkBtn.addEventListener('pointerdown', atkDown);
  atkBtn.addEventListener('pointerup', atkUp);
  atkBtn.addEventListener('pointercancel', atkUp);
  atkBtn.addEventListener('pointerleave', atkUp);
  atkBtn.addEventListener('contextmenu', (e) => e.preventDefault());
}

// 시프트락 토글 버튼 (모바일·PC 공용)
const shiftBtn = $('#btn-shiftlock');
if (shiftBtn) {
  shiftBtn.addEventListener('click', () => toggleShiftLock());
  shiftBtn.setAttribute('aria-pressed', 'false');
}

// ───────── 게임 루프 ─────────
const clock = new THREE.Clock();

function resolveCollisions(pos) {
  const world = R.world;
  const R_PAD = 0.34;
  for (const ob of world.obstacles) {
    if (ob.hw) {
      // 돌려 놓은 네모 건물: 로컬 좌표로 바꿔 가장 얇게 겹친 축으로 밀어낸다.
      // 이렇게 하면 벽에 부딪혀도 미끄러져서(false) 앞으로 나아가던 방향이 살아 있다.
      const c = Math.cos(ob.rot || 0);
      const s = Math.sin(ob.rot || 0);
      const dx = pos.x - ob.x;
      const dz = pos.z - ob.z;
      const lx = dx * c + dz * s;
      const lz = -dx * s + dz * c;
      const ex = ob.hw + R_PAD;
      const ez = ob.hd + R_PAD;
      if (Math.abs(lx) < ex && Math.abs(lz) < ez) {
        const ox = ex - Math.abs(lx);
        const oz = ez - Math.abs(lz);
        let nlx = lx;
        let nlz = lz;
        if (ox < oz) nlx = (lx < 0 ? -1 : 1) * ex;
        else nlz = (lz < 0 ? -1 : 1) * ez;
        pos.x = ob.x + (nlx * c - nlz * s);
        pos.z = ob.z + (nlx * s + nlz * c);
      }
    } else {
      const dx = pos.x - ob.x;
      const dz = pos.z - ob.z;
      const d = Math.hypot(dx, dz);
      const rr = ob.r + R_PAD * 0.5;
      if (d < rr && d > 0.0001) {
        pos.x = ob.x + (dx / d) * rr;
        pos.z = ob.z + (dz / d) * rr;
      }
    }
  }
}

// 가까운 적 자동 조준 — 시점 정면 콘 안에서 각도·거리·등급으로 고른다
function pickTarget(maxDist = 19, coneDot = 0.28) {
  const world = R.world;
  if (!world || !world.slimes) return null;
  const fx = Math.sin(R.yaw);
  const fz = Math.cos(R.yaw);
  let best = null;
  let bestScore = -Infinity;
  for (const s of world.slimes) {
    if (!s.alive) continue;
    const dx = s.group.position.x - R.pos.x;
    const dz = s.group.position.z - R.pos.z;
    const d = Math.hypot(dx, dz) || 0.001;
    if (d > maxDist) continue;
    const dot = (dx * fx + dz * fz) / d;
    if (dot < coneDot) continue;
    const bonus = s.variant === 'king' ? 0.4 : s.variant === 'elite' ? 0.22 : 0;
    const score = dot * 2.4 - d * 0.055 + bonus;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return best;
}

function updateGame(dt) {
  const world = R.world;
  if (!world) return;

  // 쿨다운
  for (const k of Object.keys(R.cds)) R.cds[k] = Math.max(0, R.cds[k] - dt);
  if (R.castPose > 0) R.castPose = Math.max(0, R.castPose - dt * 3.6);
  if (R.atkPose > 0) R.atkPose = Math.max(0, R.atkPose - dt * 7);
  if (R.iframe > 0) R.iframe = Math.max(0, R.iframe - dt);
  if (R.attackHeld && !R.dead) basicAttack();

  // ── 점프 ── 누르고 있으면 착지하는 순간 다시 뛰고, 공중에서 톡 누르면 더블 점프
  if (R.jumpCooldown > 0) R.jumpCooldown = Math.max(0, R.jumpCooldown - dt);
  if (R.jumpHeld && !R.dead && R.posY <= 0.001 && R.velY <= 0 && R.jumpCooldown <= 0) tryJump(false);
  if (R.posY > 0.001 || R.velY > 0) {
    R.velY -= GRAVITY * dt;
    R.posY += R.velY * dt;
    if (R.posY <= 0) {
      if (R.velY < -4) { sfx('land'); if (world.burst) world.burst(new THREE.Vector3(R.pos.x, 0.12, R.pos.z), '#e0f0d0', 6, 2.0); }
      R.posY = 0;
      R.velY = 0;
      R.jumpsLeft = 1;
      R.jumpCooldown = 0.12;
    }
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
    R.facing = angleLerp(R.facing, R.turn, 1 - Math.exp(-16 * dt));
  }

  const speed = 5.6 * (P.derived ? P.derived.moveMul : 1);
  if (R.dashTime > 0) {
    R.dashTime -= dt;
    R.pos.addScaledVector(R.dashDir, 17 * dt);
    // 잔상
    if (world.burst && Math.random() < 0.6) world.burst(new THREE.Vector3(R.pos.x, 0.6 + R.posY, R.pos.z), '#dff4ff', 2, 0.8);
  } else if (moving) {
    R.pos.addScaledVector(dir, speed * mag * dt);
  }

  // 경계와 건물·나무 충돌 (미끄러지는 충돌)
  R.pos.x = clamp(R.pos.x, -50, 50);
  R.pos.z = clamp(R.pos.z, -50, 50);
  resolveCollisions(R.pos);

  // 발소리 — 실제로 움직인 거리로만 운다 (제자리에서 나지 않게)
  if (moving && R.dashTime <= 0 && R.posY <= 0.02) {
    R.stepAcc = (R.stepAcc || 0) + speed * mag * dt;
    const stride = 0.95 - 0.25 * mag;   // 천천히 걸으면 간격이 길고, 달리면 짧다
    if (R.stepAcc >= stride) {
      R.stepAcc = 0;
      R.stepSide = -(R.stepSide || 1);  // 좌우로 번갈아
      sfx(mag > 0.62 ? 'stepRun' : 'step', { vol: 0.55 + 0.45 * mag, pan: R.stepSide * 0.18 });
    }
  } else {
    R.stepAcc = 0;
  }

  // 시점도 부드럽게 따라간다 (드래그가 뚝뚝 끊기지 않게)
  const camK = 1 - Math.exp(-20 * dt);
  R.camYaw = angleLerp(R.camYaw, R.yaw, camK);
  R.camPitch += (R.pitch - R.camPitch) * camK;

  if (!R.dead) {
    world.setPlayerPosition(R.pos.x, R.pos.z, R.facing, moving || R.dashTime > 0, R.posY, {
      speed: R.dashTime > 0 ? 1.25 : mag,
      vy: R.velY,
      dash: R.dashTime > 0,
      cast: R.castPose,
      attack: R.atkPose,
    });
    world.alive = true;
  }

  // 재생
  R.mp = Math.min(P.derived.maxMp, R.mp + 4.5 * P.derived.manaRegen * dt);
  R.hp = Math.min(P.derived.maxHp, R.hp + 1.4 * dt);

  world.update(dt);
  world.updateCamera(world.camera, R.camYaw, R.camPitch, R.dist, R.shiftLock, dt);

  // 자동 조준 대상 (십자선 표시에 쓴다)
  R.target = pickTarget();
  const crosshair = $('#crosshair');
  if (crosshair) crosshair.classList.toggle('locked', !!R.target);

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
  updateQuestArrow();
}

async function sendTick(claim) {
  if (R.tickBusy) return null;
  R.tickBusy = true;
  const kills = R.kills;
  R.kills = [];
  try {
    const body = {
      seq: ++R.seq,
      pos: { x: R.pos.x, z: R.pos.z },
      yaw: R.yaw,
      hp: Math.max(0, R.hp),
      mp: Math.max(0, R.mp),
      kills,
    };
    if (claim) body.claim = claim;
    if (Q.id && D.questOf(Q.id)) {
      body.quest = { id: Q.id, progress: Q.progress, done: !!Q.done };
    }
    const res = await Net.tick(body);
    if (res && res.ok && res.player) {
      const before = { level: P.level, coins: P.coins };
      applyPlayerState(res.player);
      // 서버가 판정한 레벨업(퀘스트 보상 등) — 표시는 클라이언트 예측이 먼저 하는 처치와 달리 여기서 울린다
      if (P.level > before.level) {
        R.hp = P.derived.maxHp;
        R.mp = P.derived.maxMp;
        sfx('level');
        const badge = $('#sp-badge');
        if (badge) { badge.hidden = false; badge.textContent = P.sp; }
        if (R.world) {
          if (R.world.burst) R.world.burst(new THREE.Vector3(R.pos.x, 1.2, R.pos.z), '#ffe9a8', 24, 4.2);
          if (R.world.addShake) R.world.addShake(0.25);
        }
      }
      if (res.room) R.world.setRemotePlayers(res.room.players || []);
      updateStaticHud();
      updateHud(true);
    } else if (res && res.error === '로그인이 필요합니다.') {
      return res;
    } else {
      // 실패하면 처치를 다음 tick에 다시 넘긴다
      R.kills = kills.concat(R.kills);
    }
    return res;
  } catch (e) {
    R.kills = kills.concat(R.kills);
    return null;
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
  const a = D.attrOf(P.attr);
  const base = n === 1 ? 15 : 28;
  const dmg = base * P.derived.magMul * P.derived.power;
  R.mp -= cost;
  R.castPose = 0.9;

  const origin = new THREE.Vector3(R.pos.x, 1.15, R.pos.z);
  if (n === 1) {
    const dir = aimDirection();
    origin.addScaledVector(dir, 0.55);
    R.world.castBolt(origin, dir, P.attr, dmg, 27, 0.28, null, 'skill');
    R.cds.s1 = 1.0 * P.derived.cdMul;
  } else {
    R.world.castNova(new THREE.Vector3(R.pos.x, 0, R.pos.z), P.attr, dmg, 5.4, null, 'skill');
    R.cds.s2 = 3.2 * P.derived.cdMul;
  }
  R.world.playCast(n);
  sfx(a.nullify ? 'nullify' : 'cast', { attr: P.attr });
  if (R.world.addShake) R.world.addShake(n === 2 ? 0.4 : 0.12);
  updateSkillBar();
}

function basicAttack() {
  if (!R.running || R.dead) return;
  if (R.cds.basic > 0) return;
  R.cds.basic = 0.4;
  R.atkPose = 0.55;
  const dmg = 7.5 * P.derived.atkMul * P.derived.power;
  const dir = aimDirection();
  const origin = new THREE.Vector3(R.pos.x, 1.15, R.pos.z).addScaledVector(dir, 0.5);
  R.world.castBolt(origin, dir, P.attr, dmg, 31, 0.19, '#ffe6b0', 'attack');
  sfx('attack', { attr: P.attr });
}

// 시점 정면의 가까운 적에게 자연스럽게 조준한다 (모바일·PC 공통).
// 적이 없으면 카메라 정면 그대로.
function aimDirection() {
  const fwd = new THREE.Vector3(Math.sin(R.yaw), 0, Math.cos(R.yaw)).normalize();
  const target = R.target || pickTarget(19, 0.2);
  if (!target) return fwd;
  const dx = target.group.position.x - R.pos.x;
  const dz = target.group.position.z - R.pos.z;
  const dir = new THREE.Vector3(dx, 0, dz);
  if (dir.lengthSq() < 0.0001) return fwd;
  return dir.normalize();
}

function dash() {
  if (!R.running || R.dead) return;
  if (R.cds.q > 0) return;
  R.cds.q = 4.0 * P.derived.cdMul;
  R.dashTime = 0.2;
  R.iframe = 0.26;   // 대시 중에는 잠깐 맞지 않는다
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
  if (R.world.addShake) R.world.addShake(0.1);
}

function onSlimeDie(slime) {
  R.kills.push({ level: slime.level });
  const bonus = slime.variant === 'king' ? 3 : slime.variant === 'elite' ? 1.6 : 1;
  const xpGain = Math.round(20 * slime.level * bonus);
  const coinGain = Math.round((6 + slime.level * 6) * bonus);
  P.xp += xpGain;
  P.coins += coinGain;
  // 처치음 — 보통/엘리트/왕을 다르게
  sfx(slime.variant === 'king' ? 'killKing' : slime.variant === 'elite' ? 'killElite' : 'kill');
  sfx('coin', { delay: 0.09 });
  showDamage(slime.group.position.clone().setY(1.1), '+' + coinGain, 1, true);
  if (slime.variant === 'king') showToast('슬라임 왕을 쓰러뜨렸다!', true, 2000);
  else if (slime.variant === 'elite') showToast('엘리트 슬라임 처치', false, 1200);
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
    if (R.world) {
      if (R.world.burst) R.world.burst(new THREE.Vector3(R.pos.x, 1.2, R.pos.z), '#ffe9a8', 24, 4.2);
      if (R.world.addShake) R.world.addShake(0.25);
    }
  }
  updateStaticHud();
  updateSkillBar();
  questOnKill(slime);
}

function hurtPlayer(dmg) {
  if (R.dead || R.iframe > 0) return;
  R.hp = Math.max(0, R.hp - dmg);
  sfx('hurt');
  if (R.world && R.world.addShake) R.world.addShake(0.3);
  const el = document.createElement('div');
  el.className = 'dmg hurt';
  el.textContent = '-' + Math.round(dmg);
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
    if (P.loggedIn && !P.guest) sendTick();   // 비회원은 올릴 곳이 없다(401만 남는다)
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
  const a = D.attrOf(P.attr);
  $('#s1-hanja').textContent = a.hanja;
  $('#s1-hanja').style.color = a.color;
  $('#s2-hanja').textContent = a.hanja;
  $('#s2-hanja').style.color = a.color;
  $('#s1-name').textContent = a.skills[0].name;
  $('#s2-name').textContent = a.skills[1].name;
  const cdMul = P.derived ? P.derived.cdMul : 1;
  setCd($('#s1-cd'), R.cds.s1, 1.0 * cdMul);
  setCd($('#s2-cd'), R.cds.s2, 3.2 * cdMul);
  setCd($('#q-cd'), R.cds.q, 4.0 * cdMul);
  // 터치 버튼에도 같은 쿨다운을 시계방향으로 덮는다
  setCdTouch($('#btn-skill1'), R.cds.s1, 1.0 * cdMul);
  setCdTouch($('#btn-skill2'), R.cds.s2, 3.2 * cdMul);
  setCdTouch($('#btn-dash'), R.cds.q, 4.0 * cdMul);
}

function setCdTouch(el, left, total) {
  if (!el) return;
  if (left <= 0.01) {
    el.classList.remove('cd-on');
    el.style.setProperty('--p', '0%');
    return;
  }
  el.classList.add('cd-on');
  el.style.setProperty('--p', Math.min(100, (left / total) * 100) + '%');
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

  // 퀘스트 목표 (길안내 화살표가 켜져 있을 때만) — 미니맵에도 금빛 마름모로 띄운다
  if (Q.arrow) {
    const tgt = questTarget();
    if (tgt) {
      mmCtx.save();
      mmCtx.translate(toX(tgt.x), toY(tgt.z));
      mmCtx.rotate(Math.PI / 4);
      mmCtx.fillStyle = '#ffe08a';
      mmCtx.strokeStyle = 'rgba(30, 20, 5, .85)';
      mmCtx.lineWidth = 1.5;
      mmCtx.fillRect(-3.6, -3.6, 7.2, 7.2);
      mmCtx.strokeRect(-3.6, -3.6, 7.2, 7.2);
      mmCtx.restore();
    }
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
  // 사냥터에서는 BGM에 낮은 박동이 더해진다 (같은 곡, 다른 기분)
  Sound.setScene(z);
  questOnReach(z);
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
    <div>마도서 <b>${D.GRADES[P.grade].label}</b> · <b>${D.attrOf(P.attr).hanja} ${D.attrOf(P.attr).name}</b></div>
    <div>코인 <b>${fmt(P.coins)}</b> · 스탯 포인트 <b>${P.sp}</b></div>
    <div>방 <b>${P.room}</b></div>
    <div style="margin-top:6px;color:${P.guest ? '#ffb3ae' : '#9fe0b0'}">${P.guest ? '비회원 체험 — 진행이 저장되지 않습니다' : '계정 저장 중 — 이 브라우저에 저장됩니다'}</div>`;
  modal.classList.add('show');
  sfx('ui');
}

$('#btn-stats').addEventListener('click', toggleStats);
$('#btn-close-stats').addEventListener('click', () => $('#modal-stats').classList.remove('show'));
$('#btn-menu').addEventListener('click', toggleMenu);
// ───────── 소리 ─────────
// HUD의 한 버튼은 '모두 끄기/켜기', 메뉴 안에는 배경음악·효과음을 따로 둔다.
// 설정은 localStorage(cg_sound)에 남아 다음에 열 때도 유지된다.
function updateSoundUi() {
  const musicBtn = $('#btn-music');
  const sfxBtn = $('#btn-sfx');
  const hudBtn = $('#btn-sound');
  if (musicBtn) {
    musicBtn.setAttribute('aria-pressed', Sound.musicOn ? 'true' : 'false');
    musicBtn.textContent = Sound.musicOn ? '켜짐' : '꺼짐';
  }
  if (sfxBtn) {
    sfxBtn.setAttribute('aria-pressed', Sound.sfxOn ? 'true' : 'false');
    sfxBtn.textContent = Sound.sfxOn ? '켜짐' : '꺼짐';
  }
  if (hudBtn) {
    const on = Sound.musicOn || Sound.sfxOn;
    hudBtn.textContent = on ? '🔊' : '🔇';
    hudBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    hudBtn.title = on ? '소리 끄기' : '소리 켜기';
    hudBtn.classList.toggle('off', !on);
  }
}

function toggleSoundAll() {
  const on = Sound.musicOn || Sound.sfxOn;
  Sound.setMusic(!on);
  Sound.setSfx(!on);
  updateSoundUi();
}

$('#btn-sound').addEventListener('click', toggleSoundAll);
$('#btn-music').addEventListener('click', () => { Sound.setMusic(!Sound.musicOn); updateSoundUi(); });
$('#btn-sfx').addEventListener('click', () => { Sound.setSfx(!Sound.sfxOn); updateSoundUi(); });
updateSoundUi();

  $('#btn-resume').addEventListener('click', () => $('#modal-menu').classList.remove('show'));
$('#btn-tutorial').addEventListener('click', () => {
  $('#modal-menu').classList.remove('show');
  openTutorial(0);
});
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
  closeTutorial(false);
  // 로그인 화면에서는 곡을 멈춘다 (다시 시작하면 도입에서 이어서 흐른다)
  Sound.stopMusic(0.8);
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

// ───────── 퀘스트 · 튜토리얼 · 길안내 화살표 (2026-12-18) ─────────
// 퀘스트 정의·보상·연쇄는 data.js(QUEST_DEFS)가 단일 출처다. 서버(app.py)도 같은 보상표를
// QUEST_REWARDS로 들고 있어서 XP·코인·레벨업은 tick 응답의 정본으로 확정된다.
function questCharKey() {
  return (P.username || 'guest') + ':' + (P.name || '');
}

function questSave() {
  storeSet(QUEST_KEY, JSON.stringify({
    char: Q.charKey, id: Q.id, progress: Q.progress, done: Q.done, claimed: Q.claimed,
  }));
}

function questLoadLocal() {
  try {
    const raw = storeGet(QUEST_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object') return null;
    if (v.char !== questCharKey()) return null;
    if (!D.questOf(v.id)) return null;
    return v;
  } catch (e) { return null; }
}

function questReset() {
  Q.id = D.QUEST_CHAIN[0];
  Q.progress = 0;
  Q.done = false;
  Q.claimed = {};
}

function advanceQuestState() {
  Q.id = D.nextQuestId(Q.id);
  Q.progress = 0;
  Q.done = false;
  const def = D.questOf(Q.id);
  if (def && def.type === 'auto') { Q.progress = def.goal; Q.done = true; }
}

// 서버(player.quests) 또는 로컬 저장에서 퀘스트 상태를 읽어 온다.
function questRestore(serverQuests) {
  Q.charKey = questCharKey();
  Q.busy = false;
  let st = null;
  let claimed = null;
  if (serverQuests && typeof serverQuests === 'object' && serverQuests.state && D.questOf(serverQuests.state.id)) {
    st = serverQuests.state;
    claimed = serverQuests.claimed;
  } else {
    const local = questLoadLocal();
    if (local) { st = local; claimed = local.claimed; }
  }
  if (st) {
    Q.id = st.id;
    Q.claimed = (claimed && typeof claimed === 'object') ? { ...claimed } : {};
    const def = D.questOf(Q.id);
    Q.progress = clamp(Math.floor(Number(st.progress) || 0), 0, def.goal);
    Q.done = !!st.done || Q.progress >= def.goal;
  } else {
    questReset();
  }
  // 마도서 뽑기는 이미 끝난 퀘스트 — 새 캐릭터도 바로 [보상 받기] 상태로 시작한다
  if (Q.id === 'q_book') { Q.progress = 1; Q.done = true; }
  // 보상을 이미 받은 비반복 퀘스트가 '완료'인 채로 남아 있으면 다음 퀘스트로 넘긴다
  let guard = 0;
  while (Q.done && !D.questOf(Q.id).repeat && (Q.claimed[Q.id] || 0) > 0 && guard++ < 12) {
    advanceQuestState();
  }
  questSave();
  renderQuest(true);
  updateQuestArrow(true);
}

function renderQuest() {
  const def = D.questOf(Q.id);
  const panel = $('#quest-panel');
  if (!def || !panel) return;
  panel.classList.toggle('done', Q.done);
  const title = $('#quest-title'), desc = $('#quest-desc'), count = $('#quest-count');
  const fill = $('#quest-fill'), reward = $('#quest-reward'), claimBtn = $('#btn-quest-claim');
  title.textContent = def.title;
  desc.textContent = Q.done ? '완료! 아래 버튼을 눌러 보상을 받는다.' : def.desc;
  count.textContent = Q.progress + ' / ' + def.goal;
  fill.style.width = clamp((Q.progress / def.goal) * 100, 0, 100) + '%';
  reward.innerHTML = `보상 <b>XP ${def.xp}</b> · <b>코인 ${def.coins}</b>${def.repeat ? ' · 반복' : ''}`;
  claimBtn.hidden = !Q.done;
  claimBtn.disabled = Q.busy;
  claimBtn.textContent = Q.busy ? '받는 중…' : '보상 받기';
  const tgl = $('#btn-quest-arrow');
  if (tgl) {
    tgl.classList.toggle('on', Q.arrow);
    tgl.setAttribute('aria-pressed', Q.arrow ? 'true' : 'false');
  }
  const st = $('#quest-arrow-state');
  if (st) st.textContent = Q.arrow ? 'ON' : 'OFF';
}

function questMarkDone(def) {
  Q.done = true;
  questSave();
  renderQuest(true);
  sfx('questDone');
  showToast(`퀘스트 완료 — ${def.title}  ·  [보상 받기]를 누르자`, true, 2200);
  const panel = $('#quest-panel');
  if (panel) { panel.classList.remove('pop'); void panel.offsetWidth; panel.classList.add('pop'); }
}

function questOnKill(slime) {
  const def = D.questOf(Q.id);
  if (!def || def.type !== 'kill' || Q.done) return;
  const variant = slime.variant || 'normal';
  if (def.match === 'normal' && variant !== 'normal') return;
  if (def.match === 'elite' && variant !== 'elite') return;
  if (def.match === 'king' && variant !== 'king') return;
  if (def.by === 'skill' && slime.killedBy !== 'skill') return;
  Q.progress = Math.min(def.goal, Q.progress + 1);
  questSave();
  renderQuest(true);
  if (Q.progress >= def.goal) questMarkDone(def);
}

function questOnReach(zone) {
  const def = D.questOf(Q.id);
  if (!def || def.type !== 'reach' || Q.done) return;
  if (def.zone && def.zone !== zone) return;
  Q.progress = def.goal;
  questSave();
  renderQuest(true);
  questMarkDone(def);
}

function grantRewardLocal(def) {
  Q.claimed[def.id] = (Q.claimed[def.id] || 0) + 1;
  P.coins += def.coins;
  P.xp += def.xp;
  let leveled = false;
  while (P.xp >= D.xpToNext(P.level) && P.level < 100) {
    P.xp -= D.xpToNext(P.level);
    P.level += 1;
    P.sp += 1;
    leveled = true;
  }
  if (leveled) {
    P.derived = computeDerived();
    R.hp = P.derived.maxHp;
    R.mp = P.derived.maxMp;
    sfx('level');
    const badge = $('#sp-badge');
    if (badge) { badge.hidden = false; badge.textContent = P.sp; }
    if (R.world) {
      if (R.world.burst) R.world.burst(new THREE.Vector3(R.pos.x, 1.2, R.pos.z), '#ffe9a8', 24, 4.2);
      if (R.world.addShake) R.world.addShake(0.25);
    }
  }
  updateStaticHud();
  updateHud(true);
  return leveled;
}

// 로그인 계정: 서버가 보상표(QUEST_REWARDS)로 판정한다. 0.25초 tick 간격 때문에 건너뛰어지면
// 서버의 claimed 횟수가 늘어날 때까지 몇 번 다시 보낸다.
async function requestQuestClaim(def) {
  const prev = Q.claimed[def.id] || 0;
  const beforeLevel = P.level;
  for (let attempt = 0; attempt < 10; attempt++) {
    let waited = 0;
    while (R.tickBusy && waited < 1500) { await sleep(40); waited += 40; }
    if (R.tickBusy) continue;
    const res = await sendTick(def.id);
    if (res && res.ok && res.player) {
      const after = (res.player.quests && res.player.quests.claimed && res.player.quests.claimed[def.id]) || 0;
      if (after > prev || (res.claimed && res.claimed.indexOf(def.id) >= 0)) {
        return { leveled: P.level > beforeLevel };
      }
    }
    // 서버 tick 간격 제한(0.25초)보다 길게 쉰다 — 건너뛰어진 tick도 last_tick을 갱신하므로
    // 0.25초 안에 다시 보내면 영영 간격을 못 채운다.
    await sleep(320);
  }
  return null;
}

async function claimQuest() {
  const def = D.questOf(Q.id);
  if (!def || !Q.done || Q.busy) return;
  sfx('ui');
  let leveled = false;
  if (P.loggedIn && !P.guest) {
    Q.busy = true;
    renderQuest();
    const res = await requestQuestClaim(def);
    Q.busy = false;
    if (!res) {
      showToast('보상을 받지 못했다 — 잠시 뒤 다시 시도해 주세요', false, 1800);
      renderQuest();
      return;
    }
    leveled = res.leveled;
    if (leveled) {
      showToast(`레벨 ${P.level} — 스탯 포인트 1점 (스탯 창에서 투자)`, true, 2200);
    }
  } else {
    leveled = grantRewardLocal(def);
  }
  Q.claimed[def.id] = (Q.claimed[def.id] || 0) + 1;
  sfx('questClaim');
  advanceQuestState();
  questSave();
  renderQuest(true);
  updateQuestArrow(true);
  const nd = D.questOf(Q.id);
  if (levelledToast(leveled)) {
    showToast(`퀘스트 보상 — XP +${def.xp} · 코인 +${def.coins} · 레벨 UP! 다음: ${nd.title}`, true, 2600);
  } else {
    showToast(`퀘스트 보상 — XP +${def.xp} · 코인 +${def.coins}  ·  다음: ${nd.title}`, true, 2400);
  }
  const panel = $('#quest-panel');
  if (panel) { panel.classList.remove('pop'); void panel.offsetWidth; panel.classList.add('pop'); }
}

function levelledToast(leveled) { return leveled; }

function setQuestArrow(on) {
  Q.arrow = !!on;
  storeSet(ARROW_KEY, Q.arrow ? '1' : '0');
  sfx('ui');
  renderQuest(true);
  updateQuestArrow(true);
}

// 지금 퀘스트가 가리키는 목표 (없으면 null)
function questTarget() {
  const def = D.questOf(Q.id);
  if (!def || Q.done || !R.world) return null;
  if (def.type === 'reach') {
    if (def.zone && R.zone === def.zone) return null;
    return def.target || null;
  }
  if (def.type === 'kill') {
    const want = def.match || 'any';
    let best = null, bestD = Infinity;
    let fallback = null, fallbackD = Infinity;
    for (const s of R.world.slimes) {
      const v = s.variant || 'normal';
      if (want === 'normal' && v !== 'normal') continue;
      if (want !== 'any' && want !== 'normal' && v !== want) continue;
      const pos = s.group ? s.group.position : null;
      const home = s.home || pos;
      const label = v === 'king' ? '왕 슬라임' : v === 'elite' ? '엘리트 슬라임' : '슬라임';
      if (s.alive && pos) {
        const d = Math.hypot(pos.x - R.pos.x, pos.z - R.pos.z);
        if (d < bestD) { bestD = d; best = { x: pos.x, z: pos.z, label }; }
      }
      if (home) {
        const hd = Math.hypot(home.x - R.pos.x, home.z - R.pos.z);
        if (hd < fallbackD) { fallbackD = hd; fallback = { x: home.x, z: home.z, label }; }
      }
    }
    return best || fallback;
  }
  return null;
}

const _qaV = new THREE.Vector3();
const _qaRight = new THREE.Vector3();
const _qaFwd = new THREE.Vector3();

// 화면 좌표 방향 화살표 — 카메라 행렬을 그대로 읽으므로 3D·2D 폴백에서 똑같이 동작한다.
function updateQuestArrow(force) {
  const wrap = $('#quest-arrow');
  if (!wrap) return;
  const canShow = Q.arrow && R.running && !R.dead && stage && stage.type === 'world' && R.world && R.world.camera;
  const tgt = canShow ? questTarget() : null;
  if (!tgt) {
    wrap.classList.add('hidden');
    return;
  }
  const cam = R.world.camera;
  cam.updateMatrixWorld(true);
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  _qaV.set(R.pos.x, 1.2 + (R.posY || 0), R.pos.z).project(cam);
  let px = (_qaV.x * 0.5 + 0.5) * w;
  let py = (-_qaV.y * 0.5 + 0.5) * h;
  if (!isFinite(px) || !isFinite(py)) { px = w / 2; py = h / 2; }
  _qaRight.setFromMatrixColumn(cam.matrixWorld, 0);
  _qaFwd.setFromMatrixColumn(cam.matrixWorld, 2).negate();
  const dx = tgt.x - R.pos.x;
  const dz = tgt.z - R.pos.z;
  const rDot = dx * _qaRight.x + dz * _qaRight.z;
  const fDot = dx * _qaFwd.x + dz * _qaFwd.z;
  const ang = Math.atan2(rDot, fDot);   // 0 = 화면 위(정면), + = 오른쪽
  const dist = Math.hypot(dx, dz);
  const radius = Math.min(120, Math.max(92, Math.min(w, h) * 0.2));
  const ax = clamp(px + Math.sin(ang) * radius, 30, w - 30);
  const ay = clamp(py - Math.cos(ang) * radius * 0.9, 110, h - 130);
  wrap.classList.remove('hidden');
  wrap.style.left = ax.toFixed(1) + 'px';
  wrap.style.top = ay.toFixed(1) + 'px';
  const rot = $('#quest-arrow-rot');
  if (rot) rot.style.transform = `rotate(${ang.toFixed(4)}rad)`;
  const distEl = $('#quest-arrow-dist');
  if (distEl) distEl.textContent = dist < 2 ? '도착' : Math.round(dist) + 'm';
  const lab = $('#quest-arrow-label');
  if (lab) lab.textContent = tgt.label || '';
  wrap.classList.toggle('near', dist < 3.5);
  wrap.dataset.angle = ang.toFixed(4);
  wrap.dataset.dist = dist.toFixed(2);
  wrap.dataset.tx = tgt.x.toFixed(2);
  wrap.dataset.tz = tgt.z.toFixed(2);
}

$('#btn-quest-arrow').addEventListener('click', () => setQuestArrow(!Q.arrow));
$('#btn-quest-claim').addEventListener('click', () => { claimQuest(); });

// ───────── 초보자 튜토리얼 ─────────
function tutorialDone() { return storeGet(TUT_KEY) === '1'; }

function tutorialSteps() {
  const g = D.GRADES[P.grade] || D.GRADES.seip;
  const a = D.attrOf(P.attr);
  const touch = document.body.classList.contains('touch');
  return [
    {
      ico: '📖',
      title: '네 마도서가 정해졌다',
      text: `대도서관에서 마도서를 받았다. 네 책은 ${g.label} 등급 · ${a.hanja} ${a.name} 속성이고, 1번 스킬은 '${a.skills[0].name}', 2번 스킬은 '${a.skills[1].name}'이다. 등급·속성·이름은 바꿀 수 없으니 그대로 성장하면 된다.`,
      keys: ['등급 ' + g.label, '속성 ' + a.name],
    },
    {
      ico: '🕹️',
      title: '이동 — 마을을 걸어 보자',
      text: 'PC는 WASD(또는 방향키). 모바일은 화면 왼쪽 아래를 누른 그 자리가 조이스틱 중심이 된다. 손가락을 더 밀수록 빠르게 걷는다.',
      keys: touch ? ['왼쪽 아래 조이스틱'] : ['W', 'A', 'S', 'D', '방향키'],
    },
    {
      ico: '🦘',
      title: '점프 · 더블 점프',
      text: '톡 누르면 점프! 공중에서 한 번 더 누르면 더블 점프로 한 번 더 뜬다. 누르고 있으면 착지할 때마다 계속 뛴다.',
      keys: touch ? ['점프 버튼'] : ['Space'],
    },
    {
      ico: '🎥',
      title: '시점 돌리기 · 확대',
      text: '화면을 드래그하면 시점이 돌아간다. 두 손가락으로 집거나 벌리면(PC는 휠) 화면 거리가 가까워지고 멀어진다.',
      keys: touch ? ['드래그', '핀치'] : ['드래그', '마우스 휠'],
    },
    {
      ico: '⚔️',
      title: '기본 공격 · 스킬 · 대시',
      text: '화면을 톡 치거나 공격 버튼(PC는 F·클릭)으로 기본 공격. 1·2번 버튼(PC는 숫자키 1·2)으로 속성 스킬을 쓴다. Q(대시 버튼)는 짧게 빠르게 빠져나가며 잠깐 무적이다.',
      keys: touch ? ['공격', '스킬 1·2', '대시'] : ['F / 클릭', '1', '2', 'Q'],
    },
    {
      ico: '🔒',
      title: '시프트락 (조준 고정)',
      text: '시프트락을 켜면 캐릭터가 카메라 정면을 고정해서 보고, 십자선 쪽으로 공격·스킬이 나간다. 로블록스 시프트락과 같은 조작이다.',
      keys: touch ? ['🔒 시프트락'] : ['Shift'],
    },
    {
      ico: '🧭',
      title: '퀘스트를 따라 사냥터로!',
      text: '왼쪽 퀘스트 패널에 할 일과 보상이 보인다. 완료되면 [보상 받기]로 XP·코인을 챙기자. 길안내 화살표를 따라 마을 남쪽 길로 내려가면 슬라임 사냥터다. 화살표는 패널의 [🧭 화살표] 버튼으로 끄고 켤 수 있다.',
      keys: ['퀘스트 패널', '길안내 화살표 ON/OFF'],
    },
  ];
}

function renderTutorial() {
  const steps = tutorialSteps();
  const total = steps.length;
  const i = clamp(Tut.step, 0, total - 1);
  const s = steps[i];
  $('#tut-stepno').textContent = `${i + 1} / ${total}`;
  $('#tut-ico').textContent = s.ico;
  $('#tut-title').textContent = s.title;
  $('#tut-text').textContent = s.text;
  $('#tut-keys').innerHTML = s.keys.map((k) => `<span class="key">${escapeHtml(k)}</span>`).join('');
  $('#tut-dots').innerHTML = steps.map((_, n) => `<i class="${n === i ? 'on' : ''}"></i>`).join('');
  $('#tut-back').disabled = i === 0;
  $('#tut-next').textContent = i === total - 1 ? '모험 시작!' : '다음';
  // 마지막 단계는 왼쪽 퀘스트 패널을 보여 주려고 카드를 아래로 내린다 (세로 화면)
  const wrap = $('#tut');
  if (wrap) wrap.classList.toggle('last', i === total - 1);
}

function openTutorial(start = 0) {
  Tut.open = true;
  Tut.step = start;
  const el = $('#tut');
  if (!el) return;
  el.hidden = false;
  renderTutorial();
  sfx('ui');
}

function closeTutorial(remember = true) {
  Tut.open = false;
  const el = $('#tut');
  if (el) el.hidden = true;
  if (remember) storeSet(TUT_KEY, '1');
  sfx('ui');
}

$('#tut-skip').addEventListener('click', () => closeTutorial());
$('#tut-back').addEventListener('click', () => {
  if (Tut.step > 0) { Tut.step -= 1; sfx('ui'); renderTutorial(); }
});
$('#tut-next').addEventListener('click', () => {
  const total = tutorialSteps().length;
  if (Tut.step >= total - 1) {
    closeTutorial();
    showToast('모험 시작! 왼쪽 퀘스트를 확인해 보자', false, 2200);
    return;
  }
  Tut.step += 1;
  sfx('ui');
  renderTutorial();
});

// ───────── 진단 · 테스트용 ─────────
// 지금 상태를 읽어 볼 수 있게 열어만 둔다 (게임 로직은 이 객체를 쓰지 않는다).
window.CG = {
  R, P, Draw, D, Q,
  // 퀘스트 · 튜토리얼 · 길안내 진단
  quest: {
    claim: () => claimQuest(),
    setArrow: (on) => setQuestArrow(on),
    target: () => questTarget(),
    restore: (s) => questRestore(s),
    defs: D.QUEST_DEFS,
  },
  tutorial: {
    open: (start) => openTutorial(start || 0),
    close: () => closeTutorial(),
    isOpen: () => Tut.open,
    step: () => Tut.step,
    done: () => tutorialDone(),
  },
  // 소리 진단 — 상태·크기 측정·오프라인 렌더(테스트에서 실제 파형을 잰다)
  sound: {
    state: () => Sound.state(),
    play: (name, opts) => Sound.play(name, opts),
    unlock: () => Sound.unlock(),
    setMusic: (on) => { Sound.setMusic(on); updateSoundUi(); },
    setSfx: (on) => { Sound.setSfx(on); updateSoundUi(); },
    renderOffline: (items, seconds) => Sound.renderOffline(items, seconds),
  },
  state: () => ({
    posY: R.posY, velY: R.velY, yaw: R.yaw, camYaw: R.camYaw, pitch: R.pitch, camPitch: R.camPitch,
    facing: R.facing, turn: R.turn, shiftLock: R.shiftLock, x: R.pos.x, z: R.pos.z,
    running: R.running, compat: compatMode, dashTime: R.dashTime, iframe: R.iframe,
    castPose: R.castPose, atkPose: R.atkPose, jumpsLeft: R.jumpsLeft,
    target: R.target ? { variant: R.target.variant, x: R.target.group.position.x, z: R.target.group.position.z } : null,
    joyMag: R.joy.mag || 0, jumpTries: R.jumpTries || 0, jumpHeld: R.jumpHeld, hp: R.hp, mp: R.mp, level: P.level, attr: P.attr, grade: P.grade,
    coins: P.coins, xp: P.xp, sp: P.sp,
    quest: { id: Q.id, progress: Q.progress, done: Q.done, arrow: Q.arrow, busy: Q.busy, claimed: { ...Q.claimed } },
    questTarget: (() => { const t = questTarget(); return t ? { x: t.x, z: t.z, label: t.label } : null; })(),
    tut: { open: Tut.open, step: Tut.step, done: tutorialDone() },
  }),
};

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
