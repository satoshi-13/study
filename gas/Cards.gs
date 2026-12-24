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
    '中学受験（土佐塾中）を目指す' + kidLabel_() + 'の一問一答カードを作ってください。',
    '単元: ' + JSON.stringify({ 教科: unit.subject, 学年: unit.grade, 単元名: unit.unitName, メモ: unit.memo }),
    '枚数: ' + S4.CARDS_PER_UNIT,
    '内容の目安: ' + (CARD_PROMPT_HINT[unit.subject] || '入試に出る大事な知識'),
    '',
    'ルール:',
    '- 入試に出やすい知識を優先する。答えは短く（1〜10文字くらい）、1つに決まるものにする',
    '- 問いは1文。' + kidLabel_() + 'が読める言葉で',
    '- 正しいかどうか自信がない知識は入れない（数字や年号は確実なものだけ）',
    '',
    '出力はJSONのみ: {"cards":[{"q":"","a":""}]}',
  ].join('\n');
  const data = askJson_(prompt, 3000, CONFIG.MODELS.cards);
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
