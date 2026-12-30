/**
 * やり直し（メニュー「最初からやり直す」）
 *
 *  1：教材だけ作り直す
 *     教科書・一問一答カード・まだ解いていないセット・先取りの準備を消して、新しいコードで作り直す。
 *     解いた記録・理解度・ポイント・50マスはそのまま
 *  2：勉強を最初から
 *     1に加えて、解いた記録・理解度・解説・つまずき・振り返りなども消して、最初の単元から始める。
 *     ポイント・50マスの記録・サッカー予定・マイデータは残す（もらったポイントは消さない）
 *
 *  どちらも、消したあとに「今日のセット」と「教科書」をうしろで作り直して、できたらメールする。
 */

function menuReset() {
  const ui = SpreadsheetApp.getUi();
  const c = askChild_('最初からやり直す');
  if (!c) return;
  const res = ui.prompt(c.name + 'さん：やり直し',
    '1：教材だけ作り直す（教科書・カード・まだ解いていない問題。記録・理解度・ポイントは残す）\n' +
    '2：勉強を最初から（記録・理解度・解説も消して最初の単元から。ポイントと50マスは残す）\n\n番号を入れてください',
    ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const mode = res.getResponseText().trim();
  if (mode !== '1' && mode !== '2') { ui.alert('1か2を入れてください'); return; }
  const sure = ui.alert('本当にやり直しますか？',
    c.name + 'さんの' + (mode === '1' ? '教科書・カード・まだ解いていない問題' : '勉強の記録（解いた記録・理解度・解説など）') +
    'を消します。元にはもどせません。', ui.ButtonSet.YES_NO);
  if (sure !== ui.Button.YES) return;
  queueJob_('reset', c.id, mode);
  ui.alert('うしろでやり直しを始めました。\n消し終わったら、今日のセットと教科書を作り直して、メールでお知らせします（5〜10分）。');
}

function resetChild_(mode) {
  const done = [];
  const keepSubmitted = mode === '1';

  // 教科書（ファイルも）とカード
  const folder = getTextbookFolder_();
  const files = folder.getFiles();
  let n = 0;
  while (files.hasNext()) { files.next().setTrashed(true); n++; }
  clearSheetRows_(S3.SHEET_TEXTBOOK);
  clearSheetRows_(S4.SHEET_CARDS);
  TEXTBOOK_DIGEST_ = {};
  done.push('教科書 ' + n + '冊・一問一答カードを消しました');

  // 問題：1は「出したセット」の問題を残す（見直しで使う）。2は全部消す
  const subs = readRows_(sheet_(CONFIG.SHEET_SUBMIT)).map(s => String(s['プリントID']));
  const removed = keepRows_(CONFIG.SHEET_PROBLEMS, r => keepSubmitted && subs.indexOf(String(r['プリントID'])) >= 0);
  done.push('問題 ' + removed + '問を消しました' + (keepSubmitted ? '（出したセットの問題は見直し用に残しています）' : ''));
  clearSheetRows_(ADVANCE.SHEET);

  if (mode === '2') {
    [CONFIG.SHEET_LOG, CONFIG.SHEET_SUBMIT, S2.SHEET_EXPLAIN, S2.SHEET_MASTERY, 'つまずき分析', '過去問', '作文', 'チャレンジ記録',
      STUCK.SHEET, REFLECT.SHEET_MEMO, REFLECT.SHEET_REPORT].forEach(clearSheetRows_);
    saveMastery_(loadMastery_()); // 全部「未習」から
    const P = childProps_();
    ['pending_retry', 'interval_mult', 'focus', 'styleRank'].forEach(k => P.deleteProperty(k));
    done.push('解いた記録・理解度・解説・つまずき・振り返りを消して、全部の単元を「未習」にしました');
  } else {
    childProps_().deleteProperty('pending_retry');
  }
  clearHomeCache_();

  // 作り直しは、うしろで順番に（今日のセット → 教科書・カード → もう一度教科書・カード）
  queueJob_('daily', child_().id);
  // 教科書は1回に1〜2冊しか作れないので、3回続けて作る（残りは毎時の処理で）
  ['1', '2', '3'].forEach(n => queueJob_('content', child_().id, n));
  done.push('', '今日のセットと教科書を、うしろで作り直しています。できたら別のメールが届きます。');
  return done.join('\n');
}

/** 見出し（1行目）だけ残して中身を消す */
function clearSheetRows_(name) {
  const sh = sheet_(name);
  if (!sh || sh.getLastRow() < 2) return;
  // 行を消す（deleteRows）と「全部の行は消せない」と言われることがあるので、中身だけ消す
  sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
}

/** keep(row) が true の行だけ残す。消した行の数を返す */
function keepRows_(name, keep) {
  const sh = sheet_(name);
  if (!sh || sh.getLastRow() < 2) return 0;
  const v = sh.getDataRange().getValues();
  const h = v[0];
  const rows = v.slice(1);
  const kept = rows.filter(row => {
    const o = {};
    h.forEach((k, i) => { o[k] = row[i]; });
    return keep(o);
  });
  sh.getRange(2, 1, rows.length, h.length).clearContent();
  if (kept.length) sh.getRange(2, 1, kept.length, h.length).setValues(kept);
  return rows.length - kept.length;
}
