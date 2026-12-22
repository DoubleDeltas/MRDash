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
