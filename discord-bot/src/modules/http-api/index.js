import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { config } from '../../config.js';

// 다른 내부 서비스(마랜디위키 등)가 "테트라"가 볼 수 있는 디스코드 데이터를 조회하는 HTTP API.
// 공용 nginx에는 연결하지 않고, docker 네트워크(ddeltas-net, mrd-net)에서 mrdash-discord-bot:<포트>로만 부른다.
// 인증은 backend /internal과 같은 시크릿을 Bearer 토큰으로 받는다 — 읽기 전용 API라 READONLY_API_SECRET이면 충분하다.
//
//   GET /health                    인증 없음. 디스코드 연결 상태
//   GET /members/:discordId        "마랜디" 서버 멤버 한 명
//   GET /members?ids=id1,id2,...   여러 명 (최대 100명). 멤버가 아닌 id는 null

const MAX_IDS = 100;
const SNOWFLAKE = /^\d{17,20}$/;

const matches = (token, secret) => {
  if (!secret) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
};

const isAuthorized = (req) => {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return matches(token, config.readonlyApiSecret) || matches(token, config.internalApiSecret);
};

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};
const ok = (res, data) => send(res, 200, { success: true, data });
const fail = (res, status, error) => send(res, status, { success: false, error });

// 길드 멤버 → 응답. 디스코드 화면에 보이는 값(서버 별명, 역할 색)을 기준으로 한다.
const toMemberData = (member) => ({
  id: member.id,
  username: member.user.username,
  globalName: member.user.globalName,
  nickname: member.nickname, // 이 서버에서 정한 별명 (없으면 null)
  displayName: member.displayName, // 별명 → 전역 표시 이름 → 사용자명 순으로 화면에 보이는 이름
  // 화면에 보이는 이름 색(색이 있는 가장 높은 역할). 색 있는 역할이 없으면 null — 디스코드는 기본 글자색으로 보여준다
  displayHexColor: member.displayColor ? member.displayHexColor : null,
  avatarUrl: member.displayAvatarURL({ extension: 'png', size: 256 }), // 서버 프로필 아바타가 있으면 그것
  roles: member.roles.cache
    .filter((role) => role.id !== member.guild.id) // @everyone 제외
    .sort((a, b) => b.position - a.position)
    .map((role) => ({ id: role.id, name: role.name, hexColor: role.color ? role.hexColor : null })),
  joinedAt: member.joinedAt?.toISOString() ?? null,
  bot: member.user.bot,
});

// 캐시에 없으면 디스코드에 물어본다. 멤버가 아니면 null
const findMember = async (guild, id) => {
  const cached = guild.members.cache.get(id);
  if (cached) return cached;
  try {
    return await guild.members.fetch(id);
  } catch {
    return null;
  }
};

const handle = async (client, req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method !== 'GET') return fail(res, 405, 'Method not allowed');
  if (url.pathname === '/health') return ok(res, { ready: client.isReady() });
  if (!isAuthorized(req)) return fail(res, 401, 'Unauthorized');
  if (!client.isReady()) return fail(res, 503, 'Discord client is not ready');

  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) return fail(res, 503, 'Bot is not in the MRD guild');

  const single = /^\/members\/([^/]+)$/.exec(url.pathname);
  if (single) {
    const id = decodeURIComponent(single[1]);
    if (!SNOWFLAKE.test(id)) return fail(res, 400, 'Invalid discord id');
    const member = await findMember(guild, id);
    return member ? ok(res, toMemberData(member)) : fail(res, 404, 'Not a member');
  }

  if (url.pathname === '/members') {
    const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').map((id) => id.trim()).filter(Boolean))];
    if (ids.length === 0 || ids.length > MAX_IDS || !ids.every((id) => SNOWFLAKE.test(id))) {
      return fail(res, 400, `ids에 디스코드 id를 쉼표로 1~${MAX_IDS}개 넣어 주세요`);
    }
    const members = await Promise.all(ids.map((id) => findMember(guild, id)));
    return ok(res, Object.fromEntries(ids.map((id, i) => [id, members[i] ? toMemberData(members[i]) : null])));
  }

  return fail(res, 404, 'Not found');
};

export default {
  name: 'http-api',
  register(client) {
    if (!config.readonlyApiSecret) {
      console.log('ℹ️ READONLY_API_SECRET이 없어 HTTP API를 열지 않습니다.');
      return;
    }
    const server = createServer((req, res) => {
      handle(client, req, res).catch((error) => {
        console.error('❌ HTTP API 처리 실패:', error);
        if (!res.headersSent) fail(res, 500, 'Internal error');
      });
    });
    // 디스코드 연결 전·재연결 중에도 서버는 열어 두고 503으로 답한다
    server.listen(config.httpApiPort, () => console.log(`🌐 HTTP API: 포트 ${config.httpApiPort}`));
  },
};
