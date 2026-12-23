/**
 * エージェント機能（裏で自分で判断して動くもの）
 *  ・サッカー連動（試合の日は休み、練習で遅い日・遠征の次の日は軽め）
 *  ・この子専用の忘れ方（教科ごとに復習の間隔を自動で調整）
 *  ・手抜きがあった単元の記録
 *  ・つまずきの根っこ探し（週1回）と特訓
 *  ・模試（月1回）と、模試・過去問で落とした単元の重点化
 *  ・ペースの見張り（期限に遅れそうか）
 *  ・合格予測
 *  ・ライバルAI
 *  ・親へのほめポイント
 *  ・自分のデータで問題（マイデータ）
 */

/* ========== サッカー連動 ========== */

/** 'rest'（試合・遠征の日）/ 'light'（練習の日・遠征の次の日）/ 'normal' */
function dayMode_(date) {
  const rows = readRows_(sheet_('サッカー予定'));
  const on = d => rows.filter(r => dstr_(r['日付']) === d).map(r => String(r['種類']));
  const t = on(date), y = on(addDays_(date, -1));
  if (t.some(k => k.indexOf('試合') >= 0 || k.indexOf('遠征') >= 0 || k.indexOf('大会') >= 0)) return 'rest';
  if (t.some(k => k.indexOf('練習') >= 0) || y.some(k => k.indexOf('遠征') >= 0 || k.indexOf('大会') >= 0)) return 'light';
  return 'normal';
}

function addSoccer(date, kind, memo) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('日付は 2027-01-10 の形で入れてね');
  if (['試合', '練習', '遠征', '大会'].indexOf(kind) < 0) throw new Error('種類がおかしいよ');
  appendByHeader_(sheet_('サッカー予定'), { 日付: date, 種類: kind, メモ: memo || '' });
  return soccerUpcoming_();
}

function soccerUpcoming_() {
  const today = today_();
  return readRows_(sheet_('サッカー予定'))
    .map(r => ({ date: dstr_(r['日付']), kind: String(r['種類']), memo: String(r['メモ'] || '') }))
    .filter(r => r.date >= today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 8);
}

/* ========== この子専用の忘れ方 ========== */

/**
 * 最近60日の復習の結果から、教科ごとに復習の間隔を伸び縮みさせる
 * 正答率が高い教科は間隔を長く（最大1.5倍）、低い教科は短く（最小0.6倍）
 */
function computeIntervalMultipliers_() {
  const from = addDays_(today_(), -60);
  const kindById = {}, subjById = {};
  readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).forEach(p => { kindById[String(p['問題ID'])] = p['種類']; subjById[String(p['問題ID'])] = p['教科']; });
  const stat = {};
  readRows_(sheet_(CONFIG.SHEET_LOG)).forEach(r => {
    if (dstr_(r['日時']) < from) return;
    const id = String(r['問題ID']);
    if (['復習', '演習', '追加', '特訓'].indexOf(kindById[id]) < 0) return;
    if (r['判定'] !== '○' && r['判定'] !== '×') return;
    const s = subjById[id];
    if (!stat[s]) stat[s] = { ok: 0, n: 0 };
    stat[s].n++;
    if (r['判定'] === '○' && !r['手抜き']) stat[s].ok++;
  });
  const mult = {};
  Object.keys(stat).forEach(s => {
    if (stat[s].n < 10) return; // データが少ないうちは変えない
    const rate = stat[s].ok / stat[s].n;
    mult[s] = Math.round(Math.max(0.6, Math.min(1.5, 1 + (rate - 0.85) * 2)) * 100) / 100;
  });
  PropertiesService.getScriptProperties().setProperty('interval_mult', JSON.stringify(mult));
  _intervalMult = mult;
  return mult;
}

let _intervalMult = null;
function intervalFor_(u, stage) {
  if (!_intervalMult) {
    try { _intervalMult = JSON.parse(PropertiesService.getScriptProperties().getProperty('interval_mult') || '{}'); } catch (e) { _intervalMult = {}; }
  }
  const base = S2.INTERVALS[Math.min(stage, S2.INTERVALS.length - 1)];
  return Math.max(1, Math.round(base * (_intervalMult[u['教科']] || 1)));
}

/* ========== 手抜き ========== */

/** 最近手抜きがあった単元 */
function cheatUnits_() {
  const from = addDays_(today_(), -AGENT.CHEAT_DAYS);
  const map = {};
  readRows_(sheet_(CONFIG.SHEET_LOG)).forEach(r => { if (r['手抜き'] && dstr_(r['日時']) >= from) map[String(r['単元ID'])] = true; });
  return map;
}

/* ========== つまずきの根っこ探し ========== */

function activeRoot_() {
  const today = today_();
  return readRows_(sheet_('つまずき分析')).filter(r => r['根っこの単元ID'] && dstr_(r['終了日']) >= today)
    .map(r => ({ unitId: String(r['根っこの単元ID']), unitName: String(r['単元名']), reason: String(r['理由']), until: dstr_(r['終了日']) }))
    // 週1回の分析と「わからない3回」の特訓が重なることがあるので、新しい2つまで
    .reverse().filter((r, i, a) => a.findIndex(x => x.unitId === r.unitId) === i).slice(0, 2);
}

/** 最近2週間の間違いを単元をまたいで見て、本当のつまずき（根っこ）を探す */
function rootAnalysis_() {
  const from = addDays_(today_(), -14);
  const probById = {};
  readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).forEach(p => { probById[String(p['問題ID'])] = p; });
  const wrong = readRows_(sheet_(CONFIG.SHEET_LOG)).filter(r => r['判定'] === '×' && dstr_(r['日時']) >= from).slice(-40)
    .map(r => ({ 単元: r['単元名'], 問題: String((probById[String(r['問題ID'])] || {})['問題文'] || '').slice(0, 120), 子どもの答え: r['読み取った答え'], 正答: r['正答'], メモ: r['AIコメント'] }));
  if (wrong.length < 4) return null;
  const units = loadUnits_().map(u => ({ id: u['単元ID'], 教科: u['教科'], 学年: u['学年'], 名前: u['単元名'] }));
  const prompt = [
    'あなたは小学5年生の学習を見ている先生です。最近2週間に間違えた問題を、単元をまたいで見てください。',
    '表に出ている単元ではなく、本当の原因になっている「根っこ」の単元（例：速さ・割合・食塩水の間違いが、どれも小数のわり算のミスから来ている）を1つ見つけてください。',
    '間違い: ' + JSON.stringify(wrong),
    '単元一覧: ' + JSON.stringify(units),
    '',
    'ルール：根っこがはっきりしない、または間違いがばらばらなら found は false にする。rootUnitId は単元一覧の id から選ぶ。reason は親向けに2文で。days は特訓する日数（3〜7）。',
    '出力はJSONのみ: {"found":true,"rootUnitId":"","reason":"","days":5}',
  ].join('\n');
  const r = askJson_(prompt, 1500, CONFIG.MODELS.judge);
  if (!r.found || !units.some(u => u.id === r.rootUnitId)) return null;
  const name = (units.find(u => u.id === r.rootUnitId) || {}).名前;
  const until = addDays_(today_(), Math.max(3, Math.min(7, Number(r.days) || 5)) - 1);
  appendByHeader_(sheet_('つまずき分析'), { 日付: today_(), 根っこの単元ID: r.rootUnitId, 単元名: name, 理由: r.reason, 終了日: until });
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '【家庭学習】つまずきの根っこが見つかりました',
    '根っこの単元：' + name + '\n' + r.reason + '\n\n' + until + ' まで、毎日のセットにこの単元の特訓を入れます。\n\n' + ss_().getUrl());
  return { unitId: r.rootUnitId, unitName: name };
}

/* ========== 重点の単元（模試・過去問で落とした単元） ========== */

function focusUnits_() {
  try {
    const f = JSON.parse(PropertiesService.getScriptProperties().getProperty('focus') || '{}');
    return f.until && f.until >= today_() ? (f.units || []) : [];
  } catch (e) { return []; }
}

function addFocus_(unitIds) {
  const merged = focusUnits_().concat(unitIds).filter((x, i, a) => x && a.indexOf(x) === i).slice(-8);
  PropertiesService.getScriptProperties().setProperty('focus', JSON.stringify({ units: merged, until: addDays_(today_(), AGENT.FOCUS_DAYS) }));
}

/* ========== 模試（月1回） ========== */

function mockId_(date) { return 'M-' + date.slice(0, 7).replace('-', ''); }

/** 今月の模試がまだなら作る（始めた単元から、4教科×6問） */
function createMock_() {
  const id = mockId_(today_());
  if (printExists_(id)) return '';
  const m = loadMastery_();
  const units = loadUnits_();
  const plan = [];
  ['算数', '国語', '理科', '社会'].forEach(subj => {
    const pool = m.list.filter(u => u['教科'] === subj && u['状態'] !== '未習');
    shuffle_(pool).slice(0, AGENT.MOCK_PER_SUBJECT).forEach(u => {
      const info = units.find(x => String(x['単元ID']) === String(u['単元ID'])) || {};
      plan.push({ kind: '模試', unitId: String(u['単元ID']), unitName: u['単元名'], subject: subj, grade: Number(u['学年']) || 5, count: 1, memo: info['メモ'] || '' });
    });
  });
  if (plan.length < 4) return '';
  const gen = generateProblems_(plan, Date.now(), CONFIG.MODELS.problems);
  const items = [];
  gen.forEach(g => g.problems.forEach(p => items.push(problemItem_(g, p, '模試'))));
  if (!items.length) return '';
  writeProblems_(id, items);
  return id;
}

/** 模試の結果を分析して、落とした単元を重点にし、親に知らせる */
function analyzeMock_(printId, items) {
  const by = {};
  items.forEach(x => {
    const s = x.p['教科'];
    if (!by[s]) by[s] = { ok: 0, n: 0 };
    by[s].n++;
    if (x.judge === '○' && !x.cheat) by[s].ok++;
  });
  const missed = items.filter(x => x.judge === '×').map(x => String(x.p['単元ID']));
  addFocus_(missed);
  const lines = Object.keys(by).map(s => s + '：' + by[s].ok + '/' + by[s].n + '（' + Math.round(by[s].ok / by[s].n * 100) + '%）');
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '【家庭学習】' + printId + ' の模試の結果',
    lines.join('\n') + '\n\n落とした単元（' + missed.length + '）は、これから' + AGENT.FOCUS_DAYS + '日間、毎日の復習で重点的に出します。\n\n' + ss_().getUrl());
}

function mockStatus_() {
  const id = mockId_(today_());
  if (!printExists_(id)) return null;
  const sub = readRows_(sheet_(CONFIG.SHEET_SUBMIT)).filter(s => String(s['プリントID']) === id).pop();
  return { id: id, minutes: AGENT.MOCK_MINUTES, submitted: !!sub, correct: sub ? Number(sub['正解数']) : 0, total: sub ? Number(sub['問題数']) : 0 };
}

/* ========== ペースの見張り ========== */

/** 最近14日に始めた単元の数から、今の範囲（3〜5年 または 6年）が終わる日を予想する */
function paceInfo_() {
  const today = today_();
  const phase1 = today <= S2.PHASE1_END;
  const end = phase1 ? S2.PHASE1_END : S2.PHASE2_END;
  const m = loadMastery_();
  const remaining = m.list.filter(u => u['状態'] === '未習' && ((Number(u['学年']) || 5) <= 5 || !phase1)).length;
  const from = addDays_(today, -14).replace(/-/g, '');
  const started = {};
  readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).forEach(p => {
    const id = String(p['プリントID']);
    if (p['種類'] !== '新規' || id.indexOf('P-') !== 0) return;
    if (id.slice(2, 10) >= from) started[String(p['単元ID'])] = true;
  });
  advanceRows_().forEach(a => { if (a.state === '開始' && a.started >= addDays_(today, -14)) started[a.unitId] = true; });
  const perDay = Object.keys(started).length / 14;
  const projected = remaining && perDay > 0 ? addDays_(today, Math.ceil(remaining / perDay)) : '';
  return { remaining: remaining, perDay: Math.round(perDay * 100) / 100, projected: projected, deadline: end, behind: !!projected && projected > end };
}

/* ========== 合格予測 ========== */

/**
 * 単元ごとの理解度を、入試での出やすさで重みづけして、教科ごとの予想正答率を出す
 * 模試・過去問の結果があれば半分ずつ合わせる
 */
function predict_() {
  const m = loadMastery_();
  const units = loadUnits_();
  const freq = {};
  units.forEach(u => { freq[String(u['単元ID'])] = Number(u['出やすさ']) || 2; });
  const val = { 完全理解: 1, 定着中: 0.75, 学習中: 0.4, 未習: 0 };
  const subj = {};
  m.list.forEach(u => {
    const s = u['教科'], w = freq[String(u['単元ID'])] || 2;
    if (!subj[s]) subj[s] = { w: 0, v: 0 };
    subj[s].w += w;
    subj[s].v += w * (val[u['状態']] || 0);
  });
  const exam = examRates_();
  const out = {};
  Object.keys(subj).forEach(s => {
    const unitRate = subj[s].w ? subj[s].v / subj[s].w : 0;
    out[s] = exam[s] !== undefined ? (unitRate + exam[s]) / 2 : unitRate;
  });
  const list = Object.keys(out);
  const overall = list.length ? list.reduce((a, s) => a + out[s], 0) / list.length : 0;
  const advice = m.list
    .map(u => ({ id: String(u['単元ID']), name: u['単元名'], subject: u['教科'], gain: (freq[String(u['単元ID'])] || 2) * (1 - (val[u['状態']] || 0)), state: u['状態'] }))
    .filter(x => x.state !== '未習' && x.gain > 0).sort((a, b) => b.gain - a.gain).slice(0, 3)
    .map(x => x.subject + '「' + x.name + '」');
  return { bySubject: out, overall: overall, target: AGENT.TARGET_RATE, advice: advice };
}

/** 最近の模試・過去問の教科ごとの正答率 */
function examRates_() {
  const rates = {};
  const id = mockId_(today_());
  const probs = readRows_(sheet_(CONFIG.SHEET_PROBLEMS));
  const logs = readRows_(sheet_(CONFIG.SHEET_LOG));
  [id, mockId_(addDays_(today_().slice(0, 8) + '01', -1))].forEach(mid => {
    const subjOf = {};
    probs.filter(p => String(p['プリントID']) === mid).forEach(p => { subjOf[String(p['問題ID'])] = p['教科']; });
    const st = {};
    logs.filter(r => subjOf[String(r['問題ID'])]).forEach(r => {
      const s = subjOf[String(r['問題ID'])];
      if (!st[s]) st[s] = { ok: 0, n: 0 };
      st[s].n++;
      if (r['判定'] === '○') st[s].ok++;
    });
    Object.keys(st).forEach(s => { if (rates[s] === undefined && st[s].n) rates[s] = st[s].ok / st[s].n; });
  });
  readRows_(sheet_('過去問')).slice(-8).forEach(r => {
    const s = r['教科'], full = Number(r['満点']) || 0;
    if (full) rates[s] = rates[s] === undefined ? Number(r['得点']) / full : (rates[s] + Number(r['得点']) / full) / 2;
  });
  return rates;
}

/* ========== ライバルAI ========== */

function weekStart_(date) {
  const d = new Date(date + 'T12:00:00');
  const back = (d.getDay() + 6) % 7; // 月曜はじまり
  return addDays_(date, -back);
}

/**
 * ライバル（架空のキャラ）の今週のポイント
 * この子の最近14日の1日あたりのポイントより、少しだけ上のペースで増える
 */
function rivalStatus_(date) {
  date = date || today_();
  const ws = weekStart_(date);
  const rows = readRows_(sheet_(POINTS.SHEET)).filter(r => Number(r['ポイント']) > 0 && r['種類'] === '獲得');
  const sum = (from, to) => rows.filter(r => { const d = dstr_(r['日時']); return d >= from && d <= to; }).reduce((s, r) => s + Number(r['ポイント']), 0);
  const kid = sum(ws, addDays_(ws, 6));
  const pace = Math.max(20, sum(addDays_(ws, -14), addDays_(ws, -1)) / 14);
  const days = Math.min(7, daysBetween_(ws, date) + (date === today_() ? new Date().getHours() / 24 : 1));
  const wobble = 0.95 + (Number(ws.replace(/-/g, '')) % 11) / 100; // 週ごとに少しだけ調子が変わる
  const rival = Math.round(pace * AGENT.RIVAL_EDGE * wobble * days);
  return { name: AGENT.RIVAL_NAME, kid: kid, rival: rival, weekStart: ws, leader: kid >= rival ? 'kid' : 'rival' };
}

/** 月曜の朝に先週の勝ち負けを決めて、勝っていたらボーナス */
function weeklyRivalBonus_() {
  const today = today_();
  if (new Date(today + 'T12:00:00').getDay() !== 1) return;
  const lastWeekEnd = addDays_(today, -1);
  const props = PropertiesService.getScriptProperties();
  const key = 'rival_' + weekStart_(lastWeekEnd);
  if (props.getProperty(key)) return;
  const r = rivalStatus_(lastWeekEnd);
  props.setProperty(key, r.leader);
  if (r.leader === 'kid') addPoints_(AGENT.RIVAL_WIN_BONUS, 'ライバルの' + r.name + 'に勝ったボーナス（' + r.kid + '対' + r.rival + '）');
}

/* ========== 親へのほめポイント ========== */

function praiseLine_() {
  try {
    const y = addDays_(today_(), -1);
    const logs = readRows_(sheet_(CONFIG.SHEET_LOG)).filter(r => dstr_(r['日時']) === y);
    const byUnit = {};
    logs.forEach(r => {
      const u = r['単元名'];
      if (!byUnit[u]) byUnit[u] = { ok: 0, n: 0 };
      byUnit[u].n++;
      if (r['判定'] === '○') byUnit[u].ok++;
    });
    const data = {
      きのうの単元別: byUnit, '50マス計算': masuLine_(y), '50マス計算おととい': masuLine_(addDays_(y, -1)),
      教え返し合格: readRows_(sheet_('チャレンジ記録')).filter(r => dstr_(r['日時']) === y).map(r => r['種類'] + '：' + r['単元名'] + ' ' + r['結果']),
    };
    if (!logs.length && !data['50マス計算']) return 'きのうは勉強の記録がありませんでした。';
    const prompt = '小学5年生の親に送るメールの1文を書いてください。きのうの記録から、具体的にほめるべきことを1つだけ（数字を入れて）。50字以内。\n記録: ' + JSON.stringify(data) + '\n出力はJSONのみ: {"text":""}';
    return askJson_(prompt, 300, CONFIG.MODELS.light).text || '';
  } catch (e) {
    return '';
  }
}

/* ========== マイデータ（自分の記録で問題） ========== */

function addMyData(text) {
  text = String(text || '').trim();
  if (!text) throw new Error('記録を書いてね');
  appendByHeader_(sheet_('マイデータ'), { 日付: today_(), 内容: text.slice(0, 200) });
  return myDataRecent_();
}

function myDataRecent_() {
  return readRows_(sheet_('マイデータ')).slice(-5).reverse().map(r => ({ date: dstr_(r['日付']), text: String(r['内容']) }));
}

function myDataLines_() {
  return myDataRecent_().map(r => r.date + ' ' + r.text).join(' / ');
}
