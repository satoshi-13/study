/**
 * ポイント：正解1問で5ポイント。500ポイントで500円のプリペイドカードと交換（親に申請メール）
 * 「要確認」を親が ○ に直した問題は、毎朝の処理でポイントを後から付ける
 */

function addPoints_(n, memo) {
  appendByHeader_(sheet_(POINTS.SHEET), { 日時: new Date(), 種類: n >= 0 ? '獲得' : '交換', ポイント: n, 内容: memo, 状態: '' });
}

function pointBalance_() {
  return readRows_(sheet_(POINTS.SHEET)).reduce((s, r) => s + (Number(r['ポイント']) || 0), 0);
}

function getPoints() {
  const rows = readRows_(sheet_(POINTS.SHEET));
  const today = today_();
  return {
    balance: rows.reduce((s, r) => s + (Number(r['ポイント']) || 0), 0),
    today: rows.filter(r => dstr_(r['日時']) === today && Number(r['ポイント']) > 0).reduce((s, r) => s + Number(r['ポイント']), 0),
    cost: POINTS.REWARD_COST,
    rewardName: POINTS.REWARD_NAME,
    pending: rows.filter(r => r['種類'] === '交換' && r['状態'] !== '渡した').length,
    history: rows.slice(-10).reverse().map(r => ({ date: dstr_(r['日時']), points: Number(r['ポイント']) || 0, memo: String(r['内容'] || ''), state: String(r['状態'] || '') })),
  };
}

/** 交換の申請：ポイントを引いて、親にメールする */
function redeemPoints() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const bal = pointBalance_();
    if (bal < POINTS.REWARD_COST) throw new Error('あと ' + (POINTS.REWARD_COST - bal) + ' ポイントで交換できるよ');
    appendByHeader_(sheet_(POINTS.SHEET), {
      日時: new Date(), 種類: '交換', ポイント: -POINTS.REWARD_COST, 内容: POINTS.REWARD_NAME + 'と交換', 状態: '申請中',
    });
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), mailTag_() + 'ポイント交換の申請がありました',
      POINTS.REWARD_NAME + 'との交換申請がありました（' + POINTS.REWARD_COST + 'ポイント）。\n' +
      '渡したら、スプレッドシートの「ポイント」シートの状態を「渡した」にしてください。\n\n' + ss_().getUrl());
    return getPoints();
  } finally {
    lock.releaseLock();
  }
}

/** 解答ログで ○ なのにポイントがまだの行（親が要確認を直した分）にポイントを付ける */
function catchUpPoints_() {
  const log = sheet_(CONFIG.SHEET_LOG);
  const values = log.getDataRange().getValues();
  const h = values[0];
  const jc = h.indexOf('判定'), pc = h.indexOf('ポイント');
  if (jc < 0 || pc < 0) return 0;
  let n = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i][jc] === '○' && values[i][pc] === '') {
      log.getRange(i + 1, pc + 1).setValue(POINTS.PER_CORRECT);
      n++;
    }
  }
  if (n) addPoints_(n * POINTS.PER_CORRECT, 'おうちの人のかくにんで ' + n + '問正解');
  return n;
}
