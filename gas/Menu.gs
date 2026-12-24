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
      const r = setupChild_(c);
      lines.push(c.name + '：スプレッドシートを用意しました（' + r.units + '単元）\n  ' + r.url);
    } else {
      lines.push(c.name + '：' + (pin ? '番号を変えました' : 'そのまま'));
    }
  });
  ui.alert(lines.join('\n') + '\n\n追加した子の毎朝のセットを動かすには、「② 自動実行をオンにする」をもう一度押してください。');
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
  SpreadsheetApp.getUi().alert(c.name + '：' + dailyRun(true).message);
}

function menuContentNow() {
  const c = askChild_('教科書・カードづくり');
  if (!c) return;
  const done = contentRun();
  SpreadsheetApp.getUi().alert(c.name + '：' + (done.length ? '作成しました：\n' + done.join('\n') : '今は作るものがありません'));
}

function menuMakeTextbook() {
  if (!askChild_('教科書を作る')) return;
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
  if (!askChild_('振り返り')) return;
  const r = reflectRun();
  SpreadsheetApp.getUi().alert(r.changed ? '振り返りを作りました（' + r.message + '）。メールと「教え方メモ」シートを見てください。' : r.message);
}

function menuRevertMemo() {
  if (!askChild_('教え方メモを戻す')) return;
  SpreadsheetApp.getUi().alert(revertTeachingMemo());
}
