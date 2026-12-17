// 노션에 📨 지시·협업 큐를 만들고 데이터 소스 ID를 알려 줘요 (처음 한 번)
// 파워셸:
//   $env:NOTION_TOKEN="ntn_..."; $env:NOTION_PARENT_PAGE="큐를 넣을 노션 페이지 링크"
//   node setup-notion.mjs
import userConfig from './config.js';
import { normalize, STATUS } from './src/settings.js';
import { setupQueue } from './src/setup.js';

try {
  const config = normalize(userConfig);
  const r = await setupQueue({ token: process.env.NOTION_TOKEN, parent: process.env.NOTION_PARENT_PAGE, config });
  console.log('큐를 만들었어요');
  if (r.url) console.log(`노션 주소: ${r.url}`);
  console.log('\n아래 ID를 wrangler.toml 의 NOTION_DATA_SOURCE_ID 따옴표 안에 붙여 넣어요');
  console.log(r.dataSourceId);
  if (r.missingStatus.length) {
    console.log('\n상태 칸은 노션 화면에서 직접 맞춰 주세요 (안내서 2-5 참고)');
    console.log(`- 상태 칸 이름: 상태, 선택지: ${r.missingStatus.join(', ')}`);
    console.log(`- 기본값은 ${STATUS.TODO}`);
  }
} catch (e) {
  console.log(`못 만들었어요: ${e.message}`);
  process.exit(1);
}
