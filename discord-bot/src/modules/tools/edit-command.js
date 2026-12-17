import {
  ApplicationCommandType, ContextMenuCommandBuilder, LabelBuilder, MessageFlags, ModalBuilder,
  Routes, TextInputBuilder,
} from 'discord.js';
import { denyReason, fetchBotMessage, fromMessage } from './bot-message.js';

// 메시지 우클릭 → 앱 → "명령 수정하기": 테트라의 응답을, 요청한 사람이 입력값만 바꿔 다시 받는다.
// 입력 폼에 이전 입력값을 채워 보여 주고, 제출하면 같은 메시지를 새 결과로 수정한다 (디스코드에 "(수정됨)" 표시).
// 명령 종류는 바꿀 수 없다 — 폼은 원래 명령의 입력칸만 보여 준다.
//
// 디스코드 메시지에는 어떤 명령의 응답인지, 어떤 값을 입력했는지가 남지 않는다.
// 그래서 수정할 수 있는 도구는 edit 항목에서 자기 응답 메시지로부터 이전 입력값을 읽는다:
//   edit: {
//     fields: [{ name, label, style, maxLength }],  // 입력칸 (name은 슬래시 명령 옵션 이름)
//     read(message) → { [name]: 값 } | null,       // 이 도구의 응답이 아니면 null
//     respond(values, user) → { response } | { error },  // response는 interaction.reply 형식
//   }

const MODAL_PREFIX = 'tools:edit:';

const replyPrivately = (interaction, content) => interaction.reply({
  content,
  flags: MessageFlags.Ephemeral,
  allowedMentions: { parse: [] },
});

const findEditable = (tools, message) => {
  for (const tool of tools) {
    const values = tool.edit.read(message);
    if (values) return { tool, values };
  }
  return null;
};

const buildModal = (tool, message, values) => new ModalBuilder()
  .setCustomId(`${MODAL_PREFIX}${tool.data.name}:${message.channelId}:${message.id}`)
  .setTitle(`/${tool.data.name} 수정하기`)
  .addLabelComponents(tool.edit.fields.map((field) => new LabelBuilder()
    .setLabel(field.label)
    .setTextInputComponent(new TextInputBuilder()
      .setCustomId(field.name)
      .setStyle(field.style)
      .setRequired(true)
      .setMaxLength(field.maxLength)
      .setValue(values[field.name] ?? ''))));

// interaction.reply 형식의 응답 → 메시지 수정 REST 요청.
// attachments에 적지 않은 기존 첨부는 지워지고, 새 파일로 바뀐다.
const toEditRequest = ({ content = '', files = [] }) => ({
  body: {
    content,
    attachments: files.map((file, index) => ({ id: index, filename: file.name, description: file.description })),
    allowed_mentions: { parse: [] },
  },
  files: files.map((file) => ({ name: file.name, data: file.attachment })),
});

export const createEditCommand = (tools) => {
  const editableTools = tools.filter((tool) => tool.edit);
  const toolByName = new Map(editableTools.map((tool) => [tool.data.name, tool]));

  return {
    data: new ContextMenuCommandBuilder()
      .setName('명령 수정하기')
      .setType(ApplicationCommandType.Message),

    modalPrefix: MODAL_PREFIX,

    async execute(interaction) {
      const message = fromMessage(interaction.targetMessage);
      const denied = denyReason(interaction, message, '수정');
      if (denied) {
        await replyPrivately(interaction, denied);
        return;
      }

      const editable = findEditable(editableTools, message);
      if (!editable) {
        await replyPrivately(interaction, '이 명령은 수정할 수 없어요.');
        return;
      }
      await interaction.showModal(buildModal(editable.tool, message, editable.values));
    },

    async submitModal(interaction) {
      const [toolName, channelId, messageId] = interaction.customId.slice(MODAL_PREFIX.length).split(':');
      const tool = toolByName.get(toolName);
      if (!tool) {
        await replyPrivately(interaction, '이 명령은 수정할 수 없어요.');
        return;
      }

      // 다시 렌더링하는 동안 디스코드 응답 제한(3초)을 넘지 않도록 먼저 응답을 미뤄 둔다
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const reply = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });

      // 폼을 연 뒤 메시지가 지워졌거나 바뀌었을 수 있어 다시 확인한다
      let message;
      try {
        message = await fetchBotMessage(interaction.client, channelId, messageId);
      } catch {
        await reply('메시지를 찾을 수 없어요. 이미 제거된 것 같아요.');
        return;
      }
      const denied = denyReason(interaction, message, '수정');
      if (denied) {
        await reply(denied);
        return;
      }
      if (!tool.edit.read(message)) {
        await reply('이 명령은 수정할 수 없어요.');
        return;
      }

      const values = Object.fromEntries(tool.edit.fields.map((field) => [
        field.name, interaction.fields.getTextInputValue(field.name).trim(),
      ]));
      if (Object.values(values).some((value) => !value)) {
        await reply('입력값이 비어 있어요.');
        return;
      }

      const result = await tool.edit.respond(values, interaction.user);
      if (result.error) {
        await reply(result.error);
        return;
      }
      await interaction.client.rest.patch(Routes.channelMessage(channelId, messageId), toEditRequest(result.response));
      await reply('메시지를 수정했어요.');
    },
  };
};
