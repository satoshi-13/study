/**
 * 1時間ごとに動く処理：教科書と一問一答カードを少しずつ作る
 * （GASは1回6分までなので、毎朝のプリント作成とは分けて、時間内にできる分だけ進める）
 *
 *  ・月1回の模試づくり、週1回のつまずき分析・振り返り（毎朝の処理が重くならないよう、こちらで）
 *  0. 「次の単元に進む」用に、次の単元の教科書と問題を先に作っておく（1つだけ）
 *  1. 今日始めた新しい単元の教科書
 *  2. 今日始めた新しい単元のカード
 *  3. すでに定着している単元のカード（1日3単元まで）
 *  4. 教科書がまだない「始めた単元」の教科書（今日のセットに出ている単元から先に。時間のあるだけ）
 */

function contentRun() {
  clearHomeCache_(); // 教科書・先取りの準備などが変わるので、ホーム画面を作り直させる
  const started = Date.now();
  const timeLeft = () => S4.TIME_BUDGET_MS - (Date.now() - started);
  ensureAllSheets_();
  const units = loadUnits_();
  const info = id => {
    const u = units.find(x => String(x['単元ID']) === id) || {};
    return { unitId: id, unitName: u['単元名'], subject: u['教科'], grade: u['学年'], memo: u['メモ'] || '' };
  };
  const done = [];

  const props = childProps_();
  const today = today_();
  // 模試：毎月 MOCK_DAY 日以降に、その月の分がまだなければ作る
  if (Number(today.slice(8)) >= AGENT.MOCK_DAY && timeLeft() > 240000) {
    try { const id = createMock_(); if (id) done.push('模試:' + id); } catch (e) { console.error('模試: ' + e); }
  }
  // つまずき分析：決めた曜日に週1回
  const rootKey = 'root_' + weekStart_(today);
  if (new Date().getDay() === AGENT.ROOT_WEEKDAY && !props.getProperty(rootKey) && timeLeft() > 120000) {
    props.setProperty(rootKey, '1');
    try { const r = rootAnalysis_(); if (r) done.push('つまずき分析:' + r.unitName); } catch (e) { console.error('つまずき分析: ' + e); }
  }

  // 振り返り：決めた曜日に週1回（教え方メモを書き直す）
  const refKey = 'reflect_' + weekStart_(today);
  if (new Date().getDay() === REFLECT.WEEKDAY && !props.getProperty(refKey) && timeLeft() > 120000) {
    props.setProperty(refKey, '1');
    try { const r = reflectRun(); done.push('振り返り:' + r.message); } catch (e) { console.error('振り返り: ' + e); }
  }

  if (timeLeft() > 200000) {
    const prepared = prepareNextUnit_();
    if (prepared) done.push('先取りの準備:' + prepared);
  }

  const todayNew = todayNewUnitIds_();
  for (let i = 0; i < todayNew.length; i++) {
    if (timeLeft() < 150000) return done;
    if (ensureTextbook_(info(todayNew[i]))) done.push('教科書:' + todayNew[i]);
  }

  // 教科書がない単元（やり直しのあとなど）：今日のセットに出ている単元 → ほかの始めた単元 の順に
  const missing = textbookMissingUnits_();
  for (let i = 0; i < missing.length; i++) {
    if (timeLeft() < 150000) break;
    if (ensureTextbook_(info(missing[i]))) done.push('教科書:' + missing[i]);
  }

  let have = unitsWithCards_();
  for (let i = 0; i < todayNew.length; i++) {
    if (timeLeft() < 60000) return done;
    if (!have[todayNew[i]]) { createCards_(info(todayNew[i])); done.push('カード:' + todayNew[i]); }
  }

  const key = 'backfill_' + today_();
  let count = Number(props.getProperty(key)) || 0;
  have = unitsWithCards_();
  const m = loadMastery_();
  const targets = m.list.filter(u => ['定着中', '完全理解', '学習中'].indexOf(u['状態']) >= 0 && !have[String(u['単元ID'])]);
  for (let i = 0; i < targets.length && count < S4.BACKFILL_PER_DAY; i++) {
    if (timeLeft() < 60000) break;
    createCards_(info(String(targets[i]['単元ID'])));
    count++;
    props.setProperty(key, String(count));
    done.push('カード:' + targets[i]['単元ID']);
  }
  return done;
}
