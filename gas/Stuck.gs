/**
 * 「まだわからない」のときの3段階
 *
 *  ① 言い方を変えて、もう一度説明する（1問につき2回まで）
 *     説明のすぐあとに「似た問題」を1問出して、自分で解けたら「わかった」
 *  ② 2回言い換えても解けなかったら、根っこの単元をさがして数日特訓。元の問題は特訓のあとまで保留
 *  ③ 親にメールでバトンをわたす（次の朝のメールにも、親が「済」と書くまで載せる）
 *
 * 楽をさせない決まり
 *  ・答えを出して×になった問題でしか押せない
 *  ・言い換えの説明でも答えは書かない。似た問題を解かないと次の説明は出ない
 *  ・似た問題はポイントなし（ポイントは減らない）
 */

/** ① 言い方を変えた説明＋似た問題 */
function stuckHelp(problemId, reason) {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) throw new Error('いま説明を作っているよ。ちょっと待ってね');
  try {
    return makeStuckHelp_(String(problemId || ''), String(reason || 'ぜんぶ'));
  } finally {
    lock.releaseLock();
  }
}

function makeStuckHelp_(problemId, reason) {
  const p = readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).find(r => String(r['問題ID']) === problemId);
  if (!p) throw new Error('問題が見つかりません');
  const logs = readRows_(sheet_(CONFIG.SHEET_LOG)).filter(r => String(r['問題ID']) === problemId);
  const last = logs[logs.length - 1];
  if (!last || last['判定'] !== '×') throw new Error('答えを出して、まちがえた問題で使えるよ');

  const rows = stuckRows_(problemId);
  if (rows.some(r => !r['結果'])) throw new Error('先に「似た問題」をといてみよう。とけたら次に進めるよ');
  if (rows.length >= STUCK.MAX_REPHRASE) throw new Error('ちがう説明は2回までだよ。おうちの人と一緒に見てみよう');
  const step = rows.length + 1;

  // 最初の解説（「解説を見る」で作ったもの）と、これまでの言い換え
  const first = readRows_(sheet_(S2.SHEET_EXPLAIN)).filter(r => String(r['問題ID']) === problemId).pop() || {};
  const used = [first['説明の仕方']].concat(rows.map(r => r['説明の仕方'])).filter(Boolean).map(String);
  const style = pickStyle_(String(p['教科'] || ''), used, reason);
  const reasonText = STUCK.REASONS.indexOf(reason) >= 0 ? reason : 'ぜんぶ';
  const memo = teachingMemo_(String(p['教科'] || ''));

  const prompt = [
    '' + kidLabel_() + 'が、問題を間違えて解説を読んだけれど「まだわからない」と言っています。説明のしかたを変えて、もう一度教えてください。',
    JSON.stringify({
      教科: p['教科'], 単元: p['単元名'], 問題文: p['問題文'], 正答: String(p['正答']),
      子どもの答え: last['読み取った答え'] || '', 間違いの種類: last['間違いの種類'] || '',
      最初の解説: String(first['解説'] || ''), これまでの言い換え: rows.map(r => String(r['説明'])),
      わからないところ: reasonText, 今回の説明の仕方: style, 何回目: step,
    }),
    memo ? 'この子への教え方メモ（これまでの結果から。必ず守る）:\n' + memo : '',
    '',
    'ルール:',
    '- 「今回の説明の仕方」で書く。最初の解説・これまでの言い換えと同じ言い方はしない',
    '- 「わからないところ」に一番ていねいに答える。「ぜんぶ」なら、問題が何をきいているかから始める',
    '- 2回目は、数をもっと小さくしたり、ひとつ前の考え方にもどったりして、もっとやさしくする',
    '- 答えの数字や答えの言葉そのものは書かない。最後は「さあ、似た問題でためしてみよう」で終える',
    '- 250字以内。やさしい言葉で、' + kanjiRule_() + '。責める言い方はしない',
    '- 説明の仕方が「図をイメージして」のときだけ、svg に図を1つ描いてよい（いらなければ空）。',
    '  <svg viewBox="0 0 600 H" xmlns="http://www.w3.org/2000/svg"> で始め、属性はシングルクォート、文字は font-size 18 以上、',
    '  色は #1f8a4c #e8833a #333 #eef6f1 だけ。画像・リンク・スクリプトは使わない。図に答えの数字は書かない',
    '- check は同じ考え方の「似た問題」を1問。元の問題とは数字や場面を変え、元の問題より少しやさしくする',
    '  format は「数値」か「選択」だけ（子どもがアプリでその場で答える）。',
    '  数値：answer は数字だけ（単位なし、分数は 3/4）、check に答えを計算する式（数字と + - * / ( ) だけ）。',
    '  選択：choices は4つ、answer は choices の中の正しいものと一字一句同じ',
    '',
    '出力はJSONのみ: {"text":"","svg":"","check":{"text":"","answer":"","format":"数値","check":"","choices":[]}}',
  ].filter(x => x !== '').join('\n');

  let out = askJson_(prompt, 3000, CONFIG.MODELS.explain);
  let check = normalizeCheck_(out.check);
  if (!check) {
    // 似た問題の検算が合わなかったら、もう一度だけ作り直す
    const again = askJson_(prompt + '\n\n（前回の似た問題は検算が合いませんでした。check の式と answer を必ず一致させてください）', 3000, CONFIG.MODELS.explain);
    if (again && again.text) { out = again; check = normalizeCheck_(again.check); }
  }
  if (!out || !out.text) throw new Error('説明を作れませんでした。もう一度おしてみてね');

  const id = problemId + '-S' + step;
  appendByHeader_(sheet_(STUCK.SHEET), {
    ID: id, 日時: new Date(), 問題ID: problemId, 単元ID: p['単元ID'], 単元名: p['単元名'], 教科: p['教科'], 回: step,
    どこが: reasonText, 説明の仕方: style, 説明: out.text,
    確認問題: check ? check.text : '', 確認の正答: check ? check.answer : '', 確認の形式: check ? check.format : '',
    確認の選択肢: check && check.choices.length ? JSON.stringify(check.choices) : '',
    // 似た問題を作れなかったときは、確かめなしで次の説明へ進めるようにしておく
    結果: check ? '' : '確認なし',
  });

  return {
    id: id, step: step, maxStep: STUCK.MAX_REPHRASE, style: style, text: String(out.text),
    svg: style === '図をイメージして' ? sanitizeSvg_(out.svg) : '',
    check: check ? { text: check.text, format: check.format, choices: check.choices } : null,
  };
}

function normalizeCheck_(c) {
  if (!c || !c.text) return null;
  const format = c.format === '選択' ? '選択' : '数値';
  const q = { text: String(c.text), answer: String(c.answer), format: format, check: c.check, choices: format === '選択' ? (c.choices || []).map(String) : [] };
  if (!verifyProblem_(q)) return null;
  if (format === '数値' && normalizeNum_(q.answer) === null) return null;
  return q;
}

/** その子に効きやすい説明の仕方から、まだ使っていないものを選ぶ */
function pickStyle_(subject, used, reason) {
  const ranked = styleRank_(subject);
  // 「言葉・用語」がわからないときは、言葉の意味からの説明を先にする
  const order = reason === '言葉・用語' ? ['言葉の意味から'].concat(ranked) : ranked;
  return order.find(s => used.indexOf(s) < 0) || order[0];
}

/** 毎週の振り返りで決めた「効きやすい説明の仕方」の順番（なければ決まった順） */
function styleRank_(subject) {
  try {
    const all = JSON.parse(childProps_().getProperty('styleRank') || '{}');
    const r = (all[subject] || []).filter(s => STUCK.STYLES.indexOf(s) >= 0);
    return r.concat(STUCK.STYLES.filter(s => r.indexOf(s) < 0));
  } catch (e) {
    return STUCK.STYLES.slice();
  }
}

/** 似た問題の答え合わせ */
function stuckAnswer(id, answer) {
  const sh = sheet_(STUCK.SHEET);
  const v = sh.getDataRange().getValues();
  const h = v[0];
  const c = name => h.indexOf(name);
  const i = v.findIndex((row, k) => k > 0 && String(row[c('ID')]) === String(id));
  if (i < 0) throw new Error('記録が見つかりません');
  const row = v[i];
  if (row[c('結果')]) throw new Error('この問題はもう答えたよ');

  const format = String(row[c('確認の形式')]);
  const want = String(row[c('確認の正答')]);
  const ok = format === '選択' ? String(answer) === want : normalizeNum_(answer) !== null && normalizeNum_(answer) === normalizeNum_(want);
  const step = Number(row[c('回')]) || 1;
  sh.getRange(i + 1, c('子どもの答え') + 1).setValue(String(answer));
  sh.getRange(i + 1, c('結果') + 1).setValue(ok ? 'わかった' : 'まだ');

  if (ok) return { ok: true, answer: want, next: 'done' };
  if (step < STUCK.MAX_REPHRASE) return { ok: false, answer: want, next: 'again' };

  // ②③ 2回目でも解けなかった：根っこの特訓＋元の問題は保留＋親へ
  const esc = escalateStuck_(String(row[c('問題ID')]));
  sh.getRange(i + 1, c('親確認') + 1).setValue('待ち');
  sh.getRange(i + 1, c('保留') + 1).setValue('保留中');
  sh.getRange(i + 1, c('再出題日') + 1).setValue(esc.until);
  return { ok: false, answer: want, next: 'parent', rootName: esc.rootName, until: esc.until };
}

/** 根っこの単元をさがして特訓を入れ、親にメールする */
function escalateStuck_(problemId) {
  const p = readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).find(r => String(r['問題ID']) === problemId) || {};
  const tries = stuckRows_(problemId);
  const units = loadUnits_();
  const me = units.find(u => String(u['単元ID']) === String(p['単元ID'])) || {};
  const grade = Number(me['学年']) || 5;
  const candidates = units.filter(u => (Number(u['学年']) || 5) <= grade)
    .map(u => ({ id: u['単元ID'], 教科: u['教科'], 学年: u['学年'], 名前: u['単元名'] }));

  let root = null;
  try {
    const r = askJson_([
      '' + kidLabel_() + 'が、次の問題を説明を3回聞いてもまだ解けません。土台になっている前の単元が抜けている可能性があります。',
      JSON.stringify({ 単元: p['単元名'], 問題文: p['問題文'], 正答: String(p['正答']), わからないところ: tries.map(t => t['どこが']), 似た問題での答え: tries.map(t => t['子どもの答え'] + '（正答 ' + t['確認の正答'] + '）') }),
      '単元一覧: ' + JSON.stringify(candidates),
      '',
      'ルール：一番の原因になっていそうな単元を単元一覧の id から1つ選ぶ（同じ単元でもよい）。reason は親向けに1〜2文。',
      '出力はJSONのみ: {"rootUnitId":"","reason":""}',
    ].join('\n'), 800, CONFIG.MODELS.judge);
    if (r && candidates.some(u => u.id === r.rootUnitId)) root = r;
  } catch (e) {
    console.error('根っこさがし: ' + e);
  }
  if (!root) root = { rootUnitId: String(p['単元ID']), reason: 'この単元の基本にもどって練習します。' };

  const rootName = (candidates.find(u => u.id === root.rootUnitId) || {}).名前 || p['単元名'];
  const until = addDays_(today_(), STUCK.ROOT_DAYS - 1);
  appendByHeader_(sheet_('つまずき分析'), { 日付: today_(), 根っこの単元ID: root.rootUnitId, 単元名: rootName, 理由: '【わからない3回】' + root.reason, 終了日: until });
  const again = addDays_(until, 1);

  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), mailTag_() + 'ここで止まっています（一緒に見てあげてください）', [
    '説明を3回（最初の解説＋言い換え2回）読んでも、似た問題が解けませんでした。5分だけ一緒に見てあげてください。',
    '',
    '■ 問題（' + p['教科'] + '「' + p['単元名'] + '」）',
    String(p['問題文']),
    '正答：' + p['正答'],
    '',
    '■ わからないと言ったところ：' + tries.map(t => t['どこが']).join('、'),
    '■ 試した説明の仕方：' + tries.map(t => t['説明の仕方']).join('、'),
    '',
    '■ これからのこと',
    '根っこの単元「' + rootName + '」を ' + until + ' まで毎日のセットで特訓します。',
    root.reason,
    '元の問題は ' + again + ' に、もう一度「ときなおし」で出します。',
    '',
    '一緒に見終わったら、スプレッドシートの「わからない記録」の「親確認」を「済」にしてください。',
    ss_().getUrl(),
  ].join('\n'));
  return { rootName: rootName, until: again };
}

function stuckRows_(problemId) {
  return readRows_(sheet_(STUCK.SHEET)).filter(r => String(r['問題ID']) === String(problemId));
}

/** 保留中の問題ID（再出題日がまだ来ていないもの） */
function heldProblemIds_(today) {
  const ids = {};
  readRows_(sheet_(STUCK.SHEET)).forEach(r => {
    if (r['保留'] === '保留中' && dstr_(r['再出題日']) > today) ids[String(r['問題ID'])] = true;
  });
  return ids;
}

/** 再出題日が来た保留の問題を「ときなおし」に戻す */
function releaseHeld_(today) {
  const sh = sheet_(STUCK.SHEET);
  const v = sh.getDataRange().getValues();
  if (v.length < 2) return [];
  const h = v[0];
  const c = name => h.indexOf(name);
  const probById = {};
  readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).forEach(p => { probById[String(p['問題ID'])] = p; });
  const lastLog = {};
  readRows_(sheet_(CONFIG.SHEET_LOG)).forEach(r => { lastLog[String(r['問題ID'])] = r; });
  const out = [];
  for (let i = 1; i < v.length; i++) {
    if (v[i][c('保留')] !== '保留中' || dstr_(v[i][c('再出題日')]) > today) continue;
    const pid = String(v[i][c('問題ID')]);
    const p = probById[pid];
    sh.getRange(i + 1, c('保留') + 1).setValue('再出題済み');
    if (!p) continue;
    const l = lastLog[pid] || {};
    out.push({
      problemId: pid, unitId: String(p['単元ID']), unitName: p['単元名'], subject: p['教科'] || '',
      text: p['問題文'] || '', answer: String(p['正答']), format: p['答えの形式'] || '数値', choices: parseChoices_(p['選択肢']),
      childAnswer: l['読み取った答え'] || '', errorType: l['間違いの種類'] || '', comment: l['AIコメント'] || '',
    });
  }
  return out;
}

/** 朝のメールに載せる「止まっている問題」 */
function stuckMailLines_() {
  const wait = readRows_(sheet_(STUCK.SHEET)).filter(r => r['親確認'] === '待ち');
  if (!wait.length) return [];
  const lines = ['■ 止まっている問題（一緒に見てあげてください。見たら「わからない記録」の親確認を「済」に）'];
  wait.slice(-5).forEach(r => lines.push('・' + r['教科'] + '「' + r['単元名'] + '」 わからないところ：' + r['どこが']));
  return lines.concat(['']);
}
