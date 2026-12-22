/**
 * 先取り：理解が進んだ日に「次の単元に進んでみる」ボタンで、次の単元をすぐ始められるようにする
 *
 * ・1時間ごとの処理（contentRun）で、次に始める単元の教科書と問題を1つだけ先に作っておく
 * ・ボタンを押すと、作っておいたものをすぐに出す（待ち時間なし）
 * ・ボタンが出る条件：今日のノルマを7割以上できた／「学習中」の単元がたまっていない／先取りは1日2単元まで
 * ・毎朝のノルマで同じ単元を始めることになったら、作っておいた問題をそのまま使う（むだにしない）
 */

function advanceRows_() {
  const sh = sheet_(ADVANCE.SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues().map((r, i) => ({
    row: i + 2, unitId: String(r[0]), unitName: String(r[1]), subject: String(r[2]), setId: String(r[3]),
    state: String(r[4]), prepared: dstr_(r[5]), started: dstr_(r[6]),
  }));
}

function setAdvanceState_(row, state, startedDate) {
  const sh = sheet_(ADVANCE.SHEET);
  sh.getRange(row, 5).setValue(state);
  if (startedDate) sh.getRange(row, 7).setValue(startedDate);
}

/** 今日先取りで始めた単元 */
function advancedToday_() {
  const today = today_();
  return advanceRows_().filter(a => a.state === '開始' && a.started === today);
}

/** ここ3日で先取りを始めた単元（毎朝のノルマで同じ単元を重ねて始めないように） */
function recentlyAdvancedUnits_() {
  const from = addDays_(today_(), -3);
  const map = {};
  advanceRows_().filter(a => a.state === '開始' && a.started >= from).forEach(a => { map[a.unitId] = true; });
  return map;
}

/** 次に始める単元の候補（毎朝の選び方と同じ考え方で1つ） */
function nextUnitCandidate_() {
  const today = today_();
  const m = loadMastery_();
  const units = loadUnits_().sort((a, b) => Number(a['順番']) - Number(b['順番']));
  const ids = {};
  units.forEach(u => { ids[String(u['単元ID'])] = true; });
  const st = id => (m.map[id] || {})['状態'] || '未習';
  const grade = u => Number(u['学年']) || 5;
  const phase1 = today <= S2.PHASE1_END;
  const busy = {};
  advanceRows_().filter(a => a.state === '準備済み' || a.state === '開始').forEach(a => { busy[a.unitId] = true; });
  todayNewUnitIds_().forEach(id => { busy[id] = true; });

  const prereqOk = u => String(u['前に必要な単元'] || '').split(/[,、\s]+/).filter(Boolean).every(id => !ids[id] || st(id) !== '未習');
  const ok = u => { const id = String(u['単元ID']); return !busy[id] && st(id) === '未習' && prereqOk(u); };
  let pool = units.filter(u => grade(u) <= 5 && ok(u));
  let scope = units.filter(u => grade(u) <= 5);
  if (!pool.length && !phase1) { pool = units.filter(u => grade(u) >= 6 && ok(u)); scope = units.filter(u => grade(u) >= 6); }
  return balancedPick_(pool, 1, scope, st)[0] || null;
}

/** 次の単元の教科書と問題を先に作っておく（すでに1つあれば何もしない） */
function prepareNextUnit_() {
  if (advanceRows_().some(a => a.state === '準備済み')) return '';
  const u = nextUnitCandidate_();
  if (!u) return '';
  const unit = { kind: '新規', unitId: String(u['単元ID']), unitName: u['単元名'], subject: u['教科'], grade: Number(u['学年']) || 5, count: S2.NEW_PER_UNIT, memo: u['メモ'] || '' };
  ensureTextbook_(unit);
  const result = requestProblems_([unit], CONFIG.MODELS.problems);
  const problems = (result[unit.unitId] || []).slice(0, unit.count);
  if (!problems.length) return '';
  const setId = 'N-' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMddHHmm');
  writeProblems_(setId, problems.map(p => problemItem_(unit, p, '新規')));
  appendByHeader_(sheet_(ADVANCE.SHEET), { 単元ID: unit.unitId, 単元名: unit.unitName, 教科: unit.subject, セットID: setId, 状態: '準備済み', 準備日: today_(), 開始日: '' });
  return unit.unitName;
}

/** 毎朝のノルマで新しく始める単元に、作っておいた問題があればそれを使う */
function takePreparedForDaily_(newUnits) {
  const out = {};
  const rows = advanceRows_().filter(a => a.state === '準備済み');
  newUnits.forEach(u => {
    const a = rows.find(r => r.unitId === u.unitId);
    if (!a) return;
    const probs = getProblems_(a.setId);
    if (!probs.length) return;
    out[u.unitId] = probs.map(p => ({
      text: String(p['問題文']), answer: String(p['正答']), format: String(p['答えの形式'] || '数値'), choices: parseChoices_(p['選択肢']),
    }));
    setAdvanceState_(a.row, 'ノルマで使用');
  });
  return out;
}

/** 「次の単元に進む」ボタンを出せるか */
function advanceStatus_() {
  const today = today_();
  const sets = getSets();
  const daily = sets.filter(s => !s.extra && !s.advance).pop();
  const adv = advancedToday_();
  const openAdv = sets.find(s => s.advance && !s.submitted);
  const prepared = advanceRows_().find(a => a.state === '準備済み');
  const learning = loadMastery_().list.filter(u => u['状態'] === '学習中').length;
  const base = { available: false, unitName: prepared ? prepared.unitName : '', subject: prepared ? prepared.subject : '', open: openAdv ? openAdv.id : '' };

  if (openAdv) return Object.assign(base, { reason: '先取りした単元のセットがまだだよ' });
  if (!daily || !daily.submitted) return Object.assign(base, { reason: 'きょうのセットを7割以上できたら、次の単元に進めるよ' });
  if (daily.correct / daily.count < ADVANCE.MIN_RATE) return Object.assign(base, { reason: 'きょうのセットが7割に届かなかったので、きょうは復習をがんばろう' });
  if (learning >= S2.MAX_LEARNING_UNITS) return Object.assign(base, { reason: 'まだ分かっていない単元が' + learning + 'つあるので、先に「もっと解く」で復習しよう' });
  if (adv.length >= ADVANCE.MAX_PER_DAY) return Object.assign(base, { reason: 'きょうはもう' + adv.length + 'つ進んだよ。すごい！' });
  if (!prepared) return Object.assign(base, { reason: '次の単元をじゅんび中（1時間以内にできるよ）' });
  return Object.assign(base, { available: true, reason: '' });
}

/** ボタンを押したとき：作っておいた単元をすぐに始める */
function startAdvance() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const s = advanceStatus_();
    if (!s.available) throw new Error(s.reason || 'いまは進めません');
    const a = advanceRows_().find(r => r.state === '準備済み');
    setAdvanceState_(a.row, '開始', today_());
    return { setId: a.setId, unitId: a.unitId, unitName: a.unitName, subject: a.subject, hasBook: !!findTextbookRow_(a.unitId) };
  } finally {
    lock.releaseLock();
  }
}
