import {
  AttachmentBuilder, MessageFlags, SlashCommandBuilder, TextInputStyle,
} from 'discord.js';
import { renderTex, TexError } from './tex-renderer.js';

const MAX_INPUT_LENGTH = 1000;

const ATTACHMENT_NAME = 'math.png';

// 수식 → 응답 메시지. 문법 오류·크기 초과는 { error }
const respond = async (tex) => {
  let png;
  try {
    png = await renderTex(tex);
  } catch (error) {
    if (!(error instanceof TexError)) throw error;
    return { error: `수식을 렌더링할 수 없습니다: ${error.message}` };
  }
  const attachment = new AttachmentBuilder(png, { name: ATTACHMENT_NAME })
    .setDescription(tex); // 대체 텍스트로 원본 수식을 남긴다 ("명령 수정하기"가 이전 수식을 여기서 읽는다)
  return { response: { content: '', files: [attachment] } };
};

// /수식 <katex> — TeX 수식을 이미지로 렌더링해 채널에 올린다.
export default {
  data: new SlashCommandBuilder()
    .setName('수식')
    .setDescription('KaTeX(TeX) 수식을 이미지로 렌더링합니다.')
    .addStringOption((option) => option
      .setName('katex')
      .setDescription('렌더링할 수식 (예: \\frac{a}{b} + \\sqrt{x^2})')
      .setRequired(true)
      .setMaxLength(MAX_INPUT_LENGTH)),

  async execute(interaction) {
    const result = await respond(interaction.options.getString('katex', true).trim());
    if (result.error) {
      // 문법 오류는 입력한 사람에게만 보여준다
      await interaction.reply({ content: result.error, flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.reply(result.response);
  },

  // "명령 수정하기"
  edit: {
    fields: [{
      name: 'katex', label: '수식 (KaTeX)', style: TextInputStyle.Paragraph, maxLength: MAX_INPUT_LENGTH,
    }],
    // 수식 이미지 하나만 있는 메시지 — 이미지의 대체 텍스트가 이전 수식
    read(message) {
      const [image, ...rest] = message.attachments;
      if (message.content || rest.length > 0 || image?.name !== ATTACHMENT_NAME || !image.description) return null;
      return { katex: image.description };
    },
    respond: ({ katex }) => respond(katex),
  },
};
