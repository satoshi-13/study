/**
 * 家庭学習エージェント（土佐塾中受験）設定
 *
 * 構成：iPadの画面 = GitHub Pages（docs/）、GAS = API・データ・AI・自動処理
 * スクリプトプロパティ：
 *   ANTHROPIC_API_KEY … ClaudeのAPIキー（必須）
 *   APP_TOKEN         … 4桁の暗証番号（必須）。iPadなどで最初に1回だけ入れる
 */

const CONFIG = {
  MODEL: 'claude-sonnet-5-5',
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

  RUN_HOUR: 4,               // 毎朝のプリント作成の時刻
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

const ERROR_TYPES = ['計算ミス', '知識不足', '考え方の問題', '問題文の読み違い', '未回答', '読み取り不可'];

const MASTERY_HEADERS = ['単元ID', '教科', '学年', '単元名', '状態', '段階', '次の復習日', '最後に解いた日',
  '正解回数', '不正解回数', '連続不正解'];
