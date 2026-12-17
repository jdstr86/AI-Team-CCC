// 노션 지시·협업 큐의 칸 목록 (setup-notion.mjs 와 docs 가 같이 써요)
import { STATUS, PRIORITIES, KINDS } from './settings.js';

const COLORS = ['blue', 'green', 'orange', 'purple', 'pink', 'yellow', 'red', 'brown', 'gray', 'default'];
const opts = (names, first = 0) => ({ options: names.map((name, i) => ({ name, color: COLORS[(i + first) % COLORS.length] })) });

export const STATUS_OPTIONS = [STATUS.TODO, STATUS.ACK, STATUS.DOING, STATUS.REVIEW, STATUS.DONE, STATUS.REJECT];

// [칸 이름, 종류, 설명] 순서대로, 노션 화면에 보이는 순서예요
export function queueColumns(c) {
  const people = [c.BOSS, ...c.BOTS, ...(c.ALL_HANDS ? [c.ALL_HANDS] : [])];
  return [
    ['지시', 'title', {}, '제목 (지시 앞 40자)'],
    ['상태', 'status', { options: STATUS_OPTIONS.map((name) => ({ name })) }, `${STATUS_OPTIONS.join(' · ')} (이 이름 그대로)`],
    ['받는 쪽', 'select', opts(people), '지시를 받는 봇'],
    ['보내는 쪽', 'select', opts(people), '지시를 보낸 사람·봇'],
    ['지시 내용', 'rich_text', {}, '지시 전문'],
    ['구분', 'select', opts(KINDS), KINDS.join(' · ')],
    ['우선순위', 'select', opts(PRIORITIES, 6), PRIORITIES.join(' · ')],
    ['채널·사업', 'multi_select', opts(c.CHANNELS), 'config.js CHANNELS'],
    ['마감', 'date', {}, '마감 날짜'],
    ['회신 내용', 'rich_text', {}, '봇이 결과를 적는 칸'],
    ['결과 링크', 'url', {}, '긴 결과물 주소'],
    ['기대 결과', 'rich_text', {}, '무엇을 받으면 끝인지'],
    ['맥락 링크', 'rich_text', {}, '앞 일 주소 (바통 때 워커가 넣음)'],
    ['전달 분류', 'select', opts(['자동 전달', '승인 필요'], 1), '자동 전달 · 승인 필요'],
    ['대표 승인 필요', 'checkbox', {}, '봇이 직접 하면 안 되는 일이면 봇이 체크'],
    ['대표 결정', 'select', opts(['승인', '보류', '반려', '고쳐서 다시'], 1), '지시자만 고르는 칸'],
    ['결정 메모', 'rich_text', {}, '지시자만 적는 칸'],
    ['다음 받는 쪽', 'select', opts(c.BOTS), '워커 전용: 완료되면 이 봇에게 바통'],
    ['다음 할 일', 'rich_text', {}, '워커 전용: 바통 때 넘길 일'],
    ['확인 코드', 'rich_text', {}, '워커 전용: 진짜 지시인지 확인하는 코드'],
    ['위조 의심', 'checkbox', {}, '워커 전용: 코드가 안 맞으면 체크'],
    ['알림 보냄', 'checkbox', {}, '워커 전용: 완료 알림 보냄'],
    ['바통 만듦', 'checkbox', {}, '워커 전용: 다음 행 만듦'],
    ['채널 알림 보냄', 'checkbox', {}, '워커 전용: 승인대기·주간점검 알림 보냄'],
    ['멈춤 알림 보냄', 'checkbox', {}, '워커 전용: 멈춘 일 알림 보냄'],
    ['만든 시각', 'created_time', {}, '자동'],
    ['마지막 수정', 'last_edited_time', {}, '자동'],
  ];
}

export function queueProperties(c, { withStatus = true } = {}) {
  const props = {};
  for (const [name, type, conf] of queueColumns(c)) {
    if (type === 'status' && !withStatus) continue;
    if (type === 'multi_select' && !c.CHANNELS.length) { props[name] = { multi_select: {} }; continue; }
    props[name] = { [type]: conf };
  }
  return props;
}
