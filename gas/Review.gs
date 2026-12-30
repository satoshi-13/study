/**
 * 見直し：出したあとのセットを、あとからいつでも見られるようにする
 *  ・history：これまでに出したセットの一覧（新しい順）
 *  ・review ：1つのセットの問題・自分の答え・正しい答え・○×・前に作った解説
 * 答えを返すのは「出したあと」のセットだけ（出す前のセットは答えを見せない）
 */

const REVIEW_DAYS = 30;

function getHistory() {
  const from = addDays_(today_(), -REVIEW_DAYS);
  const subs = readRows_(sheet_(CONFIG.SHEET_SUBMIT)).filter(s => dstr_(s['日時']) >= from && s['プリントID']);
  const byId = {};
  subs.forEach(s => { byId[String(s['プリントID'])] = s; }); // 同じセットは最後の提出
  const units = {};
  readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).forEach(p => {
    const id = String(p['プリントID']);
    if (!byId[id]) return;
    (units[id] = units[id] || []).push(String(p['単元名']));
  });
  return Object.keys(byId).map(id => {
    const s = byId[id];
    const names = (units[id] || []).filter((x, i, a) => x && a.indexOf(x) === i);
    return {
      id: id, date: dstr_(s['日時']), kind: setKind_(id),
      count: Number(s['問題数']) || (units[id] || []).length, correct: Number(s['正解数']) || 0,
      units: names.slice(0, 3).join('・') + (names.length > 3 ? ' ほか' : ''),
    };
  }).sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id));
}

function setKind_(id) {
  if (id.indexOf('X-') === 0) return 'もっと解く';
  if (id.indexOf('N-') === 0) return '先取り';
  if (id.indexOf('M-') === 0) return '模試';
  return 'きょうのセット';
}

function getReview(printId) {
  printId = String(printId || '');
  const sub = readRows_(sheet_(CONFIG.SHEET_SUBMIT)).filter(s => String(s['プリントID']) === printId).pop();
  if (!sub) throw new Error('このセットはまだ出していないよ');
  const probs = getProblems_(printId);
  const last = {};
  readRows_(sheet_(CONFIG.SHEET_LOG)).forEach(r => { if (String(r['プリントID']) === printId) last[String(r['問題ID'])] = r; });
  const expl = {};
  readRows_(sheet_(S2.SHEET_EXPLAIN)).forEach(e => { if (e['問題ID']) expl[String(e['問題ID'])] = String(e['解説'] || ''); });
  const items = probs.map(p => {
    const id = String(p['問題ID']);
    const l = last[id] || {};
    return {
      no: Number(p['番号']), id: id, subject: String(p['教科']), unitName: String(p['単元名']), kind: String(p['種類'] || ''),
      text: String(p['問題文']), format: String(p['答えの形式'] || '数値'), choices: parseChoices_(p['選択肢']),
      yours: String(l['読み取った答え'] || ''), answer: String(p['正答']), judge: String(l['判定'] || ''), cheat: String(l['手抜き'] || ''),
      explanation: expl[id] || '',
    };
  });
  return {
    id: printId, kind: setKind_(printId), date: dstr_(sub['日時']),
    total: items.length, correct: items.filter(x => x.judge === '○').length, items: items,
  };
}
