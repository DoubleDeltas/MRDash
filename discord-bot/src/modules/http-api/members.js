// REST와 GraphQL이 함께 쓰는 "마랜디" 서버 멤버 조회

export const MAX_IDS = 100;
const SNOWFLAKE = /^\d{17,20}$/;

export const isDiscordId = (id) => SNOWFLAKE.test(id);

// 길드 멤버 → 응답. 디스코드 화면에 보이는 값(서버 별명, 역할 색)을 기준으로 한다.
export const toMemberData = (member) => ({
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

/** 멤버 응답. 캐시에 없으면 디스코드에 물어보고, 멤버가 아니면 null */
export const findMemberData = async (guild, id) => {
  const cached = guild.members.cache.get(id);
  if (cached) return toMemberData(cached);
  try {
    return toMemberData(await guild.members.fetch(id));
  } catch {
    return null;
  }
};

// 전체 목록 요청은 디스코드가 엄격히 제한하므로, 캐시가 덜 찼을 때만 최대 1분에 한 번 요청한다.
// 한 번 채운 캐시는 GuildMembers intent의 입장·퇴장·변경 이벤트로 최신 상태가 유지된다.
const REFETCH_INTERVAL_MS = 60_000;
let fetching = null;
let lastFetchedAt = -Infinity;

const ensureAllMembers = async (guild) => {
  if (guild.members.cache.size >= guild.memberCount) return;
  if (!fetching && Date.now() - lastFetchedAt < REFETCH_INTERVAL_MS) return;
  // 동시에 들어온 요청은 진행 중인 조회를 함께 기다린다
  fetching ??= guild.members.fetch()
    .then(() => { lastFetchedAt = Date.now(); })
    .finally(() => { fetching = null; });
  await fetching;
};

/** 전체 멤버 응답 (봇 계정 포함, 서버에 들어온 순서). 목록을 다 받지 못하면 일부만 주지 않고 오류를 던진다 */
export const listMemberData = async (guild) => {
  await ensureAllMembers(guild);
  return [...guild.members.cache.values()]
    .sort((a, b) => (a.joinedTimestamp ?? 0) - (b.joinedTimestamp ?? 0))
    .map(toMemberData);
};
