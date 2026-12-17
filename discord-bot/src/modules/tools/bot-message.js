import { Routes, userMention } from 'discord.js';

// "응답 제거하기"·"명령 수정하기"가 함께 쓰는, 테트라가 보낸 메시지 다루기.
// discord.js Message(메시지 우클릭 대상)와 REST로 다시 읽은 원본 데이터를 같은 모양으로 맞춘다.

/** 메시지 우클릭 명령의 대상(discord.js Message) → 공통 모양 */
export const fromMessage = (message) => ({
  channelId: message.channelId,
  id: message.id,
  authorId: message.author.id,
  // 요청한 사람(명령자) — 슬래시 명령 응답이면 그 명령을 입력한 사람
  requesterId: message.interactionMetadata?.user.id ?? null,
  content: message.content,
  attachments: [...message.attachments.values()].map(({ name, description }) => ({ name, description })),
});

/** 채널 캐시에 의존하지 않도록 REST로 메시지를 읽는다 (봇 DM 등) */
export const fetchBotMessage = async (client, channelId, id) => {
  const raw = await client.rest.get(Routes.channelMessage(channelId, id));
  return {
    channelId,
    id,
    authorId: raw.author.id,
    requesterId: raw.interaction_metadata?.user.id ?? null,
    content: raw.content,
    attachments: (raw.attachments ?? []).map(({ filename, description }) => ({ name: filename, description })),
  };
};

/**
 * 이 사용자가 이 메시지를 다룰 수 있는지 — 테트라가 보낸, 그 사용자가 요청한 메시지여야 한다.
 * 다룰 수 없으면 요청자에게 보여 줄 안내, 다룰 수 있으면 null.
 * @param action '제거' | '수정'
 */
export const denyReason = (interaction, message, action) => {
  if (message.authorId !== interaction.client.user.id) {
    return `제가 보낸 메시지가 아니라 ${action}할 수 없어요.`;
  }
  if (!message.requesterId) {
    // 모니터링 경보처럼 명령 없이 보낸 메시지는 요청한 사람이 없다
    return `명령으로 보낸 메시지가 아니라 ${action}할 수 없어요.`;
  }
  if (message.requesterId !== interaction.user.id) {
    return `${userMention(message.requesterId)}님의 요청으로 보낸 메시지가 아니라 ${action}할 수 없어요.`;
  }
  return null;
};
