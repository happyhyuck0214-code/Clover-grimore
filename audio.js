// 클로버 그리모어 — 사운드 (BGM + 효과음)
//
// 오디오 파일을 하나도 쓰지 않고 WebAudio로 전부 합성한다.
//  · 미니앱은 네트워크가 막혀 있어 CDN에서 mp3를 받아 올 수 없다.
//  · 파일을 app/ 폴더에 넣으면 되지만, 그러면 용량·로딩·저작권 문제가 붙는다.
//  · 합성음은 기기마다 같은 소리가 나고, 0바이트다.
//
// 구조
//   마스터(0.9) → 컴프레서(리미터 겸) → destination
//      ├ musicGain(0.55) ← BGM (패드·아르페지오·멜로디·베이스·셰이커)
//      └ sfxGain(0.9)    ← 효과음
//
// 브라우저 자동재생 정책 때문에 소리는 첫 사용자 입력(탭·클릭·키)에서 열어야 한다.
// unlock()이 document 캡처 단계에서 한 번만 듣고, 그때 ctx.resume() + 무음 버퍼를 재생한다
// (iOS/안드로이드 WebView는 이 두 가지를 다 해 줘야 확실히 열린다).
//
// iPhone 화면(미니앱)에는 AudioContext가 아예 없다 — 그때는 조용히 아무것도 하지 않고,
// 게임은 소리 없이 그대로 돌아간다. (skills/mini-app: AudioContext 체크)

const STORE_KEY = 'cg_sound';

export const Sound = {
  // 지금 상태 (테스트·진단용으로도 읽는다)
  ready: false,          // AudioContext를 열었는가
  unlocked: false,       // 사용자 입력으로 재생 권한을 얻었는가
  musicOn: true,
  sfxOn: true,
  wantMusic: false,      // 게임이 BGM을 켜 달라고 했는가 (첫 입력 전이면 예약만 된다)
  playing: false,        // BGM 스케줄러가 도는가
  scene: 'village',      // 'village' | 'field'
  ctx: null,
};

let g = null;            // 그래프 { ctx, master, music, sfx, comp, analyser, noise }
let beatIdx = 0;         // 다음에 예약할 박자 (0부터)
let nextBeatTime = 0;    // 그 박자가 울릴 시각
let pumpTimer = 0;
let lastPlayed = Object.create(null);   // 같은 소리가 한 프레임에 겹치지 않게

// ───────── 음량 프리셋 ─────────
const VOL = {
  music: 0.42,    // BGM 버스 — 효과음 아래에 깔리는 선
  sfx: 2.2,       // 효과음 버스 (합성음 자체가 작게 설계돼 있어 여기서 올린다)
  master: 0.9,
};

const BPM = 76;
const BEAT = 60 / BPM;
const BARS = 8;                       // 8마디 = 32박자 루프
const PHRASE = BARS * 4;              // 32박

// 마을/필드 — Am · F · C · G (한 마디씩 두 번)
const PROG = ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G'];
const CHORDS = { Am: [57, 60, 64], F: [53, 57, 60], C: [60, 64, 67], G: [55, 59, 62] };
const BASS = { Am: 45, F: 41, C: 48, G: 43 };

// 멜로디 — [마디, 박, 음(MIDI), 길이(박)]
// 부드럽게 흐르는 목가풍 선율. 8마디 끝에서 으뜸음으로 내려앉는다.
const MELODY = [
  [0, 0, 69, 1], [0, 1, 72, 1], [0, 2, 76, 1.8],
  [1, 0, 74, 1.4], [1, 1.5, 72, 0.5], [1, 2, 69, 1.8],
  [2, 0, 72, 1], [2, 1, 76, 1], [2, 2, 81, 1.8],
  [3, 0, 79, 1.4], [3, 1.5, 77, 0.5], [3, 2, 74, 1.8],
  [4, 0, 69, 1], [4, 1, 72, 1], [4, 2, 76, 1.8],
  [5, 0, 74, 1.4], [5, 1.5, 72, 0.5], [5, 2, 69, 1.8],
  [6, 0, 72, 1], [6, 1, 74, 1], [6, 2, 76, 1], [6, 3, 79, 1],
  [7, 0, 81, 3.4],
];

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// ───────── 설정 저장 ─────────
function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object') return;
    if (typeof o.music === 'boolean') Sound.musicOn = o.music;
    if (typeof o.sfx === 'boolean') Sound.sfxOn = o.sfx;
  } catch (e) { /* 저장소를 못 쓰는 브라우저 */ }
}
function savePrefs() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ music: Sound.musicOn, sfx: Sound.sfxOn }));
  } catch (e) { /* 무시 */ }
}
loadPrefs();

// ───────── 그래프 ─────────
function noiseBuffer(ctx) {
  const len = Math.floor(ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function buildGraph(ctx) {
  const comp = ctx.createDynamicsCompressor ? ctx.createDynamicsCompressor() : null;
  if (comp) {
    // 여러 소리가 겹쳐도 찌그러지지 않게 살짝 눌러 준다 (마스터 리미터)
    comp.threshold.value = -6;
    comp.knee.value = 8;
    comp.ratio.value = 3;
    comp.attack.value = 0.005;
    comp.release.value = 0.22;
  }
  const master = ctx.createGain();
  master.gain.value = VOL.master;
  const music = ctx.createGain();
  music.gain.value = 0.0001;
  const sfx = ctx.createGain();
  sfx.gain.value = Sound.sfxOn ? VOL.sfx : 0.0001;

  music.connect(master);
  sfx.connect(master);
  let tail = master;
  if (comp) { master.connect(comp); tail = comp; }
  let analyser = null;
  if (ctx.createAnalyser) {
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    tail.connect(analyser);
    analyser.connect(ctx.destination);
  } else {
    tail.connect(ctx.destination);
  }
  return { ctx, master, music, sfx, comp, analyser, noise: noiseBuffer(ctx) };
}

function ensureGraph() {
  if (g) return g;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    Sound.ctx = new AC();
  } catch (e) {
    return null;
  }
  g = buildGraph(Sound.ctx);
  Sound.ready = true;
  return g;
}

// ───────── 기본 음형 ─────────

// 페이드 가능한 팬
function pan(g2, node, value) {
  if (!value || !g2.ctx.createStereoPanner) return node;
  const p = g2.ctx.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, value));
  node.connect(p);
  return p;
}

// 오실레이터 한 겹: 주파수 미끄러짐 + 지수 감쇠 + (선택) 필터
function tone(bus, p) {
  const ctx = g.ctx;
  const t0 = p.t0;
  const dur = Math.max(0.02, p.dur);
  const f0 = Math.max(20, p.f0);
  const f1 = Math.max(20, p.f1 == null ? f0 : p.f1);
  const o = ctx.createOscillator();
  o.type = p.type || 'sine';
  o.frequency.setValueAtTime(f0, t0);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + (p.glide || dur));
  if (p.detune) o.detune.setValueAtTime(p.detune, t0);

  const gn = ctx.createGain();
  const peak = Math.max(0.0002, p.vol == null ? 0.1 : p.vol);
  const atk = Math.max(0.002, Math.min(p.attack == null ? 0.006 : p.attack, dur * 0.85));
  gn.gain.setValueAtTime(0.0001, t0);
  gn.gain.exponentialRampToValueAtTime(peak, t0 + atk);
  if (p.hold) gn.gain.setValueAtTime(peak, t0 + Math.max(atk, p.hold));
  gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  let out = o;
  if (p.lp || p.hp) {
    const f = ctx.createBiquadFilter();
    if (p.lp && p.hp) {
      // 두 개가 필요하면 lowpass → highpass 두 단으로
      const lo = ctx.createBiquadFilter();
      lo.type = 'lowpass';
      lo.frequency.setValueAtTime(Math.max(60, p.lp), t0);
      if (p.lpTo) lo.frequency.exponentialRampToValueAtTime(Math.max(60, p.lpTo), t0 + dur);
      lo.Q.value = p.q == null ? 0.8 : p.q;
      out.connect(lo);
      const hi = ctx.createBiquadFilter();
      hi.type = 'highpass';
      hi.frequency.setValueAtTime(Math.max(20, p.hp), t0);
      lo.connect(hi);
      out = hi;
    } else {
      f.type = p.lp ? 'lowpass' : 'highpass';
      f.frequency.setValueAtTime(Math.max(30, p.lp || p.hp), t0);
      if (p.lpTo) f.frequency.exponentialRampToValueAtTime(Math.max(30, p.lpTo), t0 + dur);
      f.Q.value = p.q == null ? 0.8 : p.q;
      out.connect(f);
      out = f;
    }
  }
  out.connect(gn);
  const tail = pan(g, gn, p.pan);
  tail.connect(bus || g.sfx);
  o.start(t0);
  o.stop(t0 + dur + 0.04);
}

// 잡음 한 덩이: 필터로 성격을 만든다 (발소리·바람·타격)
//
// 잡음은 '파형 자체에 엔벨로프를 새겨서' 만든다. 공용 잡음 버퍼를 임의 지점에서
// 잘라 쓰면 시작·끝의 계단이 남아, 공진 필터를 지날 때 '딱' 하는 튀는 소리(클릭)가
// 생긴다 — 실제로 오프라인 렌더에서 peak가 8배까지 튀었다. 모양을 미리 새긴 버퍼는
// 시작과 끝이 0이라 그런 일이 없다. (같은 모양은 캐시해서 다시 만들지 않는다)
const shapedCache = new WeakMap();   // ctx → Map(모양 → 버퍼). 컨텍스트끼리 섞이지 않게
function shapedNoise(ctx, dur, atk) {
  let cache = shapedCache.get(ctx);
  if (!cache) { cache = new Map(); shapedCache.set(ctx, cache); }
  const key = Math.round(dur * 1000) + '_' + Math.round(atk * 1000);
  let buf = cache.get(key);
  if (buf) return buf;
  const n = Math.max(64, Math.floor(ctx.sampleRate * dur));
  buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const a = Math.min(0.9, Math.max(0.002, atk) / dur);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    // 짧은 어택 → 부드러운 지수 감쇠 → 끝에서 0
    const env = k < a ? (k / a) : Math.pow(1 - (k - a) / (1 - a), 2.2);
    d[i] = (Math.random() * 2 - 1) * env;
  }
  if (cache.size > 24) cache.clear();
  cache.set(key, buf);
  return buf;
}

function hiss(bus, p) {
  const ctx = g.ctx;
  const t0 = p.t0;
  const dur = Math.max(0.02, p.dur);
  const peak = Math.max(0.0002, p.vol == null ? 0.08 : p.vol);
  const atk = Math.max(0.002, Math.min(p.attack == null ? 0.004 : p.attack, dur * 0.85));
  const src = ctx.createBufferSource();
  src.buffer = shapedNoise(ctx, dur, atk);
  src.playbackRate.value = (p.rate || 1) * (0.97 + Math.random() * 0.06);
  const f = ctx.createBiquadFilter();
  f.type = p.filter || 'lowpass';
  f.frequency.setValueAtTime(Math.max(40, p.f0 || 1200), t0);
  if (p.f1) f.frequency.exponentialRampToValueAtTime(Math.max(40, p.f1), t0 + dur);
  f.Q.value = p.q == null ? 0.9 : p.q;
  const gn = ctx.createGain();
  gn.gain.value = peak;
  src.connect(f);
  f.connect(gn);
  const tail = pan(g, gn, p.pan);
  tail.connect(bus || g.sfx);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

// 종소리 — 배음 몇 개를 한 번에 (코인·뽑기·레벨업)
function bell(bus, p) {
  const ratios = p.ratios || [1, 2.01, 3.02];
  const vols = p.vols || [1, 0.4, 0.16];
  for (let i = 0; i < ratios.length; i++) {
    tone(bus, {
      t0: p.t0 + i * 0.002, dur: (p.dur || 0.4) * (1 - i * 0.12),
      f0: p.f * ratios[i], type: i === 0 ? 'sine' : 'triangle',
      vol: (p.vol || 0.09) * vols[i], attack: 0.004, pan: p.pan,
    });
  }
}

// ───────── BGM ─────────

// 패드: 두 겹으로 살짝 어긋난 삼각파 + 낮은 필터. 느린 어택/릴리스로 숨쉬게 한다.
function padChord(t0, chord, dur) {
  const notes = CHORDS[chord] || CHORDS.Am;
  for (let i = 0; i < notes.length; i++) {
    const f = mtof(notes[i] - 12);
    const vol = 0.05 - i * 0.008;
    tone(g.music, { t0, dur, f0: f, f1: f, type: 'triangle', vol, attack: 0.9, lp: 900, lpTo: 1400, q: 0.5, detune: -5, pan: -0.25 });
    tone(g.music, { t0, dur, f0: f, f1: f * 1.002, type: 'sine', vol: vol * 0.7, attack: 1.1, lp: 1400, q: 0.4, detune: 6, pan: 0.25 });
  }
}

// 아르페지오: 뜯는 소리 (짧은 어택, 지수 감쇠)
function arpNote(t0, midi, vol, panv) {
  const f = mtof(midi);
  tone(g.music, { t0, dur: 0.5, f0: f, f1: f, type: 'triangle', vol, attack: 0.006, lp: 3200, pan: panv });
  tone(g.music, { t0, dur: 0.28, f0: f * 2, f1: f * 2, type: 'sine', vol: vol * 0.35, attack: 0.004, pan: panv });
}

// 멜로디: 숨결 섞인 피리 — 사인 + 살짝 비브라토
function flute(t0, midi, dur) {
  const ctx = g.ctx;
  const f = mtof(midi);
  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(f, t0);
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 4.7;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = f * 0.0035;
  lfo.connect(lfoGain);
  lfoGain.connect(o.frequency);
  const gn = ctx.createGain();
  const peak = 0.085;
  gn.gain.setValueAtTime(0.0001, t0);
  gn.gain.exponentialRampToValueAtTime(peak, t0 + 0.09);
  gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 2600;
  o.connect(lp);
  lp.connect(gn);
  gn.connect(g.music);
  o.start(t0);
  lfo.start(t0);
  o.stop(t0 + dur + 0.05);
  lfo.stop(t0 + dur + 0.05);
  // 숨결
  hiss(g.music, { t0, dur: 0.12, vol: 0.012, filter: 'bandpass', f0: 1600, f1: 2400, q: 1.2 });
}

// 베이스: 낮게 받쳐 주는 소리
function bassNote(t0, midi, dur, vol) {
  const f = mtof(midi);
  tone(g.music, { t0, dur, f0: f, f1: f, type: 'sine', vol: vol || 0.085, attack: 0.02, lp: 420, q: 0.6 });
  tone(g.music, { t0, dur: dur * 0.8, f0: f * 2, f1: f * 2, type: 'triangle', vol: (vol || 0.085) * 0.18, attack: 0.02, lp: 700 });
}

// 셰이커 (아주 조용한 리듬) — 잡음 대신 짧은 고음으로 '칙' 소리를 낸다.
// 잡음 덩이를 아무 지점에서 시작하면 파형이 끊겨 들리는 클릭이 생겨서, 부드러운 사인으로 바꿨다.
function shaker(t0, vol) {
  const v = vol || 0.016;
  tone(g.music, { t0, dur: 0.055, f0: 6600, f1: 5200, type: 'sine', vol: v, attack: 0.003, pan: 0.3 });
  tone(g.music, { t0, dur: 0.04, f0: 9900, f1: 7800, type: 'sine', vol: v * 0.35, attack: 0.002, pan: 0.25 });
}

// 필드에서는 아주 옅은 심장박동 같은 저음이 더해진다 (전투 지역에 들어온 느낌)
function fieldPulse(t0) {
  tone(g.music, { t0, dur: 0.3, f0: 62, f1: 48, type: 'sine', vol: 0.05, attack: 0.01, lp: 200 });
}

// 한 박자를 예약한다. beat = 루프 안의 박자(0~31)
function scheduleBeat(gt, beat, t0) {
  const bar = Math.floor(beat / 4) % BARS;
  const b = beat % 4;
  const chord = PROG[bar];
  const field = Sound.scene === 'field';

  if (b === 0) {
    padChord(t0, chord, BEAT * 4 * 0.98);
    bassNote(t0, BASS[chord], BEAT * 1.8, 0.085);
    if (field) fieldPulse(t0);
  }
  if (b === 2) bassNote(t0, BASS[chord], BEAT * 1.7, 0.07);

  // 아르페지오 — 한 박에 두 번(8분음표), 화음 세 음을 오르내린다
  const tones = CHORDS[chord];
  const pat = [0, 1, 2, 1];
  const idx = (b * 2) % 4;
  arpNote(t0, tones[pat[idx]] + 12, 0.05, -0.3);
  arpNote(t0 + BEAT * 0.5, tones[pat[(idx + 1) % 4]] + 12, 0.035, 0.3);

  // 멜로디
  for (const [mb, mbeat, midi, len] of MELODY) {
    if (mb === bar && Math.abs(mbeat - b) < 0.01) flute(t0, midi, BEAT * len);
  }

  // 셰이커 — 엇박
  shaker(t0 + BEAT * 0.5, field ? 0.024 : 0.015);
  if (field) shaker(t0, 0.012);
}

// 스케줄러: 0.3초 앞을 미리 예약한다 (setTimeout은 시간이 흔들려서 박자가 깨진다)
function pump() {
  const ctx = Sound.ctx;
  if (!ctx || !g || !Sound.playing) return;
  const now = ctx.currentTime;
  // 탭이 백그라운드에 있다 돌아오면 nextBeatTime이 과거로 밀린다 → 따라잡기
  if (nextBeatTime < now - 0.5) nextBeatTime = now + 0.05;
  let guard = 0;
  while (nextBeatTime < now + 0.3 && guard++ < 24) {
    scheduleBeat(g, beatIdx % PHRASE, nextBeatTime);
    beatIdx++;
    nextBeatTime += BEAT;
  }
}

export function startMusic(scene) {
  if (scene) Sound.scene = scene;
  Sound.wantMusic = true;              // 첫 입력이 오면 그때 튼다
  const gt = ensureGraph();
  if (!gt) return false;
  if (!Sound.unlocked) return false;   // 첫 입력 전에는 열리지 않는다
  if (!Sound.musicOn) return false;
  if (!Sound.playing) {
    Sound.playing = true;
    beatIdx = 0;
    nextBeatTime = Sound.ctx.currentTime + 0.08;
    if (Sound.ctx.state === 'suspended') Sound.ctx.resume().catch(() => {});
    clearInterval(pumpTimer);
    pumpTimer = setInterval(pump, 90);
    pump();
  }
  const t = Sound.ctx.currentTime;
  gt.music.gain.cancelScheduledValues(t);
  gt.music.gain.setValueAtTime(Math.max(0.0001, gt.music.gain.value), t);
  gt.music.gain.exponentialRampToValueAtTime(VOL.music, t + 1.6);   // 천천히 올라온다
  return true;
}

export function stopMusic(fade = 1.1) {
  Sound.wantMusic = false;
  if (!g || !Sound.ctx) { Sound.playing = false; return; }
  Sound.playing = false;
  clearInterval(pumpTimer);
  const t = Sound.ctx.currentTime;
  g.music.gain.cancelScheduledValues(t);
  g.music.gain.setValueAtTime(Math.max(0.0001, g.music.gain.value), t);
  g.music.gain.exponentialRampToValueAtTime(0.0001, t + fade);
}

export function setMusic(on) {
  Sound.musicOn = !!on;
  savePrefs();
  if (Sound.musicOn) return startMusic();
  stopMusic(0.6);
  return true;
}

export function setSfx(on) {
  Sound.sfxOn = !!on;
  savePrefs();
  if (g && Sound.ctx) {
    const t = Sound.ctx.currentTime;
    g.sfx.gain.cancelScheduledValues(t);
    g.sfx.gain.setValueAtTime(Math.max(0.0001, g.sfx.gain.value), t);
    g.sfx.gain.exponentialRampToValueAtTime(Sound.sfxOn ? VOL.sfx : 0.0001, t + 0.12);
  }
  if (Sound.sfxOn) play('ui');
  return Sound.sfxOn;
}

export function setScene(scene) {
  if (Sound.scene === scene) return;
  Sound.scene = scene;
}

// ───────── 효과음 ─────────

// 속성 → 소리 계열
const FAMILY = {
  fire: 'fire', lava: 'fire', hellfire: 'fire', ash: 'fire', smoke: 'fire',
  water: 'water', wave: 'water', poison: 'water', mud: 'water',
  ice: 'ice', crystal: 'ice',
  fog: 'mist', steam: 'mist',
  wind: 'wind', storm: 'wind',
  lightning: 'thunder',
  sound: 'sound',
  earth: 'earth', plant: 'leaf', bloom: 'leaf', sand: 'sand', iron: 'metal', barrier: 'metal',
  bone: 'bone', blood: 'blood', ink: 'ink', moon: 'moon', star: 'arcane', mirror: 'arcane',
  light: 'upper', dark: 'upper', shadow: 'upper', time: 'upper', space: 'upper', gravity: 'upper',
  nullify: 'nullify',
};

export function familyOf(attrId) {
  return FAMILY[attrId] || 'arcane';
}

// 시전 소리 — 계열마다 확실히 다른 음색
const CAST = {
  fire(t, o) {
    hiss(null, { t0: t, dur: 0.4, vol: 0.1, filter: 'bandpass', f0: 700, f1: 2600, q: 0.9 });
    tone(null, { t0: t, dur: 0.36, f0: 190, f1: 72, type: 'sawtooth', vol: 0.07, lp: 900, lpTo: 300 });
    for (let i = 0; i < 4; i++) hiss(null, { t0: t + i * 0.055, dur: 0.06, vol: 0.05 - i * 0.008, filter: 'highpass', f0: 2400 });
  },
  water(t, o) {
    tone(null, { t0: t, dur: 0.34, f0: 620, f1: 240, type: 'sine', vol: 0.11 });
    tone(null, { t0: t + 0.02, dur: 0.28, f0: 900, f1: 460, type: 'triangle', vol: 0.05, pan: 0.2 });
    hiss(null, { t0: t, dur: 0.3, vol: 0.05, filter: 'lowpass', f0: 900, f1: 350, q: 1.2 });
  },
  ice(t, o) {
    bell(null, { t0: t, f: mtof(88), dur: 0.45, vol: 0.05, ratios: [1, 1.5, 2.26, 3.01], vols: [1, 0.5, 0.3, 0.15] });
    hiss(null, { t0: t, dur: 0.26, vol: 0.045, filter: 'highpass', f0: 3800, q: 0.7 });
    tone(null, { t0: t + 0.03, dur: 0.3, f0: 1760, f1: 1320, type: 'sine', vol: 0.035 });
  },
  mist(t, o) {
    hiss(null, { t0: t, dur: 0.6, vol: 0.07, filter: 'bandpass', f0: 520, f1: 1800, q: 0.6, attack: 0.12 });
    tone(null, { t0: t, dur: 0.55, f0: 260, f1: 390, type: 'sine', vol: 0.04, attack: 0.1 });
  },
  wind(t, o) {
    hiss(null, { t0: t, dur: 0.42, vol: 0.09, filter: 'bandpass', f0: 600, f1: 2400, q: 1.4, attack: 0.05 });
    tone(null, { t0: t, dur: 0.36, f0: 420, f1: 760, type: 'sine', vol: 0.03, attack: 0.06 });
  },
  thunder(t, o) {
    hiss(null, { t0: t, dur: 0.24, vol: 0.13, filter: 'highpass', f0: 1600, q: 0.6 });
    tone(null, { t0: t, dur: 0.3, f0: 1400, f1: 90, type: 'sawtooth', vol: 0.06, lp: 2600, lpTo: 600 });
    tone(null, { t0: t + 0.03, dur: 0.4, f0: 90, f1: 55, type: 'sine', vol: 0.07 });
  },
  earth(t, o) {
    tone(null, { t0: t, dur: 0.45, f0: 96, f1: 52, type: 'sine', vol: 0.13, lp: 240 });
    hiss(null, { t0: t, dur: 0.42, vol: 0.08, filter: 'lowpass', f0: 320, f1: 140, q: 1.1 });
    tone(null, { t0: t, dur: 0.28, f0: 220, f1: 140, type: 'triangle', vol: 0.05 });
  },
  metal(t, o) {
    bell(null, { t0: t, f: mtof(72), dur: 0.6, vol: 0.06, ratios: [1, 2.76, 5.4, 8.9], vols: [1, 0.45, 0.22, 0.1] });
    tone(null, { t0: t, dur: 0.2, f0: 300, f1: 520, type: 'square', vol: 0.03, lp: 2200 });
  },
  leaf(t, o) {
    hiss(null, { t0: t, dur: 0.36, vol: 0.06, filter: 'bandpass', f0: 1800, f1: 900, q: 1.2, attack: 0.04 });
    tone(null, { t0: t, dur: 0.34, f0: 520, f1: 780, type: 'triangle', vol: 0.045, attack: 0.05 });
  },
  sand(t, o) {
    hiss(null, { t0: t, dur: 0.4, vol: 0.08, filter: 'highpass', f0: 2400, f1: 1200, q: 0.8, attack: 0.05 });
    tone(null, { t0: t, dur: 0.3, f0: 180, f1: 120, type: 'triangle', vol: 0.05 });
  },
  bone(t, o) {
    for (let i = 0; i < 3; i++) {
      tone(null, { t0: t + i * 0.06, dur: 0.12, f0: 520 + i * 90, f1: 380, type: 'square', vol: 0.04, lp: 1600 });
    }
    hiss(null, { t0: t, dur: 0.24, vol: 0.05, filter: 'bandpass', f0: 1200, q: 1.6 });
  },
  blood(t, o) {
    tone(null, { t0: t, dur: 0.4, f0: 260, f1: 110, type: 'sawtooth', vol: 0.07, lp: 700, lpTo: 300 });
    hiss(null, { t0: t, dur: 0.34, vol: 0.06, filter: 'lowpass', f0: 700, f1: 260, q: 1.3 });
  },
  ink(t, o) {
    hiss(null, { t0: t, dur: 0.44, vol: 0.07, filter: 'bandpass', f0: 900, f1: 260, q: 1.5, attack: 0.03 });
    tone(null, { t0: t, dur: 0.4, f0: 340, f1: 130, type: 'sine', vol: 0.05 });
  },
  moon(t, o) {
    bell(null, { t0: t, f: mtof(81), dur: 0.9, vol: 0.05, ratios: [1, 2, 3, 4.2], vols: [1, 0.4, 0.2, 0.08] });
    hiss(null, { t0: t, dur: 0.7, vol: 0.03, filter: 'highpass', f0: 4200, attack: 0.15 });
  },
  sound(t, o) {
    for (let i = 0; i < 3; i++) {
      tone(null, { t0: t + i * 0.04, dur: 0.34, f0: 660 - i * 120, f1: 330, type: 'sine', vol: 0.05, attack: 0.02 });
    }
  },
  arcane(t, o) {
    for (let i = 0; i < 4; i++) {
      tone(null, { t0: t + i * 0.035, dur: 0.5 - i * 0.05, f0: mtof(76 + i * 3), f1: mtof(76 + i * 3), type: 'triangle', vol: 0.035, attack: 0.03, pan: (i - 1.5) * 0.3 });
    }
    hiss(null, { t0: t, dur: 0.5, vol: 0.03, filter: 'highpass', f0: 3600, attack: 0.1 });
  },
  upper(t, o) {
    // 상위 속성 — 뒤에서 앞으로 밀려오는 깊은 울림
    tone(null, { t0: t, dur: 0.9, f0: 70, f1: 44, type: 'sine', vol: 0.12, attack: 0.18, lp: 300 });
    tone(null, { t0: t, dur: 0.8, f0: mtof(57), f1: mtof(69), type: 'triangle', vol: 0.04, attack: 0.25, pan: -0.3 });
    tone(null, { t0: t, dur: 0.8, f0: mtof(64), f1: mtof(76), type: 'triangle', vol: 0.035, attack: 0.3, pan: 0.3 });
    hiss(null, { t0: t, dur: 0.85, vol: 0.035, filter: 'highpass', f0: 5000, attack: 0.3 });
  },
  nullify(t, o) {
    // 무효화 — 마법을 삼키는 소리 (올라왔다가 뚝 끊긴다)
    tone(null, { t0: t, dur: 0.5, f0: 120, f1: 58, type: 'sawtooth', vol: 0.1, attack: 0.06, lp: 520, lpTo: 200 });
    hiss(null, { t0: t, dur: 0.42, vol: 0.09, filter: 'bandpass', f0: 300, f1: 1200, q: 1.8, attack: 0.14 });
    tone(null, { t0: t + 0.16, dur: 0.22, f0: 420, f1: 90, type: 'square', vol: 0.05, lp: 1400, lpTo: 300 });
  },
};

// 타격 소리 — 계열마다 질감을 다르게
const HIT = {
  fire(t, o) {
    hiss(null, { t0: t, dur: 0.16, vol: 0.11, filter: 'bandpass', f0: 1500, f1: 700, q: 1.1 });
    tone(null, { t0: t, dur: 0.14, f0: 240, f1: 110, type: 'sawtooth', vol: 0.07, lp: 1200 });
  },
  water(t, o) {
    tone(null, { t0: t, dur: 0.14, f0: 520, f1: 180, type: 'sine', vol: 0.11 });
    hiss(null, { t0: t, dur: 0.14, vol: 0.07, filter: 'lowpass', f0: 1400, f1: 500 });
  },
  ice(t, o) {
    bell(null, { t0: t, f: mtof(93), dur: 0.2, vol: 0.05, ratios: [1, 2.4, 3.6], vols: [1, 0.4, 0.18] });
    hiss(null, { t0: t, dur: 0.12, vol: 0.08, filter: 'highpass', f0: 3200 });
  },
  mist(t, o) {
    hiss(null, { t0: t, dur: 0.22, vol: 0.07, filter: 'bandpass', f0: 800, f1: 400, q: 0.8 });
  },
  wind(t, o) {
    hiss(null, { t0: t, dur: 0.16, vol: 0.1, filter: 'bandpass', f0: 2200, f1: 900, q: 1.3 });
    tone(null, { t0: t, dur: 0.1, f0: 600, f1: 300, type: 'triangle', vol: 0.04 });
  },
  thunder(t, o) {
    hiss(null, { t0: t, dur: 0.1, vol: 0.12, filter: 'highpass', f0: 2600 });
    tone(null, { t0: t, dur: 0.16, f0: 380, f1: 90, type: 'square', vol: 0.05, lp: 1800 });
  },
  earth(t, o) {
    tone(null, { t0: t, dur: 0.18, f0: 140, f1: 62, type: 'sine', vol: 0.13, lp: 260 });
    hiss(null, { t0: t, dur: 0.16, vol: 0.08, filter: 'lowpass', f0: 500, f1: 180 });
  },
  metal(t, o) {
    bell(null, { t0: t, f: mtof(69), dur: 0.22, vol: 0.06, ratios: [1, 2.76, 5.4], vols: [1, 0.45, 0.2] });
  },
  leaf(t, o) {
    hiss(null, { t0: t, dur: 0.16, vol: 0.08, filter: 'bandpass', f0: 1400, f1: 600, q: 1.1 });
  },
  sand(t, o) {
    hiss(null, { t0: t, dur: 0.2, vol: 0.09, filter: 'highpass', f0: 2200 });
  },
  bone(t, o) {
    for (let i = 0; i < 2; i++) tone(null, { t0: t + i * 0.04, dur: 0.09, f0: 460, f1: 300, type: 'square', vol: 0.05, lp: 1500 });
  },
  blood(t, o) {
    tone(null, { t0: t, dur: 0.2, f0: 200, f1: 80, type: 'sawtooth', vol: 0.09, lp: 600 });
  },
  ink(t, o) {
    hiss(null, { t0: t, dur: 0.2, vol: 0.07, filter: 'bandpass', f0: 700, f1: 220, q: 1.4 });
  },
  moon(t, o) {
    bell(null, { t0: t, f: mtof(88), dur: 0.35, vol: 0.04, ratios: [1, 2, 3.1], vols: [1, 0.4, 0.2] });
  },
  sound(t, o) {
    tone(null, { t0: t, dur: 0.18, f0: 500, f1: 240, type: 'sine', vol: 0.08 });
  },
  arcane(t, o) {
    bell(null, { t0: t, f: mtof(84), dur: 0.28, vol: 0.045, ratios: [1, 1.5, 2.7], vols: [1, 0.4, 0.2] });
    hiss(null, { t0: t, dur: 0.14, vol: 0.05, filter: 'highpass', f0: 3000 });
  },
  upper(t, o) {
    tone(null, { t0: t, dur: 0.3, f0: 180, f1: 70, type: 'sine', vol: 0.12, lp: 700 });
    bell(null, { t0: t, f: mtof(88), dur: 0.4, vol: 0.035, ratios: [1, 2.02, 3], vols: [1, 0.35, 0.15] });
  },
  nullify(t, o) {
    tone(null, { t0: t, dur: 0.26, f0: 320, f1: 60, type: 'sawtooth', vol: 0.09, lp: 900, lpTo: 220 });
    hiss(null, { t0: t, dur: 0.2, vol: 0.07, filter: 'bandpass', f0: 400, q: 1.6 });
  },
};

const SIMPLE = {
  // UI
  ui(t) {
    tone(null, { t0: t, dur: 0.07, f0: 1180, f1: 900, type: 'triangle', vol: 0.09, lp: 3000 });
    hiss(null, { t0: t, dur: 0.03, vol: 0.02, filter: 'highpass', f0: 5000 });
  },
  uiBack(t) {
    tone(null, { t0: t, dur: 0.08, f0: 720, f1: 520, type: 'triangle', vol: 0.08 });
  },
  menu(t) {
    tone(null, { t0: t, dur: 0.1, f0: 660, f1: 660, type: 'sine', vol: 0.06 });
    tone(null, { t0: t + 0.06, dur: 0.14, f0: 990, f1: 990, type: 'sine', vol: 0.05 });
  },
  // 발소리 (흙길)
  step(t, o) {
    const v = o && o.vol ? o.vol : 1;
    hiss(null, { t0: t, dur: 0.075, vol: 0.05 * v, filter: 'lowpass', f0: 900 + Math.random() * 400, f1: 320, q: 1.1, pan: (o && o.pan) || 0 });
    tone(null, { t0: t, dur: 0.06, f0: 120 + Math.random() * 20, f1: 70, type: 'sine', vol: 0.035 * v, lp: 200 });
  },
  stepRun(t, o) {
    const v = o && o.vol ? o.vol : 1;
    hiss(null, { t0: t, dur: 0.06, vol: 0.06 * v, filter: 'lowpass', f0: 1300 + Math.random() * 500, f1: 420, q: 1.0, pan: (o && o.pan) || 0 });
    tone(null, { t0: t, dur: 0.05, f0: 140, f1: 80, type: 'sine', vol: 0.04 * v, lp: 240 });
  },
  jump(t) {
    hiss(null, { t0: t, dur: 0.22, vol: 0.05, filter: 'bandpass', f0: 500, f1: 1600, q: 1.2, attack: 0.02 });
    tone(null, { t0: t, dur: 0.16, f0: 330, f1: 620, type: 'triangle', vol: 0.055 });
  },
  doubleJump(t) {
    hiss(null, { t0: t, dur: 0.2, vol: 0.05, filter: 'bandpass', f0: 900, f1: 2400, q: 1.4, attack: 0.01 });
    bell(null, { t0: t, f: mtof(84), dur: 0.28, vol: 0.035, ratios: [1, 1.5, 2], vols: [1, 0.4, 0.2] });
    tone(null, { t0: t, dur: 0.14, f0: 520, f1: 880, type: 'triangle', vol: 0.045 });
  },
  land(t) {
    tone(null, { t0: t, dur: 0.14, f0: 150, f1: 58, type: 'sine', vol: 0.14, lp: 260 });
    hiss(null, { t0: t, dur: 0.14, vol: 0.07, filter: 'lowpass', f0: 600, f1: 200 });
  },
  dash(t) {
    hiss(null, { t0: t, dur: 0.28, vol: 0.1, filter: 'bandpass', f0: 1200, f1: 320, q: 1.1, attack: 0.02 });
    tone(null, { t0: t, dur: 0.2, f0: 420, f1: 120, type: 'triangle', vol: 0.05 });
  },
  // 기본공격 — 휘두르는 바람
  attack(t) {
    hiss(null, { t0: t, dur: 0.11, vol: 0.075, filter: 'bandpass', f0: 1800, f1: 700, q: 1.3, attack: 0.006 });
    tone(null, { t0: t, dur: 0.1, f0: 640, f1: 300, type: 'triangle', vol: 0.045 });
  },
  // 슬라임 처치
  kill(t, o) {
    const v = (o && o.vol) || 1;
    tone(null, { t0: t, dur: 0.16, f0: 300, f1: 640, type: 'triangle', vol: 0.07 * v });
    hiss(null, { t0: t, dur: 0.18, vol: 0.07 * v, filter: 'lowpass', f0: 1500, f1: 400, q: 1.2 });
    tone(null, { t0: t + 0.03, dur: 0.12, f0: 900, f1: 1300, type: 'sine', vol: 0.03 * v });
  },
  killElite(t, o) {
    SIMPLE.kill(t, o);
    tone(null, { t0: t, dur: 0.4, f0: 110, f1: 48, type: 'sine', vol: 0.12, lp: 240 });
    bell(null, { t0: t + 0.06, f: mtof(79), dur: 0.5, vol: 0.04, ratios: [1, 2, 3], vols: [1, 0.35, 0.15] });
  },
  killKing(t, o) {
    SIMPLE.kill(t, o);
    tone(null, { t0: t, dur: 0.9, f0: 120, f1: 40, type: 'sine', vol: 0.17, lp: 200, attack: 0.01 });
    hiss(null, { t0: t, dur: 0.7, vol: 0.1, filter: 'lowpass', f0: 900, f1: 180, q: 0.9 });
    // 승리의 세 음
    [72, 76, 79].forEach((m, i) => {
      tone(null, { t0: t + 0.18 + i * 0.1, dur: 0.7, f0: mtof(m), f1: mtof(m), type: 'triangle', vol: 0.05, attack: 0.01, pan: (i - 1) * 0.35 });
    });
  },
  coin(t) {
    bell(null, { t0: t, f: mtof(88), dur: 0.22, vol: 0.06, ratios: [1, 2.01], vols: [1, 0.4] });
    bell(null, { t0: t + 0.055, f: mtof(93), dur: 0.3, vol: 0.05, ratios: [1, 2.01], vols: [1, 0.35] });
  },
  level(t) {
    // 레벨업 팡파르 — 도-미-솔-도
    const notes = [72, 76, 79, 84];
    notes.forEach((m, i) => {
      const tt = t + i * 0.11;
      tone(null, { t0: tt, dur: 0.5 - i * 0.04, f0: mtof(m), f1: mtof(m), type: 'triangle', vol: 0.075, attack: 0.008, pan: (i - 1.5) * 0.22 });
      tone(null, { t0: tt, dur: 0.45, f0: mtof(m + 12), f1: mtof(m + 12), type: 'sine', vol: 0.03, attack: 0.008 });
    });
    // 받쳐 주는 화음
    [60, 64, 67].forEach((m, i) => {
      tone(null, { t0: t + 0.3, dur: 1.1, f0: mtof(m), f1: mtof(m), type: 'triangle', vol: 0.04, attack: 0.12, pan: (i - 1) * 0.3 });
    });
    hiss(null, { t0: t + 0.3, dur: 0.9, vol: 0.03, filter: 'highpass', f0: 4200, attack: 0.2 });
  },
  // 퀘스트 완료(2026-12-18) — 반짝이는 두 음 알림
  questDone(t) {
    bell(null, { t0: t, f: mtof(84), dur: 0.45, vol: 0.06, ratios: [1, 2, 3], vols: [1, 0.35, 0.12] });
    bell(null, { t0: t + 0.1, f: mtof(91), dur: 0.6, vol: 0.06, ratios: [1, 2], vols: [1, 0.3] });
    hiss(null, { t0: t, dur: 0.35, vol: 0.025, filter: 'highpass', f0: 4200, attack: 0.04 });
  },
  // 퀘스트 보상 수령 — 동전이 쌓이는 듯한 밝은 아르페지오
  questClaim(t) {
    bell(null, { t0: t, f: mtof(79), dur: 0.25, vol: 0.055, ratios: [1, 2.01], vols: [1, 0.35] });
    bell(null, { t0: t + 0.07, f: mtof(84), dur: 0.3, vol: 0.055, ratios: [1, 2.01], vols: [1, 0.35] });
    bell(null, { t0: t + 0.14, f: mtof(88), dur: 0.42, vol: 0.06, ratios: [1, 2.01, 3], vols: [1, 0.4, 0.15] });
    hiss(null, { t0: t + 0.02, dur: 0.5, vol: 0.03, filter: 'highpass', f0: 3800, attack: 0.1 });
  },
  hurt(t) {
    tone(null, { t0: t, dur: 0.24, f0: 190, f1: 68, type: 'sawtooth', vol: 0.1, lp: 900, lpTo: 300 });
    hiss(null, { t0: t, dur: 0.2, vol: 0.07, filter: 'lowpass', f0: 800, f1: 220 });
  },
  death(t) {
    tone(null, { t0: t, dur: 1.1, f0: 300, f1: 60, type: 'sawtooth', vol: 0.09, lp: 1200, lpTo: 200 });
    hiss(null, { t0: t, dur: 0.9, vol: 0.05, filter: 'lowpass', f0: 700, f1: 150 });
  },
  // 마도서 뽑기 — 봉인이 풀리는 소리
  drawOpen(t) {
    hiss(null, { t0: t, dur: 0.7, vol: 0.06, filter: 'bandpass', f0: 300, f1: 1800, q: 0.9, attack: 0.15 });
    tone(null, { t0: t, dur: 0.8, f0: 80, f1: 120, type: 'sine', vol: 0.06, attack: 0.2 });
    bell(null, { t0: t + 0.4, f: mtof(69), dur: 0.7, vol: 0.035, ratios: [1, 2, 3], vols: [1, 0.4, 0.15] });
  },
  drawSeip(t) {
    bell(null, { t0: t, f: mtof(72), dur: 0.6, vol: 0.06, ratios: [1, 2, 3], vols: [1, 0.3, 0.12] });
    hiss(null, { t0: t, dur: 0.4, vol: 0.03, filter: 'highpass', f0: 3600, attack: 0.05 });
  },
  drawNeip(t) {
    bell(null, { t0: t, f: mtof(76), dur: 0.75, vol: 0.07, ratios: [1, 2, 3], vols: [1, 0.35, 0.15] });
    bell(null, { t0: t + 0.12, f: mtof(83), dur: 0.6, vol: 0.045, ratios: [1, 2], vols: [1, 0.3] });
  },
  drawDaseotip(t) {
    tone(null, { t0: t, dur: 1.2, f0: 70, f1: 46, type: 'sine', vol: 0.14, attack: 0.06, lp: 240 });
    hiss(null, { t0: t, dur: 1.0, vol: 0.06, filter: 'bandpass', f0: 240, f1: 1600, q: 1.6, attack: 0.3 });
    bell(null, { t0: t + 0.1, f: mtof(64), dur: 1.3, vol: 0.05, ratios: [1, 2.4, 3.8], vols: [1, 0.4, 0.2] });
    bell(null, { t0: t + 0.5, f: mtof(71), dur: 0.9, vol: 0.035, ratios: [1, 2], vols: [1, 0.35] });
  },
  // 기존 이름 유지 (호출부가 'cast'/'nullify'/'draw'/'kill'을 그대로 쓴다)
  draw(t) {
    SIMPLE.drawOpen(t);
  },
};

// 같은 소리가 한 프레임에 여러 번 겹치면 볼륨만 키우지 않고 한 번만 낸다
function throttle(name, minGap) {
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
  if (lastPlayed[name] && now - lastPlayed[name] < minGap) return false;
  lastPlayed[name] = now;
  return true;
}

export function play(name, opts) {
  if (!Sound.sfxOn) return false;
  const gt = ensureGraph();
  if (!gt) return false;
  if (Sound.ctx.state === 'suspended') Sound.ctx.resume().catch(() => {});
  const o = opts || {};
  const t = Sound.ctx.currentTime + 0.005;
  const fam = familyOf(o.attr || 'arcane');
  try {
    if (name === 'cast') {
      (CAST[fam] || CAST.arcane)(t, o);
      return true;
    }
    if (name === 'hit') {
      if (!throttle('hit', 0.035)) return true;
      if (o.weak) {
        // 약점(상성 우위) — 한 겹 더 날카롭게
        (HIT[fam] || HIT.arcane)(t, o);
        bell(null, { t0: t, f: mtof(96), dur: 0.16, vol: 0.035, ratios: [1, 2.4], vols: [1, 0.3] });
        hiss(null, { t0: t, dur: 0.07, vol: 0.07, filter: 'highpass', f0: 2800 });
      } else {
        (HIT[fam] || HIT.arcane)(t, o);
      }
      return true;
    }
    if (name === 'nullify') {
      CAST.nullify(t, o);
      return true;
    }
    if (name === 'step' || name === 'stepRun') {
      SIMPLE[name](t, o);
      return true;
    }
    if (SIMPLE[name]) {
      SIMPLE[name](t, o);
      return true;
    }
    if (HIT[name]) { HIT[name](t, o); return true; }
    if (CAST[name]) { CAST[name](t, o); return true; }
    SIMPLE.ui(t);
    return true;
  } catch (e) {
    return false;   // 소리를 못 내도 게임은 계속된다
  }
}

// ───────── 열기 / 잠금 ─────────
function silentBlip() {
  try {
    const ctx = Sound.ctx;
    const b = ctx.createBuffer(1, 1, ctx.sampleRate);
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.connect(ctx.destination);
    s.start(0);
  } catch (e) { /* 무시 */ }
}

export function unlock() {
  const gt = ensureGraph();
  if (!gt) return false;
  if (Sound.ctx.state === 'suspended') Sound.ctx.resume().catch(() => {});
  silentBlip();
  Sound.unlocked = true;
  // 게임이 BGM을 원했는데 첫 입력이 없어 못 틀었던 경우 여기서 이어 튼다
  if (Sound.musicOn && Sound.wantMusic && !Sound.playing) startMusic(Sound.scene);
  return true;
}

// 첫 사용자 입력 한 번이면 충분하다. 캡처 단계에서 먼저 듣는다.
const EVENTS = ['pointerdown', 'touchstart', 'keydown', 'click'];
let listening = false;
export function armUnlock() {
  if (listening) return;
  if (!('AudioContext' in window) && !('webkitAudioContext' in window)) return;  // iPhone 미니앱 화면
  listening = true;
  const once = () => {
    unlock();
    if (Sound.unlocked) {
      EVENTS.forEach((ev) => document.removeEventListener(ev, once, true));
      listening = false;
    }
  };
  EVENTS.forEach((ev) => document.addEventListener(ev, once, true));
}
armUnlock();

// 탭을 가리면 소리를 멈추고(배터리·CPU), 돌아오면 이어서 튼다
document.addEventListener('visibilitychange', () => {
  if (!Sound.ctx) return;
  if (document.visibilityState === 'hidden') {
    clearInterval(pumpTimer);
    pumpTimer = 0;
    try { Sound.ctx.suspend(); } catch (e) { /* 무시 */ }
  } else {
    if (Sound.unlocked) {
      try { Sound.ctx.resume(); } catch (e) { /* 무시 */ }
      if (Sound.playing) {
        nextBeatTime = Sound.ctx.currentTime + 0.05;
        clearInterval(pumpTimer);
        pumpTimer = setInterval(pump, 90);
      }
    }
  }
});

// ───────── 진단 (테스트용) ─────────
// 마스터에 붙은 분석기로 지금 나오는 소리의 크기를 잰다.
export function level() {
  if (!g || !g.analyser) return { rms: 0, peak: 0 };
  const arr = new Float32Array(g.analyser.fftSize);
  g.analyser.getFloatTimeDomainData(arr);
  let peak = 0, sum = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (Math.abs(v) > peak) peak = Math.abs(v);
    sum += v * v;
  }
  return { rms: Math.sqrt(sum / arr.length), peak };
}

export function state() {
  return {
    ready: Sound.ready,
    unlocked: Sound.unlocked,
    musicOn: Sound.musicOn,
    sfxOn: Sound.sfxOn,
    playing: Sound.playing,
    scene: Sound.scene,
    ctxState: Sound.ctx ? Sound.ctx.state : 'none',
    musicGain: g ? Math.round(g.music.gain.value * 1000) / 1000 : 0,
    sfxGain: g ? Math.round(g.sfx.gain.value * 1000) / 1000 : 0,
    beat: beatIdx,
    ...level(),
  };
}

// 오프라인 렌더 — 실제로 듣지 않고 파형을 만들어 크기·클리핑을 잰다.
// items: [{name:'kill'}, {name:'cast', attr:'fire'}] 또는 [{music: 4}] (4초 BGM)
export async function renderOffline(items, seconds) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OAC) return null;
  const sr = 48000;
  const len = Math.ceil(sr * (seconds || 4));
  const ctx = new OAC(2, len, sr);
  const save = { g };
  g = buildGraph(ctx);
  g.music.gain.value = VOL.music;
  g.sfx.gain.value = VOL.sfx;
  const out = [];
  try {
    for (const it of items) {
      if (it.music != null) {
        const end = it.music;
        let beat = 0;
        for (let t = 0.05; t < end; t += BEAT) {
          scheduleBeat(g, beat % PHRASE, t);
          beat++;
        }
        continue;
      }
      const t0 = it.at == null ? 0.05 : it.at;
      const fam = familyOf(it.attr || 'arcane');
      if (it.raw === 'hiss') { hiss(null, Object.assign({ t0 }, it)); continue; }
      if (it.raw === 'tone') { tone(null, Object.assign({ t0 }, it)); continue; }
      if (it.name === 'cast') (CAST[fam] || CAST.arcane)(t0, it);
      else if (it.name === 'hit') (HIT[fam] || HIT.arcane)(t0, it);
      else if (it.name === 'nullify') CAST.nullify(t0, it);
      else if (SIMPLE[it.name]) SIMPLE[it.name](t0, it);
      else if (HIT[it.name]) HIT[it.name](t0, it);
      else if (CAST[it.name]) CAST[it.name](t0, it);
    }
    const buf = await ctx.startRendering();
    const chans = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
    let peak = 0, sum = 0, clipped = 0, peakAt = 0, loud = 0;
    for (const ch of chans) {
      for (let i = 0; i < ch.length; i++) {
        const v = ch[i];
        if (Math.abs(v) > peak) { peak = Math.abs(v); peakAt = i / sr; }
        if (Math.abs(v) >= 0.999) clipped++;
        if (Math.abs(v) > 0.25) loud++;
        sum += v * v;
      }
    }
    out.push({
      peak: Math.round(peak * 1000) / 1000, rms: Math.round(Math.sqrt(sum / (chans.length * len)) * 1000) / 1000,
      clipped, peakAt: Math.round(peakAt * 1000) / 1000, loud,
    });
  } finally {
    g = save.g;
  }
  return out;
}

export default Sound;

// 게임 쪽에서 Sound.play(...)처럼 묶어서 쓴다 (선언을 올려 둔다)
Object.assign(Sound, {
  startMusic, stopMusic, setMusic, setSfx, setScene, unlock, play, level, state, renderOffline, familyOf, armUnlock,
});
