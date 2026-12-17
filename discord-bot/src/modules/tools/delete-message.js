import {
  ApplicationCommandType, ContextMenuCommandBuilder, MessageFlags, Routes,
} from 'discord.js';

// 메시지 우클릭 → 앱 → "이 메시지 제거하기": 테트라가 보낸 메시지를, 그 메시지를 요청한 사람이 지운다.
// 요청한 사람(명령자)은 슬래시 명령 응답이면 그 명령을 입력한 사람 — 메시지의 interactionMetadata.user.
const replyPrivately = (interaction, content) => interaction.reply({
  content,
  flags: MessageFlags.Ephemeral,
  allowedMentions: { parse: [] },
});

export default {
  data: new ContextMenuCommandBuilder()
    .setName('이 메시지 제거하기')
    .setType(ApplicationCommandType.Message),

  async execute(interaction) {
    const message = interaction.targetMessage;

    if (message.author.id !== interaction.client.user.id) {
      await replyPrivately(interaction, '제가 보낸 메시지가 아니라 제거할 수 없어요.');
      return;
    }

    const requester = message.interactionMetadata?.user;
    if (!requester) {
      // 모니터링 경보처럼 명령 없이 보낸 메시지는 지울 수 있는 명령자가 없다
      await replyPrivately(interaction, '명령으로 보낸 메시지가 아니라 제거할 수 없어요.');
      return;
    }
    if (requester.id !== interaction.user.id) {
      await replyPrivately(interaction, `${requester}님의 요청으로 보낸 메시지가 아니라 제거할 수 없어요.`);
      return;
    }

    // 봇 DM처럼 채널이 캐시에 없을 수 있어 message.delete() 대신 REST로 직접 지운다.
    // 자기 메시지는 메시지 관리 권한 없이도 지울 수 있다.
    await interaction.client.rest.delete(Routes.channelMessage(message.channelId, message.id));
    await replyPrivately(interaction, '메시지를 제거했어요.');
  },
};
