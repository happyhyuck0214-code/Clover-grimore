// 클로버 그리모어 — 정적 웹(GitHub Pages)용 로컬 API
//
// GitHub Pages에는 Flask(app.py) 서버가 없다. 그래서 api/* 요청을 네트워크로 보내지 않고
// 이 모듈이 브라우저 localStorage 안에서 **서버와 같은 규칙으로** 판정해 응답을 만든다.
//
// 규칙의 출처는 app.py 하나다. 아래 상수와 계산식은 app.py와 값이 같아야 하며,
// 어느 한쪽을 고치면 다른 쪽도 같이 고쳐야 한다.
//   * 등급 확률 세잎 84 / 네잎 14 / 다섯잎 2 (GRADE_TABLE)
//   * 속성 35종 가중치 뽑기 — 일반 10 · 특수 6 · 상위 2 (data.js ATTR_ROLL_TABLE)
//   * 뽑기 결과는 30분 동안 고정 — 새로고침 리롤 방지 (pending.rolled_at)
//   * 처치 경험치 20*몬스터레벨, 코인 6+6*레벨, 레벨업 곡선 xpToNext(level)
//   * 스탯 포인트는 보유한 sp 안에서만 투자/회수
//   * tick은 0.25초보다 자주 오면 진행 판정을 건너뛴다
//
// 저장 단위는 **브라우저 하나**다. 같은 사람이 다른 기기·다른 브라우저에서 열면
// 다른 계정 저장소가 된다(서버 계정과 달리 기기 간 동기화가 없다).

import { GRADES, ATTR_POOL, QUEST_DEFS, rollAttr as rollAttrWeighted, rollBook as rollBookWeighted, STATS, xpToNext } from './data.js';

// 퀘스트 보상 — data.js QUEST_DEFS(app.py QUEST_REWARDS와 동일): id -> [xp, coins, 반복 가능]
const QUEST_REWARDS = Object.fromEntries(
  Object.values(QUEST_DEFS).map((q) => [q.id, [q.xp, q.coins, !!q.repeat]]),
);

const DB_KEY = 'cg_local_db_v1';

// 등급 가중치 세잎 84 / 네잎 14 / 다섯잎 2 (app.py GRADE_TABLE과 동일)
const GRADE_TABLE = [['seip', 840], ['neip', 140], ['daseotip', 20]];
// 옛 이름(자선님)으로 저장된 진행을 다섯잎으로 옮긴다
const GRADE_ALIASES = { jaseonnim: 'daseotip' };

// 마나·마법 위력은 data.js의 등급표를 그대로 읽는다 (게임 수치의 단일 출처)
const GRADE_MANA = Object.fromEntries(Object.values(GRADES).map((g) => [g.id, g.mana]));
const GRADE_POWER = Object.fromEntries(Object.values(GRADES).map((g) => [g.id, g.power]));

const AVATAR_KEYS = ['body', 'skin', 'hairStyle', 'hairColor', 'eyes', 'mouth', 'cloth'];
const STAT_KEYS = ['hp', 'mag', 'atk', 'spd', 'focus'];
const STAT_CAP = Object.fromEntries(STATS.map((s) => [s.key, s.cap]));

const START_ROOM = 'village-1';
const MAX_KILLS_PER_TICK = 12;
const TICK_MIN_GAP = 0.25;   // 초
const REROLL_WINDOW = 1800;  // 초 (30분)

// ───────── 저장소 ─────────

function emptyDb() {
  return { version: 1, seq: 1, users: {}, tokens: {}, chars: {}, pending: {} };
}

function readDb() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) return emptyDb();
    const db = JSON.parse(raw);
    if (!db || typeof db !== 'object') return emptyDb();
    for (const key of ['users', 'tokens', 'chars', 'pending']) {
      if (!db[key] || typeof db[key] !== 'object') db[key] = {};
    }
    if (typeof db.seq !== 'number') db.seq = 1;
    // 명칭 정정(자선님 → 다섯잎) 전에 저장된 진행도 이어서 쓸 수 있게.
    // 다섯잎은 무효화 전용이므로 속성도 무효화로 맞춘다.
    for (const group of [db.chars, db.pending]) {
      for (const row of Object.values(group)) {
        if (!row) continue;
        if (GRADE_ALIASES[row.grade]) row.grade = GRADE_ALIASES[row.grade];
        if (row.grade === 'daseotip' && row.attr !== 'nullify') row.attr = 'nullify';
      }
    }
    return db;
  } catch (e) {
    return emptyDb();
  }
}

function writeDb(db) {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
    return true;
  } catch (e) {
    return false;
  }
}

function nextId(db) {
  const id = db.seq;
  db.seq = id + 1;
  return id;
}

// ───────── 규칙 (app.py와 동일) ─────────

function eff(value, per, cap) {
  const v = Math.max(0, Math.trunc(value || 0));
  return Math.min(v, cap) * per + Math.max(0, v - cap) * per / 2;
}

function round(value, digits) {
  const m = Math.pow(10, digits);
  return Math.round(value * m) / m;
}

function derived(grade, stats, level) {
  const s = stats || {};
  return {
    maxHp: round(100 + eff(s.hp, 14, STAT_CAP.hp), 1),
    maxMp: GRADE_MANA[grade] || 100,
    magMul: round(1 + eff(s.mag, 0.026, STAT_CAP.mag), 3),
    atkMul: round(1 + eff(s.atk, 0.022, STAT_CAP.atk), 3),
    moveMul: round(1 + eff(s.spd, 0.010, STAT_CAP.spd), 3),
    cdMul: round(1 - eff(s.spd, 0.0015, STAT_CAP.spd), 3),
    manaRegen: round(1 + eff(s.focus, 0.015, STAT_CAP.focus), 3),
    manaCost: round(1 - eff(s.focus, 0.010, STAT_CAP.focus), 3),
    power: GRADE_POWER[grade] || 1.0,
    xpToNext: xpToNext(level),
  };
}

function rollGrade() {
  const total = GRADE_TABLE.reduce((sum, row) => sum + row[1], 0);
  const pick = Math.random() * total;
  let acc = 0;
  for (const [grade, weight] of GRADE_TABLE) {
    acc += weight;
    if (pick <= acc) return grade;
  }
  return GRADE_TABLE[GRADE_TABLE.length - 1][0];
}

function rollAttr() {
  return rollAttrWeighted();
}

function rollBook() {
  // 다섯잎이면 속성 대신 무효화 전용
  return rollBookWeighted();
}

function clampNumber(value, low, high, fallback) {
  const n = typeof value === 'number' ? value : parseFloat(value);
  if (!isFinite(n)) return fallback;
  return Math.max(low, Math.min(high, n));
}

function validName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.trim();
  const len = [...name].length;
  if (len < 2 || len > 8) return null;
  for (const ch of name) {
    const code = ch.codePointAt(0);
    if (code < 32 || code === 127) return null;
  }
  return name;
}

function cleanAvatar(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const key of AVATAR_KEYS) {
    const value = raw[key] === undefined ? 0 : raw[key];
    if (key === 'cloth') {
      if (typeof value !== 'string' || value.length !== 7 || value[0] !== '#') return null;
      if (!/^[0-9a-fA-F]{6}$/.test(value.slice(1))) return null;
      out[key] = value;
    } else {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 31) return null;
      out[key] = value;
    }
  }
  return out;
}

// ───────── 비밀번호 ─────────
// 서버는 PBKDF2-SHA256(120000). 브라우저에서도 crypto.subtle로 같은 방식을 쓴다.
// (https·localhost에서만 crypto.subtle이 열리므로, 안 되면 조용히 대체 해시를 쓴다)

function toHex(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(bytes) {
  const arr = new Uint8Array(bytes);
  if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(arr);
  else for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
  return toHex(arr);
}

function fallbackHash(text) {
  // crypto.subtle을 못 쓸 때만 쓰는 최소한의 해시 (같은 브라우저 안에서만 쓰인다)
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
  }
  return 'fb' + h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

async function hashPw(password, salt) {
  const subtle = window.crypto && window.crypto.subtle;
  if (subtle && typeof TextEncoder !== 'undefined') {
    try {
      const enc = new TextEncoder();
      const key = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
      const bits = await subtle.deriveBits(
        { name: 'PBKDF2', salt: enc.encode(salt), iterations: 120000, hash: 'SHA-256' },
        key,
        256,
      );
      return toHex(new Uint8Array(bits));
    } catch (e) {
      /* 아래 대체 해시로 */
    }
  }
  return fallbackHash(salt + ':' + password);
}

// ───────── 상태 직렬화 (app.py의 player_state) ─────────

function playerState(char) {
  const stats = {};
  for (const key of STAT_KEYS) stats[key] = Math.trunc((char.stats && char.stats[key]) || 0);
  const state = {
    grade: char.grade,
    attr: char.attr,
    name: char.name,
    avatar: { ...char.avatar },
    equip: { ...(char.equip || {}) },
    level: char.level,
    xp: char.xp,
    coins: char.coins,
    sp: char.sp,
    stats,
    hp: round(char.hp, 1),
    mp: round(char.mp, 1),
    pos: { ...char.pos },
    yaw: char.yaw,
    room: char.room,
    createdAt: char.createdAt,
    quests: { ...(char.quests || {}) },
  };
  state.derived = derived(char.grade, stats, char.level);
  return state;
}

function charFor(db, userId) {
  const key = String(userId);
  const char = db.chars[key];
  return char ? playerState(char) : null;
}

function roomPlayers(db, room, excludeUserId) {
  const out = [];
  for (const [ownerId, char] of Object.entries(db.chars)) {
    if (char.room !== room) continue;
    if (excludeUserId !== undefined && String(ownerId) === String(excludeUserId)) continue;
    const state = playerState(char);
    out.push({
      id: Number(ownerId),
      name: state.name,
      level: state.level,
      attr: state.attr,
      grade: state.grade,
      avatar: state.avatar,
      pos: state.pos,
      yaw: state.yaw,
      hp: state.hp,
      maxHp: state.derived.maxHp,
    });
  }
  return out;
}

function userForToken(db, token) {
  if (!token) return null;
  const userId = db.tokens[token];
  if (!userId) return null;
  // users는 아이디(username)로 찾고, 토큰에는 숫자 id가 들어 있다 (app.py의 users/tokens 관계와 같다)
  for (const user of Object.values(db.users)) {
    if (user && user.id === userId) return user;
  }
  return null;
}

function now() {
  return Date.now() / 1000;
}

function fail(error, code) {
  return { ok: false, error, code: code || 400 };
}

// ───────── 라우트 ─────────

async function route(path, body, token) {
  const db = readDb();

  switch (path) {
    case 'load':
      // 앱이 게임 정보를 확인하는 첫 호출. 서버가 돌려주던 것과 같은 모양.
      return {
        ok: true,
        game: 'clover-grimoire',
        slice: 1,
        grades: GRADE_TABLE.map((row) => row[0]),
        attrPool: ATTR_POOL.slice(),
        storage: 'local',
      };

    case 'signup': {
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if ([...username].length < 2 || [...username].length > 16) {
        return fail('아이디는 2~16자로 정해 주세요.');
      }
      if (/\s/.test(username)) return fail('아이디에 공백은 쓸 수 없습니다.');
      if (password.length < 4) return fail('비밀번호는 4자 이상이어야 합니다.');
      if (db.users[username]) return fail('이미 있는 아이디입니다. 로그인해 주세요.', 409);

      const salt = randomHex(8);
      const hash = await hashPw(password, salt);
      const fresh = readDb(); // 해시하는 동안 다른 탭이 먼저 만들었을 수 있다
      if (fresh.users[username]) return fail('이미 있는 아이디입니다. 로그인해 주세요.', 409);
      const id = nextId(fresh);
      fresh.users[username] = { id, salt, hash, createdAt: now() };
      const newToken = 'lt_' + randomHex(20);
      fresh.tokens[newToken] = id;
      writeDb(fresh);
      return { ok: true, token: newToken, username, char: null };
    }

    case 'login': {
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const user = db.users[username];
      if (!user) return fail('아이디 또는 비밀번호가 맞지 않습니다.', 401);
      const hash = await hashPw(password, user.salt);
      if (hash !== user.hash) return fail('아이디 또는 비밀번호가 맞지 않습니다.', 401);
      const fresh = readDb();
      const newToken = 'lt_' + randomHex(20);
      fresh.tokens[newToken] = user.id;
      writeDb(fresh);
      return { ok: true, token: newToken, username, char: charFor(fresh, user.id) };
    }

    case 'logout': {
      if (token && db.tokens[token]) {
        delete db.tokens[token];
        writeDb(db);
      }
      return { ok: true };
    }

    case 'me': {
      const user = userForToken(db, token);
      if (!user) return fail('로그인이 필요합니다.', 401);
      return { ok: true, username: user.username, char: charFor(db, user.id) };
    }

    case 'begin': {
      // 마도서 뽑기 — 등급·속성은 한 번 정해지면 30분 동안 바뀌지 않는다(리롤 방지).
      const user = userForToken(db, token);
      if (!user) return fail('로그인이 필요합니다.', 401);
      if (charFor(db, user.id)) return fail('이미 마도서를 받았습니다.', 409);

      const pending = db.pending[String(user.id)];
      const t = now();
      if (pending && t - pending.rolledAt < REROLL_WINDOW) {
        return { ok: true, grade: pending.grade, attr: pending.attr, reused: true };
      }
      const rolled = rollBook();
      const grade = rolled.grade;
      const attr = rolled.attr;
      db.pending[String(user.id)] = { grade, attr, rolledAt: t };
      writeDb(db);
      return { ok: true, grade, attr };
    }

    case 'create': {
      // 이름·아바타 확정. 등급·속성은 begin이 정해 둔 값을 그대로 쓴다.
      const user = userForToken(db, token);
      if (!user) return fail('로그인이 필요합니다.', 401);
      if (charFor(db, user.id)) return fail('이미 마도서를 받았습니다.', 409);
      const name = validName(body.name);
      if (!name) return fail('이름은 2~8자로 지어 주세요.');
      const avatar = cleanAvatar(body.avatar);
      if (!avatar) return fail('아바타 설정이 올바르지 않습니다.');

      const pending = db.pending[String(user.id)];
      const t = now();
      if (!pending || t - pending.rolledAt > REROLL_WINDOW) {
        return fail('마도서 뽑기가 만료되었습니다. 다시 뽑아 주세요.', 409);
      }
      const stats = {};
      for (const key of STAT_KEYS) stats[key] = 0;
      db.chars[String(user.id)] = {
        userId: user.id,
        grade: pending.grade,
        attr: pending.attr,
        name,
        avatar,
        equip: {},
        level: 1,
        xp: 0,
        coins: 0,
        sp: 0,
        stats,
        hp: 100,
        mp: GRADE_MANA[pending.grade] || 100,
        pos: { x: 0, z: 6 },
        yaw: 3.14159,
        room: START_ROOM,
        lastTick: 0,
        createdAt: t,
        updatedAt: t,
        quests: {},
      };
      delete db.pending[String(user.id)];
      writeDb(db);
      return { ok: true, char: charFor(db, user.id) };
    }

    case 'tick': {
      // 클라이언트의 1초 보고 — 경험치·코인·레벨업은 여기서 판정한다.
      const user = userForToken(db, token);
      if (!user) return fail('로그인이 필요합니다.', 401);
      const char = db.chars[String(user.id)];
      if (!char) return fail('캐릭터가 없습니다.', 404);

      const t = now();
      const seq = Math.trunc(clampNumber(body.seq, 0, 1e9, 0));
      const pos = body.pos && typeof body.pos === 'object' ? body.pos : {};
      const yaw = clampNumber(body.yaw, -10, 10, char.yaw);
      let hp = clampNumber(body.hp, 0, 100000, char.hp);
      let mp = clampNumber(body.mp, 0, 100000, char.mp);

      const events = [];
      let level = char.level;
      let xp = char.xp;
      let coins = char.coins;
      let sp = char.sp;
      const granted = [];

      // 퀘스트 상태 — 진행도는 클라이언트가 보고하고, 보상은 서버(app.py)처럼 QUEST_REWARDS로 판정한다.
      const quests = (char.quests && typeof char.quests === 'object') ? { ...char.quests } : {};
      const claimed = (quests.claimed && typeof quests.claimed === 'object') ? { ...quests.claimed } : {};
      const qstate = body.quest;
      if (qstate && typeof qstate === 'object' && typeof qstate.id === 'string' && QUEST_REWARDS[qstate.id]) {
        quests.state = {
          id: qstate.id,
          progress: Math.trunc(clampNumber(qstate.progress, 0, 9999, 0)),
          done: !!qstate.done,
        };
      }

      if (t - (char.lastTick || 0) >= TICK_MIN_GAP) {
        let kills = Array.isArray(body.kills) ? body.kills.slice(0, MAX_KILLS_PER_TICK) : [];
        for (const kill of kills) {
          if (!kill || typeof kill !== 'object') continue;
          const monLevel = Math.trunc(clampNumber(kill.level, 1, 100, 1));
          xp += 20 * monLevel;
          coins += 6 + monLevel * 6;
        }
        const claimId = body.claim;
        if (typeof claimId === 'string' && QUEST_REWARDS[claimId]) {
          const [qXp, qCoins, qRepeat] = QUEST_REWARDS[claimId];
          const have = Math.trunc(claimed[claimId] || 0);
          if (qRepeat || have < 1) {
            xp += qXp;
            coins += qCoins;
            claimed[claimId] = have + 1;
            granted.push(claimId);
            events.push({ type: 'quest_reward', id: claimId, xp: qXp, coins: qCoins });
          }
        }
        while (xp >= xpToNext(level) && level < 100) {
          xp -= xpToNext(level);
          level += 1;
          sp += 1;
          events.push({ type: 'levelup', level });
        }
      }
      quests.claimed = claimed;
      char.quests = quests;

      const maxHp = derived(char.grade, char.stats, level).maxHp;
      const maxMp = GRADE_MANA[char.grade] || 100;
      hp = Math.min(hp, maxHp);
      mp = Math.min(mp, maxMp);

      char.level = level;
      char.xp = xp;
      char.coins = coins;
      char.sp = sp;
      char.hp = hp;
      char.mp = mp;
      char.pos = {
        x: round(clampNumber(pos.x, -60, 60, 0), 2),
        z: round(clampNumber(pos.z, -60, 60, 0), 2),
      };
      char.yaw = yaw;
      char.lastTick = t;
      char.updatedAt = t;
      writeDb(db);

      return {
        ok: true,
        player: playerState(char),
        room: { id: char.room, players: roomPlayers(db, char.room, user.id) },
        events,
        claimed: granted,
        ackSeq: seq,
      };
    }

    case 'stat': {
      // 스탯 포인트 투자 — 보유한 sp 안에서만.
      const user = userForToken(db, token);
      if (!user) return fail('로그인이 필요합니다.', 401);
      const char = db.chars[String(user.id)];
      if (!char) return fail('캐릭터가 없습니다.', 404);
      const key = body.key;
      if (!STAT_KEYS.includes(key)) return fail('없는 스탯입니다.');
      const points = Math.trunc(clampNumber(body.points, 1, 99, 1));
      const sign = body.sign === -1 || body.sign === '-1' ? -1 : 1;

      const stats = {};
      for (const s of STAT_KEYS) stats[s] = Math.trunc((char.stats && char.stats[s]) || 0);
      let sp = char.sp;
      if (sign < 0) {
        const take = Math.min(points, stats[key]);
        stats[key] -= take;
        sp += take;
      } else {
        const give = Math.min(points, sp);
        stats[key] += give;
        sp -= give;
      }
      char.stats = stats;
      char.sp = sp;
      char.updatedAt = now();
      writeDb(db);
      return { ok: true, player: playerState(char) };
    }

    case 'room': {
      const user = userForToken(db, token);
      if (!user) return fail('로그인이 필요합니다.', 401);
      const char = db.chars[String(user.id)];
      if (!char) return fail('캐릭터가 없습니다.', 404);
      return {
        ok: true,
        room: { id: char.room, players: roomPlayers(db, char.room, user.id) },
        serverTime: now(),
      };
    }

    default:
      return fail('없는 요청입니다: ' + path, 404);
  }
}

// ───────── 진입점 ─────────

/**
 * game.js의 Net.call / Net.tick이 부르는 자리.
 * 서버(fetch)와 같은 모양의 응답 객체를 돌려주므로 클라이언트 코드는 그대로 돈다.
 */
export async function localApi(path, body, token) {
  const clean = String(path || '').replace(/^\/+/, '').split('?')[0];
  try {
    // 네트워크처럼 아주 약간의 지연을 준다 (로딩 표시·연출 타이밍이 서버판과 같아진다)
    await new Promise((resolve) => setTimeout(resolve, 60));
    return await route(clean, body && typeof body === 'object' ? body : {}, token || '');
  } catch (e) {
    console.error('[clover] 로컬 저장소 처리 중 오류', e);
    return { ok: false, error: '진행을 저장하지 못했습니다. 브라우저 저장 공간이 가득 찼는지 확인해 주세요.' };
  }
}

// 테스트용 (게임 코드는 쓰지 않는다)
export const __localTest = { rollGrade, rollAttr, rollBook, xpToNext, derived, GRADE_TABLE, ATTR_POOL, DB_KEY };
