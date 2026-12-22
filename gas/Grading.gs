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
