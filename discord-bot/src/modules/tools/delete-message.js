import {
  ApplicationCommandType, ContextMenuCommandBuilder, MessageFlags, Routes,
} from 'discord.js';
import { denyReason, fromMessage } from './bot-message.js';

// 메시지 우클릭 → 앱 → "응답 제거하기": 테트라가 보낸 메시지를, 그 메시지를 요청한 사람이 지운다.
const replyPrivately = (interaction, content) => interaction.reply({
  content,
  flags: MessageFlags.Ephemeral,
  allowedMentions: { parse: [] },
});

export default {
  data: new ContextMenuCommandBuilder()
    .setName('응답 제거하기')
    .setType(ApplicationCommandType.Message),

  async execute(interaction) {
    const message = fromMessage(interaction.targetMessage);
    const denied = denyReason(interaction, message, '제거');
    if (denied) {
      await replyPrivately(interaction, denied);
      return;
    }

    // 봇 DM처럼 채널이 캐시에 없을 수 있어 message.delete() 대신 REST로 직접 지운다.
    // 자기 메시지는 메시지 관리 권한 없이도 지울 수 있다.
    await interaction.client.rest.delete(Routes.channelMessage(message.channelId, message.id));
    await replyPrivately(interaction, '메시지를 제거했어요.');
  },
};
