import { ApplicationCommandType, Events, MessageFlags } from 'discord.js';
import { config } from '../../config.js';
import math from './math.js';
import dice from './dice.js';
import servers, { createServerShortcut } from './servers.js';
import deleteMessage from './delete-message.js';
import { createEditCommand } from './edit-command.js';
import { warmUp as warmUpTex } from './tex-renderer.js';
import { warmUp as warmUpDice } from './dice-engine.js';

// "테트라" 도구 모음 — 명령 하나가 도구 하나.
// 새 도구는 이 폴더에 { data: SlashCommandBuilder | ContextMenuCommandBuilder, execute(interaction) } 형태로
// 만들고 아래 목록에 추가한다. 슬래시 명령과 메시지(우클릭) 명령을 함께 둘 수 있다.
// 슬래시 명령에 edit 항목(edit-command.js 참고)을 두면 "명령 수정하기"로 응답을 수정할 수 있다.
const commandTools = [
  math,
  dice,
  servers,
  createServerShortcut('스퀀열림', '스킬풀 컨퀘스트'), // 디스코드 명령 이름에는 "?"를 쓸 수 없다
  createServerShortcut('썬릿밸리열림', '썬릿밸리'),
];
// 앱 메뉴에 "명령 수정하기" → "응답 제거하기" 순으로 보이도록 이 순서로 등록한다
const tools = [...commandTools, createEditCommand(commandTools), deleteMessage];

// 디스코드는 명령 종류마다 이름 공간이 따로라, 종류와 이름을 함께 키로 쓴다
const toolKey = (type, name) => `${type}:${name}`;
const toolByKey = new Map(tools.map((tool) => {
  const { type, name } = tool.data.toJSON();
  return [toolKey(type, name), tool];
}));

const describeTool = (tool) => {
  const { type, name } = tool.data.toJSON();
  return type === ApplicationCommandType.ChatInput ? `/${name}` : `"${name}"`;
};

// 전역 명령으로 등록해 봇이 들어간 모든 서버(와 봇 DM)에서 쓸 수 있게 한다.
// 봇을 새 서버에 초대해도 재등록할 필요가 없다.
// set()은 전역 명령 목록을 통째로 덮어쓰므로, 목록에서 뺀 도구는 자동으로 지워진다.
const registerCommands = async (client) => {
  try {
    await client.application.commands.set(tools.map((tool) => tool.data.toJSON()));
    console.log(`✅ 도구 명령 전역 등록: ${tools.map(describeTool).join(', ')}`);
  } catch (error) {
    console.error('❌ 도구 명령 등록 실패:', error);
  }

  // 예전에는 "마랜디" 길드 명령으로 등록했다. 남아 있으면 그 서버에서 명령이 두 번씩 보이므로 지운다.
  try {
    const guild = await client.guilds.fetch(config.guildId);
    if ((await guild.commands.fetch()).size > 0) {
      await guild.commands.set([]);
      console.log('🧹 예전 길드 명령 삭제');
    }
  } catch (error) {
    console.error('❌ 예전 길드 명령 삭제 실패:', error.message);
  }
};

const replyError = async (interaction, content) => {
  const payload = { content, flags: MessageFlags.Ephemeral };
  try {
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(payload);
    } else {
      await interaction.reply(payload);
    }
  } catch (error) {
    console.error('❌ 오류 응답 전송 실패:', error.message);
  }
};

export default {
  name: 'tools',
  register(client) {
    client.once(Events.ClientReady, registerCommands);
    // 첫 명령이 디스코드 응답 제한(3초)을 넘지 않도록 무거운 엔진을 미리 준비한다
    warmUpTex().catch((error) => console.error('❌ 수식 렌더러 준비 실패:', error));
    warmUpDice().catch((error) => console.error('❌ 주사위 엔진 준비 실패:', error));

    client.on(Events.InteractionCreate, async (interaction) => {
      if (interaction.isAutocomplete()) {
        // 옵션 입력 중 후보 요청 — 오류 안내를 보낼 수 없는 요청이라 실패하면 기록만 한다
        const target = toolByKey.get(toolKey(interaction.commandType, interaction.commandName));
        try {
          await target?.autocomplete?.(interaction);
        } catch (error) {
          console.error(`❌ /${interaction.commandName} 자동 완성 실패:`, error.message);
        }
        return;
      }

      let tool;
      let run;
      if (interaction.isChatInputCommand() || interaction.isMessageContextMenuCommand()) {
        tool = toolByKey.get(toolKey(interaction.commandType, interaction.commandName));
        run = () => tool.execute(interaction);
      } else if (interaction.isModalSubmit()) {
        // 도구가 띄운 입력 폼의 제출 — customId 앞부분(modalPrefix)으로 어느 도구의 폼인지 가린다
        tool = tools.find((candidate) => candidate.modalPrefix && interaction.customId.startsWith(candidate.modalPrefix));
        run = () => tool.submitModal(interaction);
      } else if (interaction.isButton()) {
        // 도구가 메시지에 단 버튼 — 폼과 같은 방식으로 buttonPrefix로 가린다
        tool = tools.find((candidate) => candidate.buttonPrefix && interaction.customId.startsWith(candidate.buttonPrefix));
        run = () => tool.pressButton(interaction);
      }
      if (!tool) return;

      try {
        await run();
      } catch (error) {
        console.error(`❌ ${describeTool(tool)} 실행 실패:`, error);
        await replyError(interaction, '명령을 처리하는 중 오류가 발생했습니다.');
      }
    });
  },
};
