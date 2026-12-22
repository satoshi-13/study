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
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ action: action, token: token }, params || {})),
    });
    let j;
    try { j = await res.json(); } catch (e) { throw new Error('GASから返事がありません。URLとデプロイの設定を確認してください'); }
    if (!j.ok) throw new Error(j.error || 'エラーが起きました');
    return j.data;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function errEl(e) { return el('div', 'err', 'うまくいかなかったよ：' + (e && e.message ? e.message : e)); }
  function loadingEl(msg) {
    const d = el('div', 'loading');
    d.appendChild(el('div', 'ball', '⚽'));
    d.appendChild(el('div', '', msg || 'よみこみ中…'));
    return d;
  }

  /* ===== 起動・設定 ===== */
  function start() {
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

  $('gearBtn').onclick = () => {
    if (confirm('URLと合言葉を入れ直しますか？')) { store.clear(); showSetup(); }
  };

  /* ===== タブ ===== */
  const loaded = {};
  document.querySelectorAll('.tab').forEach(b => { b.onclick = () => switchTab(b.dataset.tab); });

  function switchTab(t) {
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    ['home', 'book', 'cards', 'submit'].forEach(n => $(n + 'Tab').classList.toggle('hidden', n !== t));
    window.scrollTo(0, 0);
    if (t === 'home') loadHome();            // きょうは毎回最新に
    if (t === 'book' && !loaded.book) loadBooks();
    if (t === 'cards' && !loaded.cards) loadCards();
    if (t === 'submit' && !loaded.submit) loadPrints();
  }

  /* ===== きょう ===== */
  async function loadHome() {
    const box = $('homeBody');
    box.innerHTML = '';
    box.appendChild(loadingEl());
    try {
      renderHome(await api('home'));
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
    box.appendChild(el('h1', '', 'きょうのメニュー'));

    const todo = (ico, ttl, sub, done, onClick) => {
      const t = el('div', 'todo' + (done ? ' done' : ''));
      t.appendChild(el('div', 'ico', ico));
      const m = el('div', 'main');
      m.appendChild(el('div', 'ttl', ttl));
      if (sub) m.appendChild(el('div', 'sub', sub));
      t.appendChild(m);
      t.appendChild(el('div', 'chk', done ? '✔' : '›'));
      t.onclick = onClick;
      box.appendChild(t);
    };

    h.newUnits.forEach(u => todo('📖', '教科書を読む', u.subject + '「' + u.unitName + '」' + (u.hasBook ? '' : '（じゅんび中）'), false,
      () => { switchTab('book'); if (u.hasBook) openBook(u.unitId); }));

    if (h.print) {
      const sub = h.print.count + '問　' + h.print.kinds.map(k => k.kind + k.n).join('・');
      todo('✏️', 'プリントをといて出す', sub, h.print.submitted, () => switchTab('submit'));
    } else {
      todo('✏️', 'プリント', 'きょうのプリントはまだできていません', false, () => switchTab('submit'));
    }

    todo('🃏', '一問一答', h.cardsDue ? h.cardsDue + 'まい' : 'きょうの分はおわり！', !h.cardsDue, () => switchTab('cards'));

    const p = h.progress;
    const pg = el('div', 'prog');
    pg.appendChild(el('div', 'ttl', h.phase === 1 ? '3〜5年の進み具合' : '3〜5年のまとめ'));
    const bar = el('div', 'bar');
    const seg = (n, color) => { const s = el('div'); s.style.width = (p.total ? n / p.total * 100 : 0) + '%'; s.style.background = color; bar.appendChild(s); };
    seg(p.mastered, '#1f8a4c');
    seg(p.done - p.mastered, '#7cc49a');
    seg(p.learning, '#e8833a');
    pg.appendChild(bar);
    const lg = el('div', 'legend');
    [['#1f8a4c', '完全理解 ' + p.mastered], ['#7cc49a', '定着中 ' + (p.done - p.mastered)], ['#e8833a', '学習中 ' + p.learning],
      ['#eef1ef', 'これから ' + p.todo]].forEach(x => {
      const s = el('span');
      const i = el('i'); i.style.background = x[0];
      s.appendChild(i); s.appendChild(document.createTextNode(x[1]));
      lg.appendChild(s);
    });
    pg.appendChild(lg);
    if (h.phase === 1) { const e = p.phase1End.split('-'); pg.appendChild(el('div', 'days', Number(e[1]) + '月' + Number(e[2]) + '日まで あと' + p.daysLeft + '日')); }
    box.appendChild(pg);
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
    root.appendChild(el('div', 'hint', '読みおわったら、プリントの問題をといてみよう！'));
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
    // 図はGAS側でスクリプト等を取り除いたSVG。念のためここでも解析して危ないものを消す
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
    const btn = el('button', 'small-btn', 'ときかたを見る ▶');
    let i = 0;
    btn.onclick = () => {
      const list = s.steps || [];
      if (i < list.length) {
        steps.appendChild(el('div', 'stp', (i + 1) + '. ' + list[i]));
        i++;
        btn.textContent = i < list.length ? 'つぎへ ▶' : '答えを見る ▶';
      } else {
        steps.appendChild(el('div', 'ans', '答え：' + s.answer + (s.unit || '')));
        btn.remove();
      }
    };
    box.appendChild(btn);
    return box;
  }

  function renderTry(t, i) {
    const box = el('div', 'try');
    box.appendChild(el('div', 'label', '✏️ やってみよう ' + (i + 1)));
    box.appendChild(el('div', 'prob', t.problem));
    box.appendChild(el('div', 'hint', 'ノートでといてから、答えを見てね'));
    const btn = el('button', 'small-btn', '答えを見る');
    btn.onclick = () => btn.replaceWith(el('div', 'ans', '答え：' + t.answer + (t.unit || '')));
    box.appendChild(btn);
    return box;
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
    const show = el('button', 'btn btn-main', '答えを見る');
    show.onclick = () => {
      show.remove();
      fc.appendChild(el('div', 'a', c.a));
      const row = el('div', 'row');
      const ng = el('button', 'btn btn-ng', 'まだ ✗');
      const ok = el('button', 'btn btn-main', 'おぼえてた ○');
      ng.onclick = () => { results.push({ id: c.id, ok: false }); ci++; showCard(); };
      ok.onclick = () => { results.push({ id: c.id, ok: true }); ci++; showCard(); };
      row.appendChild(ng); row.appendChild(ok);
      fc.appendChild(row);
    };
    fc.appendChild(show);
    box.appendChild(fc);
    box.appendChild(el('div', 'cnt', 'おぼえてた ' + results.filter(r => r.ok).length + '　まだ ' + results.filter(r => !r.ok).length));
  }

  async function finishCards() {
    const box = $('cardsBody');
    box.innerHTML = '';
    if (!cards.length) {
      box.appendChild(el('div', 'card', 'きょうの一問一答はおわっているよ。ナイス！⚽'));
      return;
    }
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
      const retry = el('button', 'btn btn-main', 'もう一度ほぞんする');
      retry.style.marginTop = '12px';
      retry.onclick = () => finishCards();
      card.appendChild(retry);
    }
  }

  /* ===== 提出 ===== */
  const photos = [];

  async function loadPrints() {
    const sel = $('printSel');
    try {
      const list = await api('prints');
      loaded.submit = true;
      sel.innerHTML = '';
      if (!list.length) { sel.appendChild(el('option', '', 'プリントがありません')).value = ''; return; }
      list.forEach(p => {
        const o = el('option', '', (p.submitted ? '（出した）' : '') + p.id + '（' + p.count + '問）');
        o.value = p.id;
        sel.appendChild(o);
      });
      updateSend();
    } catch (e) {
      $('submitErr').textContent = 'うまくいかなかったよ：' + e.message;
      $('submitErr').classList.remove('hidden');
    }
  }

  $('photoBtn').onclick = () => $('fileIn').click();
  $('fileIn').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try { photos.push(await resize(f, 1600)); drawThumbs(); }
    catch (err) { alert('写真を読みこめませんでした'); }
  };

  function drawThumbs() {
    const box = $('thumbs');
    box.innerHTML = '';
    photos.forEach((src, i) => {
      const d = el('div', 'thumb');
      const img = el('img'); img.src = src;
      const x = el('button', '', '×');
      x.onclick = () => { photos.splice(i, 1); drawThumbs(); };
      d.appendChild(img); d.appendChild(x);
      box.appendChild(d);
    });
    $('photoBtn').textContent = photos.length ? '📷 もう1枚とる' : '📷 しゃしんをとる';
    updateSend();
  }

  function updateSend() { $('sendBtn').disabled = !(photos.length && $('printSel').value); }
  $('printSel').onchange = updateSend;

  $('sendBtn').onclick = async () => {
    $('submitErr').classList.add('hidden');
    $('formArea').classList.add('hidden');
    $('sendingArea').classList.remove('hidden');
    try {
      const r = await api('submit', { printId: $('printSel').value, images: photos });
      showResult(r);
    } catch (e) {
      $('sendingArea').classList.add('hidden');
      $('formArea').classList.remove('hidden');
      $('submitErr').textContent = 'うまくいかなかったよ：' + e.message;
      $('submitErr').classList.remove('hidden');
    }
  };

  function showResult(r) {
    $('sendingArea').classList.add('hidden');
    const box = $('resultArea');
    box.innerHTML = '';
    box.classList.remove('hidden');
    const sc = el('div', 'score');
    sc.appendChild(el('div', 'big', r.total + '問中 ' + r.correct + '問 せいかい！'));
    const rate = r.correct / r.total;
    sc.appendChild(el('div', 'msg', rate === 1 ? 'パーフェクト！ナイスゴール！🎉' : rate >= 0.7 ? 'いいね！あと少しで全問せいかい！' : 'よくがんばった！まちがいは明日のチャンス！'));
    box.appendChild(sc);
    const marks = el('div', 'marks');
    r.items.forEach(it => {
      const m = el('div', 'mark');
      m.appendChild(el('div', 'no', '問' + it.no));
      m.appendChild(el('div', 'j ' + (it.judge === '○' ? 'ok' : it.judge === '×' ? 'ng' : 'ck'), it.judge === '要確認' ? 'かくにん' : it.judge));
      marks.appendChild(m);
    });
    box.appendChild(marks);
    let note = 'まちがえた問題の解説は、あしたのプリントにのせるよ。';
    if (r.needCheck) note += '「かくにん」の問題は、おうちの人が見てくれるよ。';
    if (r.idMismatch) note += '写真のプリントと、えらんだプリントがちがうかも。おうちの人に教えてね。';
    box.appendChild(el('div', 'note', note));
    const back = el('button', 'btn btn-main', 'きょうのメニューにもどる');
    back.style.marginTop = '16px';
    back.onclick = () => {
      photos.length = 0; drawThumbs();
      box.classList.add('hidden');
      $('formArea').classList.remove('hidden');
      loaded.submit = false;
      switchTab('home');
    };
    box.appendChild(back);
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
