/** 答案の受け取り → AI採点 → 解答ログに記録 */

/** 提出できるプリントの一覧（未提出を上に） */
function getPrints() {
  const probs = readRows_(sheet_(CONFIG.SHEET_PROBLEMS));
  const submitted = new Set(readRows_(sheet_(CONFIG.SHEET_SUBMIT)).map(r => String(r['プリントID'])));
  const map = {};
  probs.forEach(r => {
    const id = String(r['プリントID']);
    if (!id) return;
    if (!map[id]) map[id] = { id: id, count: 0 };
    map[id].count++;
  });
  return Object.keys(map).map(k => map[k])
    .map(p => Object.assign(p, { submitted: submitted.has(p.id) }))
    .sort((a, b) => (a.submitted - b.submitted) || b.id.localeCompare(a.id))
    .slice(0, 20);
}

/**
 * @param {string} printId
 * @param {string[]} images dataURL（image/jpeg）の配列
 */
function submitAnswer(printId, images) {
  if (!images || !images.length) throw new Error('写真がありません');
  const problems = getProblems_(printId);
  if (!problems.length) throw new Error('プリント ' + printId + ' の問題が見つかりません');

  const folder = getFolder_();
  const stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmmss');
  const b64list = images.map(d => String(d).replace(/^data:image\/\w+;base64,/, ''));
  const urls = b64list.map((b64, i) => {
    const blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', printId + '_' + stamp + '_' + (i + 1) + '.jpg');
    return folder.createFile(blob).getUrl();
  });

  const ai = gradeWithClaude_(printId, problems, b64list);
  const byNo = {};
  (ai.results || []).forEach(r => { byNo[Number(r.no)] = r; });

  const now = new Date();
  const items = problems.map(p => {
    const r = byNo[Number(p['番号'])] || { answer: '', correct: false, errorType: '読み取り不可', confidence: 0, comment: 'AIの結果に含まれていません' };
    return { p: p, r: r, judge: decide_(p, r) };
  });

  const log = sheet_(CONFIG.SHEET_LOG);
  const doneCol = ensureCol_(log, '反映済み');
  const width = Math.max(doneCol, 13);
  const rows = items.map(x => {
    const row = [
      now, printId, x.p['問題ID'], x.p['番号'], x.p['単元ID'], x.p['単元名'],
      x.r.answer || '', String(x.p['正答']), x.judge,
      x.judge === '○' ? '' : (x.r.errorType || ''),
      Number(x.r.confidence) || 0, x.r.comment || '', urls.join('\n'),
    ];
    while (row.length < width) row.push('');
    return row;
  });
  log.getRange(log.getLastRow() + 1, 1, rows.length, width).setValues(rows);

  const correct = items.filter(x => x.judge === '○').length;
  const needCheck = items.filter(x => x.judge === '要確認').length;
  let status = '採点済み';
  if (ai.printIdOnSheet && normalizeId_(ai.printIdOnSheet) !== normalizeId_(printId)) {
    status = '要確認：用紙のID「' + ai.printIdOnSheet + '」が選んだプリントと違う';
  }
  sheet_(CONFIG.SHEET_SUBMIT).appendRow([now, printId, urls.join('\n'), correct, items.length, needCheck, status]);

  return {
    total: items.length, correct: correct, needCheck: needCheck,
    idMismatch: status.indexOf('要確認') === 0,
    items: items.map(x => ({ no: x.p['番号'], judge: x.judge })),
  };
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
    'あなたは小学5年生の答案を採点する先生です。画像は子どもが紙のプリントに書いた答案です（複数枚のことがあります）。',
    'プリントID: ' + printId,
    '次の問題それぞれについて、答案から子どもの最終的な答えを読み取り、採点してください。',
    '問題一覧: ' + JSON.stringify(list),
    '',
    'ルール:',
    '- 子どもが書いた答えを、そのまま読み取る。正答に引きずられて読み替えない。読めなければ空文字',
    '- 単位（円、%など）は答えに含めてよい',
    '- 答えの形式が「語句」「記述」の問題は、意味が合っていれば正解。漢字の書き取りは、字の形が正しいかで判定する',
    '- 途中の式も見る。不正解のときは原因を次から1つ選ぶ: ' + ERROR_TYPES.join('、'),
    '- confidence は、答えを正しく読み取れた確からしさを0〜1で',
    '- comment は親向けに、不正解の原因を1文で（正解なら空でよい）',
    '- 用紙の上部に書かれたプリントIDも読み取る',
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
