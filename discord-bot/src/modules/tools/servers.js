import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags,
  SlashCommandBuilder, escapeMarkdown,
} from 'discord.js';
import { publicApi } from '../../api.js';

// 디스코드는 메시지 하나에 embed와 첨부 파일을 10개씩까지만 허용한다 — 로고 9개 + 너비 맞춤용 이미지 1개
const PAGE_SIZE = 9;
const PAGE_BUTTON_PREFIX = 'tools:servers:page:';

// embed 글자 수 제한(메시지당 모두 합쳐 6000자)에 맞춰 카드 하나가 600자를 넘지 않게 한다
const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 130;
const MAX_PLAYERS_LENGTH = 130;
const MAX_ADDRESS_LENGTH = 100;
const MAX_VERSION_LENGTH = 30;

const DEFAULT_COLOR = '#7289DA'; // MRDash에서 서버 색상을 정하지 않았을 때의 기본색
const OFFLINE_COLOR = '#4E5058';

// embed 너비는 내용 길이에 따라 달라지는데, 이미지가 있으면 이미지 너비에 맞춰 정해진다.
// 모든 카드에 투명한 400×1 PNG를 넣어 너비를 똑같이 맞춘다 (첨부 하나를 모든 카드가 같이 쓴다).
const SPACER_NAME = 'spacer.png';
const SPACER_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAZAAAAABCAYAAADw8vieAAAAFUlEQVR4nGNkGAWjYBSMglEwCsgAAAyCAAL6Ju7cAAAAAElFTkSuQmCC', 'base64');

const MAX_CHOICES = 25; // 디스코드 자동 완성 후보 개수 제한
const CHOICE_PREFIX = 'id:'; // 자동 완성에서 고른 값 — 직접 입력한 이름과 구분한다

const PLATFORM_LABELS = {
  VANILLA: '바닐라',
  FORGE: 'Forge',
  NEOFORGE: 'NeoForge',
  FABRIC: 'Fabric',
  QUILT: 'Quilt',
};

const truncate = (text, length) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

// 마크다운 기호를 글자 그대로 보이게 하되, 이스케이프까지 합쳐 length자를 넘지 않게 자른다
const escapeWithin = (text, length) => {
  let limit = length;
  while (escapeMarkdown(truncate(text, limit)).length > length) limit -= 1;
  return escapeMarkdown(truncate(text, limit));
};

// 접속자 닉네임 한 줄. 서버는 접속자 일부만 알려주거나 아예 안 알려줄 수 있다 — 빠진 사람은 "외 N명"으로.
const formatPlayers = ({ online, sample }) => {
  const names = (sample ?? [])
    .map(({ name }) => escapeMarkdown(name.replace(/§./g, '').replace(/\s+/g, ' ').trim())) // §는 마인크래프트 색 코드
    .filter(Boolean);
  const shown = [];
  let length = 0;
  for (const name of names) {
    length += name.length + 2; // ", "
    if (length > MAX_PLAYERS_LENGTH) break;
    shown.push(name);
  }
  if (shown.length === 0) return null;
  const hiddenCount = Math.max(online, names.length) - shown.length;
  return shown.join(', ') + (hiddenCount > 0 ? ` 외 ${hiddenCount}명` : '');
};

// 온라인인 서버를 위로, 같은 그룹 안에서는 등록 순서대로 (MRDash 서버 목록과 같다)
const compareServers = (a, b) => Number(b.status.online) - Number(a.status.online) || a.server.id - b.server.id;

// 로고를 첨부 파일로 넣는다 — URL로 넣으면 디스코드가 캐시해 로고를 바꿔도 예전 그림이 보인다.
// 로고가 없으면 MRDash와 같은 자동 생성 그림을 쓴다 (디스코드는 SVG를 보여주지 못해 PNG로).
const loadThumbnail = async (server) => {
  if (!server.hasImage) {
    return { url: `https://api.dicebear.com/7.x/identicon/png?seed=minecraft${server.id}`, files: [] };
  }
  try {
    const name = `server-${server.id}.png`;
    const image = await publicApi.getServerImage(server.id);
    return { url: `attachment://${name}`, files: [new AttachmentBuilder(image, { name })] };
  } catch (error) {
    console.error(`❌ 서버 ${server.id} 로고 조회 실패:`, error.message);
    return { url: null, files: [] };
  }
};

const buildEmbed = ({ server, status }, thumbnailUrl) => {
  const lines = [];
  if (server.description) lines.push(escapeWithin(server.description, MAX_DESCRIPTION_LENGTH), '');
  if (status.online) {
    lines.push(`🟢 **${status.players.online}/${status.players.max}**명 접속 중`);
    const players = formatPlayers(status.players);
    if (players) lines.push(`-# ${players}`); // "-# "는 디스코드의 작은 글씨
  } else {
    lines.push('⚫ 오프라인');
  }
  lines.push(`\`${truncate(server.address.replaceAll('`', ''), MAX_ADDRESS_LENGTH)}\``);
  return new EmbedBuilder()
    .setColor(status.online ? server.color || DEFAULT_COLOR : OFFLINE_COLOR)
    .setTitle(escapeWithin(server.name, MAX_NAME_LENGTH))
    .setDescription(lines.join('\n'))
    .setThumbnail(thumbnailUrl)
    .setImage(`attachment://${SPACER_NAME}`)
    .setFooter({ text: `${PLATFORM_LABELS[server.mcPlatform] || server.mcPlatform} ${truncate(server.mcVersion, MAX_VERSION_LENGTH)}` });
};

const buildPageButtons = (page, pageCount) => {
  if (pageCount <= 1) return [];
  const pageButton = (label, target) => new ButtonBuilder()
    .setCustomId(`${PAGE_BUTTON_PREFIX}${target}`)
    .setLabel(label)
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(target < 0 || target >= pageCount);
  return [new ActionRowBuilder().addComponents(
    pageButton('◀ 이전', page - 1),
    new ButtonBuilder() // 누를 수 없는 쪽 번호 표시
      .setCustomId(`${PAGE_BUTTON_PREFIX}current`)
      .setLabel(`${page + 1} / ${pageCount}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    pageButton('다음 ▶', page + 1),
  )];
};

const loadEntry = async (server) => ({
  server,
  // 상태를 확인하지 못한 서버는 MRDash처럼 오프라인으로 본다
  status: await publicApi.getServerStatus(server.id).catch(() => ({ online: false })),
});

// 카드로 보여줄 서버들 → interaction.editReply 형식
const buildCards = async (entries) => {
  const thumbnails = await Promise.all(entries.map(({ server }) => loadThumbnail(server)));
  return {
    content: '',
    embeds: entries.map((entry, index) => buildEmbed(entry, thumbnails[index].url)),
    attachments: [], // 이전 쪽의 로고 첨부를 지운다
    files: [
      ...thumbnails.flatMap(({ files }) => files),
      new AttachmentBuilder(SPACER_PNG, { name: SPACER_NAME }),
    ],
  };
};

// 서버 목록의 한 쪽. 쪽을 넘길 때도 접속자 수를 새로 확인한다.
const buildPage = async (requestedPage) => {
  const servers = await publicApi.getServers();
  if (servers.length === 0) {
    return { content: '등록된 서버가 없어요.', embeds: [], components: [], attachments: [] };
  }

  const entries = (await Promise.all(servers.map(loadEntry))).sort(compareServers);

  const pageCount = Math.ceil(entries.length / PAGE_SIZE);
  // 메시지를 올린 뒤 서버가 줄어 없어진 쪽이면 마지막 쪽을 보여준다
  const page = Math.min(requestedPage, pageCount - 1);
  const shown = entries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  return { ...await buildCards(shown), components: buildPageButtons(page, pageCount) };
};

const normalizeName = (name) => name.trim().toLowerCase();

const searchServers = (servers, query) => servers.filter(({ name }) => normalizeName(name).includes(normalizeName(query)));

// "이름" 옵션 값 → 서버. 후보를 고르지 않고 직접 입력했으면 이름이 같거나, 그 글자가 든 서버가 하나뿐일 때만 찾는다.
const findServer = (servers, value) => {
  if (value.startsWith(CHOICE_PREFIX)) {
    return servers.find(({ id }) => `${CHOICE_PREFIX}${id}` === value);
  }
  const exact = servers.filter(({ name }) => normalizeName(name) === normalizeName(value));
  const matches = exact.length > 0 ? exact : searchServers(servers, value);
  return matches.length === 1 ? matches[0] : undefined;
};

const LOAD_ERROR = '서버 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';

// name이 있으면 그 서버 카드만, 없으면 전체 목록의 첫 쪽으로 답한다
const replyServers = async (interaction, name, notFoundMessage) => {
  // 꺼진 서버는 응답 확인에만 3초가 걸려 디스코드 응답 제한(3초)을 넘으므로 먼저 응답을 미뤄 둔다
  await interaction.deferReply();
  let message;
  try {
    if (name) {
      const server = findServer(await publicApi.getServers(), name);
      if (!server) {
        // 미뤄 둔 공개 응답을 지우고 입력한 사람에게만 알린다
        await interaction.deleteReply();
        await interaction.followUp({ content: notFoundMessage, flags: MessageFlags.Ephemeral });
        return;
      }
      message = await buildCards([await loadEntry(server)]);
    } else {
      message = await buildPage(0);
    }
  } catch (error) {
    console.error('❌ 서버 목록 조회 실패:', error);
    message = { content: LOAD_ERROR };
  }
  await interaction.editReply(message);
};

/** "/서버 [serverName]"의 단축 명령을 만든다. serverName은 MRDash에 등록된 서버 이름 */
export const createServerShortcut = (commandName, serverName) => ({
  data: new SlashCommandBuilder()
    .setName(commandName)
    .setDescription(`${serverName} 서버가 열려 있는지와 접속자 수를 보여줍니다.`),
  execute: (interaction) => replyServers(
    interaction,
    serverName,
    `MRDash에서 "${serverName}" 서버를 찾지 못했어요. 서버 이름이 바뀌었을 수 있어요.`,
  ),
});

// /서버 [이름] — MRDash에 등록된 서버와 지금 접속자 수를 서버마다 카드(embed) 하나로 보여준다.
// 이름을 고르면 그 서버만 보여준다.
export default {
  data: new SlashCommandBuilder()
    .setName('서버')
    .setDescription('MRDash에 등록된 마인크래프트 서버와 접속자 수를 보여줍니다.')
    .addStringOption((option) => option
      .setName('이름')
      .setDescription('이 서버만 보기 (비워 두면 전체 서버)')
      .setAutocomplete(true)),

  async execute(interaction) {
    await replyServers(
      interaction,
      interaction.options.getString('이름'),
      '그 이름의 서버를 하나로 찾지 못했어요. 이름을 입력할 때 나오는 목록에서 골라 주세요.',
    );
  },

  // "이름" 옵션을 입력하는 동안 보여줄 서버 후보
  async autocomplete(interaction) {
    const servers = searchServers(await publicApi.getServers(), interaction.options.getFocused());
    await interaction.respond(servers
      .sort((a, b) => a.id - b.id)
      .slice(0, MAX_CHOICES)
      .map(({ id, name }) => ({ name: truncate(name, 100), value: `${CHOICE_PREFIX}${id}` })));
  },

  buttonPrefix: PAGE_BUTTON_PREFIX,

  // 쪽 넘기기 버튼 — 보고 있던 쪽이 다른 사람 때문에 바뀌지 않도록 명령을 입력한 사람만 쓸 수 있다
  async pressButton(interaction) {
    if (interaction.message.interactionMetadata?.user.id !== interaction.user.id) {
      await interaction.reply({
        content: '명령을 입력한 사람만 페이지를 넘길 수 있어요. `/서버`를 직접 입력해 주세요.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferUpdate();
    let message;
    try {
      message = await buildPage(Number(interaction.customId.slice(PAGE_BUTTON_PREFIX.length)));
    } catch (error) {
      // 보고 있던 쪽은 그대로 두고 누른 사람에게만 알린다
      console.error('❌ 서버 목록 조회 실패:', error);
      await interaction.followUp({ content: LOAD_ERROR, flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.editReply(message);
  },
};
