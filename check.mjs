// 설정 점검: config.js 와 wrangler.toml 이 맞게 적혔는지 봐요 (비밀값은 안 읽어요)
import { readFileSync } from 'node:fs';
import userConfig from './config.js';
import { validateConfig, normalize } from './src/settings.js';

const problems = validateConfig(userConfig);
const toml = readFileSync(new URL('./wrangler.toml', import.meta.url), 'utf8');
const id = (toml.match(/^NOTION_DATA_SOURCE_ID\s*=\s*"([^"]*)"/m) || [])[1] || '';
if (!/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(id)) problems.push('wrangler.toml 의 NOTION_DATA_SOURCE_ID 에 setup-notion 이 알려 준 ID를 넣어 주세요');
for (const k of ['NOTIFY_SINCE', 'VERIFY_SINCE']) {
  const v = (toml.match(new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, 'm')) || [])[1] || '';
  if (v && isNaN(Date.parse(v))) problems.push(`${k} 날짜 모양이 이상해요, 예 "2027-01-01T09:00:00+09:00"`);
}
if (/ntn_|secret_[A-Za-z0-9]{20}|discord(app)?\.com\/api\/webhooks/i.test(toml + readFileSync(new URL('./config.js', import.meta.url), 'utf8'))) {
  problems.push('비밀값(토큰·웹훅 주소)이 파일에 적혀 있어요, 지우고 wrangler secret 으로 넣어 주세요');
}
if (problems.length) {
  console.log('고칠 곳이 있어요');
  for (const p of problems) console.log(`- ${p}`);
  process.exit(1);
}
const c = normalize(userConfig);
console.log(`설정 좋아요 · 봇 ${c.BOTS.length}개 (${c.BOTS.join(', ')})${c.ALL_HANDS ? ` · 모두에게: ${c.ALL_HANDS}` : ''} · 채널 ${c.CHANNELS.length}개`);
