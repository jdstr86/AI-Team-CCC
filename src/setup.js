// 노션에 지시·협업 큐 데이터베이스를 만들어요 (setup-notion.mjs 가 불러 써요)
import { queueProperties, STATUS_OPTIONS } from './schema.js';

const NOTION_VERSION = '2026-03-11';

export function pageIdFrom(input) {
  const m = String(input || '').replace(/-/g, '').match(/[0-9a-f]{32}(?![0-9a-f])/i);
  return m ? m[0].toLowerCase() : '';
}

export async function setupQueue({ token, parent, config, title = '📨 지시·협업 큐', fetchFn = fetch }) {
  const pageId = pageIdFrom(parent);
  if (!token) throw new Error('NOTION_TOKEN 을 먼저 넣어 주세요');
  if (!pageId) throw new Error('NOTION_PARENT_PAGE 에 노션 페이지 링크를 넣어 주세요');
  const call = async (path, method, body) => {
    const r = await fetchFn(`https://api.notion.com/v1/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Notion-Version': NOTION_VERSION, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  };
  const make = (withStatus) => call('databases', 'POST', {
    parent: { type: 'page_id', page_id: pageId },
    title: [{ type: 'text', text: { content: title } }],
    initial_data_source: { properties: queueProperties(config, { withStatus }) },
  });

  let res = await make(true);
  let statusAdded = true;
  if (!res.ok && res.status === 400) { // 상태 칸을 API로 못 만드는 경우가 있어서 빼고 다시
    statusAdded = false;
    res = await make(false);
  }
  if (!res.ok) {
    const why = res.status === 404 ? '부모 페이지에 통합을 연결했는지 확인해 주세요 (페이지 ··· → 연결)'
      : res.status === 401 ? '노션 토큰이 틀렸어요' : (res.data.message || '');
    throw new Error(`노션 ${res.status} ${why}`.trim());
  }
  const ds = (res.data.data_sources || [])[0];
  if (!ds?.id) throw new Error('데이터 소스 ID를 못 받았어요, 노션 화면에서 큐가 생겼는지 봐 주세요');

  // 상태 칸 선택지가 정확히 있는지 다시 확인
  let missingStatus = STATUS_OPTIONS;
  if (statusAdded) {
    const got = await call(`data_sources/${ds.id}`, 'GET');
    const names = (got.data.properties?.['상태']?.status?.options || []).map((o) => o.name);
    missingStatus = STATUS_OPTIONS.filter((n) => !names.includes(n));
  }
  return { dataSourceId: ds.id, url: res.data.url || '', missingStatus };
}
