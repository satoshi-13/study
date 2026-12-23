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
      submit: () => submitAnswer(req.printId, req.images, req.choices, req.timing),
      extra: () => extraSet(),
      explain: () => explainProblem(req.problemId),
      stuckHelp: () => stuckHelp(req.problemId, req.reason),
      stuckAnswer: () => stuckAnswer(req.id, req.answer),
      points: () => getPoints(),
      redeem: () => redeemPoints(),
      advance: () => startAdvance(),
      challenge: () => getChallenge(),
      teachStart: () => teachStart(req.unitId),
      interviewStart: () => interviewStart(),
      chatReply: () => chatReply(req.id, req.text),
      makerSubmit: () => makerSubmit(req.unitId, req.problem, req.answer),
      writingSubmit: () => writingSubmit(req.images),
      pastExam: () => submitPastExam(req.subject, req.year, req.full, req.answers, req.keys),
      addSoccer: () => addSoccer(req.date, req.kind, req.memo),
      addMyData: () => addMyData(req.text),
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

/**
 * 暗証番号のチェック。続けて10回まちがえたら1時間受け付けない（当てずっぽうで試されないように）
 */
function checkToken_(token) {
  const want = PropertiesService.getScriptProperties().getProperty('APP_TOKEN');
  if (!want) throw new Error('GASのスクリプトプロパティに APP_TOKEN（4桁の暗証番号）が設定されていません');
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('pin_fails')) || 0;
  if (fails >= 10) throw new Error('まちがいが多いので、1時間たってからもう一度ためしてね');
  if (String(token || '') !== String(want).trim()) {
    cache.put('pin_fails', String(fails + 1), 3600);
    throw new Error('暗証番号がちがいます');
  }
  if (fails) cache.remove('pin_fails');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
