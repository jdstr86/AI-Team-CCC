// /지시 명령을 디스코드에 등록해요 (처음 한 번, 그리고 config.js 를 고친 뒤마다)
// 파워셸:
//   $env:DISCORD_APPLICATION_ID="앱 ID"; $env:DISCORD_BOT_TOKEN="봇 토큰"; $env:DISCORD_GUILD_ID="서버 ID"
//   node register-commands.mjs
import userConfig from './config.js';
import { normalize } from './src/settings.js';
import { buildCommands } from './src/commands.js';

let C;
try { C = normalize(userConfig); } catch (e) { console.log(e.message); process.exit(1); }

const { DISCORD_APPLICATION_ID: app, DISCORD_BOT_TOKEN: token, DISCORD_GUILD_ID: guild } = process.env;
if (!app || !token || !guild) {
  console.log('DISCORD_APPLICATION_ID, DISCORD_BOT_TOKEN, DISCORD_GUILD_ID 세 값을 먼저 넣어 주세요');
  process.exit(1);
}
const res = await fetch(`https://discord.com/api/v10/applications/${app}/guilds/${guild}/commands`, {
  method: 'PUT',
  headers: { Authorization: `Bot ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify(buildCommands(C)),
});
console.log(res.ok ? '등록 끝, 디스코드에서 /지시 를 쳐 보세요' : `실패 ${res.status} ${await res.text()}`);
