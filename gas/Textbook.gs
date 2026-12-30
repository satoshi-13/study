/**
 * 教科書：新しい単元を始める日に作り、iPadで読む
 * 中身：今日わかること → サッカーの「なぜ？」→ ケイ先生とソラの会話 → 図 → 例題 → まとめ3行 → やってみよう
 */

function ensureTextbook_(unit) {
  if (findTextbookRow_(unit.unitId)) return false;
  createTextbook_(unit);
  return true;
}

function createTextbook_(unit) {
  // 手で書いた教科書があればそれを使う（Textbooks.gs）
  const preset = typeof PRESET_TEXTBOOKS !== 'undefined' && PRESET_TEXTBOOKS[unit.unitId];
  let book = preset ? JSON.parse(JSON.stringify(preset)) : requestTextbook_(unit);
  let check = verifyTextbook_(book);
  if (check.failed && !preset) {
    const again = requestTextbook_(unit);
    const check2 = verifyTextbook_(again);
    if (check2.failed <= check.failed) { book = again; check = check2; }
  }
  book = cleanTextbook_(book);
  book.unitId = unit.unitId;
  book.unitName = unit.unitName;
  book.subject = unit.subject;

  const folder = getTextbookFolder_();
  const name = unit.unitId + '.json';
  const old = folder.getFilesByName(name);
  while (old.hasNext()) old.next().setTrashed(true);
  const file = folder.createFile(name, JSON.stringify(book), MimeType.PLAIN_TEXT);

  const sh = sheet_(S3.SHEET_TEXTBOOK);
  const row = [unit.unitId, unit.unitName, today_(), file.getId(), '', check.failed ? '検算が合わない例題をはずした' : ''];
  const found = findTextbookRow_(unit.unitId);
  if (found) sh.getRange(found, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  delete TEXTBOOK_DIGEST_[child_().id + ':' + unit.unitId];
  return { dropped: check.failed };
}

function requestTextbook_(unit) {
  const units = loadUnits_();
  const me = units.find(u => String(u['単元ID']) === String(unit.unitId)) || {};
  const pre = String(me['前に必要な単元'] || '').split(/[,、\s]+/).filter(Boolean)
    .map(id => (units.find(u => String(u['単元ID']) === id) || {})['単元名']).filter(Boolean);

  const already = problemsForUnit_(unit.unitId);
  const prompt = [
    'あなたは中学受験（高知県・土佐塾中学校）を目指す' + kidLabel_() + 'のための教科書を書く先生です。',
    '次の単元の教科書を1つ書いてください。子どもがiPadで1人で読んで、約10分で理解できる分量にします。',
    '単元: ' + JSON.stringify({ 教科: unit.subject, 学年: me['学年'], 単元名: unit.unitName, メモ: me['メモ'] || unit.memo, 前に習った単元: pre }),
    '',
    '登場人物（毎回同じ）:',
    '- ケイ先生（who: "coach"）：サッカーのコーチもしている先生。やさしく、問いかけながら教える',
    '- ソラ（who: "kid"）：サッカーが好きな' + kidLabel_() + '。ときどき間違えたり、疑問を言ったりする',
    '',
    '書き方のルール:',
    '- サッカーの場面を例に使う（無理なら身近な場面）。' + kanjiRule_() + '。、1文は短く',
    '- 入試に出る大事な用語や知識は、会話やポイントの中ではっきり書く',
    '- question は、読みたくなる「なぜ？」「どうやって？」の問いを1つ。答えは本文を読むと分かるようにする',
    '- sections は6〜10個: 会話(talk) → 図(figure) → 会話 → 例題(example)×2 → ポイント(point)',
    '- talk は1つに2〜6行',
    '- figure は線分図・面積図・表・しくみの図など。SVGで描く。',
    '  <svg viewBox="0 0 600 H"> で始め、属性はシングルクォートで書く。文字は font-size 18 以上。',
    '  色は #1f8a4c #e8833a #333 #eef6f1 だけ。画像・リンク・スクリプトは使わない。キャラクターの絵は描かない',
    '- example は、問題文・解き方のステップ（3〜5個）・答え。数値の答えには check に検算の式（数字と + - * / ( ) だけ）',
    '- summary は「これだけ覚えればOK」の3行',
    '- try は自分で解く問題を2問（answer、数値なら check も）',
    '- answer は数値なら数字だけ（単位なし）。単位は unit に書く。format は「数値」「語句」「記述」',
    already.length ? '- この単元では、次の問題をもう出しています（これから出すこともあります）。教科書を読めば全部解けるように、必要な言葉・知識・考え方・解き方を必ず本文（会話・ポイント・例題）で説明する。ただし問題と答えはそのまま書かない:\n' + already.map(x => '  ・' + x).join('\n') : '',
    teachingMemo_(unit.subject) ? '- この子への教え方メモ（毎週の振り返りで、これまでの結果から決めたもの。守る）:\n' + teachingMemo_(unit.subject) : '',
    '',
    '出力はJSONのみ:',
    '{"title":"","goal":"","question":"","sections":[',
    ' {"type":"talk","lines":[{"who":"coach","text":""},{"who":"kid","text":""}]},',
    ' {"type":"figure","svg":"<svg viewBox=\'0 0 600 300\' xmlns=\'http://www.w3.org/2000/svg\'>…</svg>","caption":""},',
    ' {"type":"example","problem":"","steps":[""],"answer":"","unit":"","format":"数値","check":""},',
    ' {"type":"point","text":""}',
    '],"summary":["","",""],"try":[{"problem":"","answer":"","unit":"","format":"数値","check":""}]}',
  ].join('\n');
  return askJson_(prompt, 12000, CONFIG.MODELS.textbook);
}

function verifyTextbook_(book) {
  const items = (book.sections || []).filter(s => s.type === 'example').concat(book.try || []);
  return { failed: items.filter(it => !verifyProblem_({ text: it.problem, answer: it.answer, format: it.format, check: it.check })).length };
}

function cleanTextbook_(book) {
  const ok = it => verifyProblem_({ text: it.problem, answer: it.answer, format: it.format, check: it.check });
  book.sections = (book.sections || []).filter(s => {
    if (s.type === 'example') return ok(s);
    if (s.type === 'figure') { s.svg = sanitizeSvg_(s.svg); return !!s.svg; }
    return s.type === 'talk' || s.type === 'point';
  });
  book.try = (book.try || []).filter(ok);
  book.summary = (book.summary || []).slice(0, 3);
  return book;
}

/** AIが描いたSVGから、スクリプトやリンクなどを取り除く */
function sanitizeSvg_(svg) {
  let s = String(svg || '').trim();
  if (!/^<svg[\s>]/i.test(s) || !/<\/svg>\s*$/i.test(s)) return '';
  return s
    .replace(/<\s*(script|foreignObject|iframe|image|use|a|style)\b[\s\S]*?<\/\s*\1\s*>/gi, '')
    .replace(/<\s*\/?\s*(script|foreignObject|iframe|image|use|a|style)\b[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(href|xlink:href)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

/* ===== 画面用 ===== */

function getTextbookList() {
  const today = today_();
  const m = loadMastery_();
  const todayNew = todayNewUnitIds_();
  return readRows_(sheet_(S3.SHEET_TEXTBOOK)).map(b => {
    const id = String(b['単元ID']);
    const u = m.map[id] || {};
    let tag = '', rank = 2;
    if (todayNew.indexOf(id) >= 0) { tag = 'きょう'; rank = 0; }
    else if (u['次の復習日'] && dstr_(u['次の復習日']) <= today && u['状態'] !== '未習') { tag = 'ふくしゅう'; rank = 1; }
    return { unitId: id, unitName: String(b['単元名']), subject: String(u['教科'] || ''), state: String(u['状態'] || '未習'), tag: tag, rank: rank };
  }).sort((a, b) => a.rank - b.rank || a.unitId.localeCompare(b.unitId));
}

/** 教科書がまだない「始めた単元」（今日のセットに出ている単元が先） */
function textbookMissingUnits_() {
  const has = {};
  readRows_(sheet_(S3.SHEET_TEXTBOOK)).forEach(b => { has[String(b['単元ID'])] = true; });
  const prefix = 'P-' + today_().replace(/-/g, '');
  const inToday = readRows_(sheet_(CONFIG.SHEET_PROBLEMS))
    .filter(r => String(r['プリントID']).indexOf(prefix) === 0).map(r => String(r['単元ID']));
  const started = loadMastery_().list.filter(u => u['状態'] && u['状態'] !== '未習').map(u => String(u['単元ID']));
  const ids = inToday.concat(started).filter((x, i, a) => x && a.indexOf(x) === i && !has[x]);
  return ids;
}

/** アプリから教科書を開いたとき：まだなければ、うしろで作り始めて知らせる */
function getTextbookForApp_(unitId) {
  if (findTextbookRow_(unitId)) return getTextbook(unitId);
  const u = loadUnits_().find(r => String(r['単元ID']) === String(unitId));
  if (!u) throw new Error('この単元が見つかりません');
  queueJob_('textbook', child_().id, String(unitId));
  throw new Error('「' + u['単元名'] + '」の教科書を、いま作っているよ。5分くらいしたら、もう一度ひらいてね');
}

function getTextbook(unitId) {
  const r = findTextbookRow_(unitId);
  if (!r) throw new Error('この単元の教科書はまだありません');
  const id = sheet_(S3.SHEET_TEXTBOOK).getRange(r, 4).getValue();
  return JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8'));
}

/** 今日のプリントで始めた新しい単元 */
function todayNewUnitIds_() {
  const prefix = 'P-' + today_().replace(/-/g, '');
  const ids = readRows_(sheet_(CONFIG.SHEET_PROBLEMS))
    .filter(r => String(r['プリントID']).indexOf(prefix) === 0 && r['種類'] === '新規')
    .map(r => String(r['単元ID']))
    .concat(advancedToday_().map(a => a.unitId));
  return ids.filter((x, i) => ids.indexOf(x) === i);
}

function findTextbookRow_(unitId) {
  const sh = sheet_(S3.SHEET_TEXTBOOK);
  if (!sh || sh.getLastRow() < 2) return 0;
  const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  const i = ids.indexOf(String(unitId));
  return i < 0 ? 0 : i + 2;
}

function getTextbookFolder_() {
  // 子どもごとに別のフォルダ（同じ単元でもファイルを上書きし合わないように）
  const name = S3.FOLDER_NAME + (isMainChild_() ? '' : '（' + child_().name + '）');
  const it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}

/** 問題づくりに渡す「教科書の要点」（教科書があるときだけ。1回の実行の中では覚えておく） */
var TEXTBOOK_DIGEST_ = {};
function textbookDigest_(unitId) {
  const key = child_().id + ':' + unitId;
  if (key in TEXTBOOK_DIGEST_) return TEXTBOOK_DIGEST_[key];
  let out = '';
  try {
    if (findTextbookRow_(unitId)) {
      const b = getTextbook(unitId);
      const parts = [];
      if (b.goal) parts.push('ねらい：' + b.goal);
      (b.summary || []).forEach(x => parts.push('まとめ：' + x));
      (b.sections || []).forEach(sec => {
        if (sec.type === 'point') parts.push('ポイント：' + sec.text);
        else if (sec.type === 'example') parts.push('例題：' + sec.problem + ' → ' + (sec.steps || []).join(' / ') + ' → 答え ' + sec.answer + (sec.unit || ''));
        else if (sec.type === 'talk') parts.push('説明：' + (sec.lines || []).map(l => l.text).join(' '));
        else if (sec.type === 'figure' && sec.caption) parts.push('図：' + sec.caption);
      });
      out = parts.join('\n').slice(0, 1800);
    }
  } catch (e) {
    console.error('教科書の要点: ' + e);
  }
  TEXTBOOK_DIGEST_[key] = out;
  return out;
}

/** その単元のためにもう作ってある問題（教科書を後から作るとき、これが解けるように書く） */
function problemsForUnit_(unitId) {
  return readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).filter(p => String(p['単元ID']) === String(unitId))
    .slice(-10).map(p => String(p['問題文']).slice(0, 200) + '（答え：' + String(p['正答']) + '）');
}
