// AI 팀 지시함 워커 (디스코드 /지시 → 노션 지시·협업 큐), AI 호출 없음, 무료 범위에서 0원
// 15분마다: 승인대기 알림, 모두에게 행 모으기, 완료 알림 + 자동 바통, 지시자 행 위조 확인
// 1시간마다: 멈춘 일 알림, 오류 알림 / 매일 아침: 살아 있다는 신호
// 비밀값(wrangler secret): DISCORD_PUBLIC_KEY, DISCORD_APPLICATION_ID, NOTION_TOKEN, ALLOWED_USER_ID,
//   SIGN_SECRET, DISCORD_RESULT_WEBHOOK, (선택) ALLOWED_GUILD_ID, DISCORD_APPROVAL_WEBHOOK, DISCORD_WEEKLY_WEBHOOK
// 일반값(wrangler.toml): NOTION_DATA_SOURCE_ID, (선택) NOTIFY_SINCE, VERIFY_SINCE
// 봇 이름·채널 같은 설정은 config.js 한 곳에서 바꿔요

import userConfig from '../config.js';
import { normalize, STATUS, PRIORITIES } from './settings.js';

const NOTION_VERSION = '2026-03-11';
let C = normalize(userConfig);
// 시험용: 다른 설정으로 바꾸기
export function configure(c) { C = normalize(c); return C; }
export const currentConfig = () => C;
const MAX_SKEW_SEC = 300; // 5분보다 오래된 디스코드 요청은 거절 (가로챈 요청 재사용 막기)
const MAX_BODY = 20000;

// ---------- 공통 ----------
const enc = new TextEncoder();
function hexToBytes(hex) {
  if (!/^[0-9a-f]*$/i.test(hex) || hex.length % 2) return new Uint8Array();
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
const ephemeral = (content) => json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });
const text = (s) => [{ text: { content: String(s).slice(0, 2000) } }];
const link = (label, url) => (url ? `[${label}](<${url}>)` : '');
const plain = (arr) => (arr || []).map((t) => t.plain_text || t.text?.content || '').join('');
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function verify(request, body, publicKey, nowSec = Math.floor(Date.now() / 1000)) {
  const sig = request.headers.get('X-Signature-Ed25519');
  const ts = request.headers.get('X-Signature-Timestamp');
  if (!sig || !ts || !publicKey || !/^\d+$/.test(ts)) return false;
  if (Math.abs(nowSec - Number(ts)) > MAX_SKEW_SEC) return false;
  try {
    const key = await crypto.subtle.importKey('raw', hexToBytes(publicKey), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, hexToBytes(sig), enc.encode(ts + body));
  } catch {
    return false;
  }
}

// 노션 호출: 429(한도)·5xx면 잠깐 쉬고 2번까지 다시
export async function notion(env, path, method = 'GET', body) {
  for (let i = 0; ; i++) {
    const res = await fetch(`https://api.notion.com/v1/${path}`, {
      method,
      headers: { Authorization: `Bearer ${env.NOTION_TOKEN}`, 'Notion-Version': NOTION_VERSION, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if ((res.status === 429 || res.status >= 500) && i < 2) {
      const wait = Math.min(Number(res.headers.get('Retry-After')) || 1, 5);
      await sleep(wait * 1000);
      continue;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`노션 ${res.status} ${data.code || ''}`.trim());
    return data;
  }
}

async function post(env, content, hook = env.DISCORD_RESULT_WEBHOOK) {
  hook = hook || '';
  if (!/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[\w-]+$/.test(hook)) {
    console.log('디스코드 알림 못 보냄: 웹훅 비밀값 없음·형식 틀림');
    return false;
  }
  const r = await fetch(`${hook}?wait=true`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: content.slice(0, 1900), allowed_mentions: { parse: [] }, flags: 4 }),
  });
  if (!r.ok) console.log('디스코드 실패', r.status);
  return r.ok;
}

// ---------- 지시자 행 확인 코드 ----------
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(msg))).slice(0, 32);
}
const signInput = (pageId, who, body) => `${String(pageId).replace(/-/g, '').toLowerCase()}|${who}|${norm(body)}`;
export const signRow = (env, pageId, who, body) => hmac(env.SIGN_SECRET, signInput(pageId, who, body));

// ---------- /지시 ----------
function opts(data) {
  const o = {};
  for (const x of data.options || []) if (typeof x.value === 'string') o[x.name] = x.value;
  return o;
}

export function checkOptions(o) {
  if (!C.TARGETS.includes(o['대상'])) return '대상이 목록에 없어요';
  const body = norm(o['내용']);
  if (!body) return '내용이 비었어요';
  if (body.length > 2000) return '내용은 2000자까지예요';
  if (o['우선순위'] && !PRIORITIES.includes(o['우선순위'])) return '우선순위가 목록에 없어요';
  if (o['채널'] && !C.CHANNELS.includes(o['채널'])) return '채널이 목록에 없어요';
  if (o['다음'] && !C.NEXT_BOTS.includes(o['다음'])) return '다음 봇이 목록에 없어요';
  if ((o['다음할일'] || '').length > 500) return '다음할일은 500자까지예요';
  if (o['마감']) {
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(o['마감']) && !isNaN(Date.parse(`${o['마감']}T00:00:00Z`)) && new Date(`${o['마감']}T00:00:00Z`).toISOString().startsWith(o['마감']);
    if (!ok) return '마감은 2026-12-20 처럼 써 주세요';
  }
  return '';
}

export async function addToQueue(env, o) {
  const body = norm(o['내용']);
  const baton = o['다음'] && o['다음'] !== o['대상'];
  const props = {
    '지시': { title: text(body.slice(0, 40)) },
    '지시 내용': { rich_text: text(body) },
    '받는 쪽': { select: { name: o['대상'] } },
    '보내는 쪽': { select: { name: C.BOSS } },
    '구분': { select: { name: '지시' } },
    '상태': { status: { name: STATUS.TODO } },
    '우선순위': { select: { name: o['우선순위'] || '보통' } },
    '전달 분류': { select: { name: '자동 전달' } },
  };
  if (o['채널']) props['채널·사업'] = { multi_select: [{ name: o['채널'] }] };
  if (o['마감']) props['마감'] = { date: { start: o['마감'] } };
  if (baton) {
    const todo = norm(o['다음할일']) || '이 결과로 이어서 작업';
    props['다음 받는 쪽'] = { select: { name: o['다음'] } };
    props['다음 할 일'] = { rich_text: text(todo) };
    props['기대 결과'] = { rich_text: text(`완료로 바꾸면 워커가 ${o['다음']}에게 자동으로 넘겨요: ${todo}`) };
  }
  const page = await notion(env, 'pages', 'POST', { parent: { data_source_id: env.NOTION_DATA_SOURCE_ID }, properties: props });
  const code = await signRow(env, page.id, o['대상'], body);
  try {
    await notion(env, `pages/${page.id}`, 'PATCH', { properties: { '확인 코드': { rich_text: text(code) } } });
  } catch (e) {
    throw new Error(`행은 만들었는데 확인 코드를 못 넣었어요, 이 행은 위조 의심으로 표시돼요 ${page.url} (${e.message})`);
  }
  return page.url;
}

async function followUp(env, token, content) {
  await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APPLICATION_ID}/${token}/messages/@original`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: content.slice(0, 1900), allowed_mentions: { parse: [] } }),
  });
}

// ---------- 15분: 승인 대기 → ✅-승인대기 ----------
// '대표 승인 필요' 체크 또는 구분 승인 요청·결정 필요 행 중, '대표 결정'이 비어 있고 아직 안 보낸 것
export async function checkApprovals(env) {
  if (!env.DISCORD_APPROVAL_WEBHOOK) return { skipped: true };
  const base = [
    { property: '채널 알림 보냄', checkbox: { equals: false } },
    { property: '대표 결정', select: { is_empty: true } },
    { property: '상태', status: { does_not_equal: STATUS.DONE } },
    { property: '상태', status: { does_not_equal: STATUS.REJECT } },
  ];
  if (env.NOTIFY_SINCE) base.push({ timestamp: 'created_time', created_time: { on_or_after: env.NOTIFY_SINCE } });
  const filter = { or: [
    { and: [...base, { property: '대표 승인 필요', checkbox: { equals: true } }] },
    { and: [...base, { property: '구분', select: { equals: '승인 요청' } }] },
    { and: [...base, { property: '구분', select: { equals: '결정 필요' } }] },
  ] };
  const data = await notion(env, `data_sources/${env.NOTION_DATA_SOURCE_ID}/query`, 'POST', {
    filter, sorts: [{ timestamp: 'created_time', direction: 'ascending' }], page_size: 5,
  });
  let sent = 0;
  for (const row of data.results || []) {
    const p = row.properties || {};
    const from = p['보내는 쪽']?.select?.name || '?';
    const line = `🙋 ${from} · ${plain(p['지시']?.title) || '(제목 없음)'} ${link('노션', row.url)}${p['결과 링크']?.url ? ` ${link('결과', p['결과 링크'].url)}` : ''}`;
    if (!(await post(env, line, env.DISCORD_APPROVAL_WEBHOOK))) break;
    await notion(env, `pages/${row.id}`, 'PATCH', { properties: { '채널 알림 보냄': { checkbox: true } } });
    sent++;
  }
  return { sent };
}

// ---------- 15분: 주간 통합 점검 → 📊-주간점검 (완료 알림보다 먼저) ----------
// config.js WEEKLY_TITLE 로 시작하는 제목의 행 (WEEKLY_FROM 을 적으면 그 봇이 쓴 것만)
export async function checkWeekly(env) {
  if (!env.DISCORD_WEEKLY_WEBHOOK || !C.WEEKLY_TITLE) return { skipped: true };
  const and = [
    { property: '지시', title: { starts_with: C.WEEKLY_TITLE } },
    { property: '채널 알림 보냄', checkbox: { equals: false } },
  ];
  if (C.WEEKLY_FROM) and.unshift({ property: '보내는 쪽', select: { equals: C.WEEKLY_FROM } });
  if (env.NOTIFY_SINCE) and.push({ timestamp: 'created_time', created_time: { on_or_after: env.NOTIFY_SINCE } });
  const data = await notion(env, `data_sources/${env.NOTION_DATA_SOURCE_ID}/query`, 'POST', { filter: { and }, page_size: 3 });
  let sent = 0;
  for (const row of data.results || []) {
    const p = row.properties || {};
    const summary = norm(plain(p['회신 내용']?.rich_text) || plain(p['지시 내용']?.rich_text)).slice(0, 600);
    const msg = `📊 ${plain(p['지시']?.title)} ${link('노션', row.url)}${p['결과 링크']?.url ? ` ${link('결과', p['결과 링크'].url)}` : ''}${summary ? `\n${summary}` : ''}`;
    if (!(await post(env, msg, env.DISCORD_WEEKLY_WEBHOOK))) break;
    // 주간 행은 🔔-실행알림에 또 보내지 않도록 알림 보냄도 같이 체크
    await notion(env, `pages/${row.id}`, 'PATCH', { properties: { '채널 알림 보냄': { checkbox: true }, '알림 보냄': { checkbox: true } } });
    sent++;
  }
  return { sent };
}

// ---------- 15분: 모두에게 행 모으기 ----------
export function missingBots(reply) {
  const said = new Set();
  for (const raw of String(reply || '').split('\n')) {
    const line = raw.trim();
    for (const b of C.ALL_HANDS_BOTS) if (line.startsWith(`${b}:`) || line.startsWith(`${b}：`)) said.add(b);
  }
  return C.ALL_HANDS_BOTS.filter((b) => !said.has(b));
}

export async function checkAllHands(env) {
  if (!C.ALL_HANDS) return { skipped: true };
  const and = [
    { property: '받는 쪽', select: { equals: C.ALL_HANDS } },
    { property: '상태', status: { does_not_equal: STATUS.DONE } },
    { property: '상태', status: { does_not_equal: STATUS.REJECT } },
  ];
  if (env.NOTIFY_SINCE) and.push({ timestamp: 'created_time', created_time: { on_or_after: env.NOTIFY_SINCE } });
  const data = await notion(env, `data_sources/${env.NOTION_DATA_SOURCE_ID}/query`, 'POST', { filter: { and }, page_size: 20 });
  let closed = 0;
  for (const row of data.results || []) {
    if (missingBots(plain(row.properties?.['회신 내용']?.rich_text)).length) continue;
    await notion(env, `pages/${row.id}`, 'PATCH', { properties: { '상태': { status: { name: STATUS.DONE } } } });
    closed++;
  }
  return { open: (data.results || []).length - closed, closed };
}

// ---------- 15분: 완료 알림 + 자동 바통 ----------
export async function processDone(env) {
  // 노션 필터는 두 단계까지만 겹칠 수 있어서 or 안에 and 두 개로
  const base = [{ property: '상태', status: { equals: STATUS.DONE } }];
  if (env.NOTIFY_SINCE) base.push({ timestamp: 'last_edited_time', last_edited_time: { on_or_after: env.NOTIFY_SINCE } });
  const filter = { or: [
    { and: [...base, { property: '알림 보냄', checkbox: { equals: false } }] },
    { and: [...base, { property: '바통 만듦', checkbox: { equals: false } }, { property: '다음 받는 쪽', select: { is_not_empty: true } }] },
  ] };
  const data = await notion(env, `data_sources/${env.NOTION_DATA_SOURCE_ID}/query`, 'POST', {
    filter, sorts: [{ timestamp: 'last_edited_time', direction: 'ascending' }], page_size: 5,
  });

  let sent = 0, batons = 0;
  for (const row of data.results || []) {
    const p = row.properties || {};
    const who = p['받는 쪽']?.select?.name || '누군가';
    const title = plain(p['지시']?.title) || '(제목 없음)';
    const result = p['결과 링크']?.url;
    const next = p['다음 받는 쪽']?.select?.name;
    const done = {};
    let line = `✅ ${who} · ${title}`;

    if (next && !p['바통 만듦']?.checkbox && C.NEXT_BOTS.includes(next)) {
      const todo = norm(plain(p['다음 할 일']?.rich_text)) || '이 결과로 이어서 작업';
      try {
        await notion(env, 'pages', 'POST', {
          parent: { data_source_id: env.NOTION_DATA_SOURCE_ID },
          properties: {
            '지시': { title: text(`바통: ${todo}`.slice(0, 40)) },
            '지시 내용': { rich_text: text(`${todo}\n\n앞 일: ${who} · ${title}${result ? `\n결과: ${result}` : ''}`) },
            '받는 쪽': { select: { name: next } },
            '보내는 쪽': { select: { name: who } },
            '구분': { select: { name: '지시' } },
            '상태': { status: { name: STATUS.TODO } },
            '우선순위': { select: { name: p['우선순위']?.select?.name || '보통' } },
            '전달 분류': { select: { name: '자동 전달' } },
            '맥락 링크': { rich_text: text(row.url) },
          },
        });
        done['바통 만듦'] = { checkbox: true };
        line += ` → ${next}`;
        batons++;
      } catch (e) {
        line += ` ⚠️ ${next}에게 못 넘김`;
        console.log('바통 실패', e.message);
      }
    }

    if (!p['알림 보냄']?.checkbox) {
      line += ` ${link('노션', row.url)}${result ? ` ${link('결과', result)}` : ''}`;
      if (await post(env, line)) { done['알림 보냄'] = { checkbox: true }; sent++; }
    }
    if (Object.keys(done).length) await notion(env, `pages/${row.id}`, 'PATCH', { properties: done });
  }
  return { sent, batons };
}

// ---------- 15분: 지시자 이름 행 위조 확인 ----------
export async function checkForged(env) {
  if (!env.SIGN_SECRET) throw new Error('SIGN_SECRET 비밀값 없음');
  const and = [
    { property: '보내는 쪽', select: { equals: C.BOSS } },
    { property: '위조 의심', checkbox: { equals: false } },
    { property: '상태', status: { does_not_equal: STATUS.DONE } },
    { property: '상태', status: { does_not_equal: STATUS.REJECT } },
  ];
  if (env.VERIFY_SINCE) and.push({ timestamp: 'created_time', created_time: { on_or_after: env.VERIFY_SINCE } });
  const data = await notion(env, `data_sources/${env.NOTION_DATA_SOURCE_ID}/query`, 'POST', {
    filter: { and }, sorts: [{ timestamp: 'created_time', direction: 'descending' }], page_size: 20,
  });
  let flagged = 0;
  for (const row of data.results || []) {
    const p = row.properties || {};
    const code = norm(plain(p['확인 코드']?.rich_text));
    const who = p['받는 쪽']?.select?.name || '';
    const want = await signRow(env, row.id, who, plain(p['지시 내용']?.rich_text));
    if (code === want) continue;
    await notion(env, `pages/${row.id}`, 'PATCH', { properties: { '위조 의심': { checkbox: true } } });
    await post(env, `🚨 위조 의심(봇들은 안 따라요) · ${who || '없음'} · ${plain(p['지시']?.title) || '(제목 없음)'} ${link('노션', row.url)}`);
    flagged++;
  }
  return { checked: (data.results || []).length, flagged };
}

// ---------- 1시간: 멈춘 일 ----------
export async function checkStalled(env, now = Date.now()) {
  const h = (n) => new Date(now - n * 3600e3).toISOString();
  const base = [{ property: '멈춤 알림 보냄', checkbox: { equals: false } }];
  if (env.NOTIFY_SINCE) base.push({ timestamp: 'created_time', created_time: { on_or_after: env.NOTIFY_SINCE } });
  const not = (v) => ({ property: '상태', status: { does_not_equal: v } });
  const filter = { or: [
    { and: [...base, { property: '상태', status: { equals: STATUS.TODO } }, { timestamp: 'created_time', created_time: { before: h(C.STALL_TODO_H) } }] },
    { and: [...base, not(STATUS.TODO), not(STATUS.REVIEW), not(STATUS.DONE), not(STATUS.REJECT), { timestamp: 'last_edited_time', last_edited_time: { before: h(C.STALL_DOING_H) } }] },
  ] };
  const data = await notion(env, `data_sources/${env.NOTION_DATA_SOURCE_ID}/query`, 'POST', { filter, page_size: 5 });
  const rows = data.results || [];
  if (!rows.length) return { stalled: 0 };
  const lines = [`⏰ 멈춘 일 ${rows.length}건`];
  for (const row of rows) {
    const p = row.properties || {};
    const who = p['받는 쪽']?.select?.name || '?';
    const left = C.ALL_HANDS && who === C.ALL_HANDS ? missingBots(plain(p['회신 내용']?.rich_text)) : [];
    lines.push(`- ${who} · ${p['상태']?.status?.name || '?'} · ${plain(p['지시']?.title) || '(제목 없음)'}${left.length ? ` (아직: ${left.join(', ')})` : ''} ${link('노션', row.url)}`);
  }
  if (!(await post(env, lines.join('\n')))) return { stalled: 0 };
  for (const row of rows) await notion(env, `pages/${row.id}`, 'PATCH', { properties: { '멈춤 알림 보냄': { checkbox: true } } });
  return { stalled: rows.length };
}

const ID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
export function missingConfig(env) {
  const miss = ['DISCORD_PUBLIC_KEY', 'DISCORD_APPLICATION_ID', 'NOTION_TOKEN', 'ALLOWED_USER_ID', 'SIGN_SECRET', 'DISCORD_RESULT_WEBHOOK'].filter((k) => !env[k]);
  if (!ID_RE.test(env.NOTION_DATA_SOURCE_ID || '')) miss.push('NOTION_DATA_SOURCE_ID');
  return miss;
}

export async function runCron(env, scheduledTime = Date.now()) {
  const t = new Date(scheduledTime);
  const hourly = t.getUTCMinutes() < 15;
  const morning = hourly && t.getUTCHours() === C.MORNING_UTC_HOUR; // config.js MORNING_HOUR
  const errors = [];
  const out = {};
  const step = async (name, fn) => { try { out[name] = await fn(); } catch (e) { errors.push(`${name}: ${e.message}`); console.log(name, '실패', e.message); } };
  await step('승인대기', () => checkApprovals(env));
  await step('주간점검', () => checkWeekly(env));
  await step('모두에게', () => checkAllHands(env));
  await step('완료·바통', () => processDone(env));
  await step('위조 확인', () => checkForged(env));
  if (hourly) await step('멈춤 확인', () => checkStalled(env, scheduledTime));
  if (hourly && errors.length) await post(env, `⚠️ 지시함 워커에 문제가 있어요\n${errors.join('\n')}`);
  if (morning) {
    const miss = missingConfig(env);
    await post(env, `🟢 워커 정상 작동${errors.length || miss.length ? ' (확인할 게 있어요)' : ''}${miss.length ? ` · 빠진 설정: ${miss.join(', ')}` : ''}`);
  }
  return { ...out, errors };
}

// ---------- 입구 ----------
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env, event.scheduledTime || Date.now()));
  },

  async fetch(request, env, ctx) {
    if (request.method !== 'POST') return new Response('ok');
    const body = await request.text();
    if (body.length > MAX_BODY) return new Response('too large', { status: 413 });
    if (!(await verify(request, body, env.DISCORD_PUBLIC_KEY))) return new Response('bad signature', { status: 401 });

    let i;
    try { i = JSON.parse(body); } catch { return new Response('bad json', { status: 400 }); }
    if (i.type === 1) return json({ type: 1 }); // PING → PONG

    if (i.type === 2 && i.data?.name === '지시') {
      if (!env.ALLOWED_USER_ID || !env.SIGN_SECRET || !ID_RE.test(env.NOTION_DATA_SOURCE_ID || '')) return ephemeral('워커 설정이 덜 돼서 지금은 받을 수 없어요');
      const userId = i.member?.user?.id || i.user?.id;
      if (userId !== env.ALLOWED_USER_ID) return ephemeral('등록한 사람만 지시할 수 있어요');
      if (env.ALLOWED_GUILD_ID && i.guild_id !== env.ALLOWED_GUILD_ID) return ephemeral('정해 둔 서버에서만 지시할 수 있어요');
      const o = opts(i.data);
      const bad = checkOptions(o);
      if (bad) return ephemeral(bad);
      ctx.waitUntil(
        addToQueue(env, o)
          .then((url) => followUp(env, i.token, `📨 ${o['대상']}${o['다음'] && o['다음'] !== o['대상'] ? ` → ${o['다음']}` : ''} · [노션](<${url}>)`))
          .catch((e) => followUp(env, i.token, `⚠️ 못 넣었어요 (${e.message})`))
      );
      return json({ type: 5, data: { flags: 64 } }); // 나만 보이는 "생각 중…"
    }
    return ephemeral('모르는 명령이에요');
  },
};
