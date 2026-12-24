/**
 * 50マス計算：毎日のノルマ。アプリの最初（1回目）と最後（2回目）にタイムを計る
 * ・左に5つ、上に10この数（5×10＝50マス）。その日の1回目と2回目は同じ数字
 * ・計算の種類は日によって たし算 → ひき算 → かけ算 の順に変わる
 * ・クリア（正解40以上）で5ポイント、全問正解で10ポイント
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
  // ポイント：全問正解10、クリア5（1日1回目・2回目それぞれ1回だけ。上で2回目の記録ははじいている）
  const earned = correct >= 50 ? POINTS.MASU_PERFECT : correct >= POINTS.MASU_CLEAR_MIN ? POINTS.MASU_CLEAR : 0;
  if (earned) addPoints_(earned, '50マス計算 ' + round + '回目（' + correct + '/50）');
  const out = getMasu();
  out.earned = earned;
  out.clearMin = POINTS.MASU_CLEAR_MIN;
  out.balance = pointBalance_();
  return out;
}

/** メール用：きのうのタイム */
function masuLine_(date) {
  const rows = readRows_(ensureMasuSheet_()).filter(x => dstr_(x['日付']) === date);
  if (!rows.length) return '';
  return rows.map(x => x['回'] + '回目 ' + x['タイム（秒）'] + '秒（' + x['正解数'] + '/50）').join('　');
}
