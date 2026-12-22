/** プリント（Googleドキュメント → PDF）を作る */

function buildDailyDoc_(printId, today, items, explains, newUnits) {
  const doc = DocumentApp.create('プリント ' + printId);
  const body = doc.getBody();
  body.setMarginTop(36).setMarginBottom(36).setMarginLeft(48).setMarginRight(48);

  body.appendParagraph('プリントID：' + printId).setFontSize(16).setBold(true);
  body.appendParagraph(today + '　　名前（　　　　　　）').setFontSize(11).setBold(false);
  body.appendParagraph('式も書いてね。まるつけはしないで、そのまま写真で出そう。').setFontSize(10).setItalic(true);

  const heading = t => body.appendParagraph(t).setFontSize(14).setBold(true).setItalic(false).setBackgroundColor('#e6f4ec');
  const text = (t, bold) => body.appendParagraph(t).setFontSize(11).setBold(!!bold).setItalic(false).setBackgroundColor(null);
  let no = 0;

  if (explains.length) {
    heading('① きのうのふりかえり（解説を読んでから、もう一度とこう）');
    explains.forEach(e => {
      text('解説（' + e.unitName + '）', true);
      text(e.explanation);
      addProblem_(body, ++no, e.text);
    });
  }

  const reviews = items.filter(i => i.kind === '復習' || i.kind === '演習');
  if (reviews.length) {
    heading('② ふくしゅう・れんしゅう');
    reviews.forEach(it => addProblem_(body, ++no, '（' + it.subject + '）' + it.text));
  }

  newUnits.forEach(u => {
    heading('③ きょうの新しいこと：' + u.subject + '「' + u.unitName + '」');
    text('📖 iPadの「教科書」で「' + u.unitName + '」を読んでから解こう！', true);
    if (u.intro) text(u.intro);
    u.problems.forEach(p => addProblem_(body, ++no, p.text));
  });

  doc.saveAndClose();
  const pdf = DriveApp.getFileById(doc.getId()).getAs('application/pdf').setName(printId + '.pdf');
  getFolder_().createFile(pdf);
  return pdf;
}

function addProblem_(body, no, text) {
  body.appendParagraph('').setBackgroundColor(null);
  body.appendParagraph('問' + no + '　' + text).setFontSize(12).setBold(true).setItalic(false).setBackgroundColor(null);
  body.appendParagraph('式・考え方').setFontSize(10).setBold(false);
  for (let i = 0; i < 3; i++) body.appendParagraph(' ');
  const t = body.appendTable([['答え', '']]);
  t.setColumnWidth(0, 60);
  t.setBorderWidth(1.5);
}

/** 問題シートにあるプリントIDから、プリントを作り直す（手動用） */
function createPrintDoc(printId) {
  const problems = getProblems_(printId);
  if (!problems.length) throw new Error('プリント ' + printId + ' の問題が見つかりません');
  const doc = DocumentApp.create('プリント ' + printId);
  const body = doc.getBody();
  body.setMarginTop(36).setMarginBottom(36).setMarginLeft(48).setMarginRight(48);
  body.appendParagraph('プリントID：' + printId).setFontSize(16).setBold(true);
  body.appendParagraph('名前（　　　　　　）').setFontSize(11).setBold(false);
  problems.forEach(p => addProblem_(body, p['番号'], p['問題文']));
  doc.saveAndClose();
  return doc.getUrl();
}
