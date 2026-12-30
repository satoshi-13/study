/** スプレッドシートのメニュー・初期設定・自動実行 */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('家庭学習')
    .addItem('① 初期設定（シート作成＋単元一覧）', 'setup')
    .addItem('② 自動実行をオンにする（毎朝のセット＋毎時の教材づくり）', 'installTriggers')
    .addItem('子どもを追加・番号を設定', 'menuChildren')
    .addSeparator()
    .addItem('今日のセット（ノルマ）を今すぐ作る', 'menuRunNow')
    .addItem('教科書・カードづくりを今すぐ進める', 'menuContentNow')
    .addItem('教科書を作る・作り直す（単元IDを指定）', 'menuMakeTextbook')
    .addSeparator()
    .addItem('今週の振り返りを今すぐ作る（教え方メモ）', 'menuReflectNow')
    .addItem('教え方メモを先週に戻す', 'menuRevertMemo')
    .addSeparator()
    .addItem('最初からやり直す（教材の作り直し・勉強のリセット）', 'menuReset')
    .addToUi();
}

/** ① 初期設定：子ども全員のシートと単元一覧を作る・直す */
function setup() {
  const res = forEachChild_(() => {
    ensureAllSheets_();
    const n = seedUnits_();
    saveMastery_(loadMastery_());
    getFolder_();
    return n;
  });
  const hasToken = !!PropertiesService.getScriptProperties().getProperty('APP_TOKEN');
  SpreadsheetApp.getUi().alert('初期設定が終わりました。\n' +
    res.map(r => r.child.name + '：' + (r.error ? 'エラー ' + r.error : r.result + '単元')).join('\n') +
    (hasToken ? '' : '\n\n※ スクリプトプロパティに APP_TOKEN（' + CHILDREN[0].name + 'さんの4桁の番号）を設定してください。') +
    (CHILDREN.length > res.length ? '\n\nまだ追加していない子がいます。メニュー「子どもを追加・番号を設定」を押してください。' : ''));
}

/** ② 自動実行：毎朝のセットは子どもごとに1時間ずつずらす。教材づくりは1時間ごとに1人ずつ */
function installTriggers() {
  ScriptApp.getProjectTriggers()
    .filter(t => /^(dailyRun|dailyRun_\d|contentRun|contentRunAll)$/.test(t.getHandlerFunction()))
    .forEach(t => ScriptApp.deleteTrigger(t));
  CHILDREN.slice(0, 3).forEach((c, i) => {
    ScriptApp.newTrigger('dailyRun_' + (i + 1)).timeBased().atHour(S2.RUN_HOUR + i).everyDays(1).inTimezone('Asia/Tokyo').create();
  });
  ScriptApp.newTrigger('contentRunAll').timeBased().everyHours(1).create();
  ss_().toast(CHILDREN.slice(0, 3).map((c, i) => c.name + '：毎朝' + (S2.RUN_HOUR + i) + '時ごろ').join('、') + '。教材づくりは1時間ごとに1人ずつ');
}

/** 子どもを追加して、4桁の番号を決める */
function menuChildren() {
  const ui = SpreadsheetApp.getUi();
  const P = PropertiesService.getScriptProperties();
  const lines = [];
  CHILDREN.forEach((c, i) => {
    const res = ui.prompt(c.name + 'さんの番号', c.name + 'さんがログインに使う4桁の数字を入れてください（今のままにするときは空のままOK）', ui.ButtonSet.OK_CANCEL);
    if (res.getSelectedButton() !== ui.Button.OK) return;
    const pin = res.getResponseText().trim();
    if (pin) {
      if (!/^\d{4}$/.test(pin)) { lines.push(c.name + '：4桁の数字ではないので変えませんでした'); return; }
      const other = CHILDREN.find(o => o.id !== c.id && childPin_(o) === pin);
      if (other) { lines.push(c.name + '：' + other.name + 'さんと同じ番号なので変えませんでした'); return; }
      P.setProperty(i === 0 ? 'APP_TOKEN' : 'PIN_' + c.id, pin);
    }
    if (i > 0) {
      queueJob_('setupChild', c.id);
      lines.push(c.name + '：スプレッドシートの準備を始めました（1〜2分。できたらURLをメールします）');
    } else {
      lines.push(c.name + '：' + (pin ? '番号を変えました' : 'そのまま'));
    }
  });
  ui.alert(lines.join('\n'));
}

/** 「今すぐ」系のメニューで、どの子の分かを聞く */
function askChild_(title) {
  const ui = SpreadsheetApp.getUi();
  const list = CHILDREN.filter((c, i) => i === 0 || childSpreadsheetId_(c));
  if (list.length === 1) { useChild_(list[0]); return list[0]; }
  const res = ui.prompt(title, list.map((c, i) => (i + 1) + '：' + c.name).join('　') + '\n番号を入れてください', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return null;
  const c = list[Number(res.getResponseText().trim()) - 1];
  if (!c) { ui.alert('番号がちがいます'); return null; }
  useChild_(c);
  return c;
}

function menuRunNow() {
  const c = askChild_('今日のセットを作る');
  if (!c) return;
  queueJob_('daily', c.id);
  queuedAlert_(c, '今日のセット');
}

function menuContentNow() {
  const c = askChild_('教科書・カードづくり');
  if (!c) return;
  queueJob_('content', c.id);
  queuedAlert_(c, '教科書・カード');
}

function queuedAlert_(c, what) {
  SpreadsheetApp.getUi().alert(c.name + 'の' + what + 'を、うしろで作り始めました。\n2〜5分ほどでできて、メールでお知らせします。\nこの画面は閉じても大丈夫です（途中で止まっても、もう一度押せば続きから作り直せます）。');
}

/* ===== 時間のかかる処理は、うしろで1つずつ動かす（メニューの画面を待たせない・6分で止まらないように） ===== */
function queueJob_(job, childId, arg) {
  const P = PropertiesService.getScriptProperties();
  const q = JSON.parse(P.getProperty('job_queue') || '[]');
  if (!q.some(j => j.job === job && j.child === childId && j.arg === (arg || ''))) q.push({ job: job, child: childId, arg: arg || '' });
  P.setProperty('job_queue', JSON.stringify(q));
  scheduleJobs_();
}

function scheduleJobs_() {
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'runQueuedJobs')) {
    ScriptApp.newTrigger('runQueuedJobs').timeBased().after(5000).create();
  }
}

function runQueuedJobs() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'runQueuedJobs').forEach(t => ScriptApp.deleteTrigger(t));
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) { scheduleJobs_(); return; }
  let job;
  try {
    const P = PropertiesService.getScriptProperties();
    const q = JSON.parse(P.getProperty('job_queue') || '[]');
    job = q.shift();
    P.setProperty('job_queue', JSON.stringify(q));
    if (q.length) scheduleJobs_(); // 残りは次の回に（1回に1つ）
  } finally {
    lock.releaseLock();
  }
  if (!job) return;
  const c = childById_(job.child) || CHILDREN[0];
  const me = Session.getEffectiveUser().getEmail();
  try {
    if (job.job === 'setupChild') {
      const r = setupChild_(c);
      useChild_(c);
      MailApp.sendEmail(me, mailTag_() + 'スプレッドシートを用意しました', c.name + 'さん用のスプレッドシートができました（' + r.units + '単元）。\n' + r.url +
        '\n\nアプリの「きりかえ」から ' + c.name + ' をえらんで、番号でログインできます。\n毎朝のセットを動かすには、メニュー「② 自動実行をオンにする」をもう一度押してください。');
      return;
    }
    useChild_(c);
    if (job.job === 'daily') {
      const r = dailyRun(true);
      // うまくいったときは「今日のセット」のメールが届く。届かない結果のときだけ知らせる
      if (!/用意しました/.test(r.message)) MailApp.sendEmail(me, mailTag_() + '今日のセット', r.message);
    } else if (job.job === 'content') {
      const done = contentRun();
      MailApp.sendEmail(me, mailTag_() + '教科書・カードづくり', done.length ? '作成しました：\n' + done.join('\n') : '今は作るものがありませんでした');
    } else if (job.job === 'textbook') {
      const u = loadUnits_().find(r => String(r['単元ID']) === job.arg);
      const r = createTextbook_({ unitId: job.arg, unitName: u['単元名'], subject: u['教科'], memo: u['メモ'] || '' });
      MailApp.sendEmail(me, mailTag_() + '教科書ができました', '「' + u['単元名'] + '」の教科書を作りました。アプリの「教科書」で見られます。' +
        (r.dropped ? '\n検算が合わなかった例題を' + r.dropped + '問はずしています。' : ''));
    } else if (job.job === 'explain') {
      explainProblems_(job.arg.split(',').filter(Boolean)); // できた解説は「解説の記録」に入り、アプリですぐ開ける
    } else if (job.job === 'reset') {
      const msg = resetChild_(job.arg);
      MailApp.sendEmail(me, mailTag_() + 'やり直しの準備ができました', msg);
    } else if (job.job === 'reflect') {
      const r = reflectRun(); // 変えたときは振り返りのメールが届く
      if (!r.changed) MailApp.sendEmail(me, mailTag_() + '振り返り', r.message);
    }
  } catch (e) {
    console.error(e);
    useChild_(c);
    MailApp.sendEmail(me, mailTag_() + 'うまくいきませんでした', job.job + ' の途中でエラーが出ました：' + e +
      '\n\n途中まで作ったものは残らないので、メニューからもう一度押せば作り直せます。');
  } finally {
    useChild_(CHILDREN[0]);
  }
}


function menuMakeTextbook() {
  if (!askChild_('教科書を作る')) return;
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt('教科書を作る', '単元IDを入力（例：M5-02）', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const id = res.getResponseText().trim();
  const u = loadUnits_().find(r => String(r['単元ID']) === id);
  if (!u) { ui.alert('単元一覧に ' + id + ' がありません'); return; }
  queueJob_('textbook', child_().id, id);
  queuedAlert_(child_(), '「' + u['単元名'] + '」の教科書');
}

function menuReflectNow() {
  const c = askChild_('振り返り');
  if (!c) return;
  queueJob_('reflect', c.id);
  queuedAlert_(c, '振り返り');
}

function menuRevertMemo() {
  if (!askChild_('教え方メモを戻す')) return;
  SpreadsheetApp.getUi().alert(revertTeachingMemo());
}
