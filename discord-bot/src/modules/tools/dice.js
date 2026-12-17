import {
  AttachmentBuilder, MessageFlags, SlashCommandBuilder, TextInputStyle,
} from 'discord.js';
import { DiceError, rollDice } from './dice-engine.js';

const MAX_INPUT_LENGTH = 200;
// 디스코드 메시지 최대 2000자 — 머리말 여유를 두고, 넘으면 전체 결과는 파일로 첨부한다
const MAX_RESULT_LENGTH = 1700;

const escapeCode = (text) => text.replaceAll('`', 'ˋ');
const unescapeCode = (text) => text.replaceAll('ˋ', '`');

// 결과 문자열의 마지막 '＞' 뒤가 최종 결과 (예: "(3D6+1) ＞ 11[5,1,5]+1 ＞ 12" → "12")
const finalPart = (text) => text.split('＞').at(-1).trim();

// 반복 명령(x3 2D6)은 "#1\n...\n\n#2\n..." 형태 — 회차별 최종 결과만 모은다
const summarize = (text) => {
  const rounds = text.split(/\n\n(?=#\d+\n)/);
  if (rounds.length === 1) return `최종: **${escapeCode(finalPart(text)).slice(0, 200)}**`;
  return `최종: ${escapeCode(rounds.map((round) => finalPart(round)).join(', ')).slice(0, 1500)}`;
};

// roller는 굴린 사람(User) — 멘션으로 넣으면 디스코드가 "@표시 이름"으로 보여준다.
// 알림이 가지 않도록 보낼 때 allowedMentions: { parse: [] }를 함께 쓴다.
const formatResult = (roller, expression, result) => {
  const header = `🎲 ${roller}: \`${escapeCode(expression)}\``;
  if (result.text.length <= MAX_RESULT_LENGTH) {
    return { content: `${header}\n\`\`\`\n${escapeCode(result.text)}\n\`\`\``, files: [] };
  }
  // 디스코드 메시지 길이 제한을 넘으면 전체 굴림 과정은 파일로 첨부한다
  return {
    content: `${header}\n결과가 길어서 파일로 첨부했습니다. ${summarize(result.text)}`,
    files: [new AttachmentBuilder(Buffer.from(result.text, 'utf8'), { name: 'dice.txt' })],
  };
};

// 응답 머리말 "🎲 @굴린 사람: `식`"에서 식을 읽는다 ("명령 수정하기"용)
const HEADER = /^🎲 <@!?\d+>: `([^`\n]+)`(?:\n|$)/u;

// 주사위 식 → 응답 메시지. 인식할 수 없는 식은 { error }
const respond = async (expression, roller) => {
  let result;
  try {
    result = await rollDice(expression);
  } catch (error) {
    if (!(error instanceof DiceError)) throw error;
    return { error: `🎲 \`${escapeCode(expression)}\`: ${error.message}` };
  }
  return {
    response: { ...formatResult(roller, expression, result), allowedMentions: { parse: [] } },
    secret: result.secret,
  };
};

// /주사위 <dice_expr> — BCDice 문법의 주사위 식을 굴려 결과를 채널에 올린다.
export default {
  data: new SlashCommandBuilder()
    .setName('주사위')
    .setDescription('주사위를 굴립니다. DX3rd(2DX7), CoC 7판(CC<=50), 범용 BCDice 문법을 지원합니다.')
    .addStringOption((option) => option
      .setName('dice_expr')
      .setDescription('주사위 식 (예: 2DX7+3, 10dx+5@8, CC<=50, 3d6+1, x3 2D6, S2D6은 비밀 굴림)')
      .setRequired(true)
      .setMaxLength(MAX_INPUT_LENGTH)),

  async execute(interaction) {
    const expression = interaction.options.getString('dice_expr', true).trim();
    const result = await respond(expression, interaction.user);
    if (result.error) {
      await interaction.reply({ content: result.error, flags: MessageFlags.Ephemeral });
      return;
    }

    if (!result.secret) {
      await interaction.reply(result.response);
      return;
    }

    // 시크릿 롤(S로 시작): 결과는 굴린 사람에게만 보여주고, 채널에는 굴렸다는 사실만 알린다
    await interaction.reply({ ...result.response, flags: MessageFlags.Ephemeral });
    // followUp은 첫 응답이 비공개여도 따로 공개 메시지로 보낼 수 있다 (채널 전송 권한 불필요)
    await interaction.followUp({
      content: `🎲 ${interaction.user} 님이 비밀 주사위를 굴렸습니다.`,
      allowedMentions: { parse: [] },
    });
  },

  // "명령 수정하기" — 비밀 굴림 알림에는 식이 없어서 수정할 수 없다
  edit: {
    fields: [{
      name: 'dice_expr', label: '주사위 식', style: TextInputStyle.Short, maxLength: MAX_INPUT_LENGTH,
    }],
    read(message) {
      const match = HEADER.exec(message.content);
      return match ? { dice_expr: unescapeCode(match[1]) } : null;
    },
    async respond({ dice_expr: expression }, roller) {
      const result = await respond(expression, roller);
      // 공개 메시지를 비밀 굴림 결과로 바꾸면 결과가 드러난다
      if (result.secret) return { error: '비밀 굴림으로는 수정할 수 없어요. 새로 굴려 주세요.' };
      return result;
    },
  },
};
