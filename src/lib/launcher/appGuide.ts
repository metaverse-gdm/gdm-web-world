// Copied from tik-choco/tc-home src/utils/appGuide.ts @ aae306f (12/11 Discover guides).
// Keep in sync with tc-home until the guides move into tc-registry.
import { normalizeUrlKey } from './homeUrl';

// Goals a visitor can pick from in Discover, in display order.
export const PURPOSES = ['research', 'learning', 'life', 'creative', 'connect', 'play', 'build'] as const;
export type Purpose = (typeof PURPOSES)[number];

// How much an app depends on an AI connection (MISTL, AI Network or an
// OpenAI-compatible endpoint) before it is useful.
export const AI_NEEDS = ['none', 'optional', 'required'] as const;
export type AiNeed = (typeof AI_NEEDS)[number];

type Localized = { en: string; ja: string; zh: string };

export type AppGuide = {
  // Omitted when the app already carries its own built-in description.
  description?: Localized;
  firstRun: Localized;
  purposes: Purpose[];
  ai: AiNeed;
};

// Short guides for apps the registry lists without metadata. Each text says
// what the app is for and what a first visit can try, taken from the app's
// own README. A registry entry that describes itself takes precedence.
const GUIDES: Record<string, AppGuide> = {
  'https://tik-choco.github.io/tc-papers/': {
    purposes: ['research', 'learning'],
    ai: 'optional',
    description: {
      en: 'Read research papers: map a PDF as a story, ask questions, and get an AI reviewer-style score.',
      ja: '論文を読み解くアプリ。PDF の流れを図にし、質問しながら理解を深め、AI で査読風の採点もできます。',
      zh: '阅读论文：把 PDF 梳理成故事图，边提问边理解，还能让 AI 进行审稿式评分。',
    },
    firstRun: {
      en: 'Try the sample paper — no upload or setup needed.',
      ja: 'サンプル論文を開くだけで試せます（アップロードや設定は不要）。',
      zh: '直接打开示例论文即可体验，无需上传或设置。',
    },
  },
  'https://tik-choco.github.io/tc-pdf-viewer/': {
    purposes: ['research', 'learning'],
    ai: 'optional',
    description: {
      en: 'Read PDFs in the browser. With AI, explain or translate passages and chat about the document.',
      ja: 'ブラウザで PDF を読むアプリ。AI を設定すると、文章の解説・翻訳や PDF についてのチャットができます。',
      zh: '在浏览器中阅读 PDF。设置 AI 后可解释、翻译文本，并就文档内容聊天。',
    },
    firstRun: {
      en: 'Open a sample PDF from the sidebar.',
      ja: 'サイドバーの「サンプルPDFを試す」から始められます。',
      zh: '在侧边栏选择“试用示例 PDF”即可开始。',
    },
  },
  'https://tik-choco.github.io/tc-presenter/': {
    purposes: ['creative', 'research'],
    ai: 'required',
    description: {
      en: 'Turn your notes or articles into a slide deck, then play it with automatic narration.',
      ja: '手元の資料や記事からスライドを生成し、読み上げ付きで自動プレゼンするアプリ。',
      zh: '把你的资料或文章生成幻灯片，并配上自动朗读进行演示。',
    },
    firstRun: {
      en: 'Generating slides needs AI; you can start a blank deck without it.',
      ja: 'スライド生成には AI 設定が必要。空のスライドから手で作ることもできます。',
      zh: '生成幻灯片需要设置 AI；也可以从空白幻灯片开始手动制作。',
    },
  },
  'https://tik-choco.github.io/tc-books/': {
    purposes: ['life'],
    ai: 'none',
    description: {
      en: 'Household bookkeeping: record income and expenses and review monthly cash flow.',
      ja: '家計簿アプリ（複式簿記）。日々の収支を記録し、月ごとのお金の流れを確認できます。',
      zh: '家庭记账（复式记账）：记录日常收支，查看每月现金流。',
    },
    firstRun: {
      en: 'Record your first expense with quick entry.',
      ja: 'クイック入力で最初の支出を記録してみましょう。',
      zh: '用快速录入记下第一笔支出。',
    },
  },
  'https://tik-choco.github.io/tc-lingo/': {
    purposes: ['learning'],
    ai: 'required',
    description: {
      en: 'Language practice: write in your own words, get AI corrections, and try the same prompt again.',
      ja: '語学学習アプリ。自分の言葉で書き、AI に添削してもらい、同じ問いに再挑戦します。',
      zh: '语言练习：用自己的话写作，由 AI 批改，再次挑战同一题目。',
    },
    firstRun: {
      en: 'See a sample correction first — no setup needed.',
      ja: '設定なしで添削例を先に見られます。',
      zh: '无需设置即可先查看批改示例。',
    },
  },
  'https://tik-choco.github.io/tc-translate/': {
    purposes: ['learning', 'life'],
    ai: 'required',
    description: {
      en: 'Translate text or images in several tones, check by back-translation, and transcribe speech.',
      ja: '文章や画像を複数の言い回しで翻訳し、逆翻訳で確認できます。音声の文字起こしも。',
      zh: '以多种语气翻译文本或图片，并用回译核对含义，也能转写语音。',
    },
    firstRun: {
      en: 'Open the offline sample translation before setting up AI.',
      ja: 'AI 設定の前に、オフラインのサンプル翻訳を見られます。',
      zh: '设置 AI 之前，可以先查看离线示例翻译。',
    },
  },
  'https://tik-choco.github.io/tc-news/': {
    purposes: ['learning', 'life'],
    ai: 'optional',
    description: {
      en: 'Read news from RSS feeds and stories shared by others; AI can write articles from your feeds.',
      ja: 'RSS や他の人が共有した記事を読むニュースアプリ。AI で記事を生成することもできます。',
      zh: '阅读 RSS 和他人分享的新闻；也可以让 AI 根据订阅内容生成文章。',
    },
    firstRun: {
      en: 'Read the bundled sample article offline.',
      ja: '同梱のサンプル記事をオフラインで読めます。',
      zh: '可离线阅读内置的示例文章。',
    },
  },
  'https://tik-choco.github.io/tc-meeting/': {
    purposes: ['life', 'research'],
    ai: 'required',
    description: {
      en: 'Record meetings, transcribe them in segments, and create minutes.',
      ja: '会議を録音し、区切りごとに文字起こしして議事録を作るアプリ。',
      zh: '录制会议，分段转写并生成会议纪要。',
    },
    firstRun: {
      en: 'Recording works right away; transcription and minutes need AI.',
      ja: '録音はすぐ使えます。文字起こしと議事録には AI 設定が必要です。',
      zh: '录音可直接使用；转写和纪要需要设置 AI。',
    },
  },
  'https://tik-choco.github.io/tc-note/': {
    purposes: ['creative', 'life'],
    ai: 'optional',
    description: {
      en: 'Block-based Markdown notes with collaboration and PDF import.',
      ja: 'ブロック形式の Markdown ノート。共同編集や PDF の取り込みにも対応。',
      zh: '块式 Markdown 笔记，支持协作编辑和导入 PDF。',
    },
    firstRun: {
      en: 'Create a note and start writing.',
      ja: 'ノートを作って書き始めるだけです。',
      zh: '新建一篇笔记即可开始写作。',
    },
  },
  'https://tik-choco.github.io/tc-storage/': {
    purposes: ['life'],
    ai: 'none',
    description: {
      en: 'A drive in your browser: keep files in folders, share them by link, and sync with peers.',
      ja: 'ブラウザで使うドライブ。ファイルをフォルダで整理し、リンクで共有、相手と同期できます。',
      zh: '浏览器里的网盘：用文件夹整理文件，通过链接分享并与他人同步。',
    },
    firstRun: {
      en: 'Upload a few files into a folder.',
      ja: 'まずはファイルをフォルダにアップロードしてみましょう。',
      zh: '先把几个文件上传到文件夹里。',
    },
  },
  'https://tik-choco.github.io/tc-chat/': {
    purposes: ['connect'],
    ai: 'optional',
    description: {
      en: 'Peer-to-peer chat with boards, voice calls and screen sharing.',
      ja: 'P2P のチャット。掲示板、音声通話、画面共有も使えます。',
      zh: 'P2P 聊天，还支持留言板、语音通话和屏幕共享。',
    },
    firstRun: {
      en: 'Join a room together with someone to start talking.',
      ja: '相手と同じルームに入って話し始めます。',
      zh: '和对方加入同一个房间即可开始交流。',
    },
  },
  'https://tik-choco.github.io/tc-travel/': {
    purposes: ['life', 'connect'],
    ai: 'none',
    description: {
      en: 'Record trips and meetups: a shared photo album, travel journal and a world map you uncover.',
      ja: '旅や集まりを記録するアプリ。写真アルバムを仲間と共有し、旅日記や世界地図を埋めていけます。',
      zh: '记录旅行与聚会：与同伴共享相册，写旅行日记，逐步点亮世界地图。',
    },
    firstRun: {
      en: 'Write your first journal entry.',
      ja: '最初の旅日記を書いてみましょう。',
      zh: '写下第一篇旅行日记。',
    },
  },
  'https://tik-choco.github.io/tc-town/': {
    purposes: ['creative', 'play'],
    ai: 'optional',
    description: {
      en: 'Create your own characters (with VRM avatars), then chat or talk with them by voice.',
      ja: '自分だけのキャラクターを作って育て、会話や音声通話を楽しむアプリ（VRM 対応）。',
      zh: '创建并培养专属角色（支持 VRM），与其聊天或语音通话。',
    },
    firstRun: {
      en: 'Creating a character needs no AI; talking with it does.',
      ja: 'キャラクター作成は AI なしで可能。会話には AI 設定が必要です。',
      zh: '创建角色无需 AI；与角色对话需要设置 AI。',
    },
  },
  'https://tik-choco.github.io/tc-vrm-viewer/': {
    purposes: ['creative'],
    ai: 'none',
    description: {
      en: 'View VRM avatars, check their license details, and play motions on them.',
      ja: 'VRM アバターを表示し、ライセンス情報の確認やモーション再生ができるビューア。',
      zh: '查看 VRM 头像，确认许可信息并播放动作。',
    },
    firstRun: {
      en: 'Open a .vrm file and play the built-in sample motion.',
      ja: '.vrm ファイルを開き、内蔵のサンプルモーションを再生できます。',
      zh: '打开 .vrm 文件并播放内置示例动作。',
    },
  },
  'https://tik-choco.github.io/tc-space/': {
    purposes: ['connect', 'play'],
    ai: 'none',
    description: {
      en: 'A peer-to-peer 3D space to walk around with avatars and talk by text or voice.',
      ja: 'アバターで歩き回り、文字や音声で話せる P2P の 3D 空間。',
      zh: '用头像四处走动、通过文字或语音交流的 P2P 3D 空间。',
    },
    firstRun: {
      en: 'Open it and walk around with the default avatar.',
      ja: '開いてすぐ、標準のアバターで歩き回れます。',
      zh: '打开后即可用默认头像四处走动。',
    },
  },
  'https://tik-choco.github.io/tc-website/': {
    purposes: ['play'],
    ai: 'none',
    description: {
      en: 'Website for the online game Linkai Online (in Japanese): build a home and adventure with friends.',
      ja: 'オンラインゲーム「零界オンライン」の紹介サイト。家を建て、仲間と暮らし、冒険できます。',
      zh: '网络游戏《零界Online》的介绍网站（日语）：建造家园，与伙伴一起冒险。',
    },
    firstRun: {
      en: 'Read about the game, then join from its Discord.',
      ja: 'ゲームの紹介を読み、Discord から参加できます。',
      zh: '阅读游戏介绍后，可通过 Discord 加入。',
    },
  },
  'https://booth.pm/ja/items/1764954': {
    purposes: ['play'],
    ai: 'none',
    description: {
      en: 'A free role-playing game for PC (Japanese), distributed on BOOTH.',
      ja: 'BOOTH で配布している無料の PC 向け RPG。',
      zh: '在 BOOTH 发布的免费 PC 角色扮演游戏（日语）。',
    },
    firstRun: {
      en: 'Download it for free from the store page.',
      ja: '販売ページから無料でダウンロードできます。',
      zh: '可在商品页面免费下载。',
    },
  },
  'https://github.com/tik-choco-lab/mistlib': {
    purposes: ['build'],
    ai: 'none',
    description: {
      en: 'For developers: the peer-to-peer communication library behind TC apps, for browsers and native apps.',
      ja: '開発者向け。TC アプリを支える P2P 通信ライブラリ（ブラウザ・ネイティブ対応）。',
      zh: '面向开发者：支撑 TC 应用的 P2P 通信库，支持浏览器和原生应用。',
    },
    firstRun: {
      en: 'Read the README to add it to your own app.',
      ja: 'README を読んで自分のアプリに組み込めます。',
      zh: '阅读 README，将其集成到自己的应用中。',
    },
  },
  'https://app.tik-choco.com/guild/': {
    purposes: ['connect', 'build'],
    ai: 'none',
    firstRun: {
      en: 'Browse the listings to see which models are offered.',
      ja: '出品一覧から、提供されているモデルを見てみましょう。',
      zh: '浏览上架列表，看看有哪些模型。',
    },
  },
};

const byKey = new Map(Object.entries(GUIDES).map(([url, guide]) => [normalizeUrlKey(url), guide]));
byKey.set(normalizeUrlKey('https://www.tik-choco.com/linkai/'), GUIDES['https://tik-choco.github.io/tc-website/']);

export function findAppGuide(url: string): AppGuide | undefined {
  return byKey.get(normalizeUrlKey(url));
}
