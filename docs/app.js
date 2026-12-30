/* 家庭学習（GitHub Pages側）
 * GASのウェブアプリをAPIとして呼ぶ。URLと合言葉はこのiPadのlocalStorageにだけ保存する。
 */
(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const GAS_URL = ((window.APP_CONFIG || {}).GAS_URL || '').trim();
  const store = {
    get url() { return GAS_URL; },
    get token() { try { return localStorage.getItem('appPin') || ''; } catch (e) { return ''; } },
    // だれがログインしているか（{id, name}）。前の版で入れた端末は、最初は空（＝1人目として動く）
    get child() { try { return JSON.parse(localStorage.getItem('appChild') || 'null'); } catch (e) { return null; } },
    savePin(pin, child) {
      try { localStorage.setItem('appPin', pin); if (child) localStorage.setItem('appChild', JSON.stringify(child)); } catch (e) {}
    },
    saveChild(child) { try { localStorage.setItem('appChild', JSON.stringify(child)); } catch (e) {} },
    clear() { try { localStorage.removeItem('appPin'); localStorage.removeItem('appChild'); } catch (e) {} },
  };
  const homeCacheKey = () => 'homeCache_' + ((store.child && store.child.id) || 'main');

  /* ===== API ===== */
  // Content-Type を text/plain にすると、GASへの送信で事前確認（CORS）が起きない
  // 読むだけの操作。これ以外（答えの提出・記録など）をしたら、覚えておいた画面を捨てる
  const READ_ACTIONS = ['ping', 'home', 'sets', 'set', 'points', 'challenge', 'masu', 'textbooks', 'textbook', 'cards'];
  const prefetched = {};   // 先に読んでおいたセット（id → Promise）

  function forgetCaches() {
    try { localStorage.removeItem(homeCacheKey()); } catch (e) { /* なにもしない */ }
    Object.keys(prefetched).forEach(k => delete prefetched[k]);
  }

  async function api(action, params, override) {
    if (READ_ACTIONS.indexOf(action) < 0) forgetCaches();
    const url = (override && override.url) || store.url;
    const token = (override && override.token) || store.token;
    const child = override && override.child ? override.child : (store.child ? store.child.id : '');
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action: action, token: token, child: child }, params || {})),
      });
    } catch (e) {
      throw new Error('インターネットにつながっていないかも');
    }
    let j;
    try { j = await res.json(); } catch (e) { throw new Error('GASから返事がありません。URLとデプロイの設定を確認してください'); }
    if (!j.ok) throw new Error(j.error || 'エラーが起きました');
    return j.data;
  }

  /* ===== 小さな部品 ===== */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function btn(cls, text, onClick) { const b = el('button', cls, text); b.onclick = onClick; return b; }
  /** 連打するボタン用：指がふれた瞬間に反応する（click を待たない） */
  function tapBtn(cls, text, onTap) {
    const b = el('button', cls, text);
    b.addEventListener('pointerdown', e => {
      e.preventDefault();
      b.classList.add('press');
      setTimeout(() => b.classList.remove('press'), 120);
      onTap();
    });
    b.addEventListener('click', e => e.preventDefault());
    return b;
  }
  function errEl(e) { return el('div', 'err', 'うまくいかなかったよ：' + (e && e.message ? e.message : e)); }
  function loadingEl(msg, sub) {
    const d = el('div', 'loading');
    d.appendChild(el('div', 'ball', '⚽'));
    d.appendChild(el('div', '', msg || 'よみこみ中…'));
    if (sub) d.appendChild(el('div', 'hint', sub));
    return d;
  }
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.remove('hidden');
    t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.add('hidden'), 1700);
  }
  const fmtSec = s => (s === null || s === undefined) ? '−' : (Math.floor(s / 60) ? Math.floor(s / 60) + '分' : '') + (Math.round((s % 60) * 10) / 10) + '秒';

  /* ===== 起動・暗証番号 ===== */
  function start() {
    if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(GAS_URL)) {
      document.body.innerHTML = '<div class="wrap"><div class="err" style="margin-top:40px">docs/config.js に GASのURL（…/exec）を書いてください。</div></div>';
      return;
    }
    if (!store.token) { showSetup(); return; }
    $('setupView').classList.add('hidden');
    $('appView').classList.remove('hidden');
    showWho();
    switchTab('home');
  }

  function showWho() {
    const c = store.child;
    $('whoName').textContent = c ? c.name : '';
    $('whoBtn').classList.toggle('hidden', !c);
  }

  /* ===== ログイン（名前をえらんで、自分の4桁） ===== */
  let pin = '';
  let picked = null;

  async function showSetup() {
    $('appView').classList.add('hidden');
    $('setupView').classList.remove('hidden');
    $('pinBox').classList.add('hidden');
    $('whoBox').classList.remove('hidden');
    $('whoErr').classList.add('hidden');
    const list = $('whoList');
    list.innerHTML = '';
    list.appendChild(loadingEl());
    let kids;
    try {
      kids = await api('children', {}, { token: '-' });
    } catch (e) {
      list.innerHTML = '';
      $('whoErr').textContent = e.message;
      $('whoErr').classList.remove('hidden');
      list.appendChild(btn('btn btn-main', 'もう一度', showSetup));
      return;
    }
    list.innerHTML = '';
    if (kids.length === 1) { askPin(kids[0], true); return; }
    kids.forEach(k => {
      const b = btn('whoPick', '', () => askPin(k, false));
      b.appendChild(el('span', 'face', k.grade <= 2 ? '🐣' : '⚽'));
      b.appendChild(el('span', 'nm', k.name));
      b.appendChild(el('span', 'gr', k.grade + '年生'));
      list.appendChild(b);
    });
  }

  function askPin(kid, only) {
    picked = kid;
    $('whoBox').classList.add('hidden');
    $('pinBox').classList.remove('hidden');
    $('whoBack').classList.toggle('hidden', !!only);
    $('pinTitle').textContent = '🔑 ' + kid.name + 'の ばんごう';
    $('setupErr').classList.add('hidden');
    pin = '';
    drawPin();
    const pad = $('pinPad');
    pad.innerHTML = '';
    // 電話式の並び（上段が 1 2 3）
    ['1', '2', '3', '4', '5', '6', '7', '8', '9'].forEach(k => pad.appendChild(tapBtn('', k, () => pressPin(k))));
    pad.appendChild(tapBtn('fn', 'けす', () => { pin = pin.slice(0, -1); drawPin(); }));
    pad.appendChild(tapBtn('', '0', () => pressPin('0')));
    pad.appendChild(el('span'));
  }

  $('whoBack').onclick = () => showSetup();

  function drawPin() {
    document.querySelectorAll('#pinDots i').forEach((d, i) => d.classList.toggle('on', i < pin.length));
  }

  async function pressPin(k) {
    if (pin.length >= 4) return;
    pin += k;
    drawPin();
    if (pin.length < 4) return;
    $('setupErr').classList.add('hidden');
    try {
      await api('ping', {}, { token: pin, child: picked.id });
      store.savePin(pin, { id: picked.id, name: picked.name });
      start();
    } catch (e) {
      $('setupErr').textContent = e.message;
      $('setupErr').classList.remove('hidden');
      pin = '';
      setTimeout(drawPin, 300);
    }
  }

  /** きりかえ：ログインをやめて、名前をえらぶところから（画面は読みこみ直して前の子のものを残さない） */
  function switchChild() {
    store.clear();
    location.reload();
  }
  $('whoBtn').onclick = () => { if (confirm('ほかの人にきりかえる？')) switchChild(); };
  $('gearBtn').onclick = () => { if (confirm('ログインし直しますか？')) switchChild(); };

  /* ===== タブ ===== */
  const loaded = {};
  document.querySelectorAll('.tab').forEach(b => { b.onclick = () => switchTab(b.dataset.tab); });

  function switchTab(t) {
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    ['home', 'book', 'solve', 'cards', 'challenge'].forEach(n => $(n + 'Tab').classList.toggle('hidden', n !== t));
    if (t === 'challenge') loadChallenge();
    window.scrollTo(0, 0);
    if (t === 'home') loadHome();
    if (t === 'book' && !loaded.book) loadBooks();
    if (t === 'cards' && !loaded.cards) loadCards();
    if (t === 'solve' && !solve.set) showSetList();
  }

  /* ===== きょう ===== */
  let home = null;

  /** 端末の今日の日付（YYYY-MM-DD） */
  function localToday() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function readHomeCache() {
    try {
      const h = JSON.parse(localStorage.getItem(homeCacheKey()) || 'null');
      return h && h.today === localToday() ? h : null;
    } catch (e) { return null; }
  }

  async function loadHome() {
    const box = $('homeBody');
    // 前に見た画面があれば、すぐに出しておいて、うしろで新しくする
    const cached = readHomeCache();
    if (cached) {
      home = cached;
      renderHome(cached);
      box.insertBefore(el('div', 'updating', '🔄 さいしんにしています…'), box.firstChild);
    } else {
      box.innerHTML = '';
      box.appendChild(loadingEl());
    }
    try {
      const fresh = await api('home');
      home = fresh;
      if (fresh.child && (!store.child || store.child.id !== fresh.child.id)) { store.saveChild(fresh.child); showWho(); }
      try { localStorage.setItem(homeCacheKey(), JSON.stringify(fresh)); } catch (e) { /* いっぱいなら覚えない */ }
      renderHome(fresh);
      prefetchSets(fresh);
    } catch (e) {
      const up = box.querySelector('.updating');
      if (up) { up.textContent = '⚠️ 新しくできませんでした（前に見た画面です）'; return; }
      box.innerHTML = '';
      box.appendChild(errEl(e));
    }
  }

  /** 次に開きそうなセットを先に読んでおく */
  function prefetchSets(h) {
    const ids = [];
    if (h.daily && !h.daily.submitted) ids.push(h.daily.id);
    if (h.extras && h.extras.open) ids.push(h.extras.open);
    ids.forEach(id => {
      if (prefetched[id]) return;
      prefetched[id] = api('set', { printId: id });
      prefetched[id].catch(() => { delete prefetched[id]; });
    });
  }

  function renderHome(h) {
    const box = $('homeBody');
    box.innerHTML = '';
    const d = new Date(h.today + 'T00:00:00');
    box.appendChild(el('div', 'hello', (d.getMonth() + 1) + '月' + d.getDate() + '日（' + '日月火水木金土'[d.getDay()] + '）'));

    box.appendChild(pointsCard(h.points));
    box.appendChild(rivalMini(h.rival));
    if (h.dayMode === 'rest') box.appendChild(el('div', 'banner soccer', '⚽ きょうはサッカーの日！ セットはお休み。50マスと一問一答だけでもOK'));
    if (h.dayMode === 'light') box.appendChild(el('div', 'banner soccer', '⚽ きょうは練習の日なので、セットは軽めだよ'));
    if (h.rest) box.appendChild(el('div', 'banner rest', '😪 つかれてきたみたい。あと' + h.rest + '分休んでから「もっと解く」をやろう'));
    box.appendChild(el('h1', '', 'きょうのメニュー'));

    const todo = (ico, ttl, sub, done, onClick, extraCls) => {
      const t = el('div', 'todo' + (done ? ' done' : '') + (extraCls ? ' ' + extraCls : ''));
      t.appendChild(el('div', 'ico', ico));
      const m = el('div', 'main');
      m.appendChild(el('div', 'ttl', ttl));
      if (sub) m.appendChild(el('div', 'sub', sub));
      t.appendChild(m);
      t.appendChild(el('div', 'chk', done ? '✔' : '›'));
      t.onclick = onClick;
      box.appendChild(t);
    };

    const ms = h.masu;
    todo('⏱️', '50マス計算（1回目）', ms.r1 ? fmtSec(ms.r1.seconds) + '　' + ms.r1.correct + '/50' : 'まずはこれから！きょうは' + ms.op,
      !!ms.r1, () => openMasu(1), ms.r1 ? '' : 'masu-card');

    h.teach.slice(0, 2).forEach(u => todo('📣', 'ソラに教えてあげよう', u.subject + '「' + u.unitName + '」 合格で完全理解＆ボーナス', false, () => openTeach(u)));
    if (h.mock && !h.mock.submitted) todo('📝', '今月の模試（' + h.mock.minutes + '分）', '4教科まとめて。本番のつもりで！', false, () => { switchTab('solve'); openSet(h.mock.id); });

    h.newUnits.forEach(u => todo('📖', '教科書を読む', u.subject + '「' + u.unitName + '」' + (u.hasBook ? '' : '（じゅんび中）'), false,
      () => { switchTab('book'); if (u.hasBook) openBook(u.unitId); }));

    if (h.daily) {
      todo('✏️', 'きょうのセット（ノルマ）', h.daily.submitted ? h.daily.count + '問中 ' + h.daily.correct + '問 せいかい' : h.daily.count + '問',
        h.daily.submitted, () => { switchTab('solve'); openSet(h.daily.id); });
    } else {
      todo('✏️', 'きょうのセット', 'まだできていません（朝4時ごろにできるよ）', false, () => switchTab('solve'));
    }

    todo('🃏', '一問一答', h.cardsDue ? h.cardsDue + 'まい' : 'きょうの分はおわり！', !h.cardsDue, () => switchTab('cards'));

    const dailyDone = h.daily && h.daily.submitted;
    todo('⏱️', '50マス計算（2回目）',
      ms.r2 ? fmtSec(ms.r2.seconds) + '　' + ms.r2.correct + '/50' : (dailyDone ? 'さいごにもう1回！1回目より速くなるかな？' : 'きょうのセットが終わったらやろう'),
      !!ms.r2, () => {
        if (!ms.r1) { alert('先に1回目をやろう'); return; }
        if (!dailyDone && !confirm('きょうのセットがまだだよ。先に2回目をやる？')) return;
        openMasu(2);
      }, (dailyDone && !ms.r2) ? 'masu-card' : '');

    // 次の単元に進む（先取り）
    const adv = h.advance;
    if (adv.open) {
      box.appendChild(btn('btn adv', '🚀 先取りした単元のセットへ', () => { switchTab('solve'); openSet(adv.open); }));
    } else if (adv.available) {
      box.appendChild(el('div', 'hint', 'よくできたね！ よゆうがあれば、次の単元に進んでみよう'));
      box.appendChild(btn('btn adv', '🚀 次の単元に進んでみる（' + adv.subject + '「' + adv.unitName + '」）', startAdvance));
    } else if (dailyDone) {
      box.appendChild(el('div', 'hint', '🚀 ' + adv.reason));
    }

    // もっと解く
    const allDone = dailyDone && ms.r2;
    const more = btn('btn more', h.extras.open ? '✏️ もっと解く（とちゅうのセットへ）' : '🔥 もっと解く（1問' + 5 + 'ポイント）', () => {
      switchTab('solve');
      if (h.extras.open) openSet(h.extras.open); else makeExtra();
    });
    box.appendChild(el('div', 'hint', allDone ? 'ノルマ達成！やる気があれば、もっと解いてポイントをためよう' : 'ノルマのあとでも、いつでも追加で解けるよ（きょう ' + h.extras.done + 'セット）'));
    box.appendChild(more);

    const p = h.progress;
    const pg = el('div', 'prog');
    pg.appendChild(el('div', 'ttl', (h.progress.label || '3〜5年') + 'の進み具合'));
    const bar = el('div', 'bar');
    const seg = (n, color) => { const s = el('div'); s.style.width = (p.total ? n / p.total * 100 : 0) + '%'; s.style.background = color; bar.appendChild(s); };
    seg(p.mastered, '#1f8a4c'); seg(p.done - p.mastered, '#7cc49a'); seg(p.learning, '#e8833a');
    pg.appendChild(bar);
    const lg = el('div', 'legend');
    [['#1f8a4c', '完全理解 ' + p.mastered], ['#7cc49a', '定着中 ' + (p.done - p.mastered)], ['#e8833a', '学習中 ' + p.learning], ['#eef1ef', 'これから ' + p.todo]]
      .forEach(x => { const s = el('span'); const i = el('i'); i.style.background = x[0]; s.appendChild(i); s.appendChild(document.createTextNode(x[1])); lg.appendChild(s); });
    pg.appendChild(lg);
    if (h.phase === 1) { const e = p.phase1End.split('-'); pg.appendChild(el('div', 'days', Number(e[1]) + '月' + Number(e[2]) + '日まで あと' + p.daysLeft + '日' + (p.projected ? '（このペースだと ' + Number(p.projected.slice(5, 7)) + '月' + Number(p.projected.slice(8)) + '日ごろ終わる）' : ''))); }
    pg.appendChild(el('div', 'days', '🎯 いまの予想正答率 ' + p.predict + '%（目安 ' + p.target + '%）'));
    box.appendChild(pg);
  }

  async function startAdvance() {
    if (!confirm('次の単元「' + home.advance.unitName + '」に進む？ 教科書を読んでから問題をとくよ')) return;
    try {
      const r = await api('advance');
      toast('🚀 GO!');
      loaded.book = false;
      if (r.hasBook) { switchTab('book'); openBook(r.unitId); }
      else { switchTab('solve'); openSet(r.setId); }
    } catch (e) { alert(e.message); loadHome(); }
  }

  function pointsCard(pt) {
    const c = el('div', 'pts');
    c.appendChild(el('div', 'coin', '🪙'));
    const m = el('div');
    m.style.flex = '1';
    const num = el('div', 'num', String(pt.balance));
    num.appendChild(el('small', '', 'ポイント'));
    m.appendChild(num);
    m.appendChild(el('div', 'sub', 'きょう +' + pt.today + '　' + pt.cost + 'ポイントで' + pt.rewardName + (pt.pending ? '（交換まち ' + pt.pending + '）' : '')));
    const meter = el('div', 'meter');
    const fill = el('div');
    fill.style.width = Math.min(100, pt.balance / pt.cost * 100) + '%';
    meter.appendChild(fill);
    m.appendChild(meter);
    c.appendChild(m);
    const r = btn('redeem', '交換する', async () => {
      if (!confirm(pt.cost + 'ポイントを' + pt.rewardName + 'と交換する？おうちの人にお知らせが届くよ')) return;
      r.disabled = true;
      try { await api('redeem'); toast('🎁 申請したよ！'); loadHome(); }
      catch (e) { alert(e.message); r.disabled = false; }
    });
    r.disabled = pt.balance < pt.cost;
    c.appendChild(r);
    return c;
  }

  /* ===== 50マス計算 ===== */
  const masu = { round: 1, data: null, answers: [], cur: 0, started: 0, timer: null, finished: false };

  async function openMasu(round) {
    const v = $('masuView');
    v.classList.remove('hidden');
    v.innerHTML = '';
    v.appendChild(loadingEl());
    try {
      // ホーム画面といっしょに届いていれば、それを使う（読みこみ待ちなし）
      const pre = home && home.masuFull && home.masuFull.problem && home.masuFull.problem.date === home.today ? home.masuFull : null;
      masu.data = pre || await api('masu');
    } catch (e) {
      v.innerHTML = '';
      v.appendChild(errEl(e));
      v.appendChild(btn('btn btn-main', 'もどる', closeMasu));
      return;
    }
    masu.round = round;
    if ((round === 1 && masu.data.r1) || (round === 2 && masu.data.r2)) { renderMasuDone(); return; }
    masu.answers = new Array(50).fill('');
    masu.cur = 0; masu.finished = false; masu.started = 0;
    renderMasu(false);
  }

  function closeMasu() {
    clearInterval(masu.timer);
    $('masuView').classList.add('hidden');
    loadHome();
  }

  const masuAnswer = (op, top, left) => op === 'たし算' ? top + left : op === 'ひき算' ? top - left : top * left;

  function renderMasu(running) {
    const v = $('masuView');
    v.innerHTML = '';
    const p = masu.data.problem;
    const wrap = el('div', 'masu');
    const head = el('div', 'bar2');
    head.appendChild(el('div', 'ttl', '50マス計算（' + masu.round + '回目）' + p.op));
    head.appendChild(btn('close', running ? 'やめる' : '× とじる', () => { if (!running || masu.finished || confirm('とちゅうでやめる？（記録されないよ）')) closeMasu(); }));
    wrap.appendChild(head);

    const timer = el('div', 'timer', running ? '0.0' : 'じゅんびOK？');
    timer.id = 'masuTimer';
    wrap.appendChild(timer);

    const grid = el('div', 'grid');
    grid.id = 'masuGrid';
    grid.appendChild(el('div', 'sym', p.symbol));
    p.top.forEach(n => grid.appendChild(el('div', 'hd' + (running ? '' : ' hidden-num'), String(n))));
    p.left.forEach((ln, r) => {
      grid.appendChild(el('div', 'hd' + (running ? '' : ' hidden-num'), String(ln)));
      p.top.forEach((tn, c) => {
        const i = r * 10 + c;
        const cell = el('div', 'cell' + (running && i === masu.cur ? ' cur' : ''), masu.answers[i]);
        cell.dataset.i = i;
        if (running) cell.addEventListener('pointerdown', e => { e.preventDefault(); masu.cur = i; paintCells(); });
        grid.appendChild(cell);
      });
    });
    const body = el('div', 'masuBody');
    body.appendChild(grid);
    wrap.appendChild(body);

    if (!running) {
      const info = el('div', 'hint');
      info.style.textAlign = 'center';
      info.textContent = (masu.round === 2 && masu.data.r1 ? '1回目は ' + fmtSec(masu.data.r1.seconds) + '。それより速くなるかな？　' : '')
        + (masu.data.best ? p.op + 'のベスト：' + fmtSec(masu.data.best) : '');
      wrap.appendChild(info);
      const go = btn('btn btn-main', 'スタート！', () => {
        masu.started = Date.now();
        renderMasu(true);
        masu.timer = setInterval(() => { const t = $('masuTimer'); if (t) t.textContent = ((Date.now() - masu.started) / 1000).toFixed(1); }, 100);
      });
      go.style.marginTop = '14px';
      wrap.appendChild(go);
    } else {
      body.appendChild(numPad());
    }
    wrap.classList.toggle('running', running);
    v.appendChild(wrap);
  }

  // 電話式の並び（上段が 1 2 3）
  function numPad() {
    const pad = el('div', 'pad masuPad');
    ['1', '2', '3', '4', '5', '6', '7', '8', '9'].forEach(k => pad.appendChild(tapBtn('', k, () => typeDigit(k))));
    pad.appendChild(tapBtn('fn', 'けす', () => { masu.answers[masu.cur] = ''; paintCells(); }));
    pad.appendChild(tapBtn('', '0', () => typeDigit('0')));
    pad.appendChild(tapBtn('nx', 'つぎ →', () => nextCell()));
    return pad;
  }

  function typeDigit(k) {
    if (masu.finished) return;
    const v = masu.answers[masu.cur];
    masu.answers[masu.cur] = (v.length >= 2 ? '' : v) + k;
    paintCells(); // 2けた目を表に出してから次のマスへ（最後のマスでも見えるように）
    if (masu.answers[masu.cur].length >= 2) nextCell();
  }

  function nextCell() {
    if (masu.finished) return;
    const empty = masu.answers.findIndex((a, i) => a === '' && i > masu.cur);
    const any = masu.answers.findIndex(a => a === '');
    if (any < 0) { finishMasu(); return; }
    masu.cur = empty >= 0 ? empty : any;
    paintCells();
  }

  function paintCells() {
    document.querySelectorAll('#masuGrid .cell').forEach(c => {
      const i = Number(c.dataset.i);
      c.textContent = masu.answers[i];
      c.classList.toggle('cur', i === masu.cur);
    });
  }

  async function finishMasu() {
    masu.finished = true;
    clearInterval(masu.timer);
    const seconds = (Date.now() - masu.started) / 1000;
    const p = masu.data.problem;
    let correct = 0;
    document.querySelectorAll('#masuGrid .cell').forEach(c => {
      const i = Number(c.dataset.i);
      const ok = Number(masu.answers[i]) === masuAnswer(p.op, p.top[i % 10], p.left[Math.floor(i / 10)]) && masu.answers[i] !== '';
      if (ok) correct++;
      c.classList.remove('cur');
      c.classList.add(ok ? 'okc' : 'ngc');
    });
    $('masuTimer').textContent = seconds.toFixed(1) + '秒';
    const pad = document.querySelector('#masuView .pad');
    if (pad) pad.replaceWith(loadingEl('記録中…'));
    try {
      masu.data = await api('masuSave', { round: masu.round, seconds: seconds, correct: correct });
      if (home) home.masuFull = masu.data; // 続けて開いても、きのうの状態にならないように
      renderMasuDone(seconds, correct);
    } catch (e) {
      const l = document.querySelector('#masuView .loading');
      if (l) l.replaceWith(errEl(e));
    }
  }

  function renderMasuDone(seconds, correct) {
    const v = $('masuView');
    const d = masu.data;
    const mine = masu.round === 1 ? d.r1 : d.r2;
    seconds = seconds !== undefined ? seconds : mine.seconds;
    correct = correct !== undefined ? correct : mine.correct;
    // 結果は採点済みの表の下に出す（表がなければ作り直さない）
    const old = v.querySelector('.loading, .err');
    const wrap = v.querySelector('.masu') || (() => { v.innerHTML = ''; const w = el('div', 'masu'); v.appendChild(w); return w; })();
    if (old) old.remove();
    const cl = wrap.querySelector('.close');
    if (cl) cl.textContent = '× とじる';
    const res = el('div', 'result');
    res.appendChild(el('div', 'big', fmtSec(seconds) + '　' + correct + '/50'));
    let cmp = '';
    if (masu.round === 2 && d.r1) {
      const diff = Math.round((d.r1.seconds - seconds) * 10) / 10;
      cmp = diff > 0 ? '1回目より ' + diff + '秒 はやくなった！🎉' : '1回目は ' + fmtSec(d.r1.seconds) + '。あしたはもっと速く！';
    } else if (d.best && seconds <= d.best && correct >= 45) {
      cmp = 'ベスト記録！🎉';
    } else {
      cmp = correct === 50 ? '全問せいかい！' : 'まちがいは ' + (50 - correct) + 'こ。ていねいにね';
    }
    res.appendChild(el('div', 'cmp', cmp));
    if (d.earned !== undefined) {
      res.appendChild(el('div', 'pts', d.earned
        ? '🪙 +' + d.earned + 'ポイント（いま ' + d.balance + 'ポイント）'
        : 'ポイントは ' + d.clearMin + 'こ以上せいかいでもらえるよ'));
    }
    wrap.classList.remove('running');
    wrap.appendChild(res);
    wrap.appendChild(masuChart(d.history));
    wrap.appendChild(btn('btn btn-main', 'もどる', closeMasu));
  }

  /** 最近14日のタイム（1回目・2回目の折れ線） */
  function masuChart(hist) {
    const box = el('div', 'chart');
    box.appendChild(el('div', 'ttl2', 'さいきん14日のタイム（秒）'));
    const vals = [];
    hist.forEach(h => { if (h.r1) vals.push(h.r1.seconds); if (h.r2) vals.push(h.r2.seconds); });
    if (!vals.length) { box.appendChild(el('div', 'hint', 'まだ記録がありません')); return box; }
    const W = 640, H = 220, L = 44, R = 12, T = 12, B = 34;
    const max = Math.ceil(Math.max.apply(null, vals) / 30) * 30;
    const min = Math.max(0, Math.floor(Math.min.apply(null, vals) / 30) * 30 - 30);
    const x = i => L + i * (W - L - R) / (hist.length - 1);
    const y = s => T + (max - s) / (max - min || 1) * (H - T - B);
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    const add = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); Object.keys(attrs).forEach(k => e.setAttribute(k, attrs[k])); if (text !== undefined) e.textContent = text; svg.appendChild(e); return e; };
    for (let s = min; s <= max; s += 30) {
      add('line', { x1: L, x2: W - R, y1: y(s), y2: y(s), stroke: '#e3e8e5' });
      add('text', { x: L - 6, y: y(s) + 4, 'font-size': 12, 'text-anchor': 'end', fill: '#5d6b63' }, String(s));
    }
    hist.forEach((h, i) => { if (i % 2 === 0 || i === hist.length - 1) add('text', { x: x(i), y: H - 10, 'font-size': 12, 'text-anchor': 'middle', fill: '#5d6b63' }, Number(h.date.slice(5, 7)) + '/' + Number(h.date.slice(8))); });
    [['r1', '#7cc49a', '1回目'], ['r2', '#1f8a4c', '2回目']].forEach((sr, k) => {
      const pts = hist.map((h, i) => h[sr[0]] ? [x(i), y(h[sr[0]].seconds)] : null);
      let d = '';
      pts.forEach((p, i) => { if (!p) return; d += (d && pts[i - 1] ? 'L' : 'M') + p[0] + ' ' + p[1]; });
      if (d) add('path', { d: d, fill: 'none', stroke: sr[1], 'stroke-width': 3 });
      pts.forEach(p => { if (p) add('circle', { cx: p[0], cy: p[1], r: 4, fill: sr[1] }); });
      add('rect', { x: L + 10 + k * 80, y: 6, width: 12, height: 12, rx: 3, fill: sr[1] });
      add('text', { x: L + 26 + k * 80, y: 16, 'font-size': 13, fill: '#1d2a23' }, sr[2]);
    });
    box.appendChild(svg);
    return box;
  }

  /* ===== 教科書 ===== */
  async function loadBooks() {
    const box = $('bookItems');
    box.innerHTML = '';
    box.appendChild(loadingEl());
    try {
      const list = await api('textbooks');
      loaded.book = true;
      box.innerHTML = '';
      if (!list.length) { box.appendChild(el('div', 'card hint', 'まだ教科書がありません。新しい単元が始まる日に、ここに出てくるよ。')); return; }
      list.forEach(b => {
        const d = el('div', 'bookItem');
        if (b.tag) d.appendChild(el('span', 'tag ' + (b.tag === 'きょう' ? 'today' : 'review'), b.tag));
        const n = el('div', 'name');
        n.appendChild(el('div', 'subj', b.subject));
        n.appendChild(document.createTextNode(b.unitName));
        d.appendChild(n);
        d.appendChild(el('div', 'state', b.state));
        d.onclick = () => openBook(b.unitId);
        box.appendChild(d);
      });
    } catch (e) {
      box.innerHTML = '';
      box.appendChild(errEl(e));
    }
  }

  $('backBtn').onclick = () => {
    $('reader').classList.add('hidden');
    $('bookList').classList.remove('hidden');
    window.scrollTo(0, 0);
  };

  async function openBook(id) {
    $('bookList').classList.add('hidden');
    $('reader').classList.remove('hidden');
    const root = $('readerBody');
    root.innerHTML = '';
    root.appendChild(loadingEl('ひらいているよ…'));
    try {
      renderBook(await api('textbook', { unitId: id }));
    } catch (e) {
      root.innerHTML = '';
      root.appendChild(errEl(e));
    }
  }

  function renderBook(b) {
    const root = $('readerBody');
    root.innerHTML = '';
    root.appendChild(el('h1', 'bk-title', b.title || b.unitName));
    if (b.goal) {
      const g = el('div', 'bk-goal');
      g.appendChild(el('b', '', 'きょうわかること：'));
      g.appendChild(document.createTextNode(b.goal));
      root.appendChild(g);
    }
    if (b.question) {
      const q = el('div', 'bk-q');
      q.appendChild(el('span', 'label', '⚽ なぜだろう？'));
      q.appendChild(document.createTextNode(b.question));
      root.appendChild(q);
    }
    (b.sections || []).forEach(s => {
      if (s.type === 'talk') root.appendChild(renderTalk(s));
      else if (s.type === 'figure') root.appendChild(renderFig(s));
      else if (s.type === 'example') root.appendChild(renderExample(s));
      else if (s.type === 'point') root.appendChild(el('div', 'point', s.text));
    });
    if (b.summary && b.summary.length) {
      const sm = el('div', 'summary');
      sm.appendChild(el('div', 'label', '✅ これだけ覚えればOK'));
      const ol = el('ol');
      b.summary.forEach(t => ol.appendChild(el('li', '', t)));
      sm.appendChild(ol);
      root.appendChild(sm);
    }
    (b.try || []).forEach((t, i) => root.appendChild(renderTry(t, i)));
    root.appendChild(btn('btn btn-main', '読みおわった！問題をとこう ✏️', () => switchTab('solve')));
    window.scrollTo(0, 0);
  }

  function renderTalk(s) {
    const box = el('div', 'talk');
    (s.lines || []).forEach(l => {
      const kid = l.who === 'kid';
      const line = el('div', 'line ' + (kid ? 'kid' : 'coach'));
      const ava = el('div', 'ava');
      ava.appendChild(el('div', 'face', kid ? 'ソ' : 'ケ'));
      ava.appendChild(document.createTextNode(kid ? 'ソラ' : 'ケイ先生'));
      line.appendChild(ava);
      line.appendChild(el('div', 'bubble', l.text));
      box.appendChild(line);
    });
    return box;
  }

  function renderFig(s) {
    const f = el('div', 'fig');
    // 図はGAS側でスクリプト等を取り除いたSVG。念のためここでも危ないものを消す
    const doc = new DOMParser().parseFromString(String(s.svg || ''), 'image/svg+xml');
    const svg = doc.documentElement;
    if (svg && svg.nodeName.toLowerCase() === 'svg' && !doc.querySelector('parsererror')) {
      svg.querySelectorAll('script,foreignObject,a,image,use,style,iframe').forEach(x => x.remove());
      svg.querySelectorAll('*').forEach(n => {
        Array.from(n.attributes).forEach(a => { if (/^on/i.test(a.name) || /href$/i.test(a.name)) n.removeAttribute(a.name); });
      });
      f.appendChild(document.importNode(svg, true));
    }
    if (s.caption) f.appendChild(el('div', 'cap', s.caption));
    return f;
  }

  function renderExample(s) {
    const box = el('div', 'ex');
    box.appendChild(el('div', 'label', '📝 例題'));
    box.appendChild(el('div', 'prob', s.problem));
    const steps = el('div');
    box.appendChild(steps);
    const b = el('button', 'small-btn', 'ときかたを見る ▶');
    let i = 0;
    b.onclick = () => {
      const list = s.steps || [];
      if (i < list.length) {
        steps.appendChild(el('div', 'stp', (i + 1) + '. ' + list[i]));
        i++;
        b.textContent = i < list.length ? 'つぎへ ▶' : '答えを見る ▶';
      } else {
        steps.appendChild(el('div', 'ans', '答え：' + s.answer + (s.unit || '')));
        b.remove();
      }
    };
    box.appendChild(b);
    return box;
  }

  function renderTry(t, i) {
    const box = el('div', 'try');
    box.appendChild(el('div', 'label', '✏️ やってみよう ' + (i + 1)));
    box.appendChild(el('div', 'prob', t.problem));
    box.appendChild(el('div', 'hint', 'ノートでといてから、答えを見てね'));
    const b = el('button', 'small-btn', '答えを見る');
    b.onclick = () => b.replaceWith(el('div', 'ans', '答え：' + t.answer + (t.unit || '')));
    box.appendChild(b);
    return box;
  }

  /* ===== 解く ===== */
  const solve = { set: null, picked: {}, photos: [] };

  async function showSetList() {
    const box = $('solveBody');
    box.innerHTML = '';
    box.appendChild(el('h1', '', '問題を解く ✏️'));
    const list = el('div', 'setList');
    list.appendChild(loadingEl());
    box.appendChild(list);
    try {
      const sets = await api('sets');
      list.innerHTML = '';
      if (!sets.length) list.appendChild(el('div', 'card hint', 'きょうのセットはまだできていません。'));
      sets.forEach((s, i) => {
        const t = el('div', 'todo' + (s.submitted ? ' done' : ''));
        t.appendChild(el('div', 'ico', s.advance ? '🚀' : s.extra ? '🔥' : '✏️'));
        const m = el('div', 'main');
        m.appendChild(el('div', 'ttl', s.advance ? '先取り：' + s.unitName : s.extra ? 'もっと解く ' + s.id.split('-').pop() : 'きょうのセット（ノルマ）'));
        m.appendChild(el('div', 'sub', s.submitted ? s.count + '問中 ' + s.correct + '問 せいかい' : s.count + '問'));
        t.appendChild(m);
        t.appendChild(el('div', 'chk', s.submitted ? '✔' : '›'));
        t.onclick = () => (s.submitted ? openReview(s.id) : openSet(s.id));
        list.appendChild(t);
      });
      list.appendChild(btn('btn more', '🔥 もっと解く（新しいセットを作る）', makeExtra));
      loadHistory(list);
    } catch (e) {
      list.innerHTML = '';
      list.appendChild(errEl(e));
    }
  }

  async function makeExtra() {
    const box = $('solveBody');
    box.innerHTML = '';
    box.appendChild(loadingEl('問題を作っているよ…', '1分くらいかかるよ。苦手な単元を中心に作るね'));
    try {
      const set = await api('extra');
      startSet(set);
    } catch (e) {
      box.innerHTML = '';
      box.appendChild(errEl(e));
      box.appendChild(btn('btn btn-main', 'もどる', showSetList));
    }
  }

  async function openSet(id) {
    const box = $('solveBody');
    box.innerHTML = '';
    box.appendChild(loadingEl());
    try {
      const pre = prefetched[id];
      delete prefetched[id];
      startSet(await (pre || api('set', { printId: id })));
    } catch (e) {
      box.innerHTML = '';
      box.appendChild(errEl(e));
      box.appendChild(btn('btn btn-main', 'もどる', showSetList));
    }
  }

  function startSet(set) {
    solve.set = set;
    solve.picked = {};
    solve.photos = [];
    solve.timing = {};
    solve.lastAct = Date.now();
    clearInterval(solve.timer);
    solve.mockEnd = set.id.indexOf('M-') === 0 ? Date.now() + 60 * 60000 : 0;
    renderSet();
  }

  function renderSet() {
    const set = solve.set;
    const box = $('solveBody');
    box.innerHTML = '';
    const head = el('div', 'setHead');
    head.appendChild(el('h1', '', set.id.indexOf('X-') === 0 ? 'もっと解く 🔥' : set.id.indexOf('N-') === 0 ? '先取り 🚀' : 'きょうのセット'));
    head.appendChild(el('span', 'cnt2', set.problems.length + '問'));
    box.appendChild(head);
    box.appendChild(btn('back', '◀ セットの一覧', () => { solve.set = null; clearInterval(solve.timer); showSetList(); }));
    if (solve.mockEnd && !set.submitted) {
      const tb = el('div', 'timerBar', '');
      box.appendChild(tb);
      const tick = () => {
        const left = Math.max(0, solve.mockEnd - Date.now());
        tb.textContent = '⏱ のこり ' + Math.floor(left / 60000) + '分' + String(Math.floor(left / 1000) % 60).padStart(2, '0') + '秒';
        if (!left) { clearInterval(solve.timer); tb.textContent = '⏱ 時間です！ 写真をとって出そう'; }
      };
      tick();
      clearInterval(solve.timer);
      solve.timer = setInterval(tick, 1000);
    }

    if (set.submitted) {
      openReview(set.id);
      return;
    }
    const writes = set.problems.filter(p => p.format !== '選択');
    if (writes.length) {
      box.appendChild(el('div', 'hint', '📝 のマークの問題は、ノートに「問の番号」を書いてから答えを書こう。計算の式も書いてね。さいごに写真をとって出すよ。'));
    }

    set.problems.forEach(p => {
      const q = el('div', 'q');
      const top = el('div', 'top');
      top.appendChild(el('span', 'no', '問' + p.no));
      top.appendChild(el('span', 'unit', p.subject + '・' + p.unitName));
      if (p.kind === '解き直し') top.appendChild(el('span', 'kind', 'ときなおし'));
      if (p.kind === '新規') top.appendChild(el('span', 'kind', 'きょうの新しいこと'));
      q.appendChild(top);
      if (p.explanation) {
        const ex = el('div', 'expl');
        ex.appendChild(el('b', '', '💡 きのうの解説'));
        ex.appendChild(document.createTextNode(p.explanation));
        q.appendChild(ex);
      }
      q.appendChild(el('div', 'txt', p.text));
      if (p.format === '選択') {
        const ch = el('div', 'choices');
        p.choices.forEach(c => {
          const b = btn('choice' + (solve.picked[p.no] === c ? ' sel' : ''), c, () => {
            const now = Date.now();
            if (solve.timing[p.no] === undefined) solve.timing[p.no] = Math.round((now - solve.lastAct) / 100) / 10; // 手抜き見抜き用
            solve.lastAct = now;
            solve.picked[p.no] = c;
            ch.querySelectorAll('.choice').forEach(x => x.classList.toggle('sel', x === b));
            updateSubmit();
          });
          ch.appendChild(b);
        });
        q.appendChild(ch);
      } else {
        q.appendChild(el('div', 'write', '📝 ノートに「問' + p.no + '」と書いて答えよう'));
      }
      box.appendChild(q);
    });

    if (writes.length) {
      const pc = el('div', 'card');
      pc.appendChild(el('div', 'step', 'ノートの写真（問' + writes.map(p => p.no).join('・') + '）'));
      const pb = btn('btn btn-photo', '📷 しゃしんをとる', () => fileIn.click());
      pb.id = 'photoBtn';
      pc.appendChild(pb);
      const fileIn = el('input');
      fileIn.type = 'file'; fileIn.accept = 'image/*'; fileIn.setAttribute('capture', 'environment'); fileIn.className = 'hidden';
      fileIn.onchange = async e => {
        const f = e.target.files[0];
        e.target.value = '';
        if (!f) return;
        try { solve.photos.push(await resize(f, 1600)); drawThumbs(); } catch (err) { alert('写真を読みこめませんでした'); }
      };
      pc.appendChild(fileIn);
      const th = el('div', 'thumbs');
      th.id = 'thumbs';
      pc.appendChild(th);
      pc.appendChild(el('div', 'hint', '答えが全部うつるように、まっすぐ上からとってね。何枚でもOK。'));
      box.appendChild(pc);
    }

    const send = btn('btn btn-main', '出す！', submitSet);
    send.id = 'sendBtn';
    box.appendChild(send);
    const note = el('div', 'hint');
    note.id = 'sendNote';
    box.appendChild(note);
    updateSubmit();
  }

  function drawThumbs() {
    const box = $('thumbs');
    if (!box) return;
    box.innerHTML = '';
    solve.photos.forEach((src, i) => {
      const d = el('div', 'thumb');
      const img = el('img'); img.src = src;
      d.appendChild(img);
      d.appendChild(btn('', '×', () => { solve.photos.splice(i, 1); drawThumbs(); }));
      box.appendChild(d);
    });
    $('photoBtn').textContent = solve.photos.length ? '📷 もう1枚とる' : '📷 しゃしんをとる';
    updateSubmit();
  }

  function updateSubmit() {
    const set = solve.set;
    const sendBtn = $('sendBtn');
    if (!set || !sendBtn) return;
    const left = set.problems.filter(p => p.format === '選択' && !solve.picked[p.no]).length;
    const needPhoto = set.problems.some(p => p.format !== '選択') && !solve.photos.length;
    sendBtn.disabled = left > 0 || needPhoto;
    $('sendNote').textContent = left ? 'えらんでいない問題が あと' + left + 'こ' : needPhoto ? 'ノートの写真をとってね' : '';
  }

  async function submitSet() {
    const set = solve.set;
    const box = $('solveBody');
    const hasPhoto = set.problems.some(p => p.format !== '選択');
    box.innerHTML = '';
    box.appendChild(loadingEl('丸つけ中…', hasPhoto ? '30秒くらい待ってね' : ''));
    try {
      const r = await api('submit', { printId: set.id, images: solve.photos, choices: solve.picked, timing: solve.timing });
      clearInterval(solve.timer);
      showResult(r);
    } catch (e) {
      renderSet();
      const n = $('sendNote');
      if (n) n.replaceWith(errEl(e));
    }
  }

  function showResult(r) {
    const set = solve.set;
    const box = $('solveBody');
    box.innerHTML = '';
    const sc = el('div', 'score card');
    sc.appendChild(el('div', 'big', r.total + '問中 ' + r.correct + '問 せいかい！'));
    const rate = r.correct / r.total;
    sc.appendChild(el('div', 'msg', rate === 1 ? 'パーフェクト！ナイスゴール！🎉' : rate >= 0.7 ? 'いいね！あと少しで全問せいかい！' : 'よくがんばった！まちがいは明日のチャンス！'));
    sc.appendChild(el('div', 'msg', '🪙 +' + r.earned + 'ポイント（いま ' + r.balance + 'ポイント）'));
    box.appendChild(sc);
    if (r.cheat) box.appendChild(el('div', 'banner rest', '⚠️ あわてて答えた問題が' + r.cheat + '問あったよ。その問題のポイントは半分。次は書く問題で出すね。じっくり考えよう！'));
    if (r.restMinutes) box.appendChild(el('div', 'banner rest', '😪 つかれてきたみたい。' + r.restMinutes + '分休もう。休んだほうが、あとでたくさん正解できるよ'));
    if (r.earned) toast('🪙 +' + r.earned);

    r.items.forEach(it => {
      const p = set.problems.find(x => x.no === Number(it.no)) || {};
      box.appendChild(resultRow(it, p));
    });

    box.appendChild(el('div', 'hint', 'まちがえた問題は、あしたのセットで「ときなおし」が出るよ。'));
    if (!r.restMinutes) box.appendChild(btn('btn more', '🔥 もっと解く', makeExtra));
    const back = btn('btn btn-main', 'きょうのメニューへ', () => { solve.set = null; switchTab('home'); });
    back.style.marginTop = '10px';
    box.appendChild(back);
    solve.set = null;
    window.scrollTo(0, 0);
  }

  /** 結果・見直しの1問ぶん（問題文は全部、選択肢つき。まちがいは解説と「まだわからない」） */
  function resultRow(it, p) {
    const row = el('div', 'res');
    row.appendChild(el('div', 'j ' + (it.judge === '○' ? 'ok' : it.judge === '×' ? 'ng' : 'ck'), it.judge === '要確認' ? '？' : (it.judge || '−')));
    const b = el('div', 'body');
    const head = el('div', 'unitTag', '問' + it.no + '　' + (p.subject ? p.subject + '・' : '') + (p.unitName || ''));
    if (it.cheat) head.appendChild(el('span', 'cheat', it.cheat));
    b.appendChild(head);
    b.appendChild(el('div', 't', p.text || ''));
    if (p.choices && p.choices.length) {
      const ch = el('div', 'rchoices');
      p.choices.forEach(c => {
        const mark = c === it.answer ? ' right' : c === it.yours ? ' wrong' : '';
        ch.appendChild(el('span', 'rc' + mark, c));
      });
      b.appendChild(ch);
    }
    if (it.judge === '×') {
      b.appendChild(el('div', 'a', 'あなた：' + (it.yours || '（なし）') + '　答え：' + it.answer));
      const showEx = text => {
        const wrap = el('div');
        wrap.appendChild(el('div', 'ex2', text));
        wrap.appendChild(stuckButton(it.id));
        return wrap;
      };
      if (it.explanation) {
        b.appendChild(showEx(it.explanation));
      } else {
        const eb = btn('small-btn', '解説を見る', async () => {
          eb.disabled = true; eb.textContent = '解説を作っているよ…';
          try {
            const x = await api('explain', { problemId: it.id });
            eb.replaceWith(showEx(x.text));
          } catch (e) { eb.replaceWith(errEl(e)); }
        });
        eb.style.marginTop = '8px';
        b.appendChild(eb);
      }
    } else if (it.judge === '○') {
      if (p.format !== '選択') b.appendChild(el('div', 'a', '答え：' + it.answer));
    } else if (it.judge === '要確認') {
      b.appendChild(el('div', 'a', '字が読めなかったので、おうちの人がかくにんするよ（せいかいならあとでポイントがつくよ）'));
    }
    row.appendChild(b);
    return row;
  }

  /** 見直し：出したあとのセットを、あとから見る */
  async function openReview(id, back) {
    const box = $('solveBody');
    box.innerHTML = '';
    box.appendChild(loadingEl());
    try {
      const r = await api('review', { printId: id });
      box.innerHTML = '';
      const top = btn('back', '◀ もどる', back || showSetList);
      box.appendChild(top);
      const sc = el('div', 'score card');
      sc.appendChild(el('div', 'big', r.kind + '（' + r.date.slice(5).replace('-', '/') + '）'));
      sc.appendChild(el('div', 'msg', r.total + '問中 ' + r.correct + '問 せいかい'));
      box.appendChild(sc);
      r.items.forEach(it => box.appendChild(resultRow(it, it)));
      box.appendChild(btn('back', '◀ もどる', back || showSetList));
      window.scrollTo(0, 0);
    } catch (e) {
      box.innerHTML = '';
      box.appendChild(errEl(e));
      box.appendChild(btn('btn btn-main', 'もどる', back || showSetList));
    }
  }

  /** これまでに出したセット（見直し用） */
  async function loadHistory(list) {
    list.appendChild(el('h2', 'secTtl', '📋 これまでのセット（見直し）'));
    const box = el('div');
    box.appendChild(loadingEl());
    list.appendChild(box);
    try {
      const hs = await api('history');
      box.innerHTML = '';
      if (!hs.length) { box.appendChild(el('div', 'card hint', 'まだ出したセットはありません。')); return; }
      let shown = 0;
      const draw = () => {
        hs.slice(shown, shown + 10).forEach(h => {
          const t = el('div', 'todo hist');
          t.appendChild(el('div', 'ico', h.correct === h.count ? '🌟' : '📄'));
          const m = el('div', 'main');
          m.appendChild(el('div', 'ttl', h.date.slice(5).replace('-', '/') + '　' + h.kind));
          m.appendChild(el('div', 'sub', h.count + '問中 ' + h.correct + '問 せいかい' + (h.units ? '　' + h.units : '')));
          t.appendChild(m);
          t.appendChild(el('div', 'chk', '›'));
          t.onclick = () => openReview(h.id);
          box.appendChild(t);
        });
        shown += 10;
        if (shown < hs.length) {
          const more = btn('small-btn sub', 'もっと前を見る', () => { more.remove(); draw(); });
          box.appendChild(more);
        }
      };
      draw();
    } catch (e) {
      box.innerHTML = '';
      box.appendChild(errEl(e));
    }
  }

  /* ===== まだわからない（言い換え → 似た問題 → 2回でダメならおうちの人へ） ===== */
  const STUCK_REASONS = ['問題文の意味', '式の立て方', '計算', '言葉・用語', 'ぜんぶ'];

  function stuckButton(problemId) {
    const box = el('div', 'stuck');
    const b = btn('small-btn sub', '🤔 まだわからない…', () => {
      b.remove();
      box.appendChild(reasonPicker(problemId, box));
    });
    box.appendChild(b);
    return box;
  }

  function reasonPicker(problemId, box) {
    const r = el('div', 'reasons');
    r.appendChild(el('div', 'askq', 'どこがわからない？'));
    const row = el('div', 'chips');
    STUCK_REASONS.forEach(name => row.appendChild(btn('chip', name, () => askStuck(problemId, name, box, r))));
    r.appendChild(row);
    return r;
  }

  async function askStuck(problemId, reason, box, picker) {
    picker.replaceWith(loadingEl('ちがう説明を考えているよ…', '20秒くらい待ってね'));
    const ld = box.lastChild;
    try {
      const x = await api('stuckHelp', { problemId: problemId, reason: reason });
      const card = el('div', 'stuckCard');
      card.appendChild(el('div', 'label', '💡 ちがう説明（' + x.step + '回目）・' + x.style));
      card.appendChild(el('div', 'txt', x.text));
      if (x.svg) card.appendChild(renderFig({ svg: x.svg }));
      ld.replaceWith(card);
      if (x.check) card.appendChild(checkProblem(problemId, x, box));
      else {
        card.appendChild(el('div', 'hint', '似た問題を作れなかったので、ノートで元の問題をもう一度といてみよう。'));
        if (x.step < x.maxStep) card.appendChild(stuckButton(problemId));
      }
    } catch (e) {
      ld.replaceWith(errEl(e));
    }
  }

  function checkProblem(problemId, x, box) {
    const c = el('div', 'check');
    c.appendChild(el('div', 'label', '✏️ 似た問題でためそう（ポイントなし）'));
    c.appendChild(el('div', 'prob', x.check.text));
    const done = async answer => {
      c.querySelectorAll('button').forEach(b2 => { b2.disabled = true; });
      try {
        const r = await api('stuckAnswer', { id: x.id, answer: answer });
        const pad = c.querySelector('.pad');
        if (pad) pad.remove(); // 答えたあとはテンキーをしまう（入れた数は残す）
        const msg = el('div', 'verdict ' + (r.ok ? 'ok' : 'ng'));
        if (r.ok) msg.textContent = '⭕ せいかい！わかったね！ あしたの「ときなおし」で元の問題にもう一度ちょうせんしよう';
        else if (r.next === 'again') msg.textContent = '❌ 答えは ' + r.answer + '。だいじょうぶ、ちがう言い方でもう1回説明するね';
        else msg.textContent = '❌ 答えは ' + r.answer + '。ここはおうちの人と一緒に見よう。おうちの人にお知らせしたよ。あしたから「' + r.rootName + '」を少し練習して、' + r.until + ' に元の問題にもう一度ちょうせんするよ';
        c.appendChild(msg);
        if (r.next === 'again') c.appendChild(stuckButton(problemId));
      } catch (e) {
        c.appendChild(errEl(e));
        c.querySelectorAll('button').forEach(b2 => { b2.disabled = false; });
      }
    };
    if (x.check.format === '選択') {
      const ch = el('div', 'choices');
      x.check.choices.forEach(t => ch.appendChild(btn('choice', t, () => done(t))));
      c.appendChild(ch);
    } else {
      c.appendChild(answerPad(done));
    }
    return c;
  }

  /** 数を答えるテンキー（電話と同じ並び：上が1 2 3） */
  function answerPad(onDone) {
    const w = el('div');
    let v = '';
    const disp = el('div', 'padDisp', '　');
    const show = () => { disp.textContent = v || '　'; };
    const pad = el('div', 'pad');
    ['1', '2', '3', '4', '5', '6', '7', '8', '9'].forEach(k => pad.appendChild(btn('', k, () => { if (v.length < 12) { v += k; show(); } })));
    pad.appendChild(btn('fn', '.', () => { if (v && v.indexOf('.') < 0 && v.indexOf('/') < 0) { v += '.'; show(); } }));
    pad.appendChild(btn('', '0', () => { if (v.length < 12) { v += '0'; show(); } }));
    pad.appendChild(btn('fn', 'けす', () => { v = v.slice(0, -1); show(); }));
    pad.appendChild(btn('fn', '分数 /', () => { if (v && v.indexOf('/') < 0 && v.indexOf('.') < 0) { v += '/'; show(); } }));
    pad.appendChild(el('span'));
    pad.appendChild(btn('nx', 'こたえる', () => { if (v && !/[./]$/.test(v)) onDone(v); }));
    w.appendChild(disp);
    w.appendChild(pad);
    return w;
  }

  /* ===== 一問一答 ===== */
  let cards = [], ci = 0, results = [];

  async function loadCards() {
    const box = $('cardsBody');
    box.innerHTML = '';
    box.appendChild(loadingEl());
    try {
      cards = await api('cards');
      loaded.cards = true;
      ci = 0; results = [];
      showCard();
    } catch (e) {
      box.innerHTML = '';
      box.appendChild(errEl(e));
    }
  }

  function showCard() {
    const box = $('cardsBody');
    box.innerHTML = '';
    if (ci >= cards.length) { finishCards(); return; }
    const c = cards[ci];
    const fc = el('div', 'fc');
    const meta = el('div', 'meta');
    const left = el('span', '', c.subject + '・' + c.unitName);
    if (c.isNew) left.appendChild(el('span', 'new', 'NEW'));
    meta.appendChild(left);
    meta.appendChild(el('span', '', (ci + 1) + ' / ' + cards.length));
    fc.appendChild(meta);
    fc.appendChild(el('div', 'q', c.q));
    const show = btn('btn btn-main', '答えを見る', () => {
      show.remove();
      fc.appendChild(el('div', 'a', c.a));
      const row = el('div', 'row');
      row.appendChild(btn('btn btn-ng', 'まだ ✗', () => { results.push({ id: c.id, ok: false }); ci++; showCard(); }));
      row.appendChild(btn('btn btn-main', 'おぼえてた ○', () => { results.push({ id: c.id, ok: true }); ci++; showCard(); }));
      fc.appendChild(row);
    });
    fc.appendChild(show);
    box.appendChild(fc);
    box.appendChild(el('div', 'cnt', 'おぼえてた ' + results.filter(r => r.ok).length + '　まだ ' + results.filter(r => !r.ok).length));
  }

  async function finishCards() {
    const box = $('cardsBody');
    box.innerHTML = '';
    if (!cards.length) { box.appendChild(el('div', 'card', 'きょうの一問一答はおわっているよ。ナイス！⚽')); return; }
    const card = el('div', 'card');
    const okN = results.filter(r => r.ok).length;
    card.appendChild(el('div', 'score')).appendChild(el('div', 'big', cards.length + 'まい中 ' + okN + 'まい おぼえてた！'));
    const msg = el('div', 'hint', 'ほぞん中…');
    card.appendChild(msg);
    box.appendChild(card);
    try {
      await api('cardResults', { results: results });
      msg.textContent = '「まだ」のカードは、あしたもう一度出てくるよ。';
      cards = []; loaded.cards = false;
    } catch (e) {
      msg.replaceWith(errEl(e));
      card.appendChild(btn('btn btn-main', 'もう一度ほぞんする', () => finishCards()));
    }
  }

  // 写真を小さくしてから送る（通信量とAPIの料金を抑える）
  function resize(file, max) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s);
        c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  /* ===== ライバル ===== */
  function rivalMini(rv) {
    const box = el('div', 'ch race');
    const max = Math.max(rv.kid, rv.rival, 1);
    const line = (name, n, color) => {
      const lb = el('div', 'lbl');
      lb.appendChild(el('span', '', name));
      lb.appendChild(el('b', '', n + 'pt'));
      box.appendChild(lb);
      const tr = el('div', 'trk');
      const f = el('div'); f.style.width = (n / max * 100) + '%'; f.style.background = color;
      tr.appendChild(f);
      box.appendChild(tr);
    };
    box.appendChild(el('div', 'sub', '🏁 今週のレース（月曜にけっか発表。勝てばボーナス）'));
    line('きみ', rv.kid, '#1f8a4c');
    line('ライバル ' + rv.name, rv.rival, '#3a7bd5');
    box.appendChild(el('div', 'sub', rv.leader === 'kid' ? 'リードしてる！このままにげきろう 🔥' : 'あと ' + (rv.rival - rv.kid + 1) + 'ポイントで逆転！'));
    return box;
  }

  /* ===== 写真をとる部品（何枚でも） ===== */
  function photoPicker(label, arr) {
    const wrap = el('div');
    const b = btn('btn btn-photo', '📷 ' + label, () => fi.click());
    b.style.fontSize = '18px';
    const fi = el('input'); fi.type = 'file'; fi.accept = 'image/*'; fi.setAttribute('capture', 'environment'); fi.className = 'hidden';
    const th = el('div', 'thumbs');
    const draw = () => {
      th.innerHTML = '';
      arr.forEach((src, i) => {
        const d = el('div', 'thumb');
        const img = el('img'); img.src = src;
        d.appendChild(img);
        d.appendChild(btn('', '×', () => { arr.splice(i, 1); draw(); }));
        th.appendChild(d);
      });
    };
    fi.onchange = async e => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try { arr.push(await resize(f, 1600)); draw(); } catch (err) { alert('写真を読みこめませんでした'); }
    };
    wrap.appendChild(b); wrap.appendChild(fi); wrap.appendChild(th);
    return wrap;
  }

  /* ===== チャレンジ ===== */
  async function loadChallenge() {
    const box = $('challengeBody');
    box.innerHTML = '';
    box.appendChild(loadingEl());
    try {
      renderChallenge(await api('challenge'));
    } catch (e) {
      box.innerHTML = '';
      box.appendChild(errEl(e));
    }
  }

  function card(title) {
    const c = el('div', 'ch');
    c.appendChild(el('h2', '', title));
    $('challengeBody').appendChild(c);
    return c;
  }

  function renderChallenge(d) {
    const box = $('challengeBody');
    box.innerHTML = '';

    box.appendChild(rivalMini(d.rival));

    // 合格予測
    const pc = card('🎯 いまの予想');
    pc.appendChild(el('div', 'big2', Math.round(d.predict.overall * 100) + '%'));
    pc.appendChild(el('div', 'sub', '入試の目安 ' + Math.round(d.predict.target * 100) + '%（土佐塾中の合格点がわかったら直します）'));
    const subs = el('div');
    Object.keys(d.predict.bySubject).forEach(s => subs.appendChild(el('span', 'pill', s + ' ' + Math.round(d.predict.bySubject[s] * 100) + '%')));
    pc.appendChild(subs);
    if (d.predict.advice.length) pc.appendChild(el('div', 'sub', 'ここを固めると点が上がる：' + d.predict.advice.join('、')));
    if (d.pace.projected) pc.appendChild(el('div', 'sub', 'いまのペースだと、範囲が終わるのは ' + d.pace.projected + ' ごろ' + (d.pace.behind ? '（期限より遅れそう！週末に少し多めに進むよ）' : '（期限に間に合いそう）')));
    if (d.root) pc.appendChild(el('div', 'sub', '🔧 特訓中：「' + d.root.unitName + '」（' + d.root.until + 'まで）'));

    // 教え返し
    const tc = card('📣 ソラに教えてあげよう');
    if (!d.teach.length) tc.appendChild(el('div', 'sub', 'いまはないよ。単元がもうすぐ完全理解になると、ここに出てくるよ。'));
    d.teach.forEach(u => tc.appendChild(btn('btn btn-main', u.subject + '「' + u.unitName + '」を教える', () => openTeach(u))));
    tc.querySelectorAll('.btn').forEach(b => { b.style.marginTop = '8px'; b.style.fontSize = '18px'; });

    // 作問
    const mc = card('✍️ 作問チャレンジ（合格で+10）');
    if (!d.maker) mc.appendChild(el('div', 'sub', 'きょうの作問チャレンジはおわり。またあした！'));
    else {
      mc.appendChild(el('div', 'sub', d.maker.subject + '「' + d.maker.unitName + '」の問題を、自分で1問作ってみよう。答えも書いてね。'));
      const ta = el('textarea'); ta.placeholder = '問題（例：サッカー部の…）';
      const an = el('input'); an.placeholder = '答え';
      const go = btn('btn btn-main', '判定してもらう', async () => {
        go.disabled = true; go.textContent = '判定中…';
        try {
          const r = await api('makerSubmit', { unitId: d.maker.unitId, problem: ta.value, answer: an.value });
          const fb = el('div', 'fb');
          fb.appendChild(el('div', '', r.ok ? '🎉 合格！ +' + r.points + 'ポイント' : 'おしい！もう少し'));
          if (!r.valid) fb.appendChild(el('div', '', '問題として足りないところがあるよ'));
          if (r.valid && !r.answerMatches) fb.appendChild(el('div', '', '正しい答えは「' + r.correctAnswer + '」だよ'));
          fb.appendChild(el('div', '', '👍 ' + r.good));
          fb.appendChild(el('div', '', '💡 ' + r.fix));
          go.replaceWith(fb);
          if (r.ok) toast('🪙 +' + r.points);
        } catch (e) { alert(e.message); go.disabled = false; go.textContent = '判定してもらう'; }
      });
      go.style.marginTop = '10px';
      mc.appendChild(ta); mc.appendChild(an); mc.appendChild(go);
    }

    // 模試
    const kc = card('📝 今月の模試');
    if (!d.mock) kc.appendChild(el('div', 'sub', '毎月1日ごろにできるよ（始めた単元から4教科）。'));
    else if (d.mock.submitted) kc.appendChild(el('div', 'sub', 'おわったよ：' + d.mock.total + '問中 ' + d.mock.correct + '問 せいかい。落とした単元は2週間、重点的に復習するよ。'));
    else kc.appendChild(btn('btn btn-main', '模試をはじめる（' + d.mock.minutes + '分）', () => { switchTab('solve'); openSet(d.mock.id); }));

    // 作文
    const wc = card('🖊 今週の作文（+10）');
    wc.appendChild(el('div', 'big2', '「' + d.writing.theme + '」'));
    wc.appendChild(el('div', 'sub', '💡 ' + d.writing.tip + '　原稿用紙かノートに200字くらいで書いて、写真をとって出そう。'));
    if (d.writing.done) wc.appendChild(el('div', 'sub', '✔ 今週の分は出したよ'));
    else {
      const photos = [];
      wc.appendChild(photoPicker('作文の写真をとる', photos));
      const go = btn('btn btn-main', '添削してもらう', async () => {
        if (!photos.length) { alert('写真をとってね'); return; }
        go.disabled = true; go.textContent = '添削中…（1分くらい）';
        try {
          const r = await api('writingSubmit', { images: photos });
          const fb = el('div', 'fb');
          fb.appendChild(el('div', 'big2', r.score + ' / 10点'));
          r.good.forEach(t => fb.appendChild(el('div', '', '👍 ' + t)));
          r.fix.forEach(t => fb.appendChild(el('div', '', '💡 ' + t)));
          if (r.sample) fb.appendChild(el('div', '', '✏️ こう直すともっとよくなる：' + r.sample));
          go.replaceWith(fb);
          toast('🪙 +' + r.points);
        } catch (e) { alert(e.message); go.disabled = false; go.textContent = '添削してもらう'; }
      });
      go.style.marginTop = '10px';
      wc.appendChild(go);
    }

    // 面接
    const ic = card('🎤 面接れんしゅう');
    ic.appendChild(el('div', 'sub', '面接官が5つ質問するよ。キーボードのマイクで話して答えてもOK。最後にアドバイスがもらえるよ。'));
    const ib = btn('btn btn-main', '面接をはじめる', openInterview);
    ib.style.marginTop = '8px';
    ic.appendChild(ib);

    // 過去問
    const xc = card('📚 過去問を出す（おうちの人と）');
    xc.appendChild(el('div', 'sub', '時間を計って解いたら、答案と、問題集の解答・配点のページを写真にとって出そう。採点して、点を落とした単元を2週間重点的に復習するよ。'));
    const subj = el('select');
    ['算数', '国語', '理科', '社会'].forEach(x => { const o = el('option', '', x); o.value = x; subj.appendChild(o); });
    const yr = el('input'); yr.placeholder = '年度（例：2026年度）';
    const full = el('input'); full.type = 'number'; full.value = '100'; full.placeholder = '満点';
    const row = el('div', 'row2'); row.appendChild(subj); row.appendChild(yr); row.appendChild(full);
    xc.appendChild(row);
    const ans = [], keys = [];
    xc.appendChild(el('div', 'sub', '① 子どもの答案'));
    xc.appendChild(photoPicker('答案の写真', ans));
    xc.appendChild(el('div', 'sub', '② 解答・配点のページ'));
    xc.appendChild(photoPicker('解答の写真', keys));
    const xg = btn('btn btn-main', '採点してもらう', async () => {
      if (!ans.length || !keys.length) { alert('答案と解答の写真を両方とってね'); return; }
      xg.disabled = true; xg.textContent = '採点中…（1〜2分）';
      try {
        const r = await api('pastExam', { subject: subj.value, year: yr.value, full: Number(full.value) || 100, answers: ans, keys: keys });
        const fb = el('div', 'fb');
        fb.appendChild(el('div', 'big2', r.score + ' / ' + r.full + '点'));
        if (r.units.length) fb.appendChild(el('div', '', '落とした単元：' + r.units.join('、')));
        fb.appendChild(el('div', '', r.comment));
        xg.replaceWith(fb);
      } catch (e) { alert(e.message); xg.disabled = false; xg.textContent = '採点してもらう'; }
    });
    xg.style.marginTop = '10px';
    xc.appendChild(xg);

    // サッカー予定
    const sc = card('⚽ サッカーの予定');
    sc.appendChild(el('div', 'sub', '試合・遠征の日はセットがお休み、練習の日と遠征の次の日は軽めになるよ。'));
    const dt = el('input'); dt.type = 'date';
    const kd = el('select');
    ['試合', '練習', '遠征', '大会'].forEach(x => { const o = el('option', '', x); o.value = x; kd.appendChild(o); });
    const r2 = el('div', 'row2'); r2.appendChild(dt); r2.appendChild(kd);
    sc.appendChild(r2);
    const list = el('div', 'sub');
    const drawSoccer = arr => { list.textContent = arr.length ? arr.map(x => x.date.slice(5).replace('-', '/') + ' ' + x.kind).join('　') : '予定はまだないよ'; };
    drawSoccer(d.soccer);
    const sb = btn('btn btn-main', '予定を入れる', async () => {
      if (!dt.value) { alert('日付をえらんでね'); return; }
      try { drawSoccer(await api('addSoccer', { date: dt.value, kind: kd.value })); toast('⚽ 入れたよ'); } catch (e) { alert(e.message); }
    });
    sb.style.marginTop = '8px';
    sc.appendChild(sb); sc.appendChild(list);

    // マイデータ
    const dc = card('📊 試合や練習の記録');
    dc.appendChild(el('div', 'sub', 'シュートの数や点数などを書いておくと、算数の問題に使われるよ。'));
    const mt = el('textarea'); mt.placeholder = '例：きょうの試合でシュート8本、2点決めた。チームは3対1で勝った';
    const ml = el('div', 'sub');
    const drawMy = arr => { ml.textContent = arr.map(x => x.date.slice(5).replace('-', '/') + ' ' + x.text).join(' ／ '); };
    drawMy(d.myData);
    const mb = btn('btn btn-main', '記録する', async () => {
      try { drawMy(await api('addMyData', { text: mt.value })); mt.value = ''; toast('📊 記録したよ'); } catch (e) { alert(e.message); }
    });
    mb.style.marginTop = '8px';
    dc.appendChild(mt); dc.appendChild(mb); dc.appendChild(ml);
  }

  /* ===== 会話（教え返し・面接） ===== */
  const chat = { id: '', who: '', turns: 0, max: 0 };

  function openChatView(title) {
    const v = $('chatView');
    v.innerHTML = '';
    v.classList.remove('hidden');
    const bar = el('div', 'bar2');
    bar.appendChild(el('div', 'ttl', title));
    bar.appendChild(btn('close', '× とじる', () => { v.classList.add('hidden'); loaded.book = false; if (!$('homeTab').classList.contains('hidden')) loadHome(); else if (!$('challengeTab').classList.contains('hidden')) loadChallenge(); }));
    v.appendChild(bar);
    const log = el('div'); log.id = 'chatLog';
    v.appendChild(log);
    log.appendChild(loadingEl('じゅんび中…'));
    return log;
  }

  function chatLine(who, text, mine) {
    const log = $('chatLog');
    const line = el('div', 'line ' + (mine ? 'kid' : 'coach ai'));
    const ava = el('div', 'ava');
    ava.appendChild(el('div', 'face', mine ? 'き' : who.slice(0, 1)));
    ava.appendChild(document.createTextNode(mine ? 'きみ' : who));
    line.appendChild(ava);
    line.appendChild(el('div', 'bubble', text));
    log.appendChild(line);
    log.scrollTop = log.scrollHeight;
  }

  function chatForm() {
    const v = $('chatView');
    const f = el('div'); f.id = 'chatForm';
    const ta = el('textarea'); ta.placeholder = 'ここに書く（キーボードのマイクで話してもOK）';
    const send = btn('btn btn-main', '送る', async () => {
      const text = ta.value.trim();
      if (!text) return;
      chatLine('', text, true);
      ta.value = '';
      send.disabled = true;
      const wait = loadingEl('かんがえ中…');
      $('chatLog').appendChild(wait);
      try {
        const r = await api('chatReply', { id: chat.id, text: text });
        wait.remove();
        chatLine(chat.who, r.message, false);
        if (r.done) {
          f.remove();
          const fb = el('div', 'fb');
          if (chat.kind === 'teach') fb.appendChild(el('div', 'big2', r.passed ? '🎉 合格！ 完全理解になったよ' : 'おしい！ またあとで教えてあげてね'));
          else fb.appendChild(el('div', 'big2', '🎤 おつかれさま！'));
          if (r.feedback) fb.appendChild(el('div', '', r.feedback));
          if (r.result && r.result.points) { fb.appendChild(el('div', '', '🪙 +' + r.result.points + 'ポイント')); toast('🪙 +' + r.result.points); }
          $('chatLog').appendChild(fb);
          $('chatLog').scrollTop = $('chatLog').scrollHeight;
        }
      } catch (e) {
        wait.remove();
        $('chatLog').appendChild(errEl(e));
      } finally { send.disabled = false; }
    });
    f.appendChild(ta); f.appendChild(send);
    v.appendChild(f);
  }

  async function openTeach(u) {
    const log = openChatView('📣 ソラに教えてあげよう：' + u.unitName);
    try {
      const r = await api('teachStart', { unitId: u.unitId });
      Object.assign(chat, { id: r.id, who: r.who, kind: 'teach' });
      log.innerHTML = '';
      log.appendChild(el('div', 'hint', 'ソラがまちがえているところを、きみの言葉で説明して直してあげよう。答えを言うだけじゃなく「なぜ」も伝えてね（' + r.maxTurns + '回まで）。'));
      chatLine(r.who, r.message, false);
      chatForm();
    } catch (e) { log.innerHTML = ''; log.appendChild(errEl(e)); }
  }

  async function openInterview() {
    const log = openChatView('🎤 面接れんしゅう');
    try {
      const r = await api('interviewStart');
      Object.assign(chat, { id: r.id, who: r.who, kind: 'interview' });
      log.innerHTML = '';
      log.appendChild(el('div', 'hint', '本番のつもりで、ていねいな言葉で答えよう。最初に結論、そのあと理由やエピソードを話すと伝わりやすいよ。'));
      chatLine(r.who, r.message, false);
      chatForm();
    } catch (e) { log.innerHTML = ''; log.appendChild(errEl(e)); }
  }

  start();
})();
