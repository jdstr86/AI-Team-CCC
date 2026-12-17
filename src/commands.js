// 디스코드 /지시 명령 모양 (config.js 값으로 만들어요)
import { PRIORITIES } from './settings.js';

export function buildCommands(c) {
  const ch = (names) => names.map((n) => ({ name: n, value: n }));
  const options = [
    { type: 3, name: '대상', description: '받는 봇', required: true, choices: ch(c.TARGETS) },
    { type: 3, name: '내용', description: '지시 내용', required: true, max_length: 2000 },
    { type: 3, name: '우선순위', description: '기본은 보통', choices: ch(PRIORITIES) },
  ];
  if (c.CHANNELS.length) options.push({ type: 3, name: '채널', description: '채널·사업', choices: ch(c.CHANNELS) });
  options.push(
    { type: 3, name: '마감', description: '예 2027-01-20' },
    { type: 3, name: '다음', description: '끝나면 결과를 넘겨받을 봇 (선택)', choices: ch(c.NEXT_BOTS) },
    { type: 3, name: '다음할일', description: '다음 봇이 할 일, 예 이 자료로 영상 제작', max_length: 500 },
  );
  return [{ name: '지시', description: '노션 지시·협업 큐에 봇별 지시 넣기', type: 1, options }];
}
