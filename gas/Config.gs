/**
 * 家庭学習エージェント（土佐塾中受験）設定
 *
 * 構成：iPadの画面 = GitHub Pages（docs/）、GAS = API・データ・AI・自動処理
 * スクリプトプロパティ：
 *   ANTHROPIC_API_KEY … ClaudeのAPIキー（必須）
 *   APP_TOKEN         … 4桁の暗証番号（必須）。iPadなどで最初に1回だけ入れる
 */

const CONFIG = {
  // 仕事ごとにモデルを使い分ける（精度が大事なものは Sonnet、量が多く単純なものは安い Haiku）
  MODELS: {
    grade: 'claude-sonnet-5-5',     // 写真の採点（読み取りの正確さが大事）
    textbook: 'claude-opus-5-5',    // 教科書（分かりやすさが大事なので上位モデル。1単元に1回だけ）
    explain: 'claude-sonnet-5-5',   // 解説
    problems: 'claude-sonnet-5-5',  // 毎朝のノルマと先取りの問題
    extra: 'claude-haiku-5-5',      // もっと解く（何セットも作るので安いモデル）
    cards: 'claude-haiku-5-5',      // 一問一答カード
    chat: 'claude-sonnet-5-5',      // 教え返し・面接練習（会話）
    judge: 'claude-sonnet-5-5',     // 作問チャレンジの判定・つまずき分析・過去問・作文の添削
    light: 'claude-haiku-5-5',      // ほめポイント・作文の題
  },
  SHEET_PROBLEMS: '問題',
  SHEET_LOG: '解答ログ',
  SHEET_SUBMIT: '提出',
  FOLDER_NAME: '家庭学習_答案画像',
  LOW_CONFIDENCE: 0.7,       // これより低い読み取りは「要確認」
};

const S2 = {
  SHEET_UNITS: '単元一覧',
  SHEET_MASTERY: '理解度',
  SHEET_EXPLAIN: '解説の記録',

  // 期間
  PHASE1_END: '2027-06-30',  // ここまでに3〜5年の4教科の全単元を一通り教える（飛ばさない）
  PHASE2_END: '2027-10-31',  // 7月から、6年の単元を演習と並行して進め、ここまでに終える

  // 復習の間隔（日）。正解が続くごとに広げる
  INTERVALS: [1, 3, 7, 14, 30, 60],
  MASTER_STAGE: 4,           // 4回続けて正解で「完全理解」
  RELEARN_STAGE: 2,          // 完全理解の単元を間違えたら、ここから再開

  // 1日の量
  REVIEW_MAX_UNITS: 4,       // 復習：最大4単元
  REVIEW_PER_UNIT: 2,
  NEW_PER_UNIT: 3,           // 新しい単元：1単元3問
  NEW_MAX_PER_DAY: 3,        // 新しい単元は1日最大3つ
  MAX_LEARNING_UNITS: 4,     // 「学習中」がこれ以上あれば新しい単元を足さない
  DRILL_UNITS: 3,            // 7月からの演習：3単元 × 2問（入試レベル）
  DRILL_PER_UNIT: 2,
  MAX_EXPLAIN: 6,
  UNITS_PER_REQUEST: 6,      // AIへの問題作成は6単元ずつに分けて頼む

  RUN_HOUR: 4,                 // 毎朝のプリント作成の時刻
  DAILY_BUDGET_MS: 210000,     // 毎朝の処理で問題づくりに使える時間（3分半。GASは1回6分まで）
};

const S3 = {
  SHEET_TEXTBOOK: '教科書',
  FOLDER_NAME: '家庭学習_教科書',
};

const POINTS = {
  SHEET: 'ポイント',
  PER_CORRECT: 5,            // 正解1問で5ポイント
  REWARD_COST: 500,          // 500ポイントで交換
  REWARD_NAME: '500円のプリペイドカード',
  MASU_CLEAR: 5,             // 50マス計算をクリアしたら5ポイント（1回目・2回目それぞれ）
  MASU_PERFECT: 10,          // 全問正解なら10ポイント（5ポイントと合わせてではなく、10ポイント）
  MASU_CLEAR_MIN: 40,        // 「クリア」とみなす正解数（適当に埋めて終わらせるのを防ぐ。0にすれば最後まで埋めればクリア）
};

const ADVANCE = {
  SHEET: '先取り',
  MIN_RATE: 0.7,             // 今日のノルマの正答率がこれ以上なら「次の単元に進む」ボタンを出す
  MAX_PER_DAY: 2,            // 先取りは1日2単元まで
};

const EXTRA = {
  MAX_SETS_PER_DAY: 10,      // 「もっと解く」は1日10セットまで（APIの使いすぎ防止）
  UNITS: 3,                  // 1セット＝3単元×2問
  PER_UNIT: 2,
};

const S4 = {
  SHEET_CARDS: 'カード',
  CARDS_PER_UNIT: 10,
  CARD_NEW_PER_DAY: 10,      // 一問一答の新しいカードは1日10枚まで
  CARD_REVIEW_MAX: 30,       // 復習カードは1日30枚まで
  BACKFILL_PER_DAY: 3,       // すでに定着した単元のカードを1日3単元ずつ作る
  TIME_BUDGET_MS: 4.5 * 60 * 1000, // GASの6分制限の手前で止める
};

/** エージェント機能の設定 */
const AGENT = {
  // 手抜き見抜き
  FAST_SEC: 3,               // 選択問題をこれより速く答えたら「はやすぎ」
  SAME_POS: 4,               // 同じ位置の選択肢がこれだけ続いたら「同じ位置ばかり」
  CHEAT_POINTS: 2,           // 手抜きのときの正解ポイント（ふつうは5）
  CHEAT_DAYS: 7,             // 手抜きがあった単元は、この日数は選択問題を出さない
  // 教え返し・作問
  TEACH_BONUS: 20,
  MAKER_BONUS: 10,
  CHAT_TURNS: 3,             // 子どもの返事が何回までで判定するか
  // 疲れの見張り
  REST_MINUTES: 15,
  // 模試・分析
  MOCK_DAY: 1,               // 毎月この日に模試を作る
  MOCK_PER_SUBJECT: 6,
  MOCK_MINUTES: 60,
  ROOT_WEEKDAY: 0,           // 日曜につまずき分析（0=日）
  FOCUS_DAYS: 14,            // 模試・過去問で落とした単元を重点にする日数
  // 合格予測（土佐塾中の合格点が分かったら直す）
  TARGET_RATE: 0.7,
  // ライバル
  RIVAL_NAME: 'カイト',
  RIVAL_EDGE: 1.08,          // ライバルの伸びは、この子の最近のペースより少しだけ上
  RIVAL_WIN_BONUS: 20,
  // 作文
  WRITING_BONUS: 10,
};

const ERROR_TYPES = ['計算ミス', '知識不足', '考え方の問題', '問題文の読み違い', '未回答', '読み取り不可'];

const MASTERY_HEADERS = ['単元ID', '教科', '学年', '単元名', '状態', '段階', '次の復習日', '最後に解いた日',
  '正解回数', '不正解回数', '連続不正解', '教え返し'];

/* 「まだわからない」のときの3段階 */
const STUCK = {
  SHEET: 'わからない記録',
  MAX_REPHRASE: 2,       // 言い方を変えた説明は1問につき2回まで
  ROOT_DAYS: 3,          // 2回でもわからなかったら、根っこの単元を3日間特訓
  REASONS: ['問題文の意味', '式の立て方', '計算', '言葉・用語', 'ぜんぶ'],
  STYLES: ['図をイメージして', '身近な例で', '順番に分けて', '言葉の意味から'],
};

/* 週1回の振り返り（教え方メモ） */
const REFLECT = {
  SHEET_MEMO: '教え方メモ',
  SHEET_REPORT: '振り返り',
  WEEKDAY: 6,            // 土曜日（0=日曜）。日曜はつまずき分析なので分ける
  DAYS: 28,              // 直近4週間の記録を見る
  MIN_LOGS: 15,          // これより答えが少ない週はメモを変えない
  MIN_N: 5,              // 5回未満の数字は「効いた・効かない」の根拠にしない
};

/*
 * 子どもごとの設定（1人目がこのスプレッドシート。2人目からはメニュー「子どもを追加・番号を設定」で専用のスプレッドシートを作る）
 *  id        ：英字（変えない）
 *  name      ：画面に出る名前
 *  entryYear ：小学校に入学した年（4月）。学年は毎年4月1日に自動で上がる（AIの言葉・漢字もそれに合わせる）
 *  phases    ：どの学年の単元を、いつまでに一通り始めるか（上から順に進む。最大2つ）
 *              'auto' なら「1年〜今の学年の単元を、今の学年度の3月末までに」。学年が上がると新しい学年の単元も自動で入る
 */
const CHILDREN = [
  { id: 'sakuto', name: 'さくと', entryYear: 2022,   // 2026年度に5年生。土佐塾の受験に合わせて期間は固定
    phases: [{ label: '3〜5年', grades: [3, 4, 5], end: '2027-06-30' }, { label: '6年', grades: [6], end: '2027-10-31' }] },
  { id: 'yuuhi', name: 'ゆうひ', entryYear: 2025,    // 2026年度に2年生
    phases: 'auto' },
];
