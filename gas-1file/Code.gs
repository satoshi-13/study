/**
 * 家庭学習エージェント：GASのコードを1つにまとめたファイル
 * Apps Script の「コード.gs」にこれを丸ごと貼り付けるだけで動きます（gas/ の15ファイルと同じ中身）
 * gas/ のファイルを直したら、tools/make-1file.sh で作り直してください
 */

// ====================================================================
// Config.gs
// ====================================================================
/**
 * 家庭学習エージェント（土佐塾中受験）設定
 *
 * 構成：iPadの画面 = GitHub Pages（docs/）、GAS = API・データ・AI・自動処理
 * スクリプトプロパティ：
 *   ANTHROPIC_API_KEY … ClaudeのAPIキー（必須）
 *   APP_TOKEN         … iPadの画面と共有する合言葉（必須・長めの文字列）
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

// ====================================================================
// Sheets.gs
// ====================================================================
/** シート・日付・理解度の共通処理 */

function ss_() { return SpreadsheetApp.getActive(); }
function sheet_(name) { return ss_().getSheetByName(name); }

function ensureSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e8f0fe');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** 見出しに列がなければ右端に足す。列番号（1始まり）を返す */
function ensureCol_(sh, name) {
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const h = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  const i = h.indexOf(name);
  if (i >= 0) return i + 1;
  sh.getRange(1, lastCol + 1).setValue(name).setFontWeight('bold').setBackground('#e8f0fe');
  return lastCol + 1;
}

function readRows_(sh) {
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getDataRange().getValues();
  const h = v.shift();
  return v.map(row => {
    const o = {};
    h.forEach((k, i) => { o[k] = row[i]; });
    return o;
  });
}

function ensureAllSheets_() {
  const ss = ss_();
  ensureSheet_(ss, CONFIG.SHEET_PROBLEMS, ['問題ID', 'プリントID', '番号', '教科', '単元ID', '単元名', '問題文', '正答', '答えの形式', '種類', '選択肢', '解説']);
  ensureSheet_(ss, CONFIG.SHEET_LOG, ['日時', 'プリントID', '問題ID', '番号', '単元ID', '単元名', '読み取った答え', '正答',
    '判定', '間違いの種類', '確信度', 'AIコメント', '画像', '反映済み', 'ポイント']);
  ensureSheet_(ss, CONFIG.SHEET_SUBMIT, ['日時', 'プリントID', '画像', '正解数', '問題数', '要確認', '状態']);
  ensureSheet_(ss, S2.SHEET_UNITS, ['単元ID', '教科', '学年', '単元名', '前に必要な単元', '出やすさ', '順番', 'メモ']);
  ensureSheet_(ss, S2.SHEET_MASTERY, MASTERY_HEADERS);
  ensureSheet_(ss, S2.SHEET_EXPLAIN, ['日付', '単元ID', '単元名', '問題文', '説明の仕方', '解説', '問題ID']);
  ensureSheet_(ss, S3.SHEET_TEXTBOOK, ['単元ID', '単元名', '作成日', 'ファイルID', '親の確認', '備考']);
  ensureSheet_(ss, S4.SHEET_CARDS, ['カードID', '教科', '単元ID', '単元名', '問い', '答え', '段階', '次の復習日', '正解回数', '不正解回数', '作成日']);
  ensureSheet_(ss, POINTS.SHEET, ['日時', '種類', 'ポイント', '内容', '状態']);
  ensureSheet_(ss, MASU.SHEET, ['日付', '回', '種類', 'タイム（秒）', '正解数', 'ミス', '記録日時']);
  // 以前の版から使っている場合に足りない列を足す
  ['種類', '選択肢', '解説'].forEach(n => ensureCol_(sheet_(CONFIG.SHEET_PROBLEMS), n));
  const log = sheet_(CONFIG.SHEET_LOG);
  ensureCol_(log, '反映済み');
  const hadPoints = log.getRange(1, 1, 1, log.getLastColumn()).getValues()[0].indexOf('ポイント') >= 0;
  const pc = ensureCol_(log, 'ポイント');
  // ポイントの仕組みより前の答えには、あとからポイントを付けない
  if (!hadPoints && log.getLastRow() > 1) log.getRange(2, pc, log.getLastRow() - 1, 1).setValue('-');
  ensureCol_(sheet_(S2.SHEET_EXPLAIN), '問題ID');
  ensureCol_(sheet_(S2.SHEET_UNITS), '学年');
}

function getFolder_() {
  const it = DriveApp.getFoldersByName(CONFIG.FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(CONFIG.FOLDER_NAME);
}

/* ===== 単元・理解度 ===== */

function loadUnits_() {
  return readRows_(sheet_(S2.SHEET_UNITS)).filter(u => u['単元ID']);
}

/** 理解度を読む。単元一覧にあって理解度にない単元は「未習」で足す */
function loadMastery_() {
  const list = readRows_(sheet_(S2.SHEET_MASTERY));
  const map = {};
  list.forEach(u => { map[String(u['単元ID'])] = u; });
  loadUnits_().forEach(u => {
    const id = String(u['単元ID']);
    if (map[id]) {
      map[id]['学年'] = u['学年'];
      map[id]['教科'] = u['教科'];
      map[id]['単元名'] = u['単元名'];
      return;
    }
    const row = {
      単元ID: id, 教科: u['教科'], 学年: u['学年'], 単元名: u['単元名'], 状態: '未習', 段階: 0,
      次の復習日: '', 最後に解いた日: '', 正解回数: 0, 不正解回数: 0, 連続不正解: 0,
    };
    list.push(row);
    map[id] = row;
  });
  return { list: list, map: map };
}

function saveMastery_(m) {
  const sh = sheet_(S2.SHEET_MASTERY);
  sh.clearContents();
  sh.getRange(1, 1, 1, MASTERY_HEADERS.length).setValues([MASTERY_HEADERS]).setFontWeight('bold').setBackground('#e8f0fe');
  if (!m.list.length) return;
  const rows = m.list.map(u => MASTERY_HEADERS.map(k => (u[k] === undefined || u[k] === null ? '' : u[k])));
  sh.getRange(2, 1, rows.length, MASTERY_HEADERS.length).setValues(rows);
}

function printExists_(printId) {
  return readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).some(r => String(r['プリントID']) === printId);
}

/* ===== 日付（すべて 'yyyy-MM-dd' の文字列で扱う） ===== */

function dstr_(d) {
  if (!d) return '';
  if (d instanceof Date) return Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM-dd');
  return String(d).slice(0, 10);
}

function today_() { return dstr_(new Date()); }

function addDays_(s, n) {
  const p = s.split('-').map(Number);
  return dstr_(new Date(p[0], p[1] - 1, p[2] + n, 12));
}

function daysBetween_(a, b) {
  const t = s => { const p = s.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); };
  return Math.round((t(b) - t(a)) / 864e5);
}

/** 見出し名で列を指定して1行追加する（列の並びが版によって違っても大丈夫なように） */
function appendByHeader_(sh, obj) {
  const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  sh.appendRow(h.map(k => (k in obj ? obj[k] : '')));
}

/** 見出し名で列を指定して複数行追加する */
function appendRowsByHeader_(sh, objs) {
  if (!objs.length) return;
  const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const rows = objs.map(o => h.map(k => (k in o ? o[k] : '')));
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, h.length).setValues(rows);
}

// ====================================================================
// Claude.gs
// ====================================================================
/** Claude API の呼び出し */

function callClaude_(content, maxTokens) {
  const key = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!key) throw new Error('スクリプトプロパティ ANTHROPIC_API_KEY が設定されていません');
  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify({
      model: CONFIG.MODEL,
      max_tokens: maxTokens || 2000,
      messages: [{ role: 'user', content: content }],
    }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) {
    throw new Error('Claude APIエラー（' + res.getResponseCode() + '）: ' + res.getContentText().slice(0, 300));
  }
  const data = JSON.parse(res.getContentText());
  return data.content.filter(c => c.type === 'text').map(c => c.text).join('');
}

function askJson_(prompt, maxTokens) {
  return parseJson_(callClaude_([{ type: 'text', text: prompt }], maxTokens));
}

function parseJson_(text) {
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  if (s < 0 || e < 0) throw new Error('AIの返事を読み取れませんでした: ' + text.slice(0, 200));
  return JSON.parse(text.slice(s, e + 1));
}

// ====================================================================
// Units.gs
// ====================================================================
/**
 * 単元一覧（3〜6年・4教科）
 * [単元ID, 教科, 学年, 単元名, 前に必要な単元, 出やすさ(1〜3), メモ]
 * 順番は並び順。教科ごとに上から順に始める（教科のバランスは自動で取る）
 * 6年の単元は7月から始まる。単元を足すときは、ここかシートに行を足す
 */

const CURRICULUM = [
  // ===== 算数 =====
  ['M3-01', '算数', 3, 'わり算の意味とあまり', '', 1, ''],
  ['M3-02', '算数', 3, '大きな数（万・億）', '', 1, ''],
  ['M3-03', '算数', 3, '小数のはじめ', '', 1, '0.1の位'],
  ['M3-04', '算数', 3, '分数のはじめ', '', 1, ''],
  ['M3-05', '算数', 3, '円と球', '', 2, '半径・直径'],
  ['M3-06', '算数', 3, '長さ・重さの単位', '', 2, 'km・kg・t'],
  ['M3-07', '算数', 3, '時こくと時間', '', 2, '時間の計算'],
  ['M3-08', '算数', 3, '□を使った式', '', 2, ''],
  ['M4-01', '算数', 4, 'がい数と見積もり', 'M3-02', 2, '四捨五入'],
  ['M4-02', '算数', 4, 'わり算の筆算', 'M3-01', 2, '2けたでわる'],
  ['M4-03', '算数', 4, '小数の計算', 'M3-03', 3, '小数×整数・÷整数'],
  ['M4-04', '算数', 4, '分数（帯分数・仮分数）', 'M3-04', 2, '同じ分母のたし算ひき算'],
  ['M4-05', '算数', 4, '角の大きさ', '', 2, '分度器・三角じょうぎ'],
  ['M4-06', '算数', 4, '垂直・平行と四角形', '', 2, '台形・平行四辺形・ひし形'],
  ['M4-07', '算数', 4, '面積（長方形・正方形）', '', 3, 'cm²・m²・a・ha'],
  ['M4-08', '算数', 4, '計算のきまり', '', 3, '計算の順序・分配のきまり'],
  ['M4-09', '算数', 4, '変わり方と折れ線グラフ', '', 2, ''],
  ['M4-10', '算数', 4, '直方体と立方体（展開図）', '', 2, ''],
  ['M-SEISU-01', '算数', 5, '約数と倍数', '', 3, '最大公約数・最小公倍数'],
  ['M5-01', '算数', 5, '小数のかけ算・わり算', 'M4-03', 3, ''],
  ['M-BUNSU-01', '算数', 5, '分数の計算（通分・約分）', 'M-SEISU-01,M4-04', 3, ''],
  ['M-HEIKIN-01', '算数', 5, '平均', '', 3, '合計＝平均×個数'],
  ['M5-02', '算数', 5, '単位量あたりの大きさ', 'M5-01', 3, '人口密度'],
  ['M-HAYASA-01', '算数', 5, '速さの3公式', 'M5-02', 3, '単位の換算'],
  ['M-WARIAI-01', '算数', 5, '割合の3用法', 'M5-01', 3, 'もとにする量・比べる量・割合'],
  ['M-WARIAI-02', '算数', 5, '割引・利益', 'M-WARIAI-01', 3, '原価・定価・売り値'],
  ['M5-03', '算数', 5, '帯グラフと円グラフ', 'M-WARIAI-01', 2, ''],
  ['M-SHOKU-01', '算数', 5, '食塩水の濃さ', 'M-WARIAI-01', 3, ''],
  ['M-ZUKEI-01', '算数', 5, '多角形の角', 'M4-05', 3, '内角の和'],
  ['M5-04', '算数', 5, '合同な図形', '', 2, ''],
  ['M5-05', '算数', 5, '三角形・四角形の面積', 'M4-07', 3, '平行四辺形・台形・ひし形'],
  ['M5-06', '算数', 5, '円周と円周率', 'M3-05', 3, ''],
  ['M-RITTAI-01', '算数', 5, '体積（直方体・立方体）', 'M4-10', 3, '容積'],
  ['M5-07', '算数', 5, '比例のはじめ', '', 2, 'ともなって変わる量'],
  ['M5-08', '算数', 5, '植木算・周期算', '', 3, '受験の特殊算'],
  ['M5-09', '算数', 5, '和差算・分配算', '', 3, '受験の特殊算・線分図'],
  ['M5-10', '算数', 5, 'つるかめ算', '', 3, '受験の特殊算・面積図'],
  ['M5-11', '算数', 5, '規則性（数列）', '', 3, ''],
  ['M-HAYASA-02', '算数', 5, '旅人算', 'M-HAYASA-01', 3, '出会い・追いつき'],
  ['M-HAYASA-03', '算数', 5, '通過算', 'M-HAYASA-01', 2, '列車の長さ'],
  ['M6-01', '算数', 6, '分数のかけ算・わり算', 'M-BUNSU-01', 3, ''],
  ['M-HI-01', '算数', 6, '比の基本', 'M-WARIAI-01', 3, '比の値・等しい比'],
  ['M-HI-02', '算数', 6, '比例配分', 'M-HI-01', 3, ''],
  ['M6-02', '算数', 6, '円の面積', 'M5-06', 3, 'おうぎ形'],
  ['M6-03', '算数', 6, '拡大図・縮図と縮尺', 'M-HI-01', 2, ''],
  ['M6-04', '算数', 6, '角柱・円柱の体積', 'M6-02', 3, ''],
  ['M6-05', '算数', 6, '比例と反比例', 'M5-07', 2, ''],
  ['M6-06', '算数', 6, '場合の数', '', 3, '並べ方・組み合わせ'],
  ['M6-07', '算数', 6, '速さと比', 'M-HAYASA-01,M-HI-01', 3, ''],
  ['M6-08', '算数', 6, '相似と面積比', 'M6-03', 3, ''],
  ['M6-09', '算数', 6, '仕事算・ニュートン算', 'M-HI-01', 2, ''],
  ['M6-10', '算数', 6, '年齢算・倍数算', 'M-HI-01', 2, ''],

  // ===== 理科 =====
  ['S3-01', '理科', 3, '植物の育ち方とつくり', '', 2, '根・くき・葉'],
  ['S3-02', '理科', 3, 'こん虫の体と育ち方', '', 3, '完全変態・不完全変態'],
  ['S3-03', '理科', 3, '光の性質', '', 2, '日光・かがみ・虫めがね'],
  ['S3-04', '理科', 3, '音の性質', '', 2, 'ふるえ'],
  ['S3-05', '理科', 3, '風とゴムの力', '', 1, ''],
  ['S3-06', '理科', 3, '電気の通り道', '', 2, '回路・通すもの通さないもの'],
  ['S3-07', '理科', 3, '磁石の性質', '', 2, 'N極・S極'],
  ['S3-08', '理科', 3, 'ものの重さ', '', 1, ''],
  ['S3-09', '理科', 3, '太陽とかげ', '', 2, 'かげの向き'],
  ['S4-01', '理科', 4, '季節と生き物', '', 2, ''],
  ['S4-02', '理科', 4, '人の体のつくりと運動', '', 2, '骨・筋肉・関節'],
  ['S4-03', '理科', 4, '電流のはたらき', 'S3-06', 3, '直列・並列・電流の向き'],
  ['S4-04', '理科', 4, 'とじこめた空気と水', '', 2, ''],
  ['S4-05', '理科', 4, 'ものの温度と体積', '', 2, ''],
  ['S4-06', '理科', 4, 'もののあたたまり方', '', 3, '伝導・対流・放射'],
  ['S4-07', '理科', 4, '水のすがた（三態変化）', '', 3, 'ふっとう・水じょう気'],
  ['S4-08', '理科', 4, '天気と気温・雨水のゆくえ', '', 2, ''],
  ['S4-09', '理科', 4, '月と星', '', 3, '星座・月の動き'],
  ['S5-01', '理科', 5, '植物の発芽と成長', '', 3, '発芽の条件'],
  ['S5-02', '理科', 5, '花から実へ', 'S5-01', 3, '受粉・おしべ・めしべ'],
  ['S5-03', '理科', 5, 'メダカのたんじょう', '', 2, ''],
  ['S5-04', '理科', 5, '人のたんじょう', '', 2, ''],
  ['S5-05', '理科', 5, '流れる水のはたらき', '', 3, 'しん食・運ぱん・たい積'],
  ['S5-06', '理科', 5, '天気の変化', '', 3, '雲・台風'],
  ['S5-07', '理科', 5, 'もののとけ方', '', 3, 'とける量・ろ過'],
  ['S5-08', '理科', 5, 'ふりこのきまり', '', 3, '周期は長さで決まる'],
  ['S5-09', '理科', 5, '電磁石の性質', 'S4-03', 3, ''],
  ['S6-01', '理科', 6, 'ものの燃え方', '', 3, '酸素・二酸化炭素'],
  ['S6-02', '理科', 6, '人の体のはたらき', 'S4-02', 3, '消化・呼吸・血液'],
  ['S6-03', '理科', 6, '植物の養分と水の通り道', 'S3-01', 3, '光合成・蒸散'],
  ['S6-04', '理科', 6, '生物とかんきょう', '', 2, '食物連鎖'],
  ['S6-05', '理科', 6, 'てこのはたらき', '', 3, 'てこのつり合い'],
  ['S6-06', '理科', 6, '月の形と太陽', 'S4-09', 3, ''],
  ['S6-07', '理科', 6, '大地のつくりと変化', '', 3, '地層・火山・地震'],
  ['S6-08', '理科', 6, '水よう液の性質', '', 3, '酸性・アルカリ性'],
  ['S6-09', '理科', 6, '電気の利用', 'S5-09', 2, '発電・蓄電'],

  // ===== 社会 =====
  ['H3-01', '社会', 3, '地図の見方（方位・地図記号）', '', 3, ''],
  ['H3-02', '社会', 3, '高知市のようす', 'H3-01', 2, ''],
  ['H3-03', '社会', 3, '店ではたらく人', '', 1, ''],
  ['H3-04', '社会', 3, '農家・工場の仕事', '', 2, ''],
  ['H3-05', '社会', 3, '火事・事故からくらしを守る', '', 1, ''],
  ['H3-06', '社会', 3, '市のうつりかわり', '', 1, ''],
  ['H4-01', '社会', 4, '47都道府県と地方区分', '', 3, '県庁所在地'],
  ['H4-02', '社会', 4, '高知県のようす', 'H4-01', 2, ''],
  ['H4-03', '社会', 4, '水・ごみ・電気とくらし', '', 2, ''],
  ['H4-04', '社会', 4, '自然災害からくらしを守る', '', 2, '南海トラフ地震'],
  ['H4-05', '社会', 4, '地域の伝統と先人', '', 1, ''],
  ['H5-01', '社会', 5, '日本の位置と領土', 'H4-01', 3, '緯度・経度・東西南北のはし'],
  ['H5-02', '社会', 5, '日本の地形', 'H4-01', 3, '山地・川・平野'],
  ['H5-03', '社会', 5, '日本の気候', 'H5-02', 3, '雨温図'],
  ['H5-04', '社会', 5, '米づくり', '', 3, ''],
  ['H5-05', '社会', 5, '野菜・果物・畜産と食料自給率', '', 3, ''],
  ['H5-06', '社会', 5, '水産業', '', 3, '漁業の種類'],
  ['H5-07', '社会', 5, '工業の種類と工業地帯', '', 3, ''],
  ['H5-08', '社会', 5, '自動車工業と貿易', 'H5-07', 3, ''],
  ['H5-09', '社会', 5, '情報とくらし', '', 2, ''],
  ['H5-10', '社会', 5, '森林と環境・公害', '', 3, '四大公害病'],
  ['H6-01', '社会', 6, '日本国憲法と三つの原則', '', 3, ''],
  ['H6-02', '社会', 6, '国会・内閣・裁判所', 'H6-01', 3, '三権分立'],
  ['H6-03', '社会', 6, '縄文・弥生・古墳時代', '', 3, ''],
  ['H6-04', '社会', 6, '飛鳥・奈良時代', 'H6-03', 3, ''],
  ['H6-05', '社会', 6, '平安時代', 'H6-04', 3, ''],
  ['H6-06', '社会', 6, '鎌倉時代', 'H6-05', 3, ''],
  ['H6-07', '社会', 6, '室町時代', 'H6-06', 3, ''],
  ['H6-08', '社会', 6, '安土桃山時代', 'H6-07', 3, ''],
  ['H6-09', '社会', 6, '江戸時代', 'H6-08', 3, ''],
  ['H6-10', '社会', 6, '明治時代', 'H6-09', 3, '坂本龍馬・板垣退助も'],
  ['H6-11', '社会', 6, '大正・昭和（戦争の時代）', 'H6-10', 3, ''],
  ['H6-12', '社会', 6, '戦後から現代', 'H6-11', 3, ''],
  ['H6-13', '社会', 6, '日本と世界のつながり', '', 2, '国際連合'],

  // ===== 国語 =====
  ['K3-01', '国語', 3, '3年の漢字', '', 2, ''],
  ['K-BUN-01', '国語', 3, '主語・述語・修飾語', '', 3, ''],
  ['K4-01', '国語', 4, '4年の漢字', 'K3-01', 2, ''],
  ['K-GOI-01', '国語', 4, 'ことわざ・慣用句', '', 3, ''],
  ['K-DOK-01', '国語', 4, '説明文：指示語と接続語', '', 3, ''],
  ['K-DOK-03', '国語', 4, '物語文：場面と気持ち', '', 3, ''],
  ['K-DOK-06', '国語', 4, '詩・短歌・俳句のきまり', '', 2, '季語'],
  ['K5-01', '国語', 5, '5年の漢字', 'K4-01', 3, ''],
  ['K-GOI-02', '国語', 5, '四字熟語・故事成語', '', 3, ''],
  ['K-GOI-03', '国語', 5, '対義語・類義語・同音異義語', '', 3, ''],
  ['K-BUN-02', '国語', 5, '品詞のはじめ', 'K-BUN-01', 2, '名詞・動詞・形容詞'],
  ['K-BUN-03', '国語', 5, '敬語', '', 2, '尊敬語・謙譲語・丁寧語'],
  ['K-DOK-02', '国語', 5, '説明文：段落と要旨', 'K-DOK-01', 3, ''],
  ['K-DOK-04', '国語', 5, '物語文：気持ちの変化と理由', 'K-DOK-03', 3, ''],
  ['K-DOK-05', '国語', 5, '記述問題の書き方', '', 3, '「〜から。」で終える'],
  ['K6-01', '国語', 6, '6年の漢字', 'K5-01', 3, ''],
  ['K6-02', '国語', 6, '随筆・論説文の読解', 'K-DOK-02', 3, ''],
];

/** 単元一覧を登録・更新する（同じ単元IDは上書き、ないものは追加） */
function seedUnits_() {
  const sh = sheet_(S2.SHEET_UNITS);
  const cols = ['単元ID', '教科', '学年', '単元名', '前に必要な単元', '出やすさ', '順番', 'メモ'];
  const colNo = {};
  cols.forEach(n => { colNo[n] = ensureCol_(sh, n); });
  const width = sh.getLastColumn();
  const values = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, width).getValues() : [];
  const rowById = {};
  values.forEach((r, i) => { rowById[String(r[colNo['単元ID'] - 1])] = i; });

  CURRICULUM.forEach((u, i) => {
    const rec = { 単元ID: u[0], 教科: u[1], 学年: u[2], 単元名: u[3], 前に必要な単元: u[4], 出やすさ: u[5], 順番: i + 1, メモ: u[6] };
    let row;
    if (u[0] in rowById) row = values[rowById[u[0]]];
    else { row = new Array(width).fill(''); values.push(row); rowById[u[0]] = values.length - 1; }
    cols.forEach(n => { row[colNo[n] - 1] = rec[n]; });
  });
  if (values.length) sh.getRange(2, 1, values.length, width).setValues(values);
  return CURRICULUM.length;
}

// ====================================================================
// Grading.gs
// ====================================================================
/**
 * 問題セットの表示と採点
 * ・選択問題：アプリでタップ → ここで答え合わせ（AIは使わない）
 * ・計算・漢字・記述：紙に書いて写真 → AIが読み取って採点
 * ・答えは画面に送らない（先に見られないように）
 */

const WRITE_FORMATS = ['数値', '語句', '記述'];

/** 今日のセット一覧（毎日のノルマ＋もっと解く） */
function getSets() {
  const today = today_();
  const tag = today.replace(/-/g, '');
  const probs = readRows_(sheet_(CONFIG.SHEET_PROBLEMS))
    .filter(r => { const id = String(r['プリントID']); return id.indexOf('P-' + tag) === 0 || id.indexOf('X-' + tag) === 0; });
  const subs = readRows_(sheet_(CONFIG.SHEET_SUBMIT));
  const ids = probs.map(r => String(r['プリントID'])).filter((x, i, a) => a.indexOf(x) === i).sort();
  return ids.map(id => {
    const sub = subs.filter(s => String(s['プリントID']) === id).pop();
    return {
      id: id, extra: id.indexOf('X-') === 0, count: probs.filter(r => String(r['プリントID']) === id).length,
      submitted: !!sub, correct: sub ? Number(sub['正解数']) : 0,
    };
  });
}

/** セットの問題（答えは含めない） */
function getSet(printId) {
  const probs = getProblems_(printId);
  if (!probs.length) throw new Error('問題が見つかりません：' + printId);
  const sub = readRows_(sheet_(CONFIG.SHEET_SUBMIT)).filter(s => String(s['プリントID']) === printId).pop();
  return {
    id: printId,
    submitted: !!sub,
    problems: probs.map(p => ({
      no: Number(p['番号']), id: String(p['問題ID']), subject: String(p['教科']), unitName: String(p['単元名']),
      kind: String(p['種類'] || ''), text: String(p['問題文']), format: String(p['答えの形式'] || '数値'),
      choices: parseChoices_(p['選択肢']), explanation: String(p['解説'] || ''),
    })),
  };
}

function parseChoices_(v) {
  if (!v) return [];
  try { const a = JSON.parse(v); return Array.isArray(a) ? a.map(String) : []; } catch (e) { return []; }
}

/**
 * @param {string} printId
 * @param {string[]} images 紙の答案の写真（dataURL）。書く問題がなければ空でよい
 * @param {Object<string,string>} choices 選択問題の答え { 番号: 選んだ選択肢 }
 */
function submitAnswer(printId, images, choices) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const problems = getProblems_(printId);
    if (!problems.length) throw new Error('プリント ' + printId + ' の問題が見つかりません');
    if (readRows_(sheet_(CONFIG.SHEET_SUBMIT)).some(s => String(s['プリントID']) === printId)) {
      throw new Error('このセットはもう出してあります');
    }
    choices = choices || {};
    images = images || [];
    const writeProbs = problems.filter(p => String(p['答えの形式']) !== '選択');
    if (writeProbs.length && !images.length) throw new Error('紙に書いた答えの写真をとってね');

    // 写真を保存してAIで採点（書く問題があるときだけ）
    let urls = [], ai = { results: [] };
    if (writeProbs.length) {
      const folder = getFolder_();
      const stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmmss');
      const b64list = images.map(d => String(d).replace(/^data:image\/\w+;base64,/, ''));
      urls = b64list.map((b64, i) => folder.createFile(
        Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', printId + '_' + stamp + '_' + (i + 1) + '.jpg')).getUrl());
      ai = gradeWithClaude_(printId, writeProbs, b64list);
    }
    const byNo = {};
    (ai.results || []).forEach(r => { byNo[Number(r.no)] = r; });

    const now = new Date();
    const items = problems.map(p => {
      const no = Number(p['番号']);
      if (String(p['答えの形式']) === '選択') {
        const picked = choices[no] !== undefined ? String(choices[no]) : '';
        const ok = picked !== '' && picked === String(p['正答']);
        return { p: p, r: { answer: picked, confidence: 1, errorType: picked ? '' : '未回答', comment: '' }, judge: ok ? '○' : '×' };
      }
      const r = byNo[no] || { answer: '', correct: false, errorType: '読み取り不可', confidence: 0, comment: '答案から見つかりませんでした' };
      return { p: p, r: r, judge: decide_(p, r) };
    });

    const logRows = items.map(x => ({
      日時: now, プリントID: printId, 問題ID: x.p['問題ID'], 番号: x.p['番号'], 単元ID: x.p['単元ID'], 単元名: x.p['単元名'],
      読み取った答え: x.r.answer || '', 正答: String(x.p['正答']), 判定: x.judge,
      間違いの種類: x.judge === '○' ? '' : (x.r.errorType || ''), 確信度: Number(x.r.confidence) || 0,
      AIコメント: x.r.comment || '', 画像: urls.join('\n'), ポイント: x.judge === '○' ? POINTS.PER_CORRECT : '',
    }));
    appendRowsByHeader_(sheet_(CONFIG.SHEET_LOG), logRows);

    const correct = items.filter(x => x.judge === '○').length;
    const needCheck = items.filter(x => x.judge === '要確認').length;
    let status = '採点済み';
    if (ai.printIdOnSheet && normalizeId_(ai.printIdOnSheet) !== normalizeId_(printId)) {
      status = '要確認：用紙に書かれたID「' + ai.printIdOnSheet + '」';
    }
    appendByHeader_(sheet_(CONFIG.SHEET_SUBMIT), { 日時: now, プリントID: printId, 画像: urls.join('\n'), 正解数: correct, 問題数: items.length, 要確認: needCheck, 状態: status });
    const earned = correct * POINTS.PER_CORRECT;
    if (earned) addPoints_(earned, printId + ' で ' + correct + '問正解');

    return {
      total: items.length, correct: correct, needCheck: needCheck, earned: earned, balance: pointBalance_(),
      items: items.map(x => ({
        no: x.p['番号'], id: String(x.p['問題ID']), judge: x.judge,
        answer: x.judge === '要確認' ? '' : String(x.p['正答']), yours: String(x.r.answer || ''),
      })),
    };
  } finally {
    lock.releaseLock();
  }
}

function decide_(p, r) {
  const conf = Number(r.confidence) || 0;
  const format = String(p['答えの形式'] || '数値');
  if (format === '数値') {
    const a = normalizeNum_(r.answer), c = normalizeNum_(p['正答']);
    if (a !== null && a === c) return '○';
    if (conf < CONFIG.LOW_CONFIDENCE) return '要確認';
    return '×';
  }
  if (conf < CONFIG.LOW_CONFIDENCE) return '要確認';
  return r.correct ? '○' : '×';
}

/** 「36円」「３６」「1,200」などをそろえる。数字がなければ null */
function normalizeNum_(v) {
  if (v === null || v === undefined) return null;
  let s = String(v)
    .replace(/[０-９．／－]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[,，\s]/g, '');
  s = s.replace(/[^0-9.\/\-]/g, '');
  if (!/[0-9]/.test(s)) return null;
  if (s.indexOf('/') >= 0) {
    const nd = s.split('/').map(Number);
    if (!nd[1]) return null;
    const g = gcd_(Math.abs(nd[0]), Math.abs(nd[1]));
    return (nd[0] / g) + '/' + (nd[1] / g);
  }
  const num = Number(s);
  return isNaN(num) ? null : String(num);
}

function gcd_(a, b) { return b ? gcd_(b, a % b) : a; }

function normalizeId_(s) {
  return String(s).toUpperCase().replace(/[‐－―ー–—]/g, '-').replace(/\s/g, '');
}

function gradeWithClaude_(printId, problems, b64list) {
  const list = problems.map(p => ({
    番号: p['番号'], 教科: p['教科'], 問題文: p['問題文'], 正答: String(p['正答']), 答えの形式: p['答えの形式'] || '数値',
  }));
  const prompt = [
    'あなたは小学5年生の答案を採点する先生です。画像は子どもが紙のノートに書いた答えです（複数枚のことがあります）。',
    '子どもは問題番号（問3 など）を書いてから答えを書いています。',
    'セットID: ' + printId,
    '次の問題それぞれについて、子どもの最終的な答えを読み取り、採点してください。',
    '問題一覧: ' + JSON.stringify(list),
    '',
    'ルール:',
    '- 子どもが書いた答えを、そのまま読み取る。正答に引きずられて読み替えない。見つからない・読めなければ空文字',
    '- 単位（円、%など）は答えに含めてよい',
    '- 「語句」「記述」は意味が合っていれば正解。漢字の書き取りは、字の形（とめ・はね・画数）が正しいかで判定する',
    '- 途中の式も見る。不正解のときは原因を次から1つ選ぶ: ' + ERROR_TYPES.join('、'),
    '- confidence は、答えを正しく読み取れた確からしさを0〜1で',
    '- comment は親向けに、不正解の原因を1文で（正解なら空でよい）',
    '- 紙にセットIDが書かれていれば読み取る',
    '',
    '出力はJSONのみ:',
    '{"printIdOnSheet":"","results":[{"no":1,"answer":"36円","correct":true,"errorType":"","confidence":0.95,"comment":""}]}',
  ].join('\n');
  const content = b64list.map(b64 => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } }));
  content.push({ type: 'text', text: prompt });
  return parseJson_(callClaude_(content, 4000));
}

function getProblems_(printId) {
  return readRows_(sheet_(CONFIG.SHEET_PROBLEMS))
    .filter(r => String(r['プリントID']) === String(printId))
    .sort((a, b) => Number(a['番号']) - Number(b['番号']));
}

// ====================================================================
// Daily.gs
// ====================================================================
/**
 * 毎朝の処理：答えを理解度に反映 → 今日の単元を選ぶ → 問題を作って検算 → 今日のセット（ノルマ）をアプリに用意
 *
 * 1〜6月（PHASE1_END まで）
 *   ・新しい単元：3〜5年の4教科の全単元を、飛ばさずに教科書から順に教える
 *     6月末に間に合うペースを毎日計算し、教科のバランスを見ながら始める
 *   ・復習：復習日が来た単元
 * 7月から
 *   ・6年の単元：PHASE2_END に間に合うペースで少しずつ
 *   ・演習：定着した単元から入試レベルの問題
 *   ・復習
 */

function dailyRun(force) {
  const started = Date.now();
  ensureAllSheets_();
  const today = today_();
  const wrongItems = processLogs_();
  catchUpPoints_();

  let printId = 'P-' + today.replace(/-/g, '');
  if (printExists_(printId)) {
    if (!force) return { message: '今日のプリントは作成済みです（' + printId + '）' };
    let n = 2;
    while (printExists_(printId + '-' + n)) n++;
    printId = printId + '-' + n;
  }

  const plan = pickUnits_(today);
  const explains = wrongItems.length ? makeExplanations_(wrongItems.slice(-S2.MAX_EXPLAIN), today) : [];
  const generated = plan.length ? generateProblems_(plan, started) : [];

  // 並べ方：解き直し → 復習・演習 → 新しい単元（プリントの番号と同じ順）
  const items = [];
  explains.forEach(e => items.push({
    kind: '解き直し', subject: e.subject, unitId: e.unitId, unitName: e.unitName, text: e.text, answer: e.answer,
    format: e.format, choices: e.choices || [], explanation: e.explanation,
  }));
  ['復習', '演習', '新規'].forEach(kind => {
    generated.filter(g => g.kind === kind).forEach(g => g.problems.forEach(p => items.push(problemItem_(g, p, kind))));
  });

  if (!items.length) {
    const msg = '今日は出す問題がありませんでした（単元一覧と理解度を確認してください）';
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '【家庭学習】今日のセットはありません', msg);
    return { message: msg };
  }

  writeProblems_(printId, items);
  sendSummary_(printId, items, generated);
  return { message: '今日のセット ' + printId + ' を用意しました（' + items.length + '問）' };
}

function problemItem_(g, p, kind) {
  return {
    kind: kind, subject: g.subject, unitId: g.unitId, unitName: g.unitName, text: p.text, answer: String(p.answer),
    format: p.format || '数値', choices: p.format === '選択' ? p.choices.map(String) : [], explanation: '',
  };
}

/* ========== 1. 解答ログ → 理解度 ========== */

function processLogs_() {
  const log = sheet_(CONFIG.SHEET_LOG);
  const doneCol = ensureCol_(log, '反映済み');
  const values = log.getDataRange().getValues();
  const h = values[0];
  const c = name => h.indexOf(name);

  const probById = {};
  readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).forEach(p => { probById[String(p['問題ID'])] = p; });

  const groups = {};
  const wrongItems = [];
  const doneRows = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row[doneCol - 1]) continue;
    const judge = row[c('判定')];
    if (judge !== '○' && judge !== '×') continue; // 要確認は親が直すまで保留
    doneRows.push(i + 1);

    const p = probById[String(row[c('問題ID')])] || {};
    const kind = p['種類'] || '復習';
    const unitId = String(row[c('単元ID')]);
    if (judge === '×') {
      wrongItems.push({
        problemId: String(row[c('問題ID')]), unitId: unitId, unitName: row[c('単元名')], subject: p['教科'] || '',
        text: p['問題文'] || '', answer: String(row[c('正答')]), format: p['答えの形式'] || '数値', choices: parseChoices_(p['選択肢']),
        childAnswer: row[c('読み取った答え')], errorType: row[c('間違いの種類')], comment: row[c('AIコメント')],
      });
    }
    if (kind === '解き直し') continue; // 解説を読んだ直後なので理解度に数えない

    const date = dstr_(row[c('日時')]);
    const key = unitId + '|' + date;
    if (!groups[key]) groups[key] = { unitId: unitId, date: date, ok: true };
    if (judge === '×') groups[key].ok = false;
  }

  const m = loadMastery_();
  Object.keys(groups).map(k => groups[k])
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach(g => {
      const u = m.map[g.unitId];
      if (u) updateUnit_(u, g.ok, g.date);
    });
  saveMastery_(m);
  doneRows.forEach(r => log.getRange(r, doneCol).setValue('済'));
  return wrongItems;
}

function updateUnit_(u, ok, date) {
  const wasMastered = u['状態'] === '完全理解';
  const stage = u['状態'] === '未習' ? 0 : Number(u['段階']) || 0;
  if (ok) {
    u['段階'] = stage + 1;
    u['次の復習日'] = addDays_(date, S2.INTERVALS[Math.min(stage + 1, S2.INTERVALS.length - 1)]);
    u['正解回数'] = (Number(u['正解回数']) || 0) + 1;
    u['連続不正解'] = 0;
  } else {
    u['段階'] = wasMastered ? S2.RELEARN_STAGE : 0;
    u['次の復習日'] = addDays_(date, 1);
    u['不正解回数'] = (Number(u['不正解回数']) || 0) + 1;
    u['連続不正解'] = (Number(u['連続不正解']) || 0) + 1;
  }
  const s = Number(u['段階']);
  u['状態'] = s === 0 ? '学習中' : s >= S2.MASTER_STAGE ? '完全理解' : '定着中';
  u['最後に解いた日'] = date;
}

/* ========== 2. 今日の単元を選ぶ ========== */

function pickUnits_(today) {
  const m = loadMastery_();
  const units = loadUnits_().sort((a, b) => Number(a['順番']) - Number(b['順番']));
  const unitById = {};
  units.forEach(u => { unitById[String(u['単元ID'])] = u; });
  const st = id => (m.map[id] || {})['状態'] || '未習';
  const grade = u => Number(u['学年']) || 5;
  const phase1 = today <= S2.PHASE1_END;
  const plan = [];
  const used = {};
  const add = (u, kind, count, extra) => {
    used[String(u['単元ID'])] = true;
    plan.push(Object.assign({
      kind: kind, unitId: String(u['単元ID']), unitName: u['単元名'], subject: u['教科'], grade: grade(u), count: count, memo: u['メモ'] || '',
    }, extra || {}));
  };

  // 復習（遅れ日数・間違えた回数・出やすさで優先）
  m.list
    .filter(x => x['状態'] !== '未習' && x['次の復習日'] && dstr_(x['次の復習日']) <= today && unitById[x['単元ID']])
    .map(x => ({
      x: x,
      score: daysBetween_(dstr_(x['次の復習日']), today) * 2 + (Number(x['不正解回数']) || 0)
        + (Number(x['連続不正解']) || 0) * 2 + (Number(unitById[x['単元ID']]['出やすさ']) || 2),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, S2.REVIEW_MAX_UNITS)
    .forEach(o => add(unitById[o.x['単元ID']], '復習', S2.REVIEW_PER_UNIT, { lastWrong: lastWrongProblem_(o.x['単元ID']) }));

  // 新しい単元
  const learning = m.list.filter(x => x['状態'] === '学習中').length;
  const room = Math.max(0, S2.MAX_LEARNING_UNITS - learning);
  // 前に必要な単元が「学習中」以上なら始めてよい（定着を待つと6月に間に合わないため）
  const prereqOk = u => String(u['前に必要な単元'] || '').split(/[,、\s]+/).filter(Boolean)
    .every(id => !unitById[id] || st(id) !== '未習');
  const isLearnable = u => {
    const id = String(u['単元ID']);
    if (used[id] || st(id) !== '未習' || !prereqOk(u)) return false;
    return grade(u) <= 5 || !phase1; // 6年は7月から
  };

  let newCount = 0;
  if (room > 0) {
    let pool, remaining, daysLeft;
    if (phase1 || units.some(u => grade(u) <= 5 && isLearnable(u))) {
      pool = units.filter(u => grade(u) <= 5 && isLearnable(u));
      // 6月末までに全単元を始めるペース（まだ始めていない3〜5年の単元数 ÷ 残りの日数）
      remaining = units.filter(u => grade(u) <= 5 && st(String(u['単元ID'])) === '未習').length;
      daysLeft = Math.max(1, daysBetween_(today, S2.PHASE1_END) + 1);
    } else {
      pool = units.filter(u => grade(u) >= 6 && isLearnable(u));
      remaining = units.filter(u => grade(u) >= 6 && st(String(u['単元ID'])) === '未習').length;
      daysLeft = Math.max(1, daysBetween_(today, S2.PHASE2_END) + 1);
    }
    newCount = Math.min(room, S2.NEW_MAX_PER_DAY, pool.length, Math.max(1, Math.ceil(remaining / daysLeft)));
    const scope = units.filter(u => phase1 || units.some(x => grade(x) <= 5 && isLearnable(x)) ? grade(u) <= 5 : grade(u) >= 6);
    balancedPick_(pool, newCount, scope, st).forEach(u => add(u, '新規', S2.NEW_PER_UNIT));
  }

  // 7月からの演習（定着した単元から、復習と重ならないように）
  if (!phase1) {
    const pool = units.filter(u => !used[String(u['単元ID'])] && ['定着中', '完全理解'].indexOf(st(String(u['単元ID']))) >= 0);
    shuffle_(pool).slice(0, S2.DRILL_UNITS).forEach(u => add(u, '演習', S2.DRILL_PER_UNIT));
  }
  return plan;
}

/**
 * 教科のバランスを取って n 個選ぶ。
 * 「始めた単元の割合」がいちばん低い教科から取るので、4教科がだいたい同じころに終わる
 */
function balancedPick_(pool, n, allUnits, st) {
  const total = {}, begun = {}, bySubject = {};
  (allUnits || pool).forEach(u => {
    const s = u['教科'];
    total[s] = (total[s] || 0) + 1;
    if (st && st(String(u['単元ID'])) !== '未習') begun[s] = (begun[s] || 0) + 1;
  });
  pool.forEach(u => { (bySubject[u['教科']] = bySubject[u['教科']] || []).push(u); });
  const out = [];
  while (out.length < n) {
    const subjects = Object.keys(bySubject).filter(s => bySubject[s].length);
    if (!subjects.length) break;
    subjects.sort((a, b) => ((begun[a] || 0) / total[a]) - ((begun[b] || 0) / total[b]));
    const s = subjects[0];
    out.push(bySubject[s].shift());
    begun[s] = (begun[s] || 0) + 1;
  }
  return out;
}

function shuffle_(a) {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = b[i]; b[i] = b[j]; b[j] = t;
  }
  return b;
}

function lastWrongProblem_(unitId) {
  const logs = readRows_(sheet_(CONFIG.SHEET_LOG)).filter(r => String(r['単元ID']) === String(unitId) && r['判定'] === '×');
  if (!logs.length) return '';
  const last = logs[logs.length - 1];
  const p = readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).find(x => String(x['問題ID']) === String(last['問題ID']));
  return p ? p['問題文'] : '';
}

/* ========== 3. 問題をつくる（検算つき） ========== */

function generateProblems_(plan, started) {
  const result = {};
  const chunks = [];
  for (let i = 0; i < plan.length; i += S2.UNITS_PER_REQUEST) chunks.push(plan.slice(i, i + S2.UNITS_PER_REQUEST));
  chunks.forEach(ch => {
    if (Date.now() - started > S4.TIME_BUDGET_MS) return; // 時間切れなら残りはあきらめる
    const r = requestProblems_(ch);
    Object.keys(r).forEach(k => { result[k] = r[k]; });
  });
  // 検算で数が足りなくなった単元だけ、時間があればもう一度
  const short = plan.filter(u => (result[u.unitId] || []).length < u.count);
  if (short.length && Date.now() - started < S4.TIME_BUDGET_MS - 60000) {
    const again = requestProblems_(short.slice(0, S2.UNITS_PER_REQUEST));
    short.forEach(u => { result[u.unitId] = (result[u.unitId] || []).concat(again[u.unitId] || []); });
  }
  return plan.map(u => Object.assign({}, u, {
    problems: (result[u.unitId] || []).slice(0, u.count),
    intro: result['__intro__' + u.unitId] || '',
  })).filter(u => u.problems.length);
}

function requestProblems_(plan) {
  const levels = { 追加: '基本〜標準（やる気のある日の追加練習。苦手な単元は基本を多めに）', 復習: '基本〜標準', 新規: '基本から少しずつ標準へ', 演習: '入試の標準〜やや難（土佐塾中の入試を意識）' };
  const spec = plan.map(u => ({
    unitId: u.unitId, 教科: u.subject, 学年: u.grade, 単元名: u.unitName, 種類: u.kind, 難しさ: levels[u.kind], 問題数: u.count,
    前回まちがえた問題: u.lastWrong || undefined, メモ: u.memo || undefined,
  }));
  const prompt = [
    'あなたは中学受験（高知県・土佐塾中学校）を目指す小学5年生の家庭教師です。次の単元ごとに、指定の数の問題を作ってください。',
    JSON.stringify(spec),
    '',
    'ルール:',
    '- 種類が「新規」の単元には intro に、その単元の考え方を小5向けに3〜5文で書く（サッカーの例が自然なら使う）',
    '- 「前回まちがえた問題」があれば、同じ考え方の類題を1問入れる（数字や場面は変える）',
    '- 図や写真がないと解けない問題は作らない',
    '- 国語の読解の単元は、200〜300字のオリジナルの文章を問題文の中に入れ、その文章についての問いにする',
    '- 国語の漢字の単元は、読み（ひらがなで答える）か書き（「□を漢字で書きなさい」）の問題にする',
    '- 答え方（format）は4種類。子どもはアプリで問題を見て、「選択」はタップ、それ以外は紙に書いて写真で出す',
    '  「数値」：計算して数で答える（算数の計算はこれ。途中の式を紙に書かせたいので）',
    '  「語句」：漢字の書き取り、用語を書く問題',
    '  「記述」：理由などを文で書く問題（国語の読解など）',
    '  「選択」：4つの選択肢から選ぶ。知識の確認（理科・社会・国語の言葉・読解の内容）に使う',
    '- 1つの単元の中で、選択と書く問題を混ぜる。算数は「数値」を中心に、理科・社会は「選択」を中心に',
    '- 選択の choices は4つ。answer は choices の中の正しいものと一字一句同じにする。正解の位置はばらばらにする',
    '- 問題文に、答えの単位を書く（例：「何円ですか」）',
    '- answer：数値は数字だけ（単位なし、分数は 3/4）。語句・記述は模範解答',
    '- 数値の問題（選択肢が数の場合も）には check に、答えを計算する式を書く。使ってよいのは数字と + - * / ( ) だけ（例: 120*0.3）',
    '- サッカーや小学生の身近な場面を、ときどき使う',
    '',
    '出力はJSONのみ:',
    '{"units":[{"unitId":"","intro":"","problems":[{"text":"","answer":"","format":"数値","check":""},{"text":"","answer":"","format":"選択","choices":["","","",""]}]}]}',
  ].join('\n');

  const data = askJson_(prompt, 8000);
  const out = {};
  (data.units || []).forEach(u => {
    out[u.unitId] = (u.problems || []).filter(verifyProblem_);
    if (u.intro) out['__intro__' + u.unitId] = u.intro;
  });
  return out;
}

/**
 * 問題のチェック
 * ・選択：選択肢が3つ以上あり、答えが選択肢の中にある。検算の式があれば数も合っている
 * ・数値：検算の式を計算して答えと一致する
 */
function verifyProblem_(p) {
  if (!p || !p.text || p.answer === undefined || p.answer === null || p.answer === '') return false;
  const format = p.format || '数値';
  if (format === '選択') {
    const ch = Array.isArray(p.choices) ? p.choices.map(String) : [];
    if (ch.length < 3 || ch.indexOf(String(p.answer)) < 0 || new Set(ch).size !== ch.length) return false;
    return p.check ? checkExpr_(p.check, p.answer) : true;
  }
  if (format !== '数値') return true;
  return checkExpr_(p.check, p.answer);
}

function checkExpr_(check, answer) {
  const p = { check: check, answer: answer };
  const expr = String(p.check || '');
  if (!/^[0-9+\-*/().\s]+$/.test(expr)) return false;
  let v;
  try { v = Function('"use strict"; return (' + expr + ');')(); } catch (e) { return false; }
  const a = numValue_(p.answer);
  return isFinite(v) && a !== null && Math.abs(v - a) < 1e-6;
}

function numValue_(s) {
  const n = normalizeNum_(s);
  if (n === null) return null;
  if (n.indexOf('/') >= 0) { const ab = n.split('/').map(Number); return ab[1] ? ab[0] / ab[1] : null; }
  return Number(n);
}

/* ========== 4. 解説をつくる ========== */

function makeExplanations_(wrongItems, today) {
  const sh = sheet_(S2.SHEET_EXPLAIN);
  const past = readRows_(sh);
  const cached = {};
  past.forEach(p => { if (p['問題ID']) cached[String(p['問題ID'])] = p; });
  const need = wrongItems.filter(w => !cached[w.problemId]);
  const fresh = {};

  if (need.length) {
    const m = loadMastery_();
    const spec = need.map((w, i) => ({
      i: i, 教科: w.subject, 単元: w.unitName, 問題文: w.text, 正答: w.answer, 子どもの答え: w.childAnswer,
      間違いの種類: w.errorType, 採点メモ: w.comment,
      連続で間違えた回数: Number((m.map[w.unitId] || {})['連続不正解']) || 1,
      これまでの説明の仕方: past.filter(p => String(p['単元ID']) === String(w.unitId)).map(p => p['説明の仕方']),
    }));
    const prompt = [
      '小学5年生が間違えた問題の解説を書いてください。子どもが自分で読んで分かるように書きます。',
      JSON.stringify(spec),
      '',
      'ルール:',
      '- どこでつまずいたかを先に一言で伝え、正しい考え方を順番に書く。最後に答えを書く',
      '- 200字程度。やさしい言葉で、5年生までに習う漢字だけを使う',
      '- 「連続で間違えた回数」が2以上なら、「これまでの説明の仕方」と違う説明の仕方にする',
      '- style は「順番に分けて」「身近な例で」「図をイメージして」「言葉の意味から」のどれか',
      '- 責める言い方はしない',
      '',
      '出力はJSONのみ: {"items":[{"i":0,"style":"","text":""}]}',
    ].join('\n');
    const data = askJson_(prompt, 6000);
    (data.items || []).forEach(x => {
      const w = need[Number(x.i)];
      if (!w || !x.text) return;
      fresh[w.problemId] = { style: x.style, text: x.text };
      appendByHeader_(sh, { 日付: today, 単元ID: w.unitId, 単元名: w.unitName, 問題文: w.text, 説明の仕方: x.style, 解説: x.text, 問題ID: w.problemId });
    });
  }

  return wrongItems.map(w => {
    const c = cached[w.problemId];
    const f = fresh[w.problemId];
    if (c) return Object.assign({}, w, { style: c['説明の仕方'], explanation: String(c['解説']) });
    if (f) return Object.assign({}, w, { style: f.style, explanation: f.text });
    return null;
  }).filter(Boolean);
}

/* ========== 5. 問題シートへの登録・送信 ========== */

function writeProblems_(printId, items) {
  appendRowsByHeader_(sheet_(CONFIG.SHEET_PROBLEMS), items.map((it, i) => ({
    問題ID: printId + '-' + (i + 1), プリントID: printId, 番号: i + 1, 教科: it.subject, 単元ID: it.unitId, 単元名: it.unitName,
    問題文: it.text, 正答: it.answer, 答えの形式: it.format, 種類: it.kind,
    選択肢: it.choices && it.choices.length ? JSON.stringify(it.choices) : '', 解説: it.explanation || '',
  })));
}

function sendSummary_(printId, items, generated) {
  const p = progress_();
  const pending = readRows_(sheet_(CONFIG.SHEET_LOG)).filter(r => r['判定'] === '要確認' && !r['反映済み']).length;
  const kinds = ['解き直し', '復習', '演習', '新規'];
  const lines = [
    '今日のセット ' + printId + '（' + items.length + '問）をアプリに用意しました。',
    '',
    '■ 今日の内容',
  ];
  kinds.forEach(k => {
    const n = items.filter(i => i.kind === k).length;
    if (n) lines.push('・' + k + '：' + n + '問');
  });
  generated.filter(g => g.kind === '新規').forEach(g => lines.push('　新しい単元：' + g.subject + '「' + g.unitName + '」'));
  lines.push('', '■ 3〜5年の進み具合（' + S2.PHASE1_END + 'まで あと' + p.daysLeft + '日）');
  lines.push('定着 ' + p.done + '（うち完全理解 ' + p.mastered + '）／学習中 ' + p.learning + '／これから ' + p.todo + '（全' + p.total + '単元）');
  if (pending) lines.push('', '■ 要確認が ' + pending + ' 問あります。解答ログの「判定」を ○ か × に直してください。');
  lines.push('', ss_().getUrl());

  const masu = masuLine_(addDays_(today_(), -1));
  lines.splice(lines.length - 1, 0, '■ ポイント：' + pointBalance_() + '点', '');
  if (masu) lines.splice(lines.length - 1, 0, '■ きのうの50マス計算：' + masu, '');
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '【家庭学習】今日のセット ' + printId, lines.join('\n'));
}

/** 3〜5年の進み具合 */
function progress_() {
  const m = loadMastery_();
  const g5 = m.list.filter(u => (Number(u['学年']) || 5) <= 5);
  const done = g5.filter(u => ['定着中', '完全理解'].indexOf(u['状態']) >= 0).length;
  const learning = g5.filter(u => u['状態'] === '学習中').length;
  return {
    total: g5.length, done: done, learning: learning,
    todo: g5.length - done - learning,
    phase1End: S2.PHASE1_END,
    mastered: g5.filter(u => u['状態'] === '完全理解').length,
    daysLeft: Math.max(0, daysBetween_(today_(), S2.PHASE1_END)),
  };
}

// ====================================================================
// Extra.gs
// ====================================================================
/**
 * やる気のある日の「もっと解く」と、その場で見られる解説
 */

/** 追加のセットを作る（苦手な単元・今日始めた単元を優先して3単元×2問） */
function extraSet() {
  // 作っている間に2回押されても、同じセットが2つできないようにする
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) throw new Error('いま問題を作っているよ。ちょっと待ってね');
  try {
    return makeExtraSet_();
  } finally {
    lock.releaseLock();
  }
}

function makeExtraSet_() {
  const tag = today_().replace(/-/g, '');
  const made = getSets().filter(s => s.extra).length;
  if (made >= EXTRA.MAX_SETS_PER_DAY) throw new Error('きょうはもう ' + made + 'セットもやったよ！すごい！続きはあしたにしよう');
  const printId = 'X-' + tag + '-' + (made + 1);

  const m = loadMastery_();
  const todayNew = todayNewUnitIds_();
  const started = m.list.filter(u => u['状態'] !== '未習');
  if (!started.length) throw new Error('まだ始めた単元がないよ。まずはきょうのセットをやってみよう');
  const scored = started.map(u => {
    const ok = Number(u['正解回数']) || 0, ng = Number(u['不正解回数']) || 0;
    const weak = (ng + 1) / (ok + 1) + (Number(u['連続不正解']) || 0) + (todayNew.indexOf(String(u['単元ID'])) >= 0 ? 2 : 0);
    return { u: u, score: weak + Math.random() };
  }).sort((a, b) => b.score - a.score).slice(0, EXTRA.UNITS);

  const units = loadUnits_();
  const plan = scored.map(x => {
    const id = String(x.u['単元ID']);
    const info = units.find(u => String(u['単元ID']) === id) || {};
    return { kind: '追加', unitId: id, unitName: x.u['単元名'], subject: x.u['教科'], grade: Number(x.u['学年']) || 5, count: EXTRA.PER_UNIT, memo: info['メモ'] || '', lastWrong: lastWrongProblem_(id) };
  });

  let result = requestProblems_(plan);
  const short = plan.filter(u => (result[u.unitId] || []).length < u.count);
  if (short.length) {
    const again = requestProblems_(short);
    short.forEach(u => { result[u.unitId] = (result[u.unitId] || []).concat(again[u.unitId] || []); });
  }
  const items = [];
  plan.forEach(g => (result[g.unitId] || []).slice(0, g.count).forEach(p => items.push(problemItem_(g, p, '追加'))));
  if (!items.length) throw new Error('問題を作れませんでした。もう一度おしてみてね');
  writeProblems_(printId, items);
  return getSet(printId);
}

/** 間違えた問題の解説（一度作ったものは保存して使い回す） */
function explainProblem(problemId) {
  const p = readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).find(r => String(r['問題ID']) === String(problemId));
  if (!p) throw new Error('問題が見つかりません');
  const logs = readRows_(sheet_(CONFIG.SHEET_LOG)).filter(r => String(r['問題ID']) === String(problemId));
  const last = logs[logs.length - 1] || {};
  const w = {
    problemId: String(problemId), unitId: String(p['単元ID']), unitName: p['単元名'], subject: p['教科'],
    text: p['問題文'], answer: String(p['正答']), format: p['答えの形式'],
    childAnswer: last['読み取った答え'] || '', errorType: last['間違いの種類'] || '', comment: last['AIコメント'] || '',
  };
  const out = makeExplanations_([w], today_());
  if (!out.length) throw new Error('解説を作れませんでした。もう一度おしてみてね');
  return { text: out[0].explanation, answer: w.answer };
}

// ====================================================================
// Points.gs
// ====================================================================
/**
 * ポイント：正解1問で5ポイント。500ポイントで500円のプリペイドカードと交換（親に申請メール）
 * 「要確認」を親が ○ に直した問題は、毎朝の処理でポイントを後から付ける
 */

function addPoints_(n, memo) {
  appendByHeader_(sheet_(POINTS.SHEET), { 日時: new Date(), 種類: n >= 0 ? '獲得' : '交換', ポイント: n, 内容: memo, 状態: '' });
}

function pointBalance_() {
  return readRows_(sheet_(POINTS.SHEET)).reduce((s, r) => s + (Number(r['ポイント']) || 0), 0);
}

function getPoints() {
  const rows = readRows_(sheet_(POINTS.SHEET));
  const today = today_();
  return {
    balance: rows.reduce((s, r) => s + (Number(r['ポイント']) || 0), 0),
    today: rows.filter(r => dstr_(r['日時']) === today && Number(r['ポイント']) > 0).reduce((s, r) => s + Number(r['ポイント']), 0),
    cost: POINTS.REWARD_COST,
    rewardName: POINTS.REWARD_NAME,
    pending: rows.filter(r => r['種類'] === '交換' && r['状態'] !== '渡した').length,
    history: rows.slice(-10).reverse().map(r => ({ date: dstr_(r['日時']), points: Number(r['ポイント']) || 0, memo: String(r['内容'] || ''), state: String(r['状態'] || '') })),
  };
}

/** 交換の申請：ポイントを引いて、親にメールする */
function redeemPoints() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const bal = pointBalance_();
    if (bal < POINTS.REWARD_COST) throw new Error('あと ' + (POINTS.REWARD_COST - bal) + ' ポイントで交換できるよ');
    appendByHeader_(sheet_(POINTS.SHEET), {
      日時: new Date(), 種類: '交換', ポイント: -POINTS.REWARD_COST, 内容: POINTS.REWARD_NAME + 'と交換', 状態: '申請中',
    });
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '【家庭学習】ポイント交換の申請がありました',
      POINTS.REWARD_NAME + 'との交換申請がありました（' + POINTS.REWARD_COST + 'ポイント）。\n' +
      '渡したら、スプレッドシートの「ポイント」シートの状態を「渡した」にしてください。\n\n' + ss_().getUrl());
    return getPoints();
  } finally {
    lock.releaseLock();
  }
}

/** 解答ログで ○ なのにポイントがまだの行（親が要確認を直した分）にポイントを付ける */
function catchUpPoints_() {
  const log = sheet_(CONFIG.SHEET_LOG);
  const values = log.getDataRange().getValues();
  const h = values[0];
  const jc = h.indexOf('判定'), pc = h.indexOf('ポイント');
  if (jc < 0 || pc < 0) return 0;
  let n = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i][jc] === '○' && values[i][pc] === '') {
      log.getRange(i + 1, pc + 1).setValue(POINTS.PER_CORRECT);
      n++;
    }
  }
  if (n) addPoints_(n * POINTS.PER_CORRECT, 'おうちの人のかくにんで ' + n + '問正解');
  return n;
}

// ====================================================================
// Masu.gs
// ====================================================================
/**
 * 50マス計算：毎日のノルマ。アプリの最初（1回目）と最後（2回目）にタイムを計る
 * ・左に5つ、上に10この数（5×10＝50マス）。その日の1回目と2回目は同じ数字
 * ・計算の種類は日によって たし算 → ひき算 → かけ算 の順に変わる
 */

const MASU = {
  SHEET: '50マス',
  OPS: ['たし算', 'ひき算', 'かけ算'],
};

function ensureMasuSheet_() {
  return ensureSheet_(ss_(), MASU.SHEET, ['日付', '回', '種類', 'タイム（秒）', '正解数', 'ミス', '記録日時']);
}

/** その日の問題（日付から決まるので、何度呼んでも同じ） */
function masuProblem_(date) {
  let seed = Number(date.replace(/-/g, '')) % 2147483647;
  const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const perm = a => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } return b; };
  const range = (from, to) => { const a = []; for (let i = from; i <= to; i++) a.push(i); return a; };
  const doy = daysBetween_(date.slice(0, 4) + '-01-01', date);
  const op = MASU.OPS[doy % MASU.OPS.length];
  let top, left;
  if (op === 'たし算') { top = perm(range(0, 9)); left = perm(range(0, 9)).slice(0, 5); }
  else if (op === 'ひき算') { top = perm(range(10, 19)); left = perm(range(1, 9)).slice(0, 5); }
  else { top = perm(range(0, 9)); left = perm(range(2, 9)).slice(0, 5); }
  return { date: date, op: op, symbol: { たし算: '+', ひき算: '−', かけ算: '×' }[op], top: top, left: left };
}

/** 画面用：今日の問題・今日の記録・最近14日のタイム */
function getMasu() {
  ensureMasuSheet_();
  const today = today_();
  const rows = readRows_(sheet_(MASU.SHEET));
  const rec = (d, r) => rows.filter(x => dstr_(x['日付']) === d && Number(x['回']) === r).pop();
  const pick = x => (x ? { seconds: Number(x['タイム（秒）']), correct: Number(x['正解数']) } : null);
  const history = [];
  for (let i = 13; i >= 0; i--) {
    const d = addDays_(today, -i);
    history.push({ date: d, r1: pick(rec(d, 1)), r2: pick(rec(d, 2)) });
  }
  const prob = masuProblem_(today);
  const sameOp = rows.filter(x => x['種類'] === prob.op && Number(x['正解数']) >= 45);
  const best = sameOp.length ? Math.min.apply(null, sameOp.map(x => Number(x['タイム（秒）']))) : null;
  return { problem: prob, r1: pick(rec(today, 1)), r2: pick(rec(today, 2)), best: best, history: history };
}

/** 記録する（1日1回目・2回目それぞれ1回だけ） */
function saveMasu(round, seconds, correct) {
  round = Number(round);
  if (round !== 1 && round !== 2) throw new Error('回がおかしいです');
  seconds = Math.round(Number(seconds) * 10) / 10;
  correct = Math.max(0, Math.min(50, Number(correct) || 0));
  if (!(seconds > 0)) throw new Error('タイムがおかしいです');
  const today = today_();
  const sh = ensureMasuSheet_();
  if (readRows_(sh).some(x => dstr_(x['日付']) === today && Number(x['回']) === round)) throw new Error('きょうの' + round + '回目はもう記録してあるよ');
  appendByHeader_(sh, {
    日付: today, 回: round, 種類: masuProblem_(today).op, 'タイム（秒）': seconds, 正解数: correct, ミス: 50 - correct, 記録日時: new Date(),
  });
  return getMasu();
}

/** メール用：きのうのタイム */
function masuLine_(date) {
  const rows = readRows_(ensureMasuSheet_()).filter(x => dstr_(x['日付']) === date);
  if (!rows.length) return '';
  return rows.map(x => x['回'] + '回目 ' + x['タイム（秒）'] + '秒（' + x['正解数'] + '/50）').join('　');
}

// ====================================================================
// Textbook.gs
// ====================================================================
/**
 * 教科書：新しい単元を始める日に作り、iPadで読む
 * 中身：今日わかること → サッカーの「なぜ？」→ ケイ先生とソラの会話 → 図 → 例題 → まとめ3行 → やってみよう
 */

function ensureTextbook_(unit) {
  if (findTextbookRow_(unit.unitId)) return false;
  createTextbook_(unit);
  return true;
}

function createTextbook_(unit) {
  let book = requestTextbook_(unit);
  let check = verifyTextbook_(book);
  if (check.failed) {
    const again = requestTextbook_(unit);
    const check2 = verifyTextbook_(again);
    if (check2.failed <= check.failed) { book = again; check = check2; }
  }
  book = cleanTextbook_(book);
  book.unitId = unit.unitId;
  book.unitName = unit.unitName;
  book.subject = unit.subject;

  const folder = getTextbookFolder_();
  const name = unit.unitId + '.json';
  const old = folder.getFilesByName(name);
  while (old.hasNext()) old.next().setTrashed(true);
  const file = folder.createFile(name, JSON.stringify(book), MimeType.PLAIN_TEXT);

  const sh = sheet_(S3.SHEET_TEXTBOOK);
  const row = [unit.unitId, unit.unitName, today_(), file.getId(), '', check.failed ? '検算が合わない例題をはずした' : ''];
  const found = findTextbookRow_(unit.unitId);
  if (found) sh.getRange(found, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  return { dropped: check.failed };
}

function requestTextbook_(unit) {
  const units = loadUnits_();
  const me = units.find(u => String(u['単元ID']) === String(unit.unitId)) || {};
  const pre = String(me['前に必要な単元'] || '').split(/[,、\s]+/).filter(Boolean)
    .map(id => (units.find(u => String(u['単元ID']) === id) || {})['単元名']).filter(Boolean);

  const prompt = [
    'あなたは中学受験（高知県・土佐塾中学校）を目指す小学5年生のための教科書を書く先生です。',
    '次の単元の教科書を1つ書いてください。子どもがiPadで1人で読んで、約10分で理解できる分量にします。',
    '単元: ' + JSON.stringify({ 教科: unit.subject, 学年: me['学年'], 単元名: unit.unitName, メモ: me['メモ'] || unit.memo, 前に習った単元: pre }),
    '',
    '登場人物（毎回同じ）:',
    '- ケイ先生（who: "coach"）：サッカーのコーチもしている先生。やさしく、問いかけながら教える',
    '- ソラ（who: "kid"）：サッカーが好きな5年生。ときどき間違えたり、疑問を言ったりする',
    '',
    '書き方のルール:',
    '- サッカーの場面を例に使う（無理なら身近な場面）。5年生までに習う漢字だけを使い、1文は短く',
    '- 入試に出る大事な用語や知識は、会話やポイントの中ではっきり書く',
    '- question は、読みたくなる「なぜ？」「どうやって？」の問いを1つ。答えは本文を読むと分かるようにする',
    '- sections は6〜10個: 会話(talk) → 図(figure) → 会話 → 例題(example)×2 → ポイント(point)',
    '- talk は1つに2〜6行',
    '- figure は線分図・面積図・表・しくみの図など。SVGで描く。',
    '  <svg viewBox="0 0 600 H"> で始め、属性はシングルクォートで書く。文字は font-size 18 以上。',
    '  色は #1f8a4c #e8833a #333 #eef6f1 だけ。画像・リンク・スクリプトは使わない。キャラクターの絵は描かない',
    '- example は、問題文・解き方のステップ（3〜5個）・答え。数値の答えには check に検算の式（数字と + - * / ( ) だけ）',
    '- summary は「これだけ覚えればOK」の3行',
    '- try は自分で解く問題を2問（answer、数値なら check も）',
    '- answer は数値なら数字だけ（単位なし）。単位は unit に書く。format は「数値」「語句」「記述」',
    '',
    '出力はJSONのみ:',
    '{"title":"","goal":"","question":"","sections":[',
    ' {"type":"talk","lines":[{"who":"coach","text":""},{"who":"kid","text":""}]},',
    ' {"type":"figure","svg":"<svg viewBox=\'0 0 600 300\' xmlns=\'http://www.w3.org/2000/svg\'>…</svg>","caption":""},',
    ' {"type":"example","problem":"","steps":[""],"answer":"","unit":"","format":"数値","check":""},',
    ' {"type":"point","text":""}',
    '],"summary":["","",""],"try":[{"problem":"","answer":"","unit":"","format":"数値","check":""}]}',
  ].join('\n');
  return askJson_(prompt, 12000);
}

function verifyTextbook_(book) {
  const items = (book.sections || []).filter(s => s.type === 'example').concat(book.try || []);
  return { failed: items.filter(it => !verifyProblem_({ text: it.problem, answer: it.answer, format: it.format, check: it.check })).length };
}

function cleanTextbook_(book) {
  const ok = it => verifyProblem_({ text: it.problem, answer: it.answer, format: it.format, check: it.check });
  book.sections = (book.sections || []).filter(s => {
    if (s.type === 'example') return ok(s);
    if (s.type === 'figure') { s.svg = sanitizeSvg_(s.svg); return !!s.svg; }
    return s.type === 'talk' || s.type === 'point';
  });
  book.try = (book.try || []).filter(ok);
  book.summary = (book.summary || []).slice(0, 3);
  return book;
}

/** AIが描いたSVGから、スクリプトやリンクなどを取り除く */
function sanitizeSvg_(svg) {
  let s = String(svg || '').trim();
  if (!/^<svg[\s>]/i.test(s) || !/<\/svg>\s*$/i.test(s)) return '';
  return s
    .replace(/<\s*(script|foreignObject|iframe|image|use|a|style)\b[\s\S]*?<\/\s*\1\s*>/gi, '')
    .replace(/<\s*\/?\s*(script|foreignObject|iframe|image|use|a|style)\b[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(href|xlink:href)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

/* ===== 画面用 ===== */

function getTextbookList() {
  const today = today_();
  const m = loadMastery_();
  const todayNew = todayNewUnitIds_();
  return readRows_(sheet_(S3.SHEET_TEXTBOOK)).map(b => {
    const id = String(b['単元ID']);
    const u = m.map[id] || {};
    let tag = '', rank = 2;
    if (todayNew.indexOf(id) >= 0) { tag = 'きょう'; rank = 0; }
    else if (u['次の復習日'] && dstr_(u['次の復習日']) <= today && u['状態'] !== '未習') { tag = 'ふくしゅう'; rank = 1; }
    return { unitId: id, unitName: String(b['単元名']), subject: String(u['教科'] || ''), state: String(u['状態'] || '未習'), tag: tag, rank: rank };
  }).sort((a, b) => a.rank - b.rank || a.unitId.localeCompare(b.unitId));
}

function getTextbook(unitId) {
  const r = findTextbookRow_(unitId);
  if (!r) throw new Error('この単元の教科書はまだありません');
  const id = sheet_(S3.SHEET_TEXTBOOK).getRange(r, 4).getValue();
  return JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8'));
}

/** 今日のプリントで始めた新しい単元 */
function todayNewUnitIds_() {
  const prefix = 'P-' + today_().replace(/-/g, '');
  const ids = readRows_(sheet_(CONFIG.SHEET_PROBLEMS))
    .filter(r => String(r['プリントID']).indexOf(prefix) === 0 && r['種類'] === '新規')
    .map(r => String(r['単元ID']));
  return ids.filter((x, i) => ids.indexOf(x) === i);
}

function findTextbookRow_(unitId) {
  const sh = sheet_(S3.SHEET_TEXTBOOK);
  if (!sh || sh.getLastRow() < 2) return 0;
  const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  const i = ids.indexOf(String(unitId));
  return i < 0 ? 0 : i + 2;
}

function getTextbookFolder_() {
  const it = DriveApp.getFoldersByName(S3.FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(S3.FOLDER_NAME);
}

// ====================================================================
// Cards.gs
// ====================================================================
/**
 * 一問一答カード：細かな知識（用語・地名・しくみ・漢字・ことわざ・公式）を覚える
 * ・単元ごとに約10枚をAIが作る
 * ・iPadで「答えを見る」→「おぼえてた／まだ」。間隔をあけて出し直す（1→3→7→14→30→60日）
 */

const CARD_PROMPT_HINT = {
  算数: '公式・単位の換算・用語（例：「速さを求める式は？」→「道のり÷時間」）',
  理科: '用語・しくみ・実験の結果（例：「植物が日光で養分をつくるはたらきは？」→「光合成」）',
  社会: '用語・地名・数字・人物（例：「日本でいちばん長い川は？」→「信濃川」）',
  国語: '漢字の読み書き・ことわざや慣用句の意味・文法の用語',
};

function createCards_(unit) {
  const sh = sheet_(S4.SHEET_CARDS);
  const prompt = [
    '中学受験（土佐塾中）を目指す小学5年生の一問一答カードを作ってください。',
    '単元: ' + JSON.stringify({ 教科: unit.subject, 学年: unit.grade, 単元名: unit.unitName, メモ: unit.memo }),
    '枚数: ' + S4.CARDS_PER_UNIT,
    '内容の目安: ' + (CARD_PROMPT_HINT[unit.subject] || '入試に出る大事な知識'),
    '',
    'ルール:',
    '- 入試に出やすい知識を優先する。答えは短く（1〜10文字くらい）、1つに決まるものにする',
    '- 問いは1文。5年生が読める言葉で',
    '- 正しいかどうか自信がない知識は入れない（数字や年号は確実なものだけ）',
    '',
    '出力はJSONのみ: {"cards":[{"q":"","a":""}]}',
  ].join('\n');
  const data = askJson_(prompt, 3000);
  const today = today_();
  const base = unit.unitId + '-C' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'MMddHHmm');
  const rows = (data.cards || []).filter(c => c.q && c.a).map((c, i) => [
    base + '-' + (i + 1), unit.subject, unit.unitId, unit.unitName, c.q, c.a, 0, '', 0, 0, today,
  ]);
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  return rows.length;
}

function unitsWithCards_() {
  const set = {};
  readRows_(sheet_(S4.SHEET_CARDS)).forEach(c => { set[String(c['単元ID'])] = true; });
  return set;
}

/** 今日のカード：復習日が来たもの（最大30）＋新しいもの（最大10） */
function getDueCards() {
  const today = today_();
  const rows = readRows_(sheet_(S4.SHEET_CARDS));
  const due = rows.filter(c => c['次の復習日'] && dstr_(c['次の復習日']) <= today)
    .sort((a, b) => dstr_(a['次の復習日']).localeCompare(dstr_(b['次の復習日'])))
    .slice(0, S4.CARD_REVIEW_MAX);
  const fresh = rows.filter(c => !c['次の復習日']).slice(0, S4.CARD_NEW_PER_DAY);
  return due.concat(fresh).map(c => ({
    id: String(c['カードID']), subject: String(c['教科']), unitName: String(c['単元名']),
    q: String(c['問い']), a: String(c['答え']), isNew: !c['次の復習日'],
  }));
}

/** @param {{id:string, ok:boolean}[]} results */
function saveCardResults(results) {
  if (!results || !results.length) return { saved: 0 };
  const sh = sheet_(S4.SHEET_CARDS);
  const values = sh.getDataRange().getValues();
  const h = values[0];
  const c = n => h.indexOf(n);
  const byId = {};
  results.forEach(r => { byId[String(r.id)] = !!r.ok; });
  const today = today_();
  let saved = 0;
  for (let i = 1; i < values.length; i++) {
    const id = String(values[i][c('カードID')]);
    if (!(id in byId)) continue;
    const row = values[i];
    const stage = Number(row[c('段階')]) || 0;
    if (byId[id]) {
      row[c('段階')] = stage + 1;
      row[c('次の復習日')] = addDays_(today, S2.INTERVALS[Math.min(stage + 1, S2.INTERVALS.length - 1)]);
      row[c('正解回数')] = (Number(row[c('正解回数')]) || 0) + 1;
    } else {
      row[c('段階')] = 0;
      row[c('次の復習日')] = addDays_(today, 1);
      row[c('不正解回数')] = (Number(row[c('不正解回数')]) || 0) + 1;
    }
    sh.getRange(i + 1, 1, 1, row.length).setValues([row]);
    saved++;
  }
  return { saved: saved };
}

// ====================================================================
// Content.gs
// ====================================================================
/**
 * 1時間ごとに動く処理：教科書と一問一答カードを少しずつ作る
 * （GASは1回6分までなので、毎朝のプリント作成とは分けて、時間内にできる分だけ進める）
 *
 *  1. 今日始めた新しい単元の教科書
 *  2. 今日始めた新しい単元のカード
 *  3. すでに定着している単元のカード（1日3単元まで）
 */

function contentRun() {
  const started = Date.now();
  const timeLeft = () => S4.TIME_BUDGET_MS - (Date.now() - started);
  ensureAllSheets_();
  const units = loadUnits_();
  const info = id => {
    const u = units.find(x => String(x['単元ID']) === id) || {};
    return { unitId: id, unitName: u['単元名'], subject: u['教科'], grade: u['学年'], memo: u['メモ'] || '' };
  };
  const done = [];

  const todayNew = todayNewUnitIds_();
  for (let i = 0; i < todayNew.length; i++) {
    if (timeLeft() < 150000) return done;
    if (ensureTextbook_(info(todayNew[i]))) done.push('教科書:' + todayNew[i]);
  }

  let have = unitsWithCards_();
  for (let i = 0; i < todayNew.length; i++) {
    if (timeLeft() < 60000) return done;
    if (!have[todayNew[i]]) { createCards_(info(todayNew[i])); done.push('カード:' + todayNew[i]); }
  }

  const props = PropertiesService.getScriptProperties();
  const key = 'backfill_' + today_();
  let count = Number(props.getProperty(key)) || 0;
  have = unitsWithCards_();
  const m = loadMastery_();
  const targets = m.list.filter(u => ['定着中', '完全理解', '学習中'].indexOf(u['状態']) >= 0 && !have[String(u['単元ID'])]);
  for (let i = 0; i < targets.length && count < S4.BACKFILL_PER_DAY; i++) {
    if (timeLeft() < 60000) break;
    createCards_(info(String(targets[i]['単元ID'])));
    count++;
    props.setProperty(key, String(count));
    done.push('カード:' + targets[i]['単元ID']);
  }
  return done;
}

// ====================================================================
// Home.gs
// ====================================================================
/** iPadの「きょう」画面に出す情報 */

function getHome() {
  const today = today_();
  const sets = getSets();
  const daily = sets.filter(x => !x.extra).pop() || null;
  const extras = sets.filter(x => x.extra);
  const m = loadMastery_();
  const newUnits = todayNewUnitIds_().map(id => {
    const u = m.map[id] || {};
    return { unitId: id, unitName: String(u['単元名'] || id), subject: String(u['教科'] || ''), hasBook: !!findTextbookRow_(id) };
  });
  const pts = getPoints();
  const masu = getMasu();
  return {
    today: today,
    phase: today <= S2.PHASE1_END ? 1 : 2,
    daily: daily,                                   // 今日のノルマ
    extras: { count: extras.length, done: extras.filter(x => x.submitted).length, max: EXTRA.MAX_SETS_PER_DAY,
      open: (extras.filter(x => !x.submitted)[0] || {}).id || '' },
    newUnits: newUnits,
    cardsDue: getDueCards().length,
    masu: { op: masu.problem.op, r1: masu.r1, r2: masu.r2 },
    points: { balance: pts.balance, today: pts.today, cost: pts.cost, rewardName: pts.rewardName, pending: pts.pending },
    progress: progress_(),
  };
}

// ====================================================================
// Menu.gs
// ====================================================================
/** スプレッドシートのメニュー・初期設定・自動実行 */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('家庭学習')
    .addItem('① 初期設定（シート作成＋単元一覧）', 'setup')
    .addItem('② 自動実行をオンにする（毎朝のセット＋毎時の教材づくり）', 'installTriggers')
    .addSeparator()
    .addItem('今日のセット（ノルマ）を今すぐ作る', 'menuRunNow')
    .addItem('教科書・カードづくりを今すぐ進める', 'menuContentNow')
    .addItem('教科書を作る・作り直す（単元IDを指定）', 'menuMakeTextbook')
    .addToUi();
}

function setup() {
  ensureAllSheets_();
  const n = seedUnits_();
  saveMastery_(loadMastery_());
  getFolder_();
  const hasToken = !!PropertiesService.getScriptProperties().getProperty('APP_TOKEN');
  SpreadsheetApp.getUi().alert('初期設定が終わりました。\n単元一覧：' + n + '単元を登録・更新しました。' +
    (hasToken ? '' : '\n\n※ スクリプトプロパティに APP_TOKEN（合言葉）を設定してください。'));
}

function installTriggers() {
  ScriptApp.getProjectTriggers()
    .filter(t => ['dailyRun', 'contentRun'].indexOf(t.getHandlerFunction()) >= 0)
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('dailyRun').timeBased().atHour(S2.RUN_HOUR).everyDays(1).inTimezone('Asia/Tokyo').create();
  ScriptApp.newTrigger('contentRun').timeBased().everyHours(1).create();
  ss_().toast('毎朝' + S2.RUN_HOUR + '時ごろに今日のセット、1時間ごとに教科書・カードづくりが動きます');
}

function menuRunNow() {
  SpreadsheetApp.getUi().alert(dailyRun(true).message);
}

function menuContentNow() {
  const done = contentRun();
  SpreadsheetApp.getUi().alert(done.length ? '作成しました：\n' + done.join('\n') : '今は作るものがありません');
}

function menuMakeTextbook() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt('教科書を作る', '単元IDを入力（例：M5-02）', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const id = res.getResponseText().trim();
  const u = loadUnits_().find(r => String(r['単元ID']) === id);
  if (!u) { ui.alert('単元一覧に ' + id + ' がありません'); return; }
  const r = createTextbook_({ unitId: id, unitName: u['単元名'], subject: u['教科'], memo: u['メモ'] || '' });
  ui.alert('「' + u['単元名'] + '」の教科書を作りました。' + (r.dropped ? '\n検算が合わなかった例題を' + r.dropped + '問はずしています。' : ''));
}

// ====================================================================
// Api.gs
// ====================================================================
/**
 * iPadの画面（GitHub Pages）から呼ばれるAPI
 *
 * 画面からは POST（Content-Type: text/plain）でJSONを送る：
 *   { "action": "home", "token": "合言葉", ... }
 * 返事は { "ok": true, "data": ... } か { "ok": false, "error": "..." }
 */

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (!p.action) return json_({ ok: true, data: '家庭学習API は動いています' });
  return handle_(p);
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'リクエストを読み取れませんでした' });
  }
  return handle_(req);
}

function handle_(req) {
  try {
    checkToken_(req.token);
    const routes = {
      ping: () => 'ok',
      home: () => getHome(),
      sets: () => getSets(),
      set: () => getSet(req.printId),
      submit: () => submitAnswer(req.printId, req.images, req.choices),
      extra: () => extraSet(),
      explain: () => explainProblem(req.problemId),
      points: () => getPoints(),
      redeem: () => redeemPoints(),
      masu: () => getMasu(),
      masuSave: () => saveMasu(req.round, req.seconds, req.correct),
      textbooks: () => getTextbookList(),
      textbook: () => getTextbook(req.unitId),
      cards: () => getDueCards(),
      cardResults: () => saveCardResults(req.results),
    };
    const fn = routes[req.action];
    if (!fn) throw new Error('知らない操作です: ' + req.action);
    return json_({ ok: true, data: fn() });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function checkToken_(token) {
  const want = PropertiesService.getScriptProperties().getProperty('APP_TOKEN');
  if (!want) throw new Error('GASのスクリプトプロパティに APP_TOKEN が設定されていません');
  if (String(token || '') !== want) throw new Error('合言葉がちがいます');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
