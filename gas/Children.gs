/**
 * 子どもごとの切り替え
 *  ・1人目（CHILDREN の先頭）は、このスクリプトのスプレッドシートを使う（これまでのデータのまま）
 *  ・2人目からは、それぞれ専用のスプレッドシート（ID はスクリプトプロパティ ss_<id>）
 *  ・ログイン番号：1人目は APP_TOKEN、2人目からは PIN_<id>
 *  ・画面からのAPIは、番号で子どもを決めてから動く。自動の処理は子どもを順番に切り替えて動く
 */

var CHILD_ = null;
var CHILD_SS_ = {};

function child_() { return CHILD_ || CHILDREN[0]; }
function isMainChild_() { return child_().id === CHILDREN[0].id; }

/** この子に切り替える（子どもごとに覚えているものも捨てる） */
function useChild_(c) {
  CHILD_ = c;
  READ_MEMO_ = null;
  _intervalMult = null;
}

function childById_(id) { return CHILDREN.find(c => c.id === id) || null; }

function childSpreadsheetId_(c) {
  return PropertiesService.getScriptProperties().getProperty('ss_' + c.id) || '';
}

/** 子どもごとのスクリプトプロパティ（1人目はこれまでと同じ名前のまま） */
function childProps_() {
  const P = PropertiesService.getScriptProperties();
  const pre = isMainChild_() ? '' : child_().id + ':';
  return {
    getProperty: k => P.getProperty(pre + k),
    setProperty: (k, v) => P.setProperty(pre + k, v),
    deleteProperty: k => P.deleteProperty(pre + k),
  };
}

/** 子どもごとのキャッシュの名前 */
function childKey_(k) { return isMainChild_() ? k : child_().id + ':' + k; }

function childPin_(c) {
  const P = PropertiesService.getScriptProperties();
  return String(P.getProperty(c.id === CHILDREN[0].id ? 'APP_TOKEN' : 'PIN_' + c.id) || '').trim();
}

/** ログイン画面に出す名前（番号は出さない） */
function childrenList_() {
  return CHILDREN.filter(c => c.id === CHILDREN[0].id || (childSpreadsheetId_(c) && childPin_(c)))
    .map(c => ({ id: c.id, name: c.name, grade: childGrade_(c) }));
}

/** いまの学年に合わせた言い方 */
function kidLabel_() { return '小学' + childGrade_() + '年生'; }
function kanjiRule_() { return childGrade_() + '年生までに習う漢字だけを使う（それより上の漢字はひらがな）'; }

/** 学年度（4月はじまり）と、今の学年（入学年から自動で） */
function schoolYear_(d) {
  const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
  return m >= 4 ? y : y - 1;
}
function childGrade_(c) {
  c = c || child_();
  return Math.max(1, Math.min(6, schoolYear_(today_()) - c.entryYear + 1));
}

/** 期間（phases）。'auto' の子は、1年〜今の学年を今年度の3月末までに */
function phases_() {
  const c = child_();
  if (c.phases !== 'auto') return c.phases;
  const g = childGrade_(c);
  const grades = [];
  for (let i = 1; i <= g; i++) grades.push(i);
  return [{ label: g === 1 ? '1年' : '1〜' + g + '年', grades: grades, end: (schoolYear_(today_()) + 1) + '-03-31' }];
}

/** 学年が上がって、単元一覧にない学年が出てきたら足す（毎朝の処理から呼ぶ） */
function ensureGradeUnits_() {
  const want = allGrades_().join(',');
  const P = childProps_();
  if (P.getProperty('seeded_grades') === want) return false;
  seedUnits_();
  saveMastery_(loadMastery_());
  P.setProperty('seeded_grades', want);
  return true;
}
function phase1End_() { return phases_()[0].end; }
function phase2End_() { return (phases_()[1] || phases_()[0]).end; }
function inPhase1_(grade) { return phases_()[0].grades.indexOf(Number(grade)) >= 0; }
function inPhase2_(grade) { return !!phases_()[1] && phases_()[1].grades.indexOf(Number(grade)) >= 0; }
function allGrades_() { return phases_().reduce((a, p) => a.concat(p.grades), []); }
function phaseLabel_(i) { return (phases_()[i] || phases_()[0]).label; }

/** 子どもを順番に切り替えながら fn を動かす（スプレッドシートがまだない子はとばす） */
function forEachChild_(fn) {
  const out = [];
  CHILDREN.forEach((c, i) => {
    if (i > 0 && !childSpreadsheetId_(c)) return;
    useChild_(c);
    try { out.push({ child: c, result: fn(c) }); } catch (e) { console.error(c.name + ': ' + e); out.push({ child: c, error: String(e) }); }
  });
  useChild_(CHILDREN[0]);
  return out;
}

/** メールの件名の頭 */
function mailTag_() { return '【家庭学習・' + child_().name + '】'; }

/* ===== 自動実行（子どもごとに時間をずらす。GASは1回6分までなので1回1人） ===== */
function dailyRun_1() { runDailyFor_(0); }
function dailyRun_2() { runDailyFor_(1); }
function dailyRun_3() { runDailyFor_(2); }

function runDailyFor_(i) {
  const c = CHILDREN[i];
  if (!c || (i > 0 && !childSpreadsheetId_(c))) return;
  useChild_(c);
  return dailyRun(false);
}

/** 毎時の教材づくり：1回に1人ずつ、順番に */
function contentRunAll() {
  const list = CHILDREN.filter((c, i) => i === 0 || childSpreadsheetId_(c));
  const P = PropertiesService.getScriptProperties();
  const n = (Number(P.getProperty('content_turn')) || 0) % list.length;
  P.setProperty('content_turn', String(n + 1));
  useChild_(list[n]);
  return contentRun();
}

/* ===== 子どもの追加・番号 ===== */
function setupChild_(c) {
  const P = PropertiesService.getScriptProperties();
  let id = childSpreadsheetId_(c);
  if (!id) {
    const ss = SpreadsheetApp.create('家庭学習（' + c.name + '）');
    id = ss.getId();
    P.setProperty('ss_' + c.id, id);
    // 親のスプレッドシートと同じフォルダに置く
    try {
      const mine = DriveApp.getFileById(SpreadsheetApp.getActive().getId()).getParents();
      if (mine.hasNext()) DriveApp.getFileById(id).moveTo(mine.next());
    } catch (e) { /* 置き場所はそのままでよい */ }
  }
  useChild_(c);
  ensureAllSheets_();
  const n = seedUnits_();
  saveMastery_(loadMastery_());
  useChild_(CHILDREN[0]);
  return { id: id, units: n, url: 'https://docs.google.com/spreadsheets/d/' + id };
}
