// config.js 값을 검사하고 쓰기 좋게 정리해요 (고칠 필요 없음)
export const STATUS = { TODO: '요청', ACK: '확인함', DOING: '진행 중', REVIEW: '검수', DONE: '완료', REJECT: '반려' };
export const PRIORITIES = ['긴급', '높음', '보통', '낮음'];
export const KINDS = ['지시', '요청', '질문', '공유', '회신', '승인 요청', '결정 필요', '문제', '개선'];

const uniq = (a) => new Set(a).size === a.length;
const nameOk = (s) => typeof s === 'string' && s.trim() === s && s.length > 0 && s.length <= 100 && !s.includes(',');

export function validateConfig(c) {
  const e = [];
  if (!nameOk(c.BOSS)) e.push('BOSS 이름을 적어 주세요 (쉼표 없이 100자까지)');
  if (!Array.isArray(c.BOTS) || !c.BOTS.length) e.push('BOTS 에 봇 이름을 1개 이상 적어 주세요');
  else {
    if (!c.BOTS.every(nameOk)) e.push('BOTS 이름은 앞뒤 빈칸·쉼표 없이 100자까지예요');
    if (!uniq(c.BOTS)) e.push('BOTS 에 같은 이름이 두 번 있어요');
    if (c.BOTS.includes(c.BOSS)) e.push('BOSS 이름과 봇 이름이 같으면 안 돼요');
  }
  const targets = (c.BOTS || []).length + (c.ALL_HANDS ? 1 : 0);
  if (targets > 25) e.push(`디스코드 선택지는 25개까지예요 (지금 ${targets}개)`);
  if (c.ALL_HANDS) {
    if (!nameOk(c.ALL_HANDS)) e.push('ALL_HANDS 이름이 이상해요');
    if ((c.BOTS || []).includes(c.ALL_HANDS) || c.ALL_HANDS === c.BOSS) e.push('ALL_HANDS 이름이 봇·BOSS 이름과 겹쳐요');
  }
  for (const b of c.ALL_HANDS_BOTS || []) if (!(c.BOTS || []).includes(b)) e.push(`ALL_HANDS_BOTS 의 ${b} 가 BOTS 에 없어요`);
  if (!Array.isArray(c.CHANNELS || [])) e.push('CHANNELS 는 [ ] 목록이어야 해요');
  else if ((c.CHANNELS || []).length > 25) e.push('CHANNELS 는 25개까지예요');
  else if (!(c.CHANNELS || []).every(nameOk) || !uniq(c.CHANNELS || [])) e.push('CHANNELS 이름이 겹치거나 이상해요');
  for (const k of ['MORNING_HOUR', 'TIMEZONE_OFFSET', 'STALL_TODO_HOURS', 'STALL_DOING_HOURS']) {
    if (c[k] !== undefined && !Number.isInteger(c[k])) e.push(`${k} 는 정수로 적어 주세요`);
  }
  if (c.MORNING_HOUR !== undefined && (c.MORNING_HOUR < 0 || c.MORNING_HOUR > 23)) e.push('MORNING_HOUR 는 0~23 이에요');
  if (c.WEEKLY_FROM && ![c.BOSS, ...(c.BOTS || [])].includes(c.WEEKLY_FROM)) e.push('WEEKLY_FROM 은 BOTS 이름 중 하나여야 해요');
  return e;
}

export function normalize(c) {
  const bad = validateConfig(c);
  if (bad.length) throw new Error(`config.js 확인: ${bad.join(' / ')}`);
  const bots = [...c.BOTS];
  const allHands = c.ALL_HANDS || '';
  return {
    BOSS: c.BOSS,
    BOTS: bots,
    ALL_HANDS: allHands,
    ALL_HANDS_BOTS: allHands ? ((c.ALL_HANDS_BOTS || []).length ? [...c.ALL_HANDS_BOTS] : bots) : [],
    TARGETS: allHands ? [...bots, allHands] : bots,
    NEXT_BOTS: bots,
    CHANNELS: [...(c.CHANNELS || [])],
    WEEKLY_TITLE: c.WEEKLY_TITLE || '',
    WEEKLY_FROM: c.WEEKLY_FROM || '',
    MORNING_UTC_HOUR: ((((c.MORNING_HOUR ?? 9) - (c.TIMEZONE_OFFSET ?? 9)) % 24) + 24) % 24,
    STALL_TODO_H: c.STALL_TODO_HOURS ?? 12,
    STALL_DOING_H: c.STALL_DOING_HOURS ?? 24,
  };
}
