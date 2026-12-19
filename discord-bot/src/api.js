import { config } from './config.js';

// backend 내부 API(/internal) 클라이언트
const request = async (method, path, body) => {
  const res = await fetch(`${config.backendInternalUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.internalApiSecret}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });

  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw new Error(`${method} ${path} 실패 (${res.status}): ${json?.error ?? res.statusText}`);
  }
  return json.data;
};

export const api = {
  syncMembers: (members) => request('PUT', '/members', { members }),
  upsertMember: (member) => request('PUT', `/members/${member.id}`, member),
  removeMember: (discordId) => request('DELETE', `/members/${discordId}`),
  replaceChannels: (channels) => request('PUT', '/discord-channels', { channels }),
};

// backend 공개 API(/api) 클라이언트 — 로그인 없이 읽을 수 있는 조회만 쓴다 (내부 API 시크릿을 보내지 않는다)
const getPublic = async (path) => {
  const res = await fetch(`${config.backendApiUrl}${path}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`GET ${path} 실패 (${res.status})`);
  return res;
};

const getPublicData = async (path) => (await (await getPublic(path)).json()).data;

export const publicApi = {
  getServers: () => getPublicData('/servers'),
  getServerStatus: (id) => getPublicData(`/servers/${id}/status`),
  getServerImage: async (id) => Buffer.from(await (await getPublic(`/servers/${id}/image`)).arrayBuffer()),
};
