/**
 * 毎朝の処理：答案を理解度に反映 → 今日の単元を選ぶ → 問題を作って検算 → プリントを作って送る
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
  explains.forEach(e => items.push({ kind: '解き直し', subject: e.subject, unitId: e.unitId, unitName: e.unitName, text: e.text, answer: e.answer, format: e.format }));
  ['復習', '演習', '新規'].forEach(kind => {
    generated.filter(g => g.kind === kind).forEach(g => g.problems.forEach(p => items.push({
      kind: kind, subject: g.subject, unitId: g.unitId, unitName: g.unitName, text: p.text, answer: String(p.answer), format: p.format || '数値',
    })));
  });

  if (!items.length) {
    const msg = '今日は出す問題がありませんでした（単元一覧と理解度を確認してください）';
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '【家庭学習】今日のプリントはありません', msg);
    return { message: msg };
  }

  writeProblems_(printId, items);
  const pdf = buildDailyDoc_(printId, today, items, explains, generated.filter(g => g.kind === '新規'));
  sendPrint_(printId, pdf, items, generated);
  return { message: printId + ' を作成してメールで送りました（' + items.length + '問）' };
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
        unitId: unitId, unitName: row[c('単元名')], subject: p['教科'] || '',
        text: p['問題文'] || '', answer: String(row[c('正答')]), format: p['答えの形式'] || '数値',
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
  const levels = { 復習: '基本〜標準', 新規: '基本から少しずつ標準へ', 演習: '入試の標準〜やや難（土佐塾中の入試を意識）' };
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
    '- 問題文に、答えの単位を書く（例：「何円ですか」）',
    '- answer：数値の問題は数字だけ（単位なし、分数は 3/4）。語句・記述は模範解答',
    '- format：「数値」「語句」「記述」のどれか',
    '- 数値の問題には check に、答えを計算する式を書く。使ってよいのは数字と + - * / ( ) だけ（例: 120*0.3）',
    '- サッカーや小学生の身近な場面を、ときどき使う',
    '',
    '出力はJSONのみ:',
    '{"units":[{"unitId":"","intro":"","problems":[{"text":"","answer":"","format":"数値","check":""}]}]}',
  ].join('\n');

  const data = askJson_(prompt, 8000);
  const out = {};
  (data.units || []).forEach(u => {
    out[u.unitId] = (u.problems || []).filter(verifyProblem_);
    if (u.intro) out['__intro__' + u.unitId] = u.intro;
  });
  return out;
}

/** 数値の問題は、検算の式を計算して答えと一致するものだけ使う */
function verifyProblem_(p) {
  if (!p || !p.text || p.answer === undefined || p.answer === null || p.answer === '') return false;
  if ((p.format || '数値') !== '数値') return true;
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
  const past = readRows_(sheet_(S2.SHEET_EXPLAIN));
  const m = loadMastery_();
  const spec = wrongItems.map((w, i) => ({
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
  const sh = sheet_(S2.SHEET_EXPLAIN);
  const out = [];
  (data.items || []).forEach(x => {
    const w = wrongItems[Number(x.i)];
    if (!w) return;
    out.push(Object.assign({}, w, { style: x.style, explanation: x.text }));
    sh.appendRow([today, w.unitId, w.unitName, w.text, x.style, x.text]);
  });
  return out;
}

/* ========== 5. 問題シートへの登録・送信 ========== */

function writeProblems_(printId, items) {
  const sh = sheet_(CONFIG.SHEET_PROBLEMS);
  const kindCol = ensureCol_(sh, '種類');
  const width = Math.max(kindCol, 10);
  const rows = items.map((it, i) => {
    const r = [printId + '-' + (i + 1), printId, i + 1, it.subject, it.unitId, it.unitName, it.text, it.answer, it.format];
    while (r.length < width) r.push('');
    r[kindCol - 1] = it.kind;
    return r;
  });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, width).setValues(rows);
}

function sendPrint_(printId, pdf, items, generated) {
  const p = progress_();
  const pending = readRows_(sheet_(CONFIG.SHEET_LOG)).filter(r => r['判定'] === '要確認' && !r['反映済み']).length;
  const kinds = ['解き直し', '復習', '演習', '新規'];
  const lines = [
    '今日のプリント ' + printId + '（' + items.length + '問）を送ります。',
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

  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '【家庭学習】今日のプリント ' + printId, lines.join('\n'), { attachments: [pdf] });
  const printer = PropertiesService.getScriptProperties().getProperty('PRINTER_EMAIL');
  if (printer) MailApp.sendEmail(printer, printId, ' ', { attachments: [pdf] });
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
