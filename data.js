// 클로버 그리모어 — 1차 플레이 슬라이스 데이터 정의
// 기획서 4장(마도서), 5장(속성), 8장(성장), 14장(아바타)에서 이번 범위만 옮겨 담았다.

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
  },
  jaseonnim: {
    id: 'jaseonnim',
    name: '자선님',
    hanja: '慈善님',
    label: '자선님(慈善님)',
    hint: '책이 스스로를 먹여 살리는 책',
    mana: 240,
    power: 1.3,
    color: '#c23a44',
    glow: '#ff8a7a',
  },
};

// 상위 속성 — 이번 1차에서는 뽑기에서 제외. 코드에 상수로만 준비해 둔다.
export const UPPER_ATTRIBUTES = [
  { id: 'light', name: '빛', hanja: '光' },
  { id: 'dark', name: '어둠', hanja: '闇' },
  { id: 'shadow', name: '그림자', hanja: '影' },
  { id: 'time', name: '시간', hanja: '時' },
  { id: 'space', name: '공간', hanja: '空' },
  { id: 'gravity', name: '중력', hanja: '重' },
];

// 무효화(안티 매직) — 뽑기 풀에 넣지 않는다 (기획서 5.5). 상수로만 둔다.
export const NULLIFY = { id: 'nullify', name: '무효화', hanja: '無' };

// 뽑기 풀 17종: 사원소 4 + 파생 13. (모두 같은 무게로 뽑는다)
export const ATTRIBUTES = {
  water: { id: 'water', name: '물', hanja: '水', line: 'water', color: '#3fa9e0', dark: '#1d6f9c',
    skills: [
      { name: '물방울 탄', desc: '물방울을 응축해 앞으로 쏘아 보낸다.' },
      { name: '밀물 파동', desc: '발밑에서 물결이 퍼져 주변을 밀어낸다.' }] },
  fire: { id: 'fire', name: '불', hanja: '火', line: 'fire', color: '#ff6b35', dark: '#b8391a',
    skills: [
      { name: '불티', desc: '불티를 모아 앞으로 튕긴다.' },
      { name: '화염 폭발', desc: '발밑에서 화염이 솟구친다.' }] },
  wind: { id: 'wind', name: '바람', hanja: '風', line: 'wind', color: '#7fe0b0', dark: '#2f8a67',
    skills: [
      { name: '칼바람', desc: '날카로운 바람을 앞으로 내보낸다.' },
      { name: '돌풍', desc: '몸을 감싸 도는 돌풍으로 주변을 친다.' }] },
  earth: { id: 'earth', name: '땅', hanja: '土', line: 'earth', color: '#c08a4a', dark: '#7c5426',
    skills: [
      { name: '돌덩이', desc: '땅에서 돌을 뽑아 던진다.' },
      { name: '지면 강타', desc: '땅을 내리쳐 충격을 퍼뜨린다.' }] },
  ice: { id: 'ice', name: '얼음', hanja: '氷', line: 'water', color: '#9fe6ff', dark: '#4d8fa8',
    skills: [
      { name: '고드름', desc: '고드름을 쏘아 꽂는다.' },
      { name: '빙결 파장', desc: '발밑을 얼려 주변을 얼린다.' }] },
  fog: { id: 'fog', name: '안개', hanja: '霧', line: 'water', color: '#b9c8d8', dark: '#6b7a8c',
    skills: [
      { name: '안개 탄', desc: '뭉친 안개를 던진다.' },
      { name: '자욱한 안개', desc: '주변을 안개로 덮어 친다.' }] },
  steam: { id: 'steam', name: '증기', hanja: '蒸', line: 'water', color: '#dfe9ee', dark: '#8a9aa4',
    skills: [
      { name: '증기 분사', desc: '뜨거운 증기를 내뿜는다.' },
      { name: '끓는 김', desc: '발밑에서 김이 끓어오른다.' }] },
  wave: { id: 'wave', name: '파도', hanja: '波', line: 'water', color: '#2f7fbf', dark: '#155a8c',
    skills: [
      { name: '파도 조각', desc: '파도 한 조각을 앞으로 던진다.' },
      { name: '큰 물결', desc: '사방으로 물결을 밀어낸다.' }] },
  lava: { id: 'lava', name: '용암', hanja: '熔', line: 'fire', color: '#ff4d1a', dark: '#8c1c06',
    skills: [
      { name: '용암 방울', desc: '용암을 한 방울 튕긴다.' },
      { name: '용암 분출', desc: '발밑에서 용암이 솟는다.' }] },
  ash: { id: 'ash', name: '재', hanja: '灰', line: 'fire', color: '#a89a8c', dark: '#6a5f55',
    skills: [
      { name: '재부스러기', desc: '재를 뭉쳐 던진다.' },
      { name: '잿더미 확산', desc: '잿더미가 주변으로 퍼진다.' }] },
  smoke: { id: 'smoke', name: '연기', hanja: '煙', line: 'fire', color: '#8a8f96', dark: '#4f545a',
    skills: [
      { name: '연기 구슬', desc: '연기를 뭉쳐 던진다.' },
      { name: '먹구름', desc: '주변을 연기로 뒤덮는다.' }] },
  storm: { id: 'storm', name: '폭풍', hanja: '暴', line: 'wind', color: '#5f9ea0', dark: '#2f6a6c',
    skills: [
      { name: '돌개바람', desc: '회오리를 앞으로 보낸다.' },
      { name: '폭풍 강타', desc: '거센 바람으로 주변을 내리친다.' }] },
  lightning: { id: 'lightning', name: '번개', hanja: '雷', line: 'wind', color: '#ffe14d', dark: '#b79a00',
    skills: [
      { name: '번갯불', desc: '번갯불을 곧게 내지른다.' },
      { name: '연쇄 번개', desc: '발밑에서 번개가 연달아 튄다.' }] },
  plant: { id: 'plant', name: '식물', hanja: '植', line: 'earth', color: '#4caf50', dark: '#276b2b',
    skills: [
      { name: '가시 덩굴', desc: '가시 덩굴을 뻗어 찌른다.' },
      { name: '덩굴 휘감기', desc: '발밑에서 덩굴이 솟아 휘감는다.' }] },
  sand: { id: 'sand', name: '모래', hanja: '沙', line: 'earth', color: '#e0c07a', dark: '#9c7f3c',
    skills: [
      { name: '모래알', desc: '모래를 단단히 뭉쳐 쏜다.' },
      { name: '모래 소용돌이', desc: '발밑의 모래가 소용돌이친다.' }] },
  crystal: { id: 'crystal', name: '수정', hanja: '晶', line: 'earth', color: '#b28dff', dark: '#6b46b8',
    skills: [
      { name: '수정 파편', desc: '수정 파편을 쏘아 보낸다.' },
      { name: '수정 가시밭', desc: '발밑에서 수정 가시가 솟는다.' }] },
  iron: { id: 'iron', name: '철', hanja: '鐵', line: 'earth', color: '#8d99a6', dark: '#4f5a66',
    skills: [
      { name: '쇳조각', desc: '쇳조각을 튕겨 보낸다.' },
      { name: '철퇴 낙하', desc: '머리 위로 철퇴가 떨어진다.' }] },
};

export const ATTR_POOL = Object.keys(ATTRIBUTES);

// 사원소 상성 — 물 > 불 > 바람 > 땅 > 물 (기획서 5.2)
export const STRONG_AGAINST = { water: 'fire', fire: 'wind', wind: 'earth', earth: 'water' };

// 파생 속성은 모태 원소의 상성을 물려받는다.
export function lineOf(attrId) {
  return ATTRIBUTES[attrId] ? ATTRIBUTES[attrId].line : null;
}

export function elementMultiplier(attackAttr, defendAttr) {
  const a = lineOf(attackAttr);
  const d = lineOf(defendAttr);
  if (!a || !d) return 1;
  if (STRONG_AGAINST[a] === d) return 1.25;
  if (STRONG_AGAINST[d] === a) return 0.85;
  return 1;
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

export const SLICE_NOTES = [
  '이번 1차에서는 상위 속성(빛·어둠·그림자·시간·공간·중력)과 무효화는 뽑기에 나오지 않습니다.',
  '스킬 이름은 기획서에 아직 없어서, 이번 슬라이스에서만 쓰는 임시 이름입니다.',
  '등급·이름·첫 속성은 만든 뒤에는 바꿀 수 없습니다. 마도서 리롤 기능은 없습니다.',
];
