/* 家庭学習（GitHub Pages側）
 * GASのウェブアプリをAPIとして呼ぶ。URLと合言葉はこのiPadのlocalStorageにだけ保存する。
 */
(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const store = {
    get url() { try { return localStorage.getItem('gasUrl') || ''; } catch (e) { return ''; } },
    get token() { try { return localStorage.getItem('appToken') || ''; } catch (e) { return ''; } },
    save(url, token) { try { localStorage.setItem('gasUrl', url); localStorage.setItem('appToken', token); } catch (e) {} },
    clear() { try { localStorage.removeItem('gasUrl'); localStorage.removeItem('appToken'); } catch (e) {} },
  };

  /* ===== API ===== */
  // Content-Type を text/plain にすると、GASへの送信で事前確認（CORS）が起きない
  async function api(action, params, override) {
    const url = (override && override.url) || store.url;
    const token = (override && override.token) || store.token;
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action: action, token: token }, params || {})),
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

  /* ===== 起動・設定 ===== */
  function start() {
    readSetupLink();
    if (!store.url || !store.token) { showSetup(); return; }
    $('setupView').classList.add('hidden');
    $('appView').classList.remove('hidden');
    switchTab('home');
  }

  function showSetup() {
    $('appView').classList.add('hidden');
    $('setupView').classList.remove('hidden');
    $('urlIn').value = store.url;
  }

  $('saveSetup').onclick = async () => {
    const url = $('urlIn').value.trim();
    const token = $('tokenIn').value.trim();
    $('setupErr').classList.add('hidden');
    if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(url)) {
      $('setupErr').textContent = 'URLは https://script.google.com/macros/s/…/exec の形で入れてください';
      $('setupErr').classList.remove('hidden');
      return;
    }
    $('saveSetup').disabled = true;
    try {
      await api('ping', {}, { url: url, token: token });
      store.save(url, token);
      start();
    } catch (e) {
      $('setupErr').textContent = 'つながりませんでした：' + e.message;
      $('setupErr').classList.remove('hidden');
    } finally {
      $('saveSetup').disabled = false;
    }
  };

  /*
   * ほかの端末用のリンク：…/study/#setup=（URLと合言葉） を開くと、その端末の設定が終わる。
   * #のあとはサーバーに送られない。読み取ったらアドレスバーから消す。
   */
  function readSetupLink() {
    const m = location.hash.match(/^#setup=(.+)$/);
    if (!m) return;
    try {
      const o = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(m[1])))));
      if (o.u && o.t) store.save(o.u, o.t);
    } catch (e) { /* 読めないリンクは無視 */ }
    history.replaceState(null, '', location.pathname + location.search);
  }

  function makeSetupLink() {
    const data = btoa(unescape(encodeURIComponent(JSON.stringify({ u: store.url, t: store.token }))));
    return location.origin + location.pathname + '#setup=' + encodeURIComponent(data);
  }

  $('gearBtn').onclick = async () => {
    const choice = prompt('番号を入れてね\n1：ほかの端末用のリンクをコピー\n2：URLと合言葉を入れ直す');
    if (choice === '1') {
      const link = makeSetupLink();
      try {
        await navigator.clipboard.writeText(link);
        alert('リンクをコピーしました。ほかの端末でこのリンクを開くと、設定が終わります。\n合言葉が入っているので、家族以外には送らないでください。');
      } catch (e) {
        prompt('このリンクをコピーしてください（合言葉が入っているので家族以外には送らないでください）', link);
      }
    } else if (choice === '2') {
      store.clear(); showSetup();
    }
  };

  /* ===== タブ ===== */
  const loaded = {};
  document.querySelectorAll('.tab').forEach(b => { b.onclick = () => switchTab(b.dataset.tab); });

  function switchTab(t) {
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    ['home', 'book', 'solve', 'cards'].forEach(n => $(n + 'Tab').classList.toggle('hidden', n !== t));
    window.scrollTo(0, 0);
    if (t === 'home') loadHome();
    if (t === 'book' && !loaded.book) loadBooks();
    if (t === 'cards' && !loaded.cards) loadCards();
    if (t === 'solve' && !solve.set) showSetList();
  }

  /* ===== きょう ===== */
  let home = null;

  async function loadHome() {
    const box = $('homeBody');
    box.innerHTML = '';
    box.appendChild(loadingEl());
    try {
      home = await api('home');
      renderHome(home);
    } catch (e) {
      box.innerHTML = '';
      box.appendChild(errEl(e));
    }
  }

  function renderHome(h) {
    const box = $('homeBody');
    box.innerHTML = '';
    const d = new Date(h.today + 'T00:00:00');
    box.appendChild(el('div', 'hello', (d.getMonth() + 1) + '月' + d.getDate() + '日（' + '日月火水木金土'[d.getDay()] + '）'));

    box.appendChild(pointsCard(h.points));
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
    pg.appendChild(el('div', 'ttl', '3〜5年の進み具合'));
    const bar = el('div', 'bar');
    const seg = (n, color) => { const s = el('div'); s.style.width = (p.total ? n / p.total * 100 : 0) + '%'; s.style.background = color; bar.appendChild(s); };
    seg(p.mastered, '#1f8a4c'); seg(p.done - p.mastered, '#7cc49a'); seg(p.learning, '#e8833a');
    pg.appendChild(bar);
    const lg = el('div', 'legend');
    [['#1f8a4c', '完全理解 ' + p.mastered], ['#7cc49a', '定着中 ' + (p.done - p.mastered)], ['#e8833a', '学習中 ' + p.learning], ['#eef1ef', 'これから ' + p.todo]]
      .forEach(x => { const s = el('span'); const i = el('i'); i.style.background = x[0]; s.appendChild(i); s.appendChild(document.createTextNode(x[1])); lg.appendChild(s); });
    pg.appendChild(lg);
    if (h.phase === 1) { const e = p.phase1End.split('-'); pg.appendChild(el('div', 'days', Number(e[1]) + '月' + Number(e[2]) + '日まで あと' + p.daysLeft + '日')); }
    box.appendChild(pg);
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
      masu.data = await api('masu');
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
        if (running) cell.onclick = () => { masu.cur = i; paintCells(); };
        grid.appendChild(cell);
      });
    });
    wrap.appendChild(grid);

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
      wrap.appendChild(numPad());
    }
    v.appendChild(wrap);
  }

  // 電話式の並び（上段が 1 2 3）
  function numPad() {
    const pad = el('div', 'pad');
    ['1', '2', '3', '4', '5', '6', '7', '8', '9'].forEach(k => pad.appendChild(btn('', k, () => typeDigit(k))));
    pad.appendChild(btn('fn', 'けす', () => { masu.answers[masu.cur] = ''; paintCells(); }));
    pad.appendChild(btn('', '0', () => typeDigit('0')));
    pad.appendChild(btn('nx', 'つぎ →', () => nextCell()));
    return pad;
  }

  function typeDigit(k) {
    if (masu.finished) return;
    const v = masu.answers[masu.cur];
    masu.answers[masu.cur] = (v.length >= 2 ? '' : v) + k;
    if (masu.answers[masu.cur].length >= 2) nextCell(); else paintCells();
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
        t.appendChild(el('div', 'ico', s.extra ? '🔥' : '✏️'));
        const m = el('div', 'main');
        m.appendChild(el('div', 'ttl', s.extra ? 'もっと解く ' + s.id.split('-').pop() : 'きょうのセット（ノルマ）'));
        m.appendChild(el('div', 'sub', s.submitted ? s.count + '問中 ' + s.correct + '問 せいかい' : s.count + '問'));
        t.appendChild(m);
        t.appendChild(el('div', 'chk', s.submitted ? '✔' : '›'));
        t.onclick = () => openSet(s.id);
        list.appendChild(t);
      });
      list.appendChild(btn('btn more', '🔥 もっと解く（新しいセットを作る）', makeExtra));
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
      startSet(await api('set', { printId: id }));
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
    renderSet();
  }

  function renderSet() {
    const set = solve.set;
    const box = $('solveBody');
    box.innerHTML = '';
    const head = el('div', 'setHead');
    head.appendChild(el('h1', '', set.id.indexOf('X-') === 0 ? 'もっと解く 🔥' : 'きょうのセット'));
    head.appendChild(el('span', 'cnt2', set.problems.length + '問'));
    box.appendChild(head);
    box.appendChild(btn('back', '◀ セットの一覧', () => { solve.set = null; showSetList(); }));

    if (set.submitted) {
      box.appendChild(el('div', 'card', 'このセットはもう出してあるよ。'));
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
      const r = await api('submit', { printId: set.id, images: solve.photos, choices: solve.picked });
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
    if (r.earned) toast('🪙 +' + r.earned);

    r.items.forEach(it => {
      const p = set.problems.find(x => x.no === Number(it.no)) || {};
      const row = el('div', 'res');
      row.appendChild(el('div', 'j ' + (it.judge === '○' ? 'ok' : it.judge === '×' ? 'ng' : 'ck'), it.judge === '要確認' ? '？' : it.judge));
      const b = el('div', 'body');
      b.appendChild(el('div', 't', '問' + it.no + '　' + (p.text || '').slice(0, 60) + ((p.text || '').length > 60 ? '…' : '')));
      if (it.judge === '×') {
        b.appendChild(el('div', 'a', 'あなた：' + (it.yours || '（なし）') + '　答え：' + it.answer));
        const eb = btn('small-btn', '解説を見る', async () => {
          eb.disabled = true; eb.textContent = '解説を作っているよ…';
          try {
            const x = await api('explain', { problemId: it.id });
            eb.replaceWith(el('div', 'ex2', x.text));
          } catch (e) { eb.replaceWith(errEl(e)); }
        });
        eb.style.marginTop = '8px';
        b.appendChild(eb);
      } else if (it.judge === '要確認') {
        b.appendChild(el('div', 'a', '字が読めなかったので、おうちの人がかくにんするよ（せいかいならあとでポイントがつくよ）'));
      }
      row.appendChild(b);
      box.appendChild(row);
    });

    box.appendChild(el('div', 'hint', 'まちがえた問題は、あしたのセットで「ときなおし」が出るよ。'));
    box.appendChild(btn('btn more', '🔥 もっと解く', makeExtra));
    const back = btn('btn btn-main', 'きょうのメニューへ', () => { solve.set = null; switchTab('home'); });
    back.style.marginTop = '10px';
    box.appendChild(back);
    solve.set = null;
    window.scrollTo(0, 0);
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

  start();
})();
