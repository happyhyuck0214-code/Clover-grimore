// 클로버 그리모어 — 게임 수치의 단일 출처 (기획서 4·5·8·14장)
//
// 이 파일이 등급표·속성·뽑기 확률·스탯·아바타의 정본이다.
// app.py(서버)와 web/local-api.js(정적 웹 판정)는 같은 값을 각자의 언어로 들고 있으므로,
// 여기 수치를 고치면 그 두 곳도 함께 고친다.
//
// 2026-12-17 퀄리티 업:
//   * 속성 34종 — 사원소 4 + 파생 18 + 특수 6 + 상위 6 (다섯잎 전용 '무효화'는 뽑기 풀 밖)
//   * 상위 속성도 뽑기 풀에 들어왔다 (낮은 확률)
//   * 등급 확률 세잎 84% · 네잎 14% · 다섯잎 2%
//   * 최상위 등급 이름 정정: 자선님 → 다섯잎. 다섯잎은 속성 대신 무효화 전용.

export const GRADES = {
  seip: {
    id: 'seip',
    name: '세잎',
    // 잎은 순우리말이라 한자가 없다. 표지에는 이름을 그대로 새긴다 (game.js: book-grade).
    label: '세잎',
    hint: '마나가 가장 얕게 깃든 책',
    mana: 100,
    power: 1.0,
    color: '#7fa8c9',
    glow: '#cfe6f5',
    odds: 0.84,
  },
  neip: {
    id: 'neip',
    name: '네잎',
    label: '네잎',
    hint: '마나가 책을 적셔 든 책',
    mana: 160,
    power: 1.12,
    color: '#a8b8cc',
    glow: '#e6f0ff',
    odds: 0.14,
  },
  daseotip: {
    id: 'daseotip',
    name: '다섯잎',
    label: '다섯잎',
    hint: '다섯 번째 잎이 돋은, 마법을 삼키는 책',
    mana: 240,
    power: 1.3,
    color: '#c8303f',
    glow: '#ff8a7a',
    odds: 0.02,
    // 다섯잎이 뽑히면 속성 대신 무효화(안티 매직) 전용이 된다.
    nullifyOnly: true,
  },
};

// ───────── 속성 ─────────
// fx: 두 엔진(engine.js·engine2d.js)이 스킬 이펙트 모양을 고르는 열쇠.
//     cube · flame · shard · petal · ring · cross · bone · panel · blob · void · spark · wave · leaf · rock · mist · metal
// line: 모태 원소(상성). null이면 상성이 없다 (특수·상위 속성).

const A = (o) => ({ ...o, id: o.id, color: o.color, dark: o.dark, glow: o.glow || o.color });

export const ATTRIBUTES = {
  // ── 사원소 ──
  water: A({ id: 'water', name: '물', hanja: '水', line: 'water', color: '#3fa9e0', dark: '#1d6f9c', glow: '#a8e4ff', fx: 'blob',
    skills: [
      { name: '물방울 탄', desc: '물방울을 응축해 앞으로 쏘아 보낸다.' },
      { name: '밀물 파동', desc: '발밑에서 물결이 퍼져 주변을 밀어낸다.' }] }),
  fire: A({ id: 'fire', name: '불', hanja: '火', line: 'fire', color: '#ff6b35', dark: '#b8391a', glow: '#ffc07a', fx: 'flame',
    skills: [
      { name: '불티', desc: '불티를 모아 앞으로 튕긴다.' },
      { name: '화염 폭발', desc: '발밑에서 화염이 솟구친다.' }] }),
  wind: A({ id: 'wind', name: '바람', hanja: '風', line: 'wind', color: '#7fe0b0', dark: '#2f8a67', glow: '#c8ffe4', fx: 'wave',
    skills: [
      { name: '칼바람', desc: '날카로운 바람을 앞으로 내보낸다.' },
      { name: '돌풍', desc: '몸을 감싸 도는 돌풍으로 주변을 친다.' }] }),
  earth: A({ id: 'earth', name: '땅', hanja: '土', line: 'earth', color: '#c08a4a', dark: '#7c5426', glow: '#e8c896', fx: 'rock',
    skills: [
      { name: '돌덩이', desc: '땅에서 돌을 뽑아 던진다.' },
      { name: '지면 강타', desc: '땅을 내리쳐 충격을 퍼뜨린다.' }] }),

  // ── 파생 · 물 계통 ──
  ice: A({ id: 'ice', name: '얼음', hanja: '氷', line: 'water', color: '#9fe6ff', dark: '#4d8fa8', glow: '#e2f8ff', fx: 'shard',
    skills: [
      { name: '고드름', desc: '고드름을 쏘아 꽂는다.' },
      { name: '빙결 파장', desc: '발밑을 얼려 주변을 얼린다.' }] }),
  fog: A({ id: 'fog', name: '안개', hanja: '霧', line: 'water', color: '#b9c8d8', dark: '#6b7a8c', glow: '#e6eef8', fx: 'mist',
    skills: [
      { name: '안개 탄', desc: '뭉친 안개를 던진다.' },
      { name: '자욱한 안개', desc: '주변을 안개로 덮어 친다.' }] }),
  steam: A({ id: 'steam', name: '증기', hanja: '蒸', line: 'water', color: '#dfe9ee', dark: '#8a9aa4', glow: '#ffffff', fx: 'mist',
    skills: [
      { name: '증기 분사', desc: '뜨거운 증기를 내뿜는다.' },
      { name: '끓는 김', desc: '발밑에서 김이 끓어오른다.' }] }),
  wave: A({ id: 'wave', name: '파도', hanja: '波', line: 'water', color: '#2f7fbf', dark: '#155a8c', glow: '#8fd8ff', fx: 'wave',
    skills: [
      { name: '파도 조각', desc: '파도 한 조각을 앞으로 던진다.' },
      { name: '큰 물결', desc: '사방으로 물결을 밀어낸다.' }] }),
  poison: A({ id: 'poison', name: '독', hanja: '毒', line: 'water', color: '#b072e0', dark: '#5d2f86', glow: '#e6b8ff', fx: 'blob',
    skills: [
      { name: '맹독 침', desc: '맹독을 묻힌 침을 쏘아 보낸다.' },
      { name: '부식의 웅덩이', desc: '발밑에 독이 퍼져 주변을 녹인다.' }] }),

  // ── 파생 · 불 계통 ──
  lava: A({ id: 'lava', name: '용암', hanja: '熔', line: 'fire', color: '#ff4d1a', dark: '#8c1c06', glow: '#ffb04a', fx: 'flame',
    skills: [
      { name: '용암 방울', desc: '용암을 한 방울 튕긴다.' },
      { name: '용암 분출', desc: '발밑에서 용암이 솟는다.' }] }),
  ash: A({ id: 'ash', name: '재', hanja: '灰', line: 'fire', color: '#a89a8c', dark: '#6a5f55', glow: '#e0d6c8', fx: 'cube',
    skills: [
      { name: '재부스러기', desc: '재를 뭉쳐 던진다.' },
      { name: '잿더미 확산', desc: '잿더미가 주변으로 퍼진다.' }] }),
  smoke: A({ id: 'smoke', name: '연기', hanja: '煙', line: 'fire', color: '#8a8f96', dark: '#4f545a', glow: '#c8cdd4', fx: 'mist',
    skills: [
      { name: '연기 구슬', desc: '연기를 뭉쳐 던진다.' },
      { name: '먹구름', desc: '주변을 연기로 뒤덮는다.' }] }),
  hellfire: A({ id: 'hellfire', name: '지옥불', hanja: '獄', line: 'fire', color: '#e03a8f', dark: '#7a1245', glow: '#ff9fd8', fx: 'flame',
    skills: [
      { name: '업화', desc: '업화를 검붉게 벼려 앞으로 내지른다.' },
      { name: '지옥문', desc: '발밑에 지옥문이 열려 불길이 솟는다.' }] }),

  // ── 파생 · 바람 계통 ──
  storm: A({ id: 'storm', name: '폭풍', hanja: '暴', line: 'wind', color: '#5f9ea0', dark: '#2f6a6c', glow: '#b8f0f0', fx: 'wave',
    skills: [
      { name: '돌개바람', desc: '회오리를 앞으로 보낸다.' },
      { name: '폭풍 강타', desc: '거센 바람으로 주변을 내리친다.' }] }),
  lightning: A({ id: 'lightning', name: '번개', hanja: '雷', line: 'wind', color: '#ffe14d', dark: '#b79a00', glow: '#fff8b8', fx: 'spark',
    skills: [
      { name: '번갯불', desc: '번갯불을 곧게 내지른다.' },
      { name: '연쇄 번개', desc: '발밑에서 번개가 연달아 튄다.' }] }),
  sound: A({ id: 'sound', name: '음파', hanja: '音', line: 'wind', color: '#8fd8ff', dark: '#3a7fa8', glow: '#dff4ff', fx: 'ring',
    skills: [
      { name: '음파 절단', desc: '음파를 칼날처럼 세워 앞으로 보낸다.' },
      { name: '공명 폭발', desc: '공명을 터뜨려 주변을 울린다.' }] }),

  // ── 파생 · 땅 계통 ──
  plant: A({ id: 'plant', name: '식물', hanja: '植', line: 'earth', color: '#4caf50', dark: '#276b2b', glow: '#a8f0a0', fx: 'leaf',
    skills: [
      { name: '가시 덩굴', desc: '가시 덩굴을 뻗어 찌른다.' },
      { name: '덩굴 휘감기', desc: '발밑에서 덩굴이 솟아 휘감는다.' }] }),
  sand: A({ id: 'sand', name: '모래', hanja: '沙', line: 'earth', color: '#e0c07a', dark: '#9c7f3c', glow: '#fff0c0', fx: 'cube',
    skills: [
      { name: '모래알', desc: '모래를 단단히 뭉쳐 쏜다.' },
      { name: '모래 소용돌이', desc: '발밑의 모래가 소용돌이친다.' }] }),
  crystal: A({ id: 'crystal', name: '수정', hanja: '晶', line: 'earth', color: '#b28dff', dark: '#6b46b8', glow: '#e6d8ff', fx: 'shard',
    skills: [
      { name: '수정 파편', desc: '수정 파편을 쏘아 보낸다.' },
      { name: '수정 가시밭', desc: '발밑에서 수정 가시가 솟는다.' }] }),
  iron: A({ id: 'iron', name: '철', hanja: '鐵', line: 'earth', color: '#8d99a6', dark: '#4f5a66', glow: '#d8e2ec', fx: 'metal',
    skills: [
      { name: '쇳조각', desc: '쇳조각을 튕겨 보낸다.' },
      { name: '철퇴 낙하', desc: '머리 위로 철퇴가 떨어진다.' }] }),
  mud: A({ id: 'mud', name: '진흙', hanja: '泥', line: 'earth', color: '#9a7b52', dark: '#4a3a22', glow: '#d8bd94', fx: 'blob',
    skills: [
      { name: '진흙 덩이', desc: '질척한 진흙을 뭉쳐 던진다.' },
      { name: '수렁', desc: '발밑이 수렁이 되어 발을 붙잡는다.' }] }),
  bloom: A({ id: 'bloom', name: '꽃', hanja: '花', line: 'earth', color: '#f47fb4', dark: '#a8325f', glow: '#ffd0e4', fx: 'petal',
    skills: [
      { name: '꽃잎 칼날', desc: '꽃잎을 칼날처럼 날려 보낸다.' },
      { name: '만개', desc: '꽃이 터져 꽃잎 폭풍을 일으킨다.' }] }),

  // ── 특수 (상성 없음) ──
  star: A({ id: 'star', name: '별', hanja: '星', line: null, color: '#ffe9a8', dark: '#8a6fb8', glow: '#fff6d0', fx: 'cross',
    skills: [
      { name: '별똥별', desc: '작은 별을 떼어 앞으로 던진다.' },
      { name: '유성우', desc: '머리 위로 유성이 쏟아진다.' }] }),
  barrier: A({ id: 'barrier', name: '결계', hanja: '結', line: null, color: '#7fe8d0', dark: '#2f8f7f', glow: '#d0fff4', fx: 'panel',
    skills: [
      { name: '결계진', desc: '결계를 앞으로 펼쳐 밀어낸다.' },
      { name: '봉쇄진', desc: '발밑에 봉인진이 새겨져 주변을 가둔다.' }] }),
  bone: A({ id: 'bone', name: '뼈', hanja: '骨', line: null, color: '#e6e0cc', dark: '#8a8272', glow: '#fffaf0', fx: 'bone',
    skills: [
      { name: '뼈 창', desc: '뼈를 뽑아 창으로 던진다.' },
      { name: '해골 파동', desc: '발밑에서 해골이 솟아 파동을 낸다.' }] }),
  blood: A({ id: 'blood', name: '피', hanja: '血', line: null, color: '#c01f38', dark: '#5e0d1c', glow: '#ff8f9a', fx: 'blob',
    skills: [
      { name: '혈창', desc: '피를 굳혀 창으로 내지른다.' },
      { name: '혈폭', desc: '피가 터져 주변을 물들인다.' }] }),
  mirror: A({ id: 'mirror', name: '거울', hanja: '鏡', line: null, color: '#cfe8f2', dark: '#6f8f9f', glow: '#ffffff', fx: 'panel',
    skills: [
      { name: '거울 파편', desc: '거울 조각을 쏘아 보낸다.' },
      { name: '반사진', desc: '거울이 둘러쳐져 빛을 되돌린다.' }] }),
  ink: A({ id: 'ink', name: '먹', hanja: '墨', line: null, color: '#6a6280', dark: '#171526', glow: '#a88fe8', fx: 'blob',
    skills: [
      { name: '먹물 창', desc: '먹물을 창으로 굳혀 던진다.' },
      { name: '먹물 소용돌이', desc: '발밑에서 먹물이 소용돌이친다.' }] }),
  moon: A({ id: 'moon', name: '달', hanja: '月', line: null, color: '#e8ecff', dark: '#8f9fd0', glow: '#ffffff', fx: 'ring',
    skills: [
      { name: '월광 참', desc: '달빛을 베어 앞으로 보낸다.' },
      { name: '월영 폭발', desc: '달 그림자가 터져 주변을 휩쓴다.' }] }),

  // ── 상위 속성 (뽑기 풀에 낮은 확률로 들어간다) ──
  light: A({ id: 'light', name: '빛', hanja: '光', line: null, color: '#ffe27a', dark: '#a8791a', glow: '#fff8c8', fx: 'cross', upper: true,
    skills: [
      { name: '빛의 창', desc: '빛을 곧은 창으로 세워 꿰뚫는다.' },
      { name: '섬광 폭발', desc: '발밑에서 빛이 터져 주변을 태운다.' }] }),
  dark: A({ id: 'dark', name: '어둠', hanja: '闇', line: null, color: '#7b52c8', dark: '#251038', glow: '#b98fff', fx: 'void', upper: true,
    skills: [
      { name: '어둠의 손', desc: '어둠의 손이 뻗어 적의 생기를 빼앗는다.' },
      { name: '심연의 입', desc: '발밑에 심연이 열려 주변을 삼킨다.' }] }),
  shadow: A({ id: 'shadow', name: '그림자', hanja: '影', line: null, color: '#4a4f7a', dark: '#12131f', glow: '#9aa8ff', fx: 'shard', upper: true,
    skills: [
      { name: '그림자 칼날', desc: '그림자를 칼날로 세워 베어 보낸다.' },
      { name: '분신 참격', desc: '그림자 분신이 사방에서 함께 벤다.' }] }),
  time: A({ id: 'time', name: '시간', hanja: '時', line: null, color: '#cfe0ff', dark: '#5f6fa8', glow: '#ffffff', fx: 'ring', upper: true,
    skills: [
      { name: '시침', desc: '멈춘 시계의 바늘이 적을 꿰뚫는다.' },
      { name: '역행 파동', desc: '시간이 되감기며 주변이 흔들린다.' }] }),
  space: A({ id: 'space', name: '공간', hanja: '空', line: null, color: '#a8f0ff', dark: '#2f6f8f', glow: '#e8ffff', fx: 'panel', upper: true,
    skills: [
      { name: '차원 절단', desc: '공간을 베어 그 틈으로 참격을 보낸다.' },
      { name: '공간 균열', desc: '발밑의 공간이 갈라져 주변을 삼킨다.' }] }),
  gravity: A({ id: 'gravity', name: '중력', hanja: '重', line: null, color: '#b08ad0', dark: '#3a1f56', glow: '#e0c8ff', fx: 'void', upper: true,
    skills: [
      { name: '중력자', desc: '무거운 중력 구를 밀어 넣는다.' },
      { name: '압괴', desc: '발밑의 중력이 무너져 주변을 눌러버린다.' }] }),
};

// 다섯잎 전용 — 무효화(안티 매직). 뽑기 풀에 넣지 않는다 (기획서 5.5).
// 다섯잎이 뽑히면 속성 대신 이 하나로 확정된다.
export const NULLIFY = A({
  id: 'nullify', name: '무효화', hanja: '無', line: null, color: '#ff3b4a', dark: '#1a0b10', glow: '#ff6a5a', fx: 'void',
  nullify: true, special: true,
  skills: [
    { name: '반마법 참격', desc: '검붉은 반마법으로 상대의 마법째로 베어낸다.' },
    { name: '봉인의 파동', desc: '발밑에 봉인진을 새겨 주변의 마법을 끊는다.' }],
});

// ───────── 뽑기 풀 ─────────
// 일반(사원소+파생) 10 · 특수 6 · 상위 2 의 무게로 뽑는다.
//   일반 22종 → 8.1%씩, 특수 6종 → 4.9%씩, 상위 6종 → 1.6%씩 (상위 합계 약 9.8%)
export const BASE_ATTRS = [
  'water', 'fire', 'wind', 'earth',
  'ice', 'fog', 'steam', 'wave', 'poison',
  'lava', 'ash', 'smoke', 'hellfire',
  'storm', 'lightning', 'sound',
  'plant', 'sand', 'crystal', 'iron', 'mud', 'bloom',
];
export const SPECIAL_ATTRS = ['star', 'barrier', 'bone', 'blood', 'mirror', 'ink', 'moon'];
export const UPPER_ATTRS = ['light', 'dark', 'shadow', 'time', 'space', 'gravity'];

export const ATTR_WEIGHT = { base: 10, special: 6, upper: 2 };

// 뽑기에 나오는 모든 속성 (다섯잎의 무효화는 제외)
export const ATTR_POOL = [...BASE_ATTRS, ...SPECIAL_ATTRS, ...UPPER_ATTRS];

// 상위 속성 목록 (기존 이름 유지 — 문서·테스트 호환)
export const UPPER_ATTRIBUTES = UPPER_ATTRS.map((id) => ATTRIBUTES[id]);

// 가중치 표 — data.js·app.py·local-api.js가 같은 확률을 쓰도록 여기서 만든다
export const ATTR_ROLL_TABLE = [
  ...BASE_ATTRS.map((id) => ({ id, weight: ATTR_WEIGHT.base })),
  ...SPECIAL_ATTRS.map((id) => ({ id, weight: ATTR_WEIGHT.special })),
  ...UPPER_ATTRS.map((id) => ({ id, weight: ATTR_WEIGHT.upper })),
];

export function rollAttr(rnd = Math.random) {
  const total = ATTR_ROLL_TABLE.reduce((s, row) => s + row.weight, 0);
  let pick = rnd() * total;
  for (const row of ATTR_ROLL_TABLE) {
    pick -= row.weight;
    if (pick <= 0) return row.id;
  }
  return ATTR_ROLL_TABLE[ATTR_ROLL_TABLE.length - 1].id;
}

// 등급 뽑기 (세잎 84 · 네잎 14 · 다섯잎 2)
export const GRADE_TABLE = Object.values(GRADES).map((g) => ({ id: g.id, weight: Math.round(g.odds * 1000) }));

export function rollGrade(rnd = Math.random) {
  const total = GRADE_TABLE.reduce((s, row) => s + row.weight, 0);
  let pick = rnd() * total;
  for (const row of GRADE_TABLE) {
    pick -= row.weight;
    if (pick <= 0) return row.id;
  }
  return GRADE_TABLE[GRADE_TABLE.length - 1].id;
}

// 등급과 속성을 함께 — 다섯잎이면 무효화 전용
export function rollBook(rnd = Math.random) {
  const grade = rollGrade(rnd);
  const attr = GRADES[grade] && GRADES[grade].nullifyOnly ? 'nullify' : rollAttr(rnd);
  return { grade, attr };
}

// 모든 속성 조회 (무효화 포함) — id → 속성
export const ATTR_LOOKUP = { ...ATTRIBUTES, nullify: NULLIFY };

export function attrOf(id) {
  return ATTR_LOOKUP[id] || ATTRIBUTES.water;
}

// 사원소 상성 — 물 > 불 > 바람 > 땅 > 물 (기획서 5.2)
export const STRONG_AGAINST = { water: 'fire', fire: 'wind', wind: 'earth', earth: 'water' };

// 파생 속성은 모태 원소의 상성을 물려받는다.
export function lineOf(attrId) {
  const a = ATTR_LOOKUP[attrId];
  return a ? a.line : null;
}

export function elementMultiplier(attackAttr, defendAttr) {
  const a = lineOf(attackAttr);
  const d = lineOf(defendAttr);
  if (!a || !d) return 1;
  if (STRONG_AGAINST[a] === d) return 1.25;
  if (STRONG_AGAINST[d] === a) return 0.85;
  return 1;
}

// 도감/뽑기 화면에서 계통을 설명하는 한 줄
export function lineLabel(attrId) {
  const a = attrOf(attrId);
  if (a.nullify) return '다섯잎 전용 · 상성 없음';
  if (a.upper) return '상위 속성 · 상성 없음';
  if (a.line) return ATTRIBUTES[a.line].name + ' 계통 · 상성은 모태 원소를 따른다';
  return '특수 속성 · 상성 없음';
}

export function rarityLabel(attrId) {
  const a = attrOf(attrId);
  if (a.nullify) return '다섯잎 전용';
  if (a.upper) return '상위';
  if (a.line === null) return '특수';
  if (a.id === a.line) return '사원소';
  return '파생';
}

export const STATS = [
  { key: 'hp', name: '체력', effect: '최대 HP +14', cap: 40, color: '#e2574c' },
  { key: 'mag', name: '마법 공격력', effect: '마법 피해 +2.6%', cap: 30, color: '#7d7bff' },
  { key: 'atk', name: '공격력', effect: '물리 피해 +2.2%', cap: 30, color: '#e0a04a' },
  { key: 'spd', name: '스피드', effect: '이동 +1.0% · 쿨다운 −0.15%', cap: 25, color: '#5fc8a0' },
  { key: 'focus', name: '집중', effect: '마나 회복 +1.5% · 소모 −1%', cap: 25, color: '#5aa8e0' },
];

export const SKIN_TONES = ['#f2c9a0', '#e8b98a', '#d9a273', '#c98c5c', '#b0724a', '#8d5636', '#6b3f27', '#f7dcc0'];

export const HAIR_STYLES = [
  { id: 0, name: '민머리' },
  { id: 1, name: '단발' },
  { id: 2, name: '앞머리' },
  { id: 3, name: '묶음머리' },
  { id: 4, name: '삐죽머리' },
  { id: 5, name: '장발' },
];

export const HAIR_COLORS = ['#2b2118', '#4a3423', '#7a4f2a', '#b8853f', '#d9c07a', '#8a8f96', '#c23a44', '#e8e2d0'];

export const EYES = ['동그란 눈', '가는 눈', '찡그린 눈', '큰 눈'];
export const MOUTHS = ['다문 입', '웃는 입', '벌린 입', '삐죽 입'];
export const CLOTH_COLORS = ['#2f5f8f', '#3f7a4a', '#8c3f3f', '#6b4a8c', '#3f6b6b', '#8a6a3a'];

export const BODY_TYPES = [
  { id: 0, name: '소형', scale: 0.9, head: 1.16 },
  { id: 1, name: '표준', scale: 1.0, head: 1.0 },
  { id: 2, name: '장신', scale: 1.09, head: 0.94 },
];

// 기획서 8.2 경험치 곡선 (1~10 구간)
export function xpToNext(level) {
  if (level < 10) return Math.round(100 * Math.pow(level, 1.35));
  return Math.round(2000 * Math.pow(level / 10, 1.9));
}

// ───────── 퀘스트 (2026-12-18 추가) ─────────
// 초보자가 막히지 않으면서 레벨이 빨리 오르도록 연쇄 퀘스트 → 반복 퀘스트로 이어진다.
// 보상(XP·코인)은 app.py의 QUEST_REWARDS / web/local-api.js와 같은 값이어야 한다.
//   type: 'auto'(이미 완료) · 'reach'(구역 도착) · 'kill'(처치)
//   match: 'normal' | 'elite' | 'king' | 'any'   by: 'skill'이면 스킬 처치만 센다
export const QUEST_DEFS = {
  q_book: {
    id: 'q_book', title: '마도서 뽑기', desc: '대도서관에서 마도서를 받았다. 이제 모험을 시작한다.',
    icon: '📖', type: 'auto', goal: 1, xp: 100, coins: 50,
  },
  q_field: {
    id: 'q_field', title: '사냥터로 이동', desc: '마을 남쪽 길로 내려가 슬라임 사냥터에 들어간다.',
    icon: '🗺️', type: 'reach', zone: 'field', goal: 1, xp: 150, coins: 60,
    target: { x: 0, z: -19, label: '슬라임 사냥터' },
  },
  q_slay: {
    id: 'q_slay', title: '슬라임 5마리 처치', desc: '사냥터의 슬라임을 처치한다. 기본 공격과 스킬 어느 쪽이든 좋다.',
    icon: '⚔️', type: 'kill', match: 'normal', goal: 5, xp: 220, coins: 90,
  },
  q_skill: {
    id: 'q_skill', title: '스킬로 3마리 처치', desc: '1·2번 속성 스킬(또는 스킬 버튼)로 슬라임을 처치한다.',
    icon: '✨', type: 'kill', match: 'any', by: 'skill', goal: 3, xp: 280, coins: 110,
  },
  q_elite: {
    id: 'q_elite', title: '엘리트 슬라임 처치', desc: '사냥터 안쪽의 엘리트 슬라임을 쓰러뜨린다.',
    icon: '💠', type: 'kill', match: 'elite', goal: 1, xp: 450, coins: 180,
  },
  q_king: {
    id: 'q_king', title: '왕 슬라임 도전', desc: '사냥터 중심에 있는 왕 슬라임을 쓰러뜨린다.',
    icon: '👑', type: 'kill', match: 'king', goal: 1, xp: 800, coins: 350,
  },
  r_slay: {
    id: 'r_slay', title: '슬라임 사냥 (반복)', desc: '슬라임 8마리를 처치하면 다시 보상이 온다.',
    icon: '🔁', type: 'kill', match: 'any', goal: 8, xp: 350, coins: 150, repeat: true,
  },
  r_elite: {
    id: 'r_elite', title: '엘리트 토벌 (반복)', desc: '엘리트 슬라임 2마리를 처치한다.',
    icon: '🔁', type: 'kill', match: 'elite', goal: 2, xp: 600, coins: 240, repeat: true,
  },
  r_king: {
    id: 'r_king', title: '왕 토벌 (반복)', desc: '왕 슬라임을 다시 쓰러뜨린다.',
    icon: '🔁', type: 'kill', match: 'king', goal: 1, xp: 900, coins: 400, repeat: true,
  },
};

export const QUEST_CHAIN = ['q_book', 'q_field', 'q_slay', 'q_skill', 'q_elite', 'q_king'];
export const QUEST_REPEAT = ['r_slay', 'r_elite', 'r_king'];

export function questOf(id) {
  return QUEST_DEFS[id] || null;
}

// 연쇄 퀘스트를 다 깨면 반복 퀘스트가 돌아가며 이어진다.
export function nextQuestId(id) {
  const i = QUEST_CHAIN.indexOf(id);
  if (i >= 0) return i < QUEST_CHAIN.length - 1 ? QUEST_CHAIN[i + 1] : QUEST_REPEAT[0];
  const j = QUEST_REPEAT.indexOf(id);
  if (j >= 0) return QUEST_REPEAT[(j + 1) % QUEST_REPEAT.length];
  return QUEST_CHAIN[0];
}

export const SLICE_NOTES = [
  '세잎 84% · 네잎 14% · 다섯잎 2%. 다섯잎은 속성 대신 무효화(안티 매직) 전용입니다.',
  '상위 속성(빛·어둠·그림자·시간·공간·중력)은 뽑기에서 낮은 확률로 나옵니다.',
  '등급·이름·첫 속성은 만든 뒤에는 바꿀 수 없습니다. 마도서 리롤 기능은 없습니다.',
];
