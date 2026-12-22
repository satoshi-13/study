/**
 * iPadの画面（GitHub Pages）から呼ばれるAPI
 *
 * 画面からは POST（Content-Type: text/plain）でJSONを送る：
 *   { "action": "home", "token": "合言葉", ... }
 * 返事は { "ok": true, "data": ... } か { "ok": false, "error": "..." }
 */

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (!p.action) return json_({ ok: true, data: '家庭学習API は動いています' });
  return handle_(p);
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'リクエストを読み取れませんでした' });
  }
  return handle_(req);
}

function handle_(req) {
  try {
    checkToken_(req.token);
    const routes = {
      ping: () => 'ok',
      home: () => getHome(),
      sets: () => getSets(),
      set: () => getSet(req.printId),
      submit: () => submitAnswer(req.printId, req.images, req.choices),
      extra: () => extraSet(),
      explain: () => explainProblem(req.problemId),
      points: () => getPoints(),
      redeem: () => redeemPoints(),
      masu: () => getMasu(),
      masuSave: () => saveMasu(req.round, req.seconds, req.correct),
      textbooks: () => getTextbookList(),
      textbook: () => getTextbook(req.unitId),
      cards: () => getDueCards(),
      cardResults: () => saveCardResults(req.results),
    };
    const fn = routes[req.action];
    if (!fn) throw new Error('知らない操作です: ' + req.action);
    return json_({ ok: true, data: fn() });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function checkToken_(token) {
  const want = PropertiesService.getScriptProperties().getProperty('APP_TOKEN');
  if (!want) throw new Error('GASのスクリプトプロパティに APP_TOKEN が設定されていません');
  if (String(token || '') !== want) throw new Error('合言葉がちがいます');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
