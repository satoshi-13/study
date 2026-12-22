/** Claude API の呼び出し */

function callClaude_(content, maxTokens, model) {
  const key = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!key) throw new Error('スクリプトプロパティ ANTHROPIC_API_KEY が設定されていません');
  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify({
      model: model || CONFIG.MODELS.problems,
      max_tokens: maxTokens || 2000,
      messages: [{ role: 'user', content: content }],
    }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) {
    throw new Error('Claude APIエラー（' + res.getResponseCode() + '）: ' + res.getContentText().slice(0, 300));
  }
  const data = JSON.parse(res.getContentText());
  return data.content.filter(c => c.type === 'text').map(c => c.text).join('');
}

/** 会話（system ＋ これまでのやりとり）で呼ぶ */
function callClaudeChat_(system, messages, maxTokens, model) {
  const key = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!key) throw new Error('スクリプトプロパティ ANTHROPIC_API_KEY が設定されていません');
  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify({ model: model || CONFIG.MODELS.chat, max_tokens: maxTokens || 1500, system: system, messages: messages }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error('Claude APIエラー（' + res.getResponseCode() + '）: ' + res.getContentText().slice(0, 300));
  return JSON.parse(res.getContentText()).content.filter(c => c.type === 'text').map(c => c.text).join('');
}

function askJson_(prompt, maxTokens, model) {
  return parseJson_(callClaude_([{ type: 'text', text: prompt }], maxTokens, model));
}

function parseJson_(text) {
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  if (s < 0 || e < 0) throw new Error('AIの返事を読み取れませんでした: ' + text.slice(0, 200));
  return JSON.parse(text.slice(s, e + 1));
}
