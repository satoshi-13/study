/**
 * 週1回の振り返りエージェント（自分の教え方を、結果を見て直す）
 *
 *  1. 直近4週間の記録から「何が効いたか」を数字で出す
 *     ・説明の仕方ごとに、そのあと解けたか（ときなおし・似た問題）
 *     ・答え方（選択／数値／語句／記述）ごとの正答率と、あわてた答えの数
 *     ・新しい単元を始めた日の正答率（教科書がわかりやすかったか）
 *     ・「まだわからない」で多かったところ
 *  2. 数字をもとに、AIが教科ごとの「教え方メモ」を書き直す
 *  3. 次の週から、教科書・問題・解説・言い換えを作るときに、毎回このメモを読ませる
 *  4. 何を変えたかを親にメールする。親は「状態」を「取り消し」にすれば止められる
 *
 * AIが変えてよいのは「教え方メモ」と「説明の仕方の順番」だけ。コード・採点・ポイントには触らない。
 */

function reflectRun() {
  ensureAllSheets_();
  const week = weekStart_(today_());
  const stats = reflectStats_();
  const statText = statsText_(stats);
  const current = activeMemos_();

  // 説明の仕方の順番は、数字だけで決める（AIの判断を通さない）
  PropertiesService.getScriptProperties().setProperty('styleRank', JSON.stringify(stats.styleRank));

  if (stats.total < REFLECT.MIN_LOGS) {
    appendByHeader_(sheet_(REFLECT.SHEET_REPORT), { 週: week, 日付: today_(), 数字のまとめ: statText, AIの振り返り: '答えが' + stats.total + '問と少ないので、今週は教え方メモを変えませんでした。' });
    return { changed: false, message: 'データが少ないので変更なし' };
  }

  const prompt = [
    'あなたは、小学5年生（土佐塾中学校を目指して家庭学習中）の教え方を毎週見直す先生です。',
    '直近4週間の記録の数字と、いまの「教え方メモ」を見て、来週からのメモを書き直してください。',
    '',
    '■ 数字',
    statText,
    '',
    '■ いまの教え方メモ',
    current.length ? current.map(m => m.subject + '：' + m.text).join('\n') : '（まだありません）',
    '',
    'ルール:',
    '- メモは、教科書・問題・解説を作るAIへの指示として使われる。具体的に、短く書く（例：「算数は、文章題の前に線分図を必ず1つ入れる」）',
    '- 数字で根拠がある（回数' + REFLECT.MIN_N + '回以上）ことだけを書く。根拠が弱いことは書かない。根拠は evidence に数字で書く',
    '- いまのメモで、数字がよくなっているものは残す。悪くなっている、または根拠がなくなったものは消す',
    '- 教科ごとに3行まで。subject は「算数」「国語」「理科」「社会」「全体」のどれか',
    '- やさしくしすぎて入試レベルから離れる指示、問題数を減らす指示、ヒントを増やして楽をさせる指示は書かない',
    '- summary は親向けに、今週わかったことと変えたことを3〜5文で',
    '',
    '出力はJSONのみ: {"memos":[{"subject":"算数","text":"","evidence":""}],"summary":""}',
  ].join('\n');
  const out = askJson_(prompt, 3000, CONFIG.MODELS.judge);
  const subjects = ['算数', '国語', '理科', '社会', '全体'];
  const memos = (out.memos || []).filter(m => m && m.text && subjects.indexOf(m.subject) >= 0).slice(0, 15);

  // いまのメモを「古い」にして、新しいメモを「有効」で入れる（取り消しにしたものはそのまま）
  const sh = sheet_(REFLECT.SHEET_MEMO);
  const v = sh.getDataRange().getValues();
  const st = v[0].indexOf('状態');
  for (let i = 1; i < v.length; i++) if (v[i][st] === '有効') sh.getRange(i + 1, st + 1).setValue('古い');
  appendRowsByHeader_(sh, memos.map(m => ({ 週: week, 教科: m.subject, メモ: m.text, 根拠: m.evidence || '', 状態: '有効' })));
  appendByHeader_(sheet_(REFLECT.SHEET_REPORT), { 週: week, 日付: today_(), 数字のまとめ: statText, AIの振り返り: out.summary || '' });

  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '【家庭学習】今週の振り返りと、来週からの教え方', [
    out.summary || '',
    '',
    '■ 来週からの教え方メモ（教科書・問題・解説を作るときに毎回使います）',
    memos.length ? memos.map(m => '・' + m.subject + '：' + m.text + '（根拠：' + (m.evidence || '-') + '）').join('\n') : '・メモなし',
    '',
    '■ 効きやすい説明の順番（数字で決めました）',
    Object.keys(stats.styleRank).map(k => '・' + k + '：' + stats.styleRank[k].join(' → ')).join('\n') || '・まだ決められるだけの記録がありません',
    '',
    '■ 数字のまとめ',
    statText,
    '',
    '■ 合わないメモがあったら',
    'スプレッドシートの「教え方メモ」で、その行の「状態」を「取り消し」にすると、次の問題づくりから使われません。',
    '全部を先週のメモに戻すときは、メニュー「家庭学習 → 教え方メモを先週に戻す」を押してください。',
    ss_().getUrl(),
  ].join('\n'));
  return { changed: true, message: 'メモ ' + memos.length + '件' };
}

/** 直近4週間の数字 */
function reflectStats_() {
  const from = addDays_(today_(), -REFLECT.DAYS);
  const probById = {};
  readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).forEach(p => { probById[String(p['問題ID'])] = p; });
  const logs = readRows_(sheet_(CONFIG.SHEET_LOG)).filter(r => (r['判定'] === '○' || r['判定'] === '×') && dstr_(r['日時']) >= from);

  const tally = () => ({ n: 0, ok: 0 });
  const add = (t, ok) => { t.n++; if (ok) t.ok++; };
  const byKind = {}, byFormat = {}, rushed = {}, newUnit = {};

  // 解説の記録：問題文から、どの説明の仕方で教えたかを引けるようにする
  const styleOf = {};
  readRows_(sheet_(S2.SHEET_EXPLAIN)).forEach(e => { styleOf[String(e['単元ID']) + '|' + String(e['問題文'])] = String(e['説明の仕方'] || ''); });
  const styleTally = {};
  const addStyle = (subject, style, ok) => {
    if (!style) return;
    styleTally[subject] = styleTally[subject] || {};
    styleTally[subject][style] = styleTally[subject][style] || tally();
    add(styleTally[subject][style], ok);
  };

  logs.forEach(r => {
    const p = probById[String(r['問題ID'])] || {};
    const subject = String(p['教科'] || '不明');
    const kind = String(p['種類'] || '');
    const format = String(p['答えの形式'] || '');
    const ok = r['判定'] === '○';
    const k1 = subject + '・' + kind, k2 = subject + '・' + format;
    add(byKind[k1] = byKind[k1] || tally(), ok);
    add(byFormat[k2] = byFormat[k2] || tally(), ok);
    if (r['手抜き']) rushed[format] = (rushed[format] || 0) + 1;
    if (kind === '新規') {
      const k3 = subject + '・' + String(p['単元名']);
      add(newUnit[k3] = newUnit[k3] || tally(), ok);
    }
    // ときなおし：前の日に読んだ解説の仕方が効いたか
    if (kind === '解き直し') addStyle(subject, styleOf[String(p['単元ID']) + '|' + String(p['問題文'])], ok);
  });

  // 「まだわからない」の言い換えのあと、似た問題が解けたか
  const reasons = {};
  readRows_(sheet_(STUCK.SHEET)).filter(r => dstr_(r['日時']) >= from).forEach(r => {
    reasons[r['どこが']] = (reasons[r['どこが']] || 0) + 1;
    if (r['結果'] === 'わかった' || r['結果'] === 'まだ') addStyle(String(r['教科']), String(r['説明の仕方']), r['結果'] === 'わかった');
  });

  // 説明の仕方の順番：回数が足りるものを正答率の高い順に。足りないものは後ろ
  const styleRank = {};
  Object.keys(styleTally).forEach(subject => {
    const t = styleTally[subject];
    const enough = Object.keys(t).filter(s => t[s].n >= REFLECT.MIN_N && STUCK.STYLES.indexOf(s) >= 0)
      .sort((a, b) => t[b].ok / t[b].n - t[a].ok / t[a].n);
    if (enough.length >= 2) styleRank[subject] = enough;
  });

  return { total: logs.length, byKind: byKind, byFormat: byFormat, rushed: rushed, newUnit: newUnit, styleTally: styleTally, reasons: reasons, styleRank: styleRank };
}

function statsText_(s) {
  const pct = t => Math.round(t.ok / t.n * 100) + '%（' + t.n + '問）';
  const lines = ['見た答え：' + s.total + '問（直近' + REFLECT.DAYS + '日）'];
  const block = (title, obj) => {
    const keys = Object.keys(obj).filter(k => obj[k].n).sort();
    if (keys.length) lines.push(title, keys.map(k => '  ' + k + '：' + pct(obj[k])).join('\n'));
  };
  block('■ 問題の種類ごとの正答率', s.byKind);
  block('■ 答え方ごとの正答率', s.byFormat);
  const weakNew = Object.keys(s.newUnit).filter(k => s.newUnit[k].n >= 3).sort((a, b) => s.newUnit[a].ok / s.newUnit[a].n - s.newUnit[b].ok / s.newUnit[b].n).slice(0, 5);
  if (weakNew.length) lines.push('■ 始めた日の正答率が低かった単元（教科書が合っていない可能性）', weakNew.map(k => '  ' + k + '：' + pct(s.newUnit[k])).join('\n'));
  const st = [];
  Object.keys(s.styleTally).forEach(sub => Object.keys(s.styleTally[sub]).forEach(style => st.push('  ' + sub + '・' + style + '：そのあと解けた ' + pct(s.styleTally[sub][style]))));
  if (st.length) lines.push('■ 説明の仕方ごとの効き目', st.join('\n'));
  const rk = Object.keys(s.rushed);
  if (rk.length) lines.push('■ あわてた答え：' + rk.map(k => k + ' ' + s.rushed[k] + '回').join('、'));
  const rs = Object.keys(s.reasons);
  if (rs.length) lines.push('■ 「まだわからない」で選んだところ：' + rs.map(k => k + ' ' + s.reasons[k] + '回').join('、'));
  return lines.join('\n');
}

/** いま有効な教え方メモ */
function activeMemos_() {
  return readRows_(sheet_(REFLECT.SHEET_MEMO)).filter(r => r['状態'] === '有効' && r['メモ'])
    .map(r => ({ subject: String(r['教科']), text: String(r['メモ']) }));
}

/** 生成AIに渡す教え方メモ（その教科と「全体」） */
function teachingMemo_(subjects) {
  const want = [].concat(subjects || []).map(String);
  let memos;
  try { memos = activeMemos_(); } catch (e) { return ''; }
  return memos.filter(m => m.subject === '全体' || want.indexOf(m.subject) >= 0)
    .map(m => '- ' + (m.subject === '全体' ? '' : m.subject + '：') + m.text).join('\n');
}

/** メニュー：教え方メモを先週の分に戻す */
function revertTeachingMemo() {
  const sh = sheet_(REFLECT.SHEET_MEMO);
  const v = sh.getDataRange().getValues();
  const h = v[0];
  const st = h.indexOf('状態'), wk = h.indexOf('週');
  const weeks = v.slice(1).filter(r => r[st] === '古い').map(r => dstr_(r[wk])).sort();
  const prev = weeks[weeks.length - 1];
  for (let i = 1; i < v.length; i++) {
    if (v[i][st] === '有効') sh.getRange(i + 1, st + 1).setValue('取り消し');
    else if (prev && v[i][st] === '古い' && dstr_(v[i][wk]) === prev) sh.getRange(i + 1, st + 1).setValue('有効');
  }
  return prev ? prev + ' の週のメモに戻しました' : '戻せる先週のメモがないので、メモなしにしました';
}
