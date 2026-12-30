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
  ensureGradeUnits_(); // 4月に学年が上がったら、新しい学年の単元を足す
  const today = today_();
  // 間違えた問題は「ときなおし」にするまで覚えておく（途中で止まっても、次の実行で出せるように）
  const props = childProps_();
  const before = JSON.parse(props.getProperty('pending_retry') || '[]');
  const fresh = processLogs_();
  const wrongItems = before.concat(fresh.filter(w => !before.some(b => b.problemId === w.problemId)));
  if (fresh.length) props.setProperty('pending_retry', JSON.stringify(wrongItems.slice(-30)));
  catchUpPoints_();
  computeIntervalMultipliers_();
  weeklyRivalBonus_();
  const mode = dayMode_(today);

  let printId = 'P-' + today.replace(/-/g, '');
  if (printExists_(printId)) {
    if (!force) return { message: '今日のプリントは作成済みです（' + printId + '）' };
    let n = 2;
    while (printExists_(printId + '-' + n)) n++;
    printId = printId + '-' + n;
  }

  if (mode === 'rest') {
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), mailTag_() + 'きょうはサッカーの日なのでセットはお休み',
      'サッカーの予定（試合・遠征）があるので、きょうのセットはお休みにしました。一問一答と50マス計算だけでもできます。\n\n' + praiseLine_() + '\n\n' + ss_().getUrl());
    return { message: 'サッカーの日なのでお休みにしました' };
  }

  const plan = pickUnits_(today);
  // 新しい単元は、裏で先に作っておいた問題があればそれを使う（作り直さない）
  const reused = takePreparedForDaily_(plan.filter(u => u.kind === '新規'));
  const toGenerate = plan.filter(u => !reused[u.unitId]);
  // 「わからない3回」で保留にした問題は特訓が終わるまで出さず、再出題日が来たら戻す
  const held = heldProblemIds_(today);
  const retry = wrongItems.filter(w => !held[w.problemId]).concat(releaseHeld_(today));
  const explains = retry.length ? makeExplanations_(retry.slice(-S2.MAX_EXPLAIN), today) : [];
  // GASは1回6分まで。問題づくりは始めてから3分半までにして、書きこみとメールの時間を残す
  const generated = (toGenerate.length ? generateProblems_(toGenerate, started, undefined, S2.DAILY_BUDGET_MS) : [])
    .concat(plan.filter(u => reused[u.unitId]).map(u => Object.assign({}, u, { problems: reused[u.unitId] })));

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
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), mailTag_() + '今日のセットはありません', msg);
    return { message: msg };
  }

  writeProblems_(printId, items);
  props.deleteProperty('pending_retry'); // ときなおしに入れたので忘れてよい
  clearHomeCache_();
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
    if (judge === '×' || (c('手抜き') >= 0 && row[c('手抜き')])) groups[key].ok = false; // 手抜きは正解でも理解したとみなさない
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
    let next = stage + 1;
    // 完全理解にするには「教え返し」に合格していること（まぐれで先に進まないように）
    if (next >= S2.MASTER_STAGE && u['教え返し'] !== '合格') { next = S2.MASTER_STAGE - 1; u['教え返し'] = '待ち'; }
    u['段階'] = next;
    u['次の復習日'] = addDays_(date, intervalFor_(u, next));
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
  const phase1 = today <= phase1End_();
  const plan = [];
  const used = {};
  const add = (u, kind, count, extra) => {
    used[String(u['単元ID'])] = true;
    plan.push(Object.assign({
      kind: kind, unitId: String(u['単元ID']), unitName: u['単元名'], subject: u['教科'], grade: grade(u), count: count, memo: u['メモ'] || '',
    }, extra || {}));
  };

  // つまずきの根っこの特訓（つまずき分析で見つかった単元）
  activeRoot_().forEach(r => {
    const u = unitById[r.unitId];
    if (!u || used[r.unitId]) return;
    if (st(r.unitId) === '未習') add(u, '新規', S2.NEW_PER_UNIT);
    else add(u, '特訓', 2, { lastWrong: lastWrongProblem_(r.unitId) });
  });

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

  // 模試・過去問で落とした単元を重点に（復習日が来ていなくても入れる）
  focusUnits_().filter(id => unitById[id] && !used[id] && st(id) !== '未習').slice(0, 2)
    .forEach(id => add(unitById[id], '復習', S2.REVIEW_PER_UNIT, { lastWrong: lastWrongProblem_(id) }));

  // 新しい単元
  const learning = m.list.filter(x => x['状態'] === '学習中').length;
  const room = Math.max(0, S2.MAX_LEARNING_UNITS - learning);
  // 前に必要な単元が「学習中」以上なら始めてよい（定着を待つと6月に間に合わないため）
  const prereqOk = u => String(u['前に必要な単元'] || '').split(/[,、\s]+/).filter(Boolean)
    .every(id => !unitById[id] || st(id) !== '未習');
  const startedAdv = recentlyAdvancedUnits_();
  const isLearnable = u => {
    const id = String(u['単元ID']);
    if (used[id] || startedAdv[id] || st(id) !== '未習' || !prereqOk(u)) return false;
    return inPhase1_(grade(u)) || (!phase1 && inPhase2_(grade(u))); // 2つ目の期間の学年は、1つ目の期限のあとから
  };

  let newCount = 0;
  if (room > 0) {
    let pool, remaining, daysLeft;
    if (phase1 || units.some(u => inPhase1_(grade(u)) && isLearnable(u))) {
      pool = units.filter(u => inPhase1_(grade(u)) && isLearnable(u));
      // 6月末までに全単元を始めるペース（まだ始めていない3〜5年の単元数 ÷ 残りの日数）
      remaining = units.filter(u => inPhase1_(grade(u)) && st(String(u['単元ID'])) === '未習').length;
      daysLeft = Math.max(1, daysBetween_(today, phase1End_()) + 1);
    } else {
      pool = units.filter(u => inPhase2_(grade(u)) && isLearnable(u));
      remaining = units.filter(u => inPhase2_(grade(u)) && st(String(u['単元ID'])) === '未習').length;
      daysLeft = Math.max(1, daysBetween_(today, phase2End_()) + 1);
    }
    newCount = Math.min(room, S2.NEW_MAX_PER_DAY, pool.length, Math.max(1, Math.ceil(remaining / daysLeft)));
    // 期限に遅れそうなら、サッカーのない週末は1単元多く進める
    const dow = new Date(today + 'T12:00:00').getDay();
    if ((dow === 0 || dow === 6) && paceInfo_().behind) newCount = Math.min(room, S2.NEW_MAX_PER_DAY, pool.length, newCount + 1);
    const scope = units.filter(u => phase1 || units.some(x => inPhase1_(grade(x)) && isLearnable(x)) ? inPhase1_(grade(u)) : inPhase2_(grade(u)));
    balancedPick_(pool, newCount, scope, st).forEach(u => add(u, '新規', S2.NEW_PER_UNIT));
  }

  // 7月からの演習（定着した単元から、復習と重ならないように）
  if (!phase1) {
    const pool = units.filter(u => !used[String(u['単元ID'])] && ['定着中', '完全理解'].indexOf(st(String(u['単元ID']))) >= 0);
    shuffle_(pool).slice(0, S2.DRILL_UNITS).forEach(u => add(u, '演習', S2.DRILL_PER_UNIT));
  }

  // 手抜きがあった単元は、選択問題を使わず書く問題だけにする
  const cheat = cheatUnits_();
  plan.forEach(p => { p.noChoice = !!cheat[p.unitId]; });

  // 練習で遅い日・遠征の次の日は軽めに（復習2単元だけ）
  if (dayMode_(today) === 'light') return plan.filter(p => p.kind === '復習' || p.kind === '特訓').slice(0, 2);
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

function generateProblems_(plan, started, model, budgetMs) {
  const budget = budgetMs || S4.TIME_BUDGET_MS;
  const result = {};
  const chunks = [];
  for (let i = 0; i < plan.length; i += S2.UNITS_PER_REQUEST) chunks.push(plan.slice(i, i + S2.UNITS_PER_REQUEST));
  chunks.forEach(ch => {
    if (Date.now() - started > budget) return; // 時間切れなら残りはあきらめる
    const r = requestProblems_(ch, model);
    Object.keys(r).forEach(k => { result[k] = r[k]; });
  });
  // 検算で数が足りなくなった単元だけ、時間があればもう一度
  const short = plan.filter(u => (result[u.unitId] || []).length < u.count);
  if (short.length && Date.now() - started < budget - 60000) {
    const again = requestProblems_(short.slice(0, S2.UNITS_PER_REQUEST), model);
    short.forEach(u => { result[u.unitId] = (result[u.unitId] || []).concat(again[u.unitId] || []); });
  }
  return plan.map(u => Object.assign({}, u, {
    problems: (result[u.unitId] || []).slice(0, u.count),
    intro: result['__intro__' + u.unitId] || '',
  })).filter(u => u.problems.length);
}

function requestProblems_(plan, model) {
  const levels = { 特訓: '基本（つまずきの根っこを固める。小さなステップで、少しずつ）', 模試: '入試の標準レベル（土佐塾中の入試を意識）', 追加: '基本〜標準（やる気のある日の追加練習。苦手な単元は基本を多めに）', 復習: '基本〜標準', 新規: '基本から少しずつ標準へ', 演習: '入試の標準〜やや難（土佐塾中の入試を意識）' };
  const spec = plan.map(u => ({
    unitId: u.unitId, 教科: u.subject, 学年: u.grade, 単元名: u.unitName, 種類: u.kind, 難しさ: levels[u.kind], 問題数: u.count,
    前回まちがえた問題: u.lastWrong || undefined, メモ: u.memo || undefined,
    注意: u.noChoice ? '最近あてずっぽうの答えがあったので、選択問題は使わず、すべて書く問題（数値・語句・記述）にする' : undefined,
    教科書: textbookDigest_(u.unitId) || undefined,
  }));
  const myData = plan.some(u => u.subject === '算数') ? myDataLines_() : '';
  const memo = teachingMemo_(plan.map(u => u.subject));
  const prompt = [
    'あなたは中学受験（高知県・土佐塾中学校）を目指す' + kidLabel_() + 'の家庭教師です。次の単元ごとに、指定の数の問題を作ってください。',
    JSON.stringify(spec),
    '',
    'ルール:',
    '- 種類が「新規」の単元には intro に、その単元の考え方を' + kidLabel_() + '向けに3〜5文で書く（サッカーの例が自然なら使う）',
    '- 「前回まちがえた問題」があれば、同じ考え方の類題を1問入れる（数字や場面は変える）',
    '- 「教科書」がある単元は、子どもが読んだ教科書の中身。教科書に出てきた言葉・考え方・解き方だけで解ける問題にする。',
    '  教科書に出てこない用語・公式・知識が答えになる問題は作らない（種類が「演習」「模試」でも、教科書の考え方を組み合わせて解けるものにする）',
    '- 「教科書」がない単元は、その学年の学校の教科書で習う範囲だけにする。習っていない漢字・用語・解き方は使わない',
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
    myData ? '- 算数の単元では、使えそうなら1問だけ、子ども自身の記録を使った問題にする（記録：' + myData + '）' : '',
    memo ? '- この子への教え方メモ（毎週の振り返りで、これまでの結果から決めたもの。守る）:\n' + memo : '',
    '',
    '出力はJSONのみ:',
    '{"units":[{"unitId":"","intro":"","problems":[{"text":"","answer":"","format":"数値","check":""},{"text":"","answer":"","format":"選択","choices":["","","",""]}]}]}',
  ].join('\n');

  const data = askJson_(prompt, 8000, model || CONFIG.MODELS.problems);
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
    const subs = need.map(w => w.subject).filter((x, i, a) => x && a.indexOf(x) === i);
    const memo = teachingMemo_(subs);
    const rank = {};
    subs.forEach(x => { rank[x] = styleRank_(x); });
    const prompt = [
      '' + kidLabel_() + 'が間違えた問題の解説を書いてください。子どもが自分で読んで分かるように書きます。',
      JSON.stringify(spec),
      '',
      'ルール:',
      '- どこでつまずいたかを先に一言で伝え、正しい考え方を順番に書く。最後に答えを書く',
      '- 200字程度。やさしい言葉で、' + kanjiRule_() + '',
      '- 「連続で間違えた回数」が2以上なら、「これまでの説明の仕方」と違う説明の仕方にする',
      '- style は「順番に分けて」「身近な例で」「図をイメージして」「言葉の意味から」のどれか',
      '- 初めて間違えた問題は、その教科の「効きやすい説明の順番」の先頭の仕方を優先する: ' + JSON.stringify(rank),
      memo ? '- この子への教え方メモ（これまでの結果から。守る）:\n' + memo : '',
      '- 責める言い方はしない',
      '',
      '出力はJSONのみ: {"items":[{"i":0,"style":"","text":""}]}',
    ].join('\n');
    const data = askJson_(prompt, 6000, CONFIG.MODELS.explain);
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
  lines.push('', '■ ' + phaseLabel_(0) + 'の進み具合（' + phase1End_() + 'まで あと' + p.daysLeft + '日）');
  lines.push('定着 ' + p.done + '（うち完全理解 ' + p.mastered + '）／学習中 ' + p.learning + '／これから ' + p.todo + '（全' + p.total + '単元）');
  if (pending) lines.push('', '■ 要確認が ' + pending + ' 問あります。解答ログの「判定」を ○ か × に直してください。');
  lines.push('', ss_().getUrl());

  const masu = masuLine_(addDays_(today_(), -1));
  const pace = paceInfo_();
  const rival = rivalStatus_();
  lines.unshift('■ きょうほめてあげたいこと', praiseLine_(), '');
  const stuck = stuckMailLines_();
  if (stuck.length) lines.splice(3, 0, ...stuck);
  lines.splice(lines.length - 1, 0, '■ ポイント：' + pointBalance_() + '点（今週 ' + rival.kid + '点、ライバルの' + rival.name + 'は' + rival.rival + '点）', '');
  if (pace.projected) lines.splice(lines.length - 1, 0, '■ このペースだと、終わるのは ' + pace.projected + ' ごろ' + (pace.behind ? '（期限に遅れそうなので、週末に1単元多く進めます）' : ''), '');
  const pr = predict_();
  lines.splice(lines.length - 1, 0, '■ いまの予想正答率：' + Math.round(pr.overall * 100) + '%（目安 ' + Math.round(AGENT.TARGET_RATE * 100) + '%）', '');
  if (masu) lines.splice(lines.length - 1, 0, '■ きのうの50マス計算：' + masu, '');
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), mailTag_() + '今日のセット ' + printId, lines.join('\n'));
}

/** 3〜5年の進み具合 */
function progress_() {
  const m = loadMastery_();
  const g5 = m.list.filter(u => inPhase1_(Number(u['学年']) || 0));
  const done = g5.filter(u => ['定着中', '完全理解'].indexOf(u['状態']) >= 0).length;
  const learning = g5.filter(u => u['状態'] === '学習中').length;
  return {
    total: g5.length, done: done, learning: learning,
    todo: g5.length - done - learning,
    phase1End: phase1End_(),
    label: phaseLabel_(0),
    mastered: g5.filter(u => u['状態'] === '完全理解').length,
    daysLeft: Math.max(0, daysBetween_(today_(), phase1End_())),
  };
}
