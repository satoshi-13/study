/** スプレッドシートのメニュー・初期設定・自動実行 */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('家庭学習')
    .addItem('① 初期設定（シート作成＋単元一覧）', 'setup')
    .addItem('② 自動実行をオンにする（毎朝のセット＋毎時の教材づくり）', 'installTriggers')
    .addSeparator()
    .addItem('今日のセット（ノルマ）を今すぐ作る', 'menuRunNow')
    .addItem('教科書・カードづくりを今すぐ進める', 'menuContentNow')
    .addItem('教科書を作る・作り直す（単元IDを指定）', 'menuMakeTextbook')
    .addSeparator()
    .addItem('今週の振り返りを今すぐ作る（教え方メモ）', 'menuReflectNow')
    .addItem('教え方メモを先週に戻す', 'menuRevertMemo')
    .addToUi();
}

function setup() {
  ensureAllSheets_();
  const n = seedUnits_();
  saveMastery_(loadMastery_());
  getFolder_();
  const hasToken = !!PropertiesService.getScriptProperties().getProperty('APP_TOKEN');
  SpreadsheetApp.getUi().alert('初期設定が終わりました。\n単元一覧：' + n + '単元を登録・更新しました。' +
    (hasToken ? '' : '\n\n※ スクリプトプロパティに APP_TOKEN（合言葉）を設定してください。'));
}

function installTriggers() {
  ScriptApp.getProjectTriggers()
    .filter(t => ['dailyRun', 'contentRun'].indexOf(t.getHandlerFunction()) >= 0)
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('dailyRun').timeBased().atHour(S2.RUN_HOUR).everyDays(1).inTimezone('Asia/Tokyo').create();
  ScriptApp.newTrigger('contentRun').timeBased().everyHours(1).create();
  ss_().toast('毎朝' + S2.RUN_HOUR + '時ごろに今日のセット、1時間ごとに教科書・カードづくりが動きます');
}

function menuRunNow() {
  SpreadsheetApp.getUi().alert(dailyRun(true).message);
}

function menuContentNow() {
  const done = contentRun();
  SpreadsheetApp.getUi().alert(done.length ? '作成しました：\n' + done.join('\n') : '今は作るものがありません');
}

function menuMakeTextbook() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt('教科書を作る', '単元IDを入力（例：M5-02）', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const id = res.getResponseText().trim();
  const u = loadUnits_().find(r => String(r['単元ID']) === id);
  if (!u) { ui.alert('単元一覧に ' + id + ' がありません'); return; }
  const r = createTextbook_({ unitId: id, unitName: u['単元名'], subject: u['教科'], memo: u['メモ'] || '' });
  ui.alert('「' + u['単元名'] + '」の教科書を作りました。' + (r.dropped ? '\n検算が合わなかった例題を' + r.dropped + '問はずしています。' : ''));
}

function menuReflectNow() {
  const r = reflectRun();
  SpreadsheetApp.getUi().alert(r.changed ? '振り返りを作りました（' + r.message + '）。メールと「教え方メモ」シートを見てください。' : r.message);
}

function menuRevertMemo() {
  SpreadsheetApp.getUi().alert(revertTeachingMemo());
}
