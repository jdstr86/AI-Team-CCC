import worker, { configure, currentConfig, checkOptions, signRow, processDone, checkForged, checkStalled, runCron, missingConfig, missingBots, checkAllHands, checkApprovals, checkWeekly } from '../src/index.js';
import { buildCommands } from '../src/commands.js';
import { validateConfig, normalize } from '../src/settings.js';
import { queueProperties } from '../src/schema.js';
import { setupQueue, pageIdFrom } from '../src/setup.js';
import userConfig from '../config.js';
// 시험은 아래 시험용 설정으로 돌아요 (내 config.js 를 고쳐도 시험은 그대로 통과해야 해요)
const TEST_CONFIG = {
  BOSS: '대표',
  BOTS: ['그록', '코파일럿', '코파일럿 분석', '클로드', '클로드 듀엣', '챗GPT', '챗GPT(보조)', '퍼플렉시티', '제미나이'],
  ALL_HANDS: '모두에게',
  ALL_HANDS_BOTS: ['그록', '코파일럿', '코파일럿 분석', '클로드', '클로드 듀엣', '챗GPT', '챗GPT(보조)', '퍼플렉시티'],
  CHANNELS: ['유튜브', '인스타', '기타'],
  WEEKLY_TITLE: '주간 통합 점검', WEEKLY_FROM: '챗GPT(보조)',
  MORNING_HOUR: 9, TIMEZONE_OFFSET: 9, STALL_TODO_HOURS: 12, STALL_DOING_HOURS: 24,
};
configure(TEST_CONFIG);
const ok = (c, m) => { if (!c) { console.error('실패:', m); process.exit(1); } console.log('통과:', m); };
const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const pub = Buffer.from(await crypto.subtle.exportKey('raw', kp.publicKey)).toString('hex');
const HOOK = 'https://discord.com/api/webhooks/123/abc_DEF-1';
const env = { DISCORD_PUBLIC_KEY: pub, DISCORD_APPLICATION_ID: 'app1', NOTION_TOKEN: 'ntn_x', NOTION_DATA_SOURCE_ID: '11111111-2222-3333-4444-555555555555', ALLOWED_USER_ID: 'u1', SIGN_SECRET: 's3cret', DISCORD_RESULT_WEBHOOK: HOOK, NOTIFY_SINCE: '2026-12-17T12:45:00+09:00', VERIFY_SINCE: '2026-12-17T17:00:00+09:00' };

let calls = [], handler = () => new Response('{}');
globalThis.fetch = async (url, init = {}) => { calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null }); return handler(url, init); };
const reset = (h) => { calls = []; handler = h; };

async function req(obj, { bad = false, ts = String(Math.floor(Date.now() / 1000)), e = env } = {}) {
  const body = JSON.stringify(obj);
  const sig = Buffer.from(await crypto.subtle.sign('Ed25519', kp.privateKey, new TextEncoder().encode(ts + body))).toString('hex');
  const waits = [];
  const r = await worker.fetch(new Request('https://w/', { method: 'POST', body, headers: { 'X-Signature-Ed25519': bad ? '00'.repeat(64) : sig, 'X-Signature-Timestamp': ts } }), e, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  return { status: r.status, body: await r.text() };
}
const content = (r) => JSON.parse(r.body).data?.content || '';

// --- 서명·보안 ---
ok((await req({ type: 1 }, { bad: true })).status === 401, '잘못된 서명 401');
ok((await req({ type: 1 }, { ts: String(Math.floor(Date.now() / 1000) - 600) })).status === 401, '10분 지난 요청 거절(재사용 막기)');
ok((await req({ type: 1 })).body === '{"type":1}', 'PING → PONG');

const notionOk = (url, init) => {
  if (url.includes('api.notion.com/v1/pages') && init.method === 'POST') return new Response(JSON.stringify({ id: 'aaaa-bbbb', url: 'https://notion.so/p1' }));
  return new Response('{}');
};
const cmd = (opts, uid = 'u1') => ({ type: 2, token: 'tok', guild_id: 'g1', member: { user: { id: uid } }, data: { name: '지시', options: Object.entries(opts).map(([name, value]) => ({ name, value })) } });

reset(notionOk);
let r = await req(cmd({ 대상: '코파일럿', 내용: '계란   영상 만들어 줘', 마감: '2026-12-20', 다음: '클로드', 다음할일: '검수해 줘' }));
ok(JSON.parse(r.body).type === 5, '지시 → 생각 중 응답');
const P = calls.find((c) => c.url.endsWith('/v1/pages') && c.init.method === 'POST').body.properties;
ok(P['받는 쪽'].select.name === '코파일럿' && P['보내는 쪽'].select.name === '대표' && P['마감'].date.start === '2026-12-20' && P['지시 내용'].rich_text[0].text.content === '계란 영상 만들어 줘', '노션 행 속성');
ok(P['다음 받는 쪽'].select.name === '클로드' && P['다음 할 일'].rich_text[0].text.content === '검수해 줘' && !P['지시 내용'].rich_text[0].text.content.includes('[바통]'), '바통은 칸으로 저장(봇이 직접 안 만듦)');
const codePatch = calls.find((c) => c.url.endsWith('/v1/pages/aaaa-bbbb') && c.init.method === 'PATCH').body;
ok(codePatch.properties['확인 코드'].rich_text[0].text.content === await signRow(env, 'aaaa-bbbb', '코파일럿', '계란 영상 만들어 줘'), '확인 코드 넣기');
ok(calls.some((c) => c.url.includes('/webhooks/app1/tok/messages/@original') && c.init.body.includes('notion.so/p1')), '디스코드에 링크 회신');

reset(notionOk);
ok(content(await req(cmd({ 대상: '코파일럿', 내용: 'x' }, 'u2'))).includes('등록한 사람만') && calls.length === 0, '다른 사람 막기');
ok(content(await req(cmd({ 대상: '코파일럿', 내용: 'x' }), { e: { ...env, ALLOWED_USER_ID: '' } })).includes('설정이 덜') && calls.length === 0, '대표 ID 빠지면 아무도 못 씀');
ok(content(await req(cmd({ 대상: '코파일럿', 내용: 'x' }), { e: { ...env, SIGN_SECRET: '' } })).includes('설정이 덜'), '확인 코드 비밀값 빠지면 안 받음');
ok(content(await req(cmd({ 대상: '코파일럿', 내용: 'x' }), { e: { ...env, ALLOWED_GUILD_ID: 'g9' } })).includes('정해 둔 서버'), '다른 서버 막기');
ok(content(await req(cmd({ 대상: '대표', 내용: 'x' }))).includes('대상이'), '목록 밖 대상 막기');
ok(checkOptions({ 대상: '코파일럿', 내용: 'x', 마감: '2026-02-30' }).includes('마감') && checkOptions({ 대상: '코파일럿', 내용: '   ' }).includes('비었') && checkOptions({ 대상: '코파일럿', 내용: 'x', 다음: '모두에게' }).includes('다음'), '마감·빈 내용·다음 봇 검사');
ok((await req({ type: 1, pad: 'x'.repeat(30000) })).status === 413, '너무 큰 요청 거절');

// --- 완료 알림 + 자동 바통 ---
const row = (id, o = {}) => ({ id, url: `https://notion.so/${id}`, properties: {
  '받는 쪽': { select: { name: o.who || '코파일럿' } }, '지시': { title: [{ plain_text: o.title || '계란 영상' }] }, '결과 링크': { url: o.link || null },
  '다음 받는 쪽': { select: o.next ? { name: o.next } : null }, '다음 할 일': { rich_text: o.todo ? [{ plain_text: o.todo }] : [] },
  '바통 만듦': { checkbox: !!o.batonDone }, '알림 보냄': { checkbox: !!o.notified }, '우선순위': { select: { name: '높음' } },
} });
let hookOk = true, rows = [];
const doneHandler = (url, init = {}) => {
  if (url.includes('/data_sources/')) return new Response(JSON.stringify({ results: rows }));
  if (url.includes('discord.com/api/webhooks/123')) return new Response('{}', { status: hookOk ? 200 : 500 });
  if (url.endsWith('/v1/pages') && init.method === 'POST') return new Response(JSON.stringify({ id: 'new', url: 'https://notion.so/new' }));
  return new Response('{}');
};
rows = [row('r1', { title: '계란 @everyone', link: 'https://youtu.be/x', next: '클로드', todo: '검수해 줘' }), row('r2', { who: '챗GPT', title: '블로그 글' }), row('r3', { notified: true, next: '퍼플렉시티', todo: '네이버에 맞게' })];
reset(doneHandler);
let res = await processDone(env);
const q = calls[0].body.filter;
ok(q.or.length === 2 && q.or[0].and.some((f) => f.property === '알림 보냄') && q.or[1].and.some((f) => f.property === '다음 받는 쪽'), '노션 필터 두 단계 이내');
const batonRows = calls.filter((c) => c.url.endsWith('/v1/pages') && c.init.method === 'POST').map((c) => c.body.properties);
ok(batonRows.length === 2 && batonRows[0]['받는 쪽'].select.name === '클로드' && batonRows[0]['보내는 쪽'].select.name === '코파일럿' && batonRows[0]['지시 내용'].rich_text[0].text.content.includes('결과: https://youtu.be/x') && batonRows[0]['맥락 링크'].rich_text[0].text.content === 'https://notion.so/r1', '완료되면 워커가 다음 행 만듦');
const posts = calls.filter((c) => c.url.includes('discord.com/api/webhooks/123'));
ok(posts.length === 2 && posts[0].body.content.includes('→ 클로드') && posts[0].body.content.includes('[노션](<') && !posts[0].body.content.includes('\n') && posts[0].body.allowed_mentions.parse.length === 0, '알림 2건, 바통 표시, 멘션 막기');
const patches = calls.filter((c) => c.init.method === 'PATCH').map((c) => c.body.properties);
ok(res.sent === 2 && res.batons === 2 && patches.length === 3 && patches[0]['알림 보냄'] && patches[0]['바통 만듦'] && !patches[2]['알림 보냄'] && patches[2]['바통 만듦'], '보낸 것·넘긴 것만 체크');

hookOk = false; rows = [row('r2', { who: '챗GPT' })]; reset(doneHandler);
res = await processDone(env);
ok(res.sent === 0 && !calls.some((c) => c.init.method === 'PATCH'), '디스코드 실패면 체크 안 함(다음에 다시)');
hookOk = true;

let n = 0; reset((url, init) => { if (url.includes('/data_sources/') && n++ === 0) return new Response('{}', { status: 429, headers: { 'Retry-After': '0' } }); return doneHandler(url, init); });
rows = []; await processDone(env);
ok(calls.filter((c) => c.url.includes('/data_sources/')).length === 2, '노션 한도(429)면 다시 시도');

// --- 위조 확인 ---
const good = await signRow(env, 'f1', '코파일럿', '진짜 지시');
const frow = (id, code, body = '진짜 지시') => ({ id, url: `https://notion.so/${id}`, properties: { '받는 쪽': { select: { name: '코파일럿' } }, '지시': { title: [{ plain_text: 't' }] }, '지시 내용': { rich_text: [{ plain_text: body }] }, '확인 코드': { rich_text: code ? [{ plain_text: code }] : [] } } });
rows = [frow('f1', good), frow('f2', ''), frow('f3', good), frow('f1', good, '바꿔치기한 지시')];
reset(doneHandler);
res = await checkForged(env);
const fq = calls[0].body.filter.and;
ok(fq.some((f) => f.select?.equals === '대표') && fq.some((f) => f.created_time?.on_or_after === env.VERIFY_SINCE), '대표 이름 행만, 배포 뒤 행만 확인');
ok(res.flagged === 3 && calls.filter((c) => c.init.method === 'PATCH').every((c) => c.body.properties['위조 의심'].checkbox === true), '코드 없음·복사·내용 바꿈 모두 위조 의심');
ok(calls.filter((c) => c.url.includes('discord.com')).every((c) => c.body.content.startsWith('🚨')), '위조 알림');

// --- 멈춘 일 ---
rows = [row('s1', { title: '오래된 요청' })]; reset(doneHandler);
res = await checkStalled(env, Date.parse('2026-12-18T00:00:00Z'));
const sq = calls[0].body.filter;
ok(sq.or.length === 2 && sq.or[0].and.some((f) => f.created_time?.before === '2026-12-17T12:00:00.000Z') && sq.or[1].and.some((f) => f.last_edited_time?.before === '2026-12-17T00:00:00.000Z'), '요청 12시간·진행 24시간 기준');
ok(res.stalled === 1 && calls.some((c) => c.body?.content?.startsWith('⏰')) && calls.some((c) => c.body?.properties?.['멈춤 알림 보냄']), '멈춤 알림 한 번만');

// --- 모두에게 행 ---
const all8 = '그록: a\n코파일럿: b\n코파일럿 분석: c\n클로드: d\n클로드 듀엣: e\n챗GPT: f\n챗GPT(보조): g\n퍼플렉시티: h';
ok(missingBots(all8).length === 0 && missingBots('클로드 듀엣: x').includes('클로드') && missingBots('챗GPT(보조): x').includes('챗GPT') && missingBots('봇들 모두: 그록: 했음').includes('그록'), '봇 이름 줄 정확히 세기');
const arow = (id, reply) => ({ id, url: `https://notion.so/${id}`, properties: { '받는 쪽': { select: { name: '모두에게' } }, '상태': { status: { name: '요청' } }, '지시': { title: [{ plain_text: '공지' }] }, '회신 내용': { rich_text: [{ plain_text: reply }] } } });
rows = [arow('a1', all8), arow('a2', '그록: 확인')]; reset(doneHandler);
res = await checkAllHands(env);
const done1 = calls.filter((c) => c.init.method === 'PATCH');
ok(res.closed === 1 && res.open === 1 && done1.length === 1 && done1[0].url.endsWith('/a1') && done1[0].body.properties['상태'].status.name === '완료', '8개 봇이 다 적은 행만 완료');
rows = [arow('a2', '그록: 확인\n코파일럿: 봤어요')]; reset(doneHandler);
await checkStalled(env, Date.parse('2026-12-18T00:00:00Z'));
ok(calls.some((c) => c.body?.content?.includes('아직: 코파일럿 분석, 클로드')), '멈춘 모두에게 행은 아직 안 적은 봇 표시');

// --- 승인대기·주간점검 채널 ---
ok((await checkApprovals(env)).skipped && (await checkWeekly(env)).skipped, '채널 웹훅 없으면 조용히 건너뜀');
const env2 = { ...env, DISCORD_APPROVAL_WEBHOOK: 'https://discord.com/api/webhooks/777/appr', DISCORD_WEEKLY_WEBHOOK: 'https://discord.com/api/webhooks/888/week' };
const prow = (id, o = {}) => ({ id, url: `https://notion.so/${id}`, properties: { '보내는 쪽': { select: { name: o.from || '코파일럿' } }, '지시': { title: [{ plain_text: o.title || '릴스 게시 @here' }] }, '결과 링크': { url: o.link || null }, '회신 내용': { rich_text: o.reply ? [{ plain_text: o.reply }] : [] } } });
const chanHandler = (url, init) => url.includes('/webhooks/777') || url.includes('/webhooks/888') ? new Response('{}') : doneHandler(url, init);
rows = [prow('p1', { link: 'https://x.com/a' })]; reset(chanHandler);
res = await checkApprovals(env2);
const af = calls[0].body.filter;
const ap = calls.find((c) => c.url.includes('/webhooks/777'));
ok(af.or.length === 3 && af.or[0].and.some((f) => f.property === '대표 결정' && f.select?.is_empty) && res.sent === 1 && ap.body.content.startsWith('🙋 코파일럿 · 릴스 게시') && ap.body.allowed_mentions.parse.length === 0 && !calls.some((c) => c.url.includes('/webhooks/123')), '승인 대기는 ✅-승인대기로만 한 줄');
ok(calls.some((c) => c.body?.properties?.['채널 알림 보냄']?.checkbox), '승인 알림 한 번만');
rows = [prow('w1', { from: '챗GPT(보조)', title: '주간 통합 점검 2026-12-20', reply: '충돌 1건\n누락 2건' })]; reset(chanHandler);
res = await checkWeekly(env2);
const wq = calls[0].body.filter.and; const wp = calls.find((c) => c.url.includes('/webhooks/888'));
const wpatch = calls.find((c) => c.init.method === 'PATCH').body.properties;
ok(wq.some((f) => f.title?.starts_with === '주간 통합 점검') && wq.some((f) => f.select?.equals === '챗GPT(보조)') && wp.body.content.startsWith('📊 주간 통합 점검 2026-12-20') && wp.body.content.includes('충돌 1건 누락 2건') && wpatch['알림 보냄'].checkbox && wpatch['채널 알림 보냄'].checkbox, '주간 점검은 📊-주간점검으로, 실행알림엔 안 보냄');

// --- 크론 ---
rows = []; reset(doneHandler);
await runCron(env, Date.parse('2026-12-18T00:05:00Z'));
ok(calls.some((c) => c.body?.content?.startsWith('🟢') && c.body.content.includes('정상')), '아침 9시 살아 있다는 신호');
reset(() => new Response('{}', { status: 400 }));
let out = await runCron(env, Date.parse('2026-12-18T03:20:00Z'));
ok(out.errors.length === 3 && !calls.some((c) => c.url.includes('discord.com')), '정각 아닐 땐 오류 알림 안 보냄(도배 막기)');
reset((url) => url.includes('discord.com') ? new Response('{}') : new Response('{}', { status: 400 }));
await runCron(env, Date.parse('2026-12-18T03:02:00Z'));
ok(calls.some((c) => c.body?.content?.startsWith('⚠️')), '정각엔 오류 알림');
ok(missingConfig({ ...env, SIGN_SECRET: '' }).includes('SIGN_SECRET'), '빠진 설정 찾기');
const waits = []; reset(doneHandler);
await worker.scheduled({ scheduledTime: Date.parse('2026-12-18T03:20:00Z') }, env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits);
ok(waits.length === 1, '크론 연결');
// --- 배포판: 설정 한 곳 ---
ok(validateConfig(userConfig).length === 0, '내 config.js 가 맞게 적혔어요');
ok(validateConfig({ ...TEST_CONFIG, BOTS: [] }).length && validateConfig({ ...TEST_CONFIG, BOTS: ['a', 'a'] }).length && validateConfig({ ...TEST_CONFIG, BOTS: Array.from({ length: 25 }, (_, i) => `b${i}`) }).some((m) => m.includes('25')) && validateConfig({ ...TEST_CONFIG, ALL_HANDS: '그록' }).length && validateConfig({ ...TEST_CONFIG, BOTS: ['대표'] }).length, '잘못된 설정 잡기');
const cmds = buildCommands(normalize(TEST_CONFIG))[0].options;
ok(cmds.find((o) => o.name === '대상').choices.length === 10 && cmds.find((o) => o.name === '다음').choices.length === 9 && cmds.every((o) => !o.choices || o.choices.length <= 25), '/지시 선택지는 config 에서');
ok(!buildCommands(normalize({ ...TEST_CONFIG, CHANNELS: [] }))[0].options.some((o) => o.name === '채널'), '채널 없으면 채널 칸 숨김');
ok(missingConfig({ ...env, NOTION_DATA_SOURCE_ID: '여기에-데이터-소스-ID' }).includes('NOTION_DATA_SOURCE_ID'), '자리 표시 ID는 빠진 설정');
reset(notionOk);
ok(content(await req(cmd({ 대상: '코파일럿', 내용: 'x' }), { e: { ...env, NOTION_DATA_SOURCE_ID: '여기에-데이터-소스-ID' } })).includes('설정이 덜') && calls.length === 0, 'ID 안 넣으면 지시 안 받음');

configure({ ...TEST_CONFIG, ALL_HANDS: '', ALL_HANDS_BOTS: [], WEEKLY_FROM: '' });
ok((await checkAllHands(env)).skipped && checkOptions({ 대상: '모두에게', 내용: 'x' }).includes('대상'), '모두에게 끄기');
rows = []; reset(chanHandler); await checkWeekly(env2);
ok(!calls[0].body.filter.and.some((f) => f.property === '보내는 쪽'), '주간 점검 쓰는 봇 지정 안 하면 누구 행이든');
configure({ ...TEST_CONFIG, MORNING_HOUR: 8, TIMEZONE_OFFSET: 1 });
rows = []; reset(doneHandler); await runCron(env, Date.parse('2026-12-18T07:05:00Z'));
ok(currentConfig().MORNING_UTC_HOUR === 7 && calls.some((c) => c.body?.content?.startsWith('🟢')), '아침 신호 시각·시간대 설정');
configure(TEST_CONFIG);

// --- 노션 큐 만들기 ---
const props = queueProperties(normalize(TEST_CONFIG));
const used = ['지시', '지시 내용', '받는 쪽', '보내는 쪽', '구분', '상태', '우선순위', '전달 분류', '채널·사업', '마감', '다음 받는 쪽', '다음 할 일', '기대 결과', '확인 코드', '결과 링크', '회신 내용', '알림 보냄', '바통 만듦', '위조 의심', '멈춤 알림 보냄', '채널 알림 보냄', '대표 승인 필요', '대표 결정', '맥락 링크'];
ok(used.every((k) => props[k]) && props['받는 쪽'].select.options.some((o) => o.name === '모두에게') && props['상태'].status.options.length === 6, '워커가 쓰는 칸이 큐 템플릿에 다 있어요');
ok(pageIdFrom('https://www.notion.so/AI-1234567890abcdef1234567890abcdef?pvs=4') === '1234567890abcdef1234567890abcdef' && pageIdFrom('없음') === '', '노션 링크에서 페이지 ID 찾기');
let setupCalls = [];
const fakeNotion = (firstFails) => async (url, init) => {
  setupCalls.push({ url, body: init.body ? JSON.parse(init.body) : null });
  if (url.endsWith('/databases')) {
    if (firstFails && setupCalls.length === 1) return new Response('{"message":"bad status"}', { status: 400 });
    return new Response(JSON.stringify({ url: 'https://notion.so/q', data_sources: [{ id: 'ds-new' }] }));
  }
  return new Response(JSON.stringify({ properties: { 상태: { status: { options: [{ name: '요청' }, { name: '완료' }] } } } }));
};
let su = await setupQueue({ token: 't', parent: '1234567890abcdef1234567890abcdef', config: normalize(TEST_CONFIG), fetchFn: fakeNotion(false) });
ok(su.dataSourceId === 'ds-new' && su.missingStatus.join() === '확인함,진행 중,검수,반려' && setupCalls[0].body.parent.page_id === '1234567890abcdef1234567890abcdef', '큐 만들고 빠진 상태 선택지 알려 주기');
setupCalls = [];
su = await setupQueue({ token: 't', parent: '1234567890abcdef1234567890abcdef', config: normalize(TEST_CONFIG), fetchFn: fakeNotion(true) });
ok(setupCalls.length === 2 && !setupCalls[1].body.initial_data_source.properties['상태'] && su.missingStatus.length === 6, '상태 칸을 못 만들면 빼고 다시, 직접 추가 안내');
console.log('모두 통과');
