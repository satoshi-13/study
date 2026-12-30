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

/** 読むだけのAPI（シートを書きかえない） */
const READ_ONLY_ACTIONS = ['ping', 'home', 'sets', 'set', 'points', 'challenge', 'masu', 'textbooks', 'textbook', 'cards', 'history', 'review'];
const HOME_CACHE_SEC = 180;

function handle_(req) {
  try {
    // ログイン画面の名前の一覧（番号はいらない。名前だけ返す）
    if (req.action === 'children') return json_({ ok: true, data: childrenList_() });
    checkToken_(req.token, req.child);
    const readOnly = READ_ONLY_ACTIONS.indexOf(req.action) >= 0;
    READ_MEMO_ = readOnly ? {} : null;
    // ホーム画面は3分だけ覚えておく（何かを書きこんだら消す）
    if (req.action === 'home') {
      const hit = CacheService.getScriptCache().get(homeCacheKey_());
      if (hit) return json_({ ok: true, data: JSON.parse(hit) });
    }
    const routes = {
      ping: () => 'ok',
      home: () => getHome(),
      sets: () => getSets(),
      set: () => getSet(req.printId),
      submit: () => {
        const r = submitAnswer(req.printId, req.images, req.choices, req.timing);
        // 間違えた問題の解説を、うしろで先に作っておく（「解説を見る」をすぐ開けるように）
        const wrong = (r.items || []).filter(x => x.judge === '×').map(x => String(x.id));
        if (wrong.length) { try { queueJob_('explain', child_().id, wrong.join(',')); } catch (e) { console.error('解説の予約: ' + e); } }
        return r;
      },
      extra: () => extraSet(),
      explain: () => explainProblem(req.problemId),
      history: () => getHistory(),
      review: () => getReview(req.printId),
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
      textbook: () => getTextbookForApp_(req.unitId),
      cards: () => getDueCards(),
      cardResults: () => saveCardResults(req.results),
    };
    const fn = routes[req.action];
    if (!fn) throw new Error('知らない操作です: ' + req.action);
    if (!readOnly) clearHomeCache_();
    const data = fn();
    if (!readOnly) clearHomeCache_();
    if (req.action === 'home') {
      try { CacheService.getScriptCache().put(homeCacheKey_(), JSON.stringify(data), HOME_CACHE_SEC); } catch (e) { /* 大きすぎるときは覚えない */ }
    }
    return json_({ ok: true, data: data });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: String((err && err.message) || err) });
  } finally {
    READ_MEMO_ = null;
    useChild_(CHILDREN[0]);
  }
}

function homeCacheKey_() { return childKey_('home_' + today_()); }

/** 何かが変わったら、覚えておいたホーム画面を消す（毎朝の処理・1時間ごとの処理からも呼ぶ） */
function clearHomeCache_() {
  try { CacheService.getScriptCache().remove(homeCacheKey_()); } catch (e) { /* なにもしない */ }
}

/**
 * 暗証番号のチェック。続けて10回まちがえたら1時間受け付けない（当てずっぽうで試されないように）
 */
/**
 * 番号のチェック。child を送ってきたらその子の番号と、送ってこなければ（前の画面）1人目の番号と比べる。
 * 合っていたら、その子に切り替える
 */
function checkToken_(token, childId) {
  const c = childId ? childById_(String(childId)) : CHILDREN[0];
  if (!c) throw new Error('名前が見つかりません。もう一度えらんでね');
  const want = childPin_(c);
  if (!want) throw new Error(c.name + 'さんの番号がまだ設定されていません（メニュー「子どもを追加・番号を設定」）');
  const cache = CacheService.getScriptCache();
  const key = 'pin_fails_' + c.id;
  const fails = Number(cache.get(key)) || 0;
  if (fails >= 10) throw new Error('まちがいが多いので、1時間たってからもう一度ためしてね');
  if (String(token || '') !== want) {
    cache.put(key, String(fails + 1), 3600);
    throw new Error('番号がちがいます');
  }
  if (fails) cache.remove(key);
  useChild_(c);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
