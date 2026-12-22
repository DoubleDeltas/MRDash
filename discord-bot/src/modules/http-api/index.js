import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { config } from '../../config.js';
import { MAX_IDS, findMemberData, isDiscordId, listMemberData } from './members.js';
import { executeGraphql } from './graphql.js';

// 다른 내부 서비스(마랜디위키 등)가 "테트라"가 볼 수 있는 디스코드 데이터를 조회하는 HTTP API.
// 공용 nginx에는 연결하지 않고, docker 네트워크(ddeltas-net, mrd-net)에서 mrdash-discord-bot:<포트>로만 부른다.
// 인증은 backend /internal과 같은 시크릿을 Bearer 토큰으로 받는다 — 읽기 전용 API라 READONLY_API_SECRET이면 충분하다.
//
//   GET /health                    인증 없음. 디스코드 연결 상태
//   GET /members/:discordId        "마랜디" 서버 멤버 한 명
//   GET /members                   전체 멤버 배열 (봇 계정 포함)
//   GET /members?ids=id1,id2,...   여러 명 (최대 100명). 멤버가 아닌 id는 null
//   POST /graphql                  같은 데이터를 GraphQL로 (스키마는 graphql.js). 조회만 있어 읽기 전용 시크릿으로 부를 수 있다

const MAX_BODY_BYTES = 100_000;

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

class BadRequest extends Error {
  constructor(message, { closeConnection = false } = {}) {
    super(message);
    this.closeConnection = closeConnection;
  }
}

// 본문을 끝까지 읽지 않고 거절하면 남은 본문이 같은 연결의 다음 요청을 망가뜨리므로 연결을 닫는다
const TOO_LARGE = () => new BadRequest('요청 본문이 너무 커요', { closeConnection: true });

const readJson = async (req) => {
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
    throw new BadRequest('Content-Type은 application/json이어야 해요');
  }
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) throw TOO_LARGE();
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw TOO_LARGE();
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new BadRequest('요청 본문이 올바른 JSON이 아니에요');
  }
};

// GraphQL 응답 형식({ data, errors })으로 답한다
const handleGraphql = async (client, req, res) => {
  const graphqlError = (status, message) => send(res, status, { errors: [{ message }] });
  if (!isAuthorized(req)) return graphqlError(401, 'Unauthorized');
  if (!client.isReady()) return graphqlError(503, 'Discord client is not ready');
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) return graphqlError(503, 'Bot is not in the MRD guild');

  let body;
  try {
    body = await readJson(req);
  } catch (error) {
    if (!(error instanceof BadRequest)) throw error;
    if (error.closeConnection) res.setHeader('Connection', 'close');
    return graphqlError(400, error.message);
  }
  if (typeof body?.query !== 'string') return graphqlError(400, 'query가 필요해요');
  const result = await executeGraphql(body, guild);
  // 문법·검증 오류로 실행하지 못했으면(data 없음) 400, 실행했으면 일부 오류가 있어도 200
  return send(res, result.data === undefined ? 400 : 200, result);
};

const handle = async (client, req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/graphql') {
    if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
    return handleGraphql(client, req, res);
  }
  if (req.method !== 'GET') return fail(res, 405, 'Method not allowed');
  if (url.pathname === '/health') return ok(res, { ready: client.isReady() });
  if (!isAuthorized(req)) return fail(res, 401, 'Unauthorized');
  if (!client.isReady()) return fail(res, 503, 'Discord client is not ready');

  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) return fail(res, 503, 'Bot is not in the MRD guild');

  const single = /^\/members\/([^/]+)$/.exec(url.pathname);
  if (single) {
    const id = decodeURIComponent(single[1]);
    if (!isDiscordId(id)) return fail(res, 400, 'Invalid discord id');
    const member = await findMemberData(guild, id);
    return member ? ok(res, member) : fail(res, 404, 'Not a member');
  }

  if (url.pathname === '/members') {
    if (!url.searchParams.has('ids')) {
      try {
        return ok(res, await listMemberData(guild));
      } catch (error) {
        console.error('❌ 전체 멤버 조회 실패:', error.message);
        return fail(res, 503, 'Failed to fetch members');
      }
    }
    const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').map((id) => id.trim()).filter(Boolean))];
    if (ids.length === 0 || ids.length > MAX_IDS || !ids.every(isDiscordId)) {
      return fail(res, 400, `ids에 디스코드 id를 쉼표로 1~${MAX_IDS}개 넣어 주세요`);
    }
    const members = await Promise.all(ids.map((id) => findMemberData(guild, id)));
    return ok(res, Object.fromEntries(ids.map((id, i) => [id, members[i]])));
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
