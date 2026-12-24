/** シート・日付・理解度の共通処理 */

/** いまの子どものスプレッドシート（1人目はこのスプレッドシート） */
function ss_() {
  const c = child_();
  if (c.id === CHILDREN[0].id) return SpreadsheetApp.getActive();
  if (!CHILD_SS_[c.id]) {
    const id = childSpreadsheetId_(c);
    if (!id) throw new Error(c.name + 'さんのスプレッドシートがまだありません。メニュー「子どもを追加・番号を設定」を押してください');
    CHILD_SS_[c.id] = SpreadsheetApp.openById(id);
  }
  return CHILD_SS_[c.id];
}
function sheet_(name) { return ss_().getSheetByName(name); }

function ensureSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e8f0fe');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** 見出しに列がなければ右端に足す。列番号（1始まり）を返す */
function ensureCol_(sh, name) {
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const h = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  const i = h.indexOf(name);
  if (i >= 0) return i + 1;
  sh.getRange(1, lastCol + 1).setValue(name).setFontWeight('bold').setBackground('#e8f0fe');
  return lastCol + 1;
}

/**
 * 読むだけのAPI（ホーム画面など）のあいだは、同じシートを何度も読まないよう1回目の結果を使い回す。
 * 書きこむAPIでは使わない（READ_MEMO_ は handle_ が決める）。
 */
var READ_MEMO_ = null;

function readRows_(sh) {
  if (!sh) return [];
  const key = READ_MEMO_ ? sh.getName() : '';
  if (key && READ_MEMO_[key]) return READ_MEMO_[key].slice();
  let rows = [];
  if (sh.getLastRow() >= 2) {
    const v = sh.getDataRange().getValues();
    const h = v.shift();
    rows = v.map(row => {
      const o = {};
      h.forEach((k, i) => { o[k] = row[i]; });
      return o;
    });
  }
  if (key) READ_MEMO_[key] = rows;
  return rows.slice();
}

function ensureAllSheets_() {
  const ss = ss_();
  ensureSheet_(ss, CONFIG.SHEET_PROBLEMS, ['問題ID', 'プリントID', '番号', '教科', '単元ID', '単元名', '問題文', '正答', '答えの形式', '種類', '選択肢', '解説']);
  ensureSheet_(ss, CONFIG.SHEET_LOG, ['日時', 'プリントID', '問題ID', '番号', '単元ID', '単元名', '読み取った答え', '正答',
    '判定', '間違いの種類', '確信度', 'AIコメント', '画像', '反映済み', 'ポイント']);
  ensureSheet_(ss, CONFIG.SHEET_SUBMIT, ['日時', 'プリントID', '画像', '正解数', '問題数', '要確認', '状態']);
  ensureSheet_(ss, S2.SHEET_UNITS, ['単元ID', '教科', '学年', '単元名', '前に必要な単元', '出やすさ', '順番', 'メモ']);
  ensureSheet_(ss, S2.SHEET_MASTERY, MASTERY_HEADERS);
  ensureSheet_(ss, S2.SHEET_EXPLAIN, ['日付', '単元ID', '単元名', '問題文', '説明の仕方', '解説', '問題ID']);
  ensureSheet_(ss, S3.SHEET_TEXTBOOK, ['単元ID', '単元名', '作成日', 'ファイルID', '親の確認', '備考']);
  ensureSheet_(ss, S4.SHEET_CARDS, ['カードID', '教科', '単元ID', '単元名', '問い', '答え', '段階', '次の復習日', '正解回数', '不正解回数', '作成日']);
  ensureSheet_(ss, POINTS.SHEET, ['日時', '種類', 'ポイント', '内容', '状態']);
  ensureSheet_(ss, ADVANCE.SHEET, ['単元ID', '単元名', '教科', 'セットID', '状態', '準備日', '開始日']);
  ensureSheet_(ss, 'つまずき分析', ['日付', '根っこの単元ID', '単元名', '理由', '終了日']);
  ensureSheet_(ss, 'サッカー予定', ['日付', '種類', 'メモ']);
  ensureSheet_(ss, 'マイデータ', ['日付', '内容']);
  ensureSheet_(ss, '過去問', ['日付', '教科', '年度', '得点', '満点', '落とした単元', 'コメント']);
  ensureSheet_(ss, '作文', ['日付', '題', '点', 'よいところ', '直すところ', 'くせ', '本文']);
  ensureSheet_(ss, 'チャレンジ記録', ['日時', '種類', '単元ID', '単元名', '結果', 'ポイント', 'メモ']);
  ensureSheet_(ss, STUCK.SHEET, ['ID', '日時', '問題ID', '単元ID', '単元名', '教科', '回', 'どこが', '説明の仕方', '説明',
    '確認問題', '確認の正答', '確認の形式', '確認の選択肢', '子どもの答え', '結果', '親確認', '保留', '再出題日']);
  ensureSheet_(ss, REFLECT.SHEET_MEMO, ['週', '教科', 'メモ', '根拠', '状態']);
  ensureSheet_(ss, REFLECT.SHEET_REPORT, ['週', '日付', '数字のまとめ', 'AIの振り返り']);
  ensureSheet_(ss, MASU.SHEET, ['日付', '回', '種類', 'タイム（秒）', '正解数', 'ミス', '記録日時']);
  // 以前の版から使っている場合に足りない列を足す
  ['種類', '選択肢', '解説'].forEach(n => ensureCol_(sheet_(CONFIG.SHEET_PROBLEMS), n));
  const log = sheet_(CONFIG.SHEET_LOG);
  ensureCol_(log, '反映済み');
  ensureCol_(log, '手抜き');
  const hadPoints = log.getRange(1, 1, 1, log.getLastColumn()).getValues()[0].indexOf('ポイント') >= 0;
  const pc = ensureCol_(log, 'ポイント');
  // ポイントの仕組みより前の答えには、あとからポイントを付けない
  if (!hadPoints && log.getLastRow() > 1) log.getRange(2, pc, log.getLastRow() - 1, 1).setValue('-');
  ensureCol_(sheet_(S2.SHEET_EXPLAIN), '問題ID');
  ensureCol_(sheet_(S2.SHEET_UNITS), '学年');
}

function getFolder_() {
  const name = CONFIG.FOLDER_NAME + (isMainChild_() ? '' : '（' + child_().name + '）');
  const it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}

/* ===== 単元・理解度 ===== */

function loadUnits_() {
  return readRows_(sheet_(S2.SHEET_UNITS)).filter(u => u['単元ID']);
}

/** 理解度を読む。単元一覧にあって理解度にない単元は「未習」で足す */
function loadMastery_() {
  const list = readRows_(sheet_(S2.SHEET_MASTERY));
  const map = {};
  list.forEach(u => { map[String(u['単元ID'])] = u; });
  loadUnits_().forEach(u => {
    const id = String(u['単元ID']);
    if (map[id]) {
      map[id]['学年'] = u['学年'];
      map[id]['教科'] = u['教科'];
      map[id]['単元名'] = u['単元名'];
      return;
    }
    const row = {
      単元ID: id, 教科: u['教科'], 学年: u['学年'], 単元名: u['単元名'], 状態: '未習', 段階: 0,
      次の復習日: '', 最後に解いた日: '', 正解回数: 0, 不正解回数: 0, 連続不正解: 0, 教え返し: '',
    };
    list.push(row);
    map[id] = row;
  });
  return { list: list, map: map };
}

function saveMastery_(m) {
  const sh = sheet_(S2.SHEET_MASTERY);
  sh.clearContents();
  sh.getRange(1, 1, 1, MASTERY_HEADERS.length).setValues([MASTERY_HEADERS]).setFontWeight('bold').setBackground('#e8f0fe');
  if (!m.list.length) return;
  const rows = m.list.map(u => MASTERY_HEADERS.map(k => (u[k] === undefined || u[k] === null ? '' : u[k])));
  sh.getRange(2, 1, rows.length, MASTERY_HEADERS.length).setValues(rows);
}

function printExists_(printId) {
  return readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).some(r => String(r['プリントID']) === printId);
}

/* ===== 日付（すべて 'yyyy-MM-dd' の文字列で扱う） ===== */

function dstr_(d) {
  if (!d) return '';
  if (d instanceof Date) return Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM-dd');
  return String(d).slice(0, 10);
}

function today_() { return dstr_(new Date()); }

function addDays_(s, n) {
  const p = s.split('-').map(Number);
  return dstr_(new Date(p[0], p[1] - 1, p[2] + n, 12));
}

function daysBetween_(a, b) {
  const t = s => { const p = s.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); };
  return Math.round((t(b) - t(a)) / 864e5);
}

/** 見出し名で列を指定して1行追加する（列の並びが版によって違っても大丈夫なように） */
function appendByHeader_(sh, obj) {
  const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  sh.appendRow(h.map(k => (k in obj ? obj[k] : '')));
}

/** 見出し名で列を指定して複数行追加する */
function appendRowsByHeader_(sh, objs) {
  if (!objs.length) return;
  const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const rows = objs.map(o => h.map(k => (k in o ? o[k] : '')));
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, h.length).setValues(rows);
}
