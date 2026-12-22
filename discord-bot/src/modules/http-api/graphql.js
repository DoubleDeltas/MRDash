import { GraphQLError, buildSchema, graphql } from 'graphql';
import { MAX_IDS, findMemberData, isDiscordId, listMemberData } from './members.js';

// POST /graphql — REST와 같은 데이터를 GraphQL로. 조회(Query)만 있어 읽기 전용이다.
// 요청 본문: { "query": "...", "variables": {...}, "operationName": "..." } (application/json)

const schema = buildSchema(`
  "\\"마랜디\\" 디스코드 서버 멤버 (테트라가 보는 값)"
  type Member {
    id: ID!
    username: String!
    globalName: String
    "이 서버에서 정한 별명"
    nickname: String
    "화면에 보이는 이름 (별명 → 전역 표시 이름 → 사용자명)"
    displayName: String!
    "화면에 보이는 이름 색 (#rrggbb). 색 있는 역할이 없으면 null"
    displayHexColor: String
    "서버 프로필 아바타가 있으면 그것"
    avatarUrl: String!
    "높은 역할부터, @everyone 제외"
    roles: [Role!]!
    "서버에 들어온 때 (ISO 8601)"
    joinedAt: String
    bot: Boolean!
  }

  type Role {
    id: ID!
    name: String!
    "역할 색 (#rrggbb). 색이 없으면 null"
    hexColor: String
  }

  type Query {
    "멤버 한 명. 멤버가 아니면 null"
    member(id: ID!): Member
    "여러 명 (최대 ${MAX_IDS}명). ids와 같은 순서, 멤버가 아니면 null"
    members(ids: [ID!]!): [Member]!
    "전체 멤버 (봇 계정 포함, 서버에 들어온 순서)"
    allMembers: [Member!]!
  }
`);

const checkId = (id) => {
  if (!isDiscordId(id)) throw new GraphQLError(`잘못된 디스코드 id: ${id}`);
};

const rootValue = {
  member: ({ id }, { guild }) => {
    checkId(id);
    return findMemberData(guild, id);
  },
  members: ({ ids }, { guild }) => {
    if (ids.length > MAX_IDS) throw new GraphQLError(`ids는 최대 ${MAX_IDS}개까지예요`);
    ids.forEach(checkId);
    return Promise.all(ids.map((id) => findMemberData(guild, id)));
  },
  allMembers: async (_args, { guild }) => {
    try {
      return await listMemberData(guild);
    } catch (error) {
      console.error('❌ 전체 멤버 조회 실패:', error.message);
      throw new GraphQLError('Failed to fetch members');
    }
  },
};

/** GraphQL 요청 본문(파싱된 JSON) → 응답 본문 { data, errors } */
export const executeGraphql = ({ query, variables, operationName }, guild) => graphql({
  schema,
  source: query,
  rootValue,
  contextValue: { guild },
  variableValues: variables,
  operationName,
});
