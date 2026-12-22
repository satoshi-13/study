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
  const rest = restLeftMinutes_();
  if (rest) throw new Error('つかれてきたみたい。' + rest + '分休んでから、またやろう');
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

  let result = requestProblems_(plan, CONFIG.MODELS.extra);
  const short = plan.filter(u => (result[u.unitId] || []).length < u.count);
  if (short.length) {
    const again = requestProblems_(short, CONFIG.MODELS.extra);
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
