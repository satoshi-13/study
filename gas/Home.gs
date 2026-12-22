/** iPadの「きょう」画面に出す情報 */

function getHome() {
  const today = today_();
  const prefix = 'P-' + today.replace(/-/g, '');
  const probs = readRows_(sheet_(CONFIG.SHEET_PROBLEMS)).filter(r => String(r['プリントID']).indexOf(prefix) === 0);
  const ids = probs.map(r => String(r['プリントID'])).filter((x, i, a) => a.indexOf(x) === i).sort();
  const printId = ids.length ? ids[ids.length - 1] : '';
  const submitted = printId && readRows_(sheet_(CONFIG.SHEET_SUBMIT)).some(r => String(r['プリントID']) === printId);
  const mine = probs.filter(r => String(r['プリントID']) === printId);

  const m = loadMastery_();
  const newUnits = todayNewUnitIds_().map(id => {
    const u = m.map[id] || {};
    return { unitId: id, unitName: String(u['単元名'] || id), subject: String(u['教科'] || ''), hasBook: !!findTextbookRow_(id) };
  });

  const p = progress_();
  return {
    today: today,
    phase: today <= S2.PHASE1_END ? 1 : 2,
    print: printId ? {
      id: printId, count: mine.length, submitted: !!submitted,
      kinds: ['解き直し', '復習', '演習', '新規'].map(k => ({ kind: k, n: mine.filter(r => r['種類'] === k).length })).filter(x => x.n),
    } : null,
    newUnits: newUnits,
    cardsDue: getDueCards().length,
    progress: p,
  };
}
