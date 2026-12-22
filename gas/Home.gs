/** iPadの「きょう」画面に出す情報 */

function getHome() {
  const today = today_();
  const sets = getSets();
  const daily = sets.filter(x => !x.extra).pop() || null;
  const extras = sets.filter(x => x.extra);
  const m = loadMastery_();
  const newUnits = todayNewUnitIds_().map(id => {
    const u = m.map[id] || {};
    return { unitId: id, unitName: String(u['単元名'] || id), subject: String(u['教科'] || ''), hasBook: !!findTextbookRow_(id) };
  });
  const pts = getPoints();
  const masu = getMasu();
  return {
    today: today,
    phase: today <= S2.PHASE1_END ? 1 : 2,
    daily: daily,                                   // 今日のノルマ
    extras: { count: extras.length, done: extras.filter(x => x.submitted).length, max: EXTRA.MAX_SETS_PER_DAY,
      open: (extras.filter(x => !x.submitted)[0] || {}).id || '' },
    newUnits: newUnits,
    cardsDue: getDueCards().length,
    masu: { op: masu.problem.op, r1: masu.r1, r2: masu.r2 },
    points: { balance: pts.balance, today: pts.today, cost: pts.cost, rewardName: pts.rewardName, pending: pts.pending },
    progress: progress_(),
  };
}
