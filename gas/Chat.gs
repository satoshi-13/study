/**
 * 会話やチャレンジでAIとやりとりする機能
 *  ・教え返し：ソラ（AI）がわざと間違えて質問 → 子どもが説明して直す → 合格で「完全理解」
 *  ・面接練習：面接官（AI）が1問ずつ質問 → 最後にアドバイス
 *  ・作問チャレンジ：子どもが問題を作る → AIが判定
 *  ・作文：週1回の題 → 紙に書いて写真 → AIが添削
 *  ・過去問：答案と解答の写真 → AIが採点・分析
 */

/* ========== 会話のしくみ（教え返し・面接） ========== */

const CHAT_SYSTEM = {
  teach: u => [
    'あなたは「ソラ」という' + kidLabel_() + 'のキャラクターです。サッカーが好きで、元気で素直です。',
    '相手は同じ' + kidLabel_() + 'で、あなたに「' + u.subject + '・' + u.unitName + '」を教えてくれる先生役です。',
    'あなたは、この単元でよくある間違い（勘違い）を1つ持っています。最初の発言で、その勘違いが分かる質問をしてください（例：「割合って、大きい数を小さい数でわればいいんだよね？」）。',
    '相手の説明を聞いて、正しくて分かりやすければ納得します。あいまいなら「どうして？」「例えば？」と1つだけ聞き返します。',
    '絶対に自分から正しい答えを言わないでください。答えを教えるのは相手の役目です。',
    '相手の返事が' + AGENT.CHAT_TURNS + '回目になったら、必ず判定して done を true にします。',
    'passed は、相手が自分の言葉で正しく説明できたときだけ true。用語を並べただけ・まちがいが残っているときは false。',
    'feedback は判定のときだけ、相手（子ども）に向けて、よかったところと足りなかったところを2文で。',
    '話し言葉で短く（2〜3文）。' + kanjiRule_() + '。',
    '出力は毎回JSONのみ: {"reply":"","done":false,"passed":false,"feedback":""}',
  ].join('\n'),
  interview: () => [
    'あなたは高知県の土佐塾中学校の入試の面接官です。相手は受験に向けて練習中の' + kidLabel_() + 'です。',
    'やさしく、でも本番と同じようにていねいな言葉で、1回に1つずつ質問します。質問は全部で5つ。',
    '質問の例：この学校を受けた理由／小学校でがんばったこと（サッカーをしていることは聞いてよい）／中学校でがんばりたいこと／自分の長所と短所／最近よく考えていること。',
    '相手が答えたら、ひとこと受けとめてから次の質問をします（ほめすぎない）。',
    '5つ目の答えを聞いたら done を true にして、feedback に全体のアドバイスを書きます：よかったところ2つ、直すとよいところ2つ（話し方・中身の具体性・結論から話すか、など）。総合評価を A・B・C で passed は A か B なら true。',
    '出力は毎回JSONのみ: {"reply":"","done":false,"passed":false,"feedback":""}',
  ].join('\n'),
};

function chatGet_(id) {
  const v = CacheService.getScriptCache().get('chat_' + id);
  if (!v) throw new Error('時間がたったので、はじめからやり直してね');
  return JSON.parse(v);
}
function chatPut_(id, c) { CacheService.getScriptCache().put('chat_' + id, JSON.stringify(c), 21600); }

function chatAsk_(c) {
  const msgs = c.history.length ? c.history : [{ role: 'user', content: '（はじめてください）' }];
  const text = callClaudeChat_(c.system, msgs, 1200, CONFIG.MODELS.chat);
  const r = parseJson_(text);
  return { reply: String(r.reply || ''), done: !!r.done, passed: !!r.passed, feedback: String(r.feedback || ''), raw: text };
}

/** 教え返しを始める */
function teachStart(unitId) {
  const u = loadMastery_().map[String(unitId)];
  if (!u || u['教え返し'] !== '待ち') throw new Error('この単元はいま教え返しの対象ではないよ');
  const unit = { unitId: String(unitId), unitName: u['単元名'], subject: u['教科'] };
  const c = { kind: 'teach', unit: unit, system: CHAT_SYSTEM.teach(unit), history: [], turns: 0 };
  const r = chatAsk_(c);
  c.history = [{ role: 'user', content: '（はじめてください）' }, { role: 'assistant', content: r.raw }];
  const id = Utilities.getUuid();
  chatPut_(id, c);
  return { id: id, who: 'ソラ', message: r.reply, maxTurns: AGENT.CHAT_TURNS };
}

/** 面接練習を始める */
function interviewStart() {
  const c = { kind: 'interview', system: CHAT_SYSTEM.interview(), history: [], turns: 0 };
  const r = chatAsk_(c);
  c.history = [{ role: 'user', content: '（はじめてください）' }, { role: 'assistant', content: r.raw }];
  const id = Utilities.getUuid();
  chatPut_(id, c);
  return { id: id, who: '面接官', message: r.reply, maxTurns: 5 };
}

/** 子どもの返事を送る（教え返し・面接 共通） */
function chatReply(id, text) {
  text = String(text || '').trim();
  if (!text) throw new Error('返事を書いてね');
  const c = chatGet_(id);
  if (c.finished) throw new Error('この会話はもう終わっているよ');
  c.turns++;
  c.history.push({ role: 'user', content: text.slice(0, 600) });
  const limit = c.kind === 'teach' ? AGENT.CHAT_TURNS : 5;
  if (c.turns >= limit) c.history[c.history.length - 1].content += '\n（これが最後の返事です。判定してください）';
  const r = chatAsk_(c);
  c.history.push({ role: 'assistant', content: r.raw });
  const done = r.done || c.turns >= limit;
  let result = null;
  if (done) {
    c.finished = true;
    result = finishChat_(c, r);
  }
  chatPut_(id, c);
  return { message: r.reply, done: done, passed: done ? r.passed : false, feedback: done ? r.feedback : '', result: result };
}

function finishChat_(c, r) {
  const rec = sheet_('チャレンジ記録');
  if (c.kind === 'teach') {
    let pts = 0;
    if (r.passed) {
      const m = loadMastery_();
      const u = m.map[c.unit.unitId];
      if (u) {
        u['教え返し'] = '合格';
        u['段階'] = S2.MASTER_STAGE;
        u['状態'] = '完全理解';
        u['次の復習日'] = addDays_(today_(), intervalFor_(u, S2.MASTER_STAGE));
        saveMastery_(m);
      }
      pts = AGENT.TEACH_BONUS;
      addPoints_(pts, '教え返し合格：' + c.unit.unitName);
    }
    appendByHeader_(rec, { 日時: new Date(), 種類: '教え返し', 単元ID: c.unit.unitId, 単元名: c.unit.unitName, 結果: r.passed ? '合格' : 'もう少し', ポイント: pts, メモ: r.feedback });
    return { points: pts };
  }
  appendByHeader_(rec, { 日時: new Date(), 種類: '面接練習', 単元ID: '', 単元名: '', 結果: r.passed ? 'よい' : 'もう少し', ポイント: 0, メモ: r.feedback });
  return { points: 0 };
}

function teachPending_() {
  return loadMastery_().list.filter(u => u['教え返し'] === '待ち')
    .map(u => ({ unitId: String(u['単元ID']), unitName: String(u['単元名']), subject: String(u['教科']) }));
}

/* ========== 作問チャレンジ ========== */

/** 今日の作問チャレンジの単元（定着中・完全理解の単元から1日1つ） */
function makerTarget_() {
  const today = today_();
  const done = readRows_(sheet_('チャレンジ記録')).some(r => r['種類'] === '作問' && dstr_(r['日時']) === today);
  if (done) return null;
  const pool = loadMastery_().list.filter(u => ['定着中', '完全理解'].indexOf(u['状態']) >= 0);
  if (!pool.length) return null;
  const n = Number(today.replace(/-/g, '')) % pool.length; // 1日の中では同じ単元
  const u = pool[n];
  return { unitId: String(u['単元ID']), unitName: String(u['単元名']), subject: String(u['教科']) };
}

function makerSubmit(unitId, problem, answer) {
  const t = makerTarget_();
  if (!t || t.unitId !== String(unitId)) throw new Error('きょうの作問チャレンジはもう終わっているよ');
  problem = String(problem || '').trim();
  answer = String(answer || '').trim();
  if (problem.length < 10 || !answer) throw new Error('問題と答えを両方書いてね');
  const prompt = [
    '' + kidLabel_() + 'が自分で作った問題を判定してください。単元：' + t.subject + '「' + t.unitName + '」',
    '問題：' + problem,
    'この子が考えた答え：' + answer,
    '',
    '判定：valid は、問題としてなりたっていて（情報が足りている・答えが1つに決まる）、この単元の内容になっているか。',
    'correctAnswer は正しい答え。answerMatches は、この子の答えが正しいか。',
    'good はよいところ1文、fix は直すとよいところ1文（子ども向け、やさしく）。',
    '出力はJSONのみ: {"valid":true,"correctAnswer":"","answerMatches":true,"good":"","fix":""}',
  ].join('\n');
  const r = askJson_(prompt, 800, CONFIG.MODELS.judge);
  const ok = !!r.valid && !!r.answerMatches;
  const pts = ok ? AGENT.MAKER_BONUS : 0;
  if (pts) addPoints_(pts, '作問チャレンジ：' + t.unitName);
  appendByHeader_(sheet_('チャレンジ記録'), { 日時: new Date(), 種類: '作問', 単元ID: t.unitId, 単元名: t.unitName, 結果: ok ? '合格' : 'もう少し', ポイント: pts, メモ: problem + ' ／ 答え：' + answer });
  return { ok: ok, valid: !!r.valid, answerMatches: !!r.answerMatches, correctAnswer: String(r.correctAnswer || ''), good: String(r.good || ''), fix: String(r.fix || ''), points: pts };
}

/* ========== 作文（週1回） ========== */

function writingTask_() {
  const ws = weekStart_(today_());
  const props = childProps_();
  const key = 'writing_' + ws;
  let task = null;
  try { task = JSON.parse(props.getProperty(key) || 'null'); } catch (e) { task = null; }
  if (!task) {
    const habits = readRows_(sheet_('作文')).slice(-4).map(r => r['くせ']).filter(Boolean).join('、');
    const prompt = [
      '中学受験（土佐塾中）を目指す' + kidLabel_() + 'の、今週の作文の題を1つ作ってください。200字くらいで書けるもの。',
      'サッカーや学校生活など、身近で、自分の考えと理由を書くもの。',
      habits ? '最近の作文のくせ：' + habits + '。これを直す練習になる「書き方のポイント」を tip に1文で。' : 'tip には、書き方のポイント（結論→理由→例→まとめ など）を1文で。',
      '出力はJSONのみ: {"theme":"","tip":""}',
    ].join('\n');
    task = askJson_(prompt, 400, CONFIG.MODELS.light);
    props.setProperty(key, JSON.stringify(task));
  }
  const done = readRows_(sheet_('作文')).some(r => dstr_(r['日付']) >= ws && String(r['題']) === String(task.theme));
  return { theme: String(task.theme || ''), tip: String(task.tip || ''), done: done, weekStart: ws };
}

function writingSubmit(images) {
  if (!images || !images.length) throw new Error('作文の写真をとってね');
  const t = writingTask_();
  if (t.done) throw new Error('今週の作文はもう出してあるよ');
  const b64list = images.map(d => String(d).replace(/^data:image\/\w+;base64,/, ''));
  const content = b64list.map(b64 => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } }));
  content.push({ type: 'text', text: [
    '画像は' + kidLabel_() + 'が紙に書いた作文です。題：「' + t.theme + '」',
    '1. 本文をそのまま書き起こす（text）',
    '2. 10点満点で評価する（score）。中学入試の作文として、題に合っているか・考えと理由がはっきりしているか・組み立て・表記（漢字、句読点、原稿用紙の使い方）で見る',
    '3. よいところ（good、2つ）と直すところ（fix、2つ）を、子どもに向けてやさしく具体的に',
    '4. くせ（habits）：くり返し出ている書き方のくせを短い言葉で（例：「〜と思いました」が多い、理由がない）',
    '5. 直した例（sample）：いちばん直したい1文を書き直した例',
    '出力はJSONのみ: {"text":"","score":7,"good":["",""],"fix":["",""],"habits":[""],"sample":""}',
  ].join('\n') });
  const r = parseJson_(callClaude_(content, 3000, CONFIG.MODELS.judge));
  appendByHeader_(sheet_('作文'), {
    日付: today_(), 題: t.theme, 点: Number(r.score) || 0, よいところ: (r.good || []).join(' / '), 直すところ: (r.fix || []).join(' / '),
    くせ: (r.habits || []).join('、'), 本文: String(r.text || ''),
  });
  addPoints_(AGENT.WRITING_BONUS, '今週の作文');
  return { score: Number(r.score) || 0, good: r.good || [], fix: r.fix || [], sample: String(r.sample || ''), points: AGENT.WRITING_BONUS };
}

/* ========== 過去問 ========== */

/**
 * 過去問の採点と分析
 * @param {string} subject 教科
 * @param {string} year 年度（メモ用）
 * @param {number} full 満点
 * @param {string[]} answers 子どもの答案の写真
 * @param {string[]} keys 解答・配点のページの写真
 */
function submitPastExam(subject, year, full, answers, keys) {
  if (!answers || !answers.length || !keys || !keys.length) throw new Error('答案と解答の写真を両方とってね');
  if ((answers.length + keys.length) > 14) throw new Error('写真は合わせて14枚までにしてね');
  full = Number(full) || 100;
  const units = loadUnits_().filter(u => u['教科'] === subject).map(u => ({ id: u['単元ID'], 名前: u['単元名'] }));
  const img = d => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: String(d).replace(/^data:image\/\w+;base64,/, '') } });
  const content = [{ type: 'text', text: '【ここから解答・配点のページ】' }].concat(keys.map(img))
    .concat([{ type: 'text', text: '【ここから子どもの答案】' }]).concat(answers.map(img));
  content.push({ type: 'text', text: [
    '中学入試の過去問（' + subject + '、' + (year || '年度不明') + '、満点' + full + '点）を採点してください。',
    '解答・配点のページにしたがって、子どもの答案を1問ずつ採点し、合計点を出してください。配点が読み取れない問題は均等に分けてください。',
    '間違えた問題は、次の単元一覧のどれに当たるかを unitIds に入れてください（なければ空）。',
    '単元一覧: ' + JSON.stringify(units),
    'comment は親向けに、点を落とした原因と、これからやるとよいことを3文で。',
    '出力はJSONのみ: {"score":0,"items":[{"q":"大問1(1)","ok":true,"points":0,"unitId":""}],"unitIds":[""],"comment":""}',
  ].join('\n') });
  const r = parseJson_(callClaude_(content, 4000, CONFIG.MODELS.judge));
  const ids = (r.unitIds || []).filter(id => units.some(u => u.id === id));
  addFocus_(ids);
  const names = ids.map(id => (units.find(u => u.id === id) || {}).名前).filter(Boolean);
  appendByHeader_(sheet_('過去問'), { 日付: today_(), 教科: subject, 年度: year || '', 得点: Number(r.score) || 0, 満点: full, 落とした単元: names.join('、'), コメント: String(r.comment || '') });
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), mailTag_() + '過去問の結果（' + subject + ' ' + (year || '') + '）',
    (Number(r.score) || 0) + ' / ' + full + '点\n落とした単元：' + (names.join('、') || 'なし') + '\n\n' + (r.comment || '') + '\n\n落とした単元は、これから' + AGENT.FOCUS_DAYS + '日間の復習で重点的に出します。');
  return { score: Number(r.score) || 0, full: full, units: names, comment: String(r.comment || '') };
}

/* ========== チャレンジ画面にまとめて渡す ========== */

function getChallenge() {
  const pr = predict_();
  return {
    rival: rivalStatus_(),
    predict: { overall: pr.overall, target: pr.target, bySubject: pr.bySubject, advice: pr.advice },
    pace: paceInfo_(),
    teach: teachPending_(),
    maker: makerTarget_(),
    mock: mockStatus_(),
    writing: writingTask_(),
    root: activeRoot_()[0] || null,
    soccer: soccerUpcoming_(),
    myData: myDataRecent_(),
  };
}
