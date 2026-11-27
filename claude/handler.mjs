import { extractDocumentText } from '../../utils/extract.mjs';

async function formatAttachments(text, attachments) {
  const content = [];

  for (const att of attachments) {
    if (att.type === 'image') {
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: att.mimeType, data: att.data },
      });
    }
  }

  let fullText = text || '';
  for (const att of attachments) {
    if (att.type === 'text') {
      fullText += `\n\n--- Contents of ${att.name} ---\n${att.data}\n--- End of ${att.name} ---`;
    } else if (att.type === 'document') {
      const extracted = await extractDocumentText(att);
      fullText += `\n\n--- Extracted text from ${att.name} ---\n${extracted}\n--- End of ${att.name} ---`;
    }
  }

  if (fullText) content.push({ type: 'text', text: fullText });

  return content;
}

export async function call(secrets, messages, attachments, effort = 'medium', systemPrompt = '', webSearch = false, model = '') {
  const apiKey = await secrets.get('ANTHROPIC_API_MAIN');

  const formatted = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const isLast = i === messages.length - 1;

    if (isLast && m.role === 'user' && attachments?.length) {
      const content = await formatAttachments(m.content, attachments);
      formatted.push({ role: m.role, content });
    } else {
      formatted.push({ role: m.role, content: m.content });
    }
  }

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: model || 'claude-sonnet-5-5',
      max_tokens: 16000,
      ...(systemPrompt && { system: systemPrompt }),
      messages: formatted,
      thinking: { type: 'adaptive' },
      output_config: { effort },
      ...(webSearch && { tools: [{ type: 'web_search_20250305', name: 'web_search' }] }),
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    const type = data.error?.type || res.status;
    const msg = data.error?.message || JSON.stringify(data);
    throw new Error(`[${type}] ${msg}`);
  }

  const textBlocks = data.content?.filter(b => b.type === 'text') || [];
  const text = textBlocks.map(b => b.text).join('');
  if (!text) {
    console.error('  [claude] Full response:', JSON.stringify(data, null, 2));
    const reason = data.stop_reason;
    if (reason && reason !== 'end_turn') {
      throw new Error(`Response stopped (${reason})`);
    }
    throw new Error('Empty response from Claude');
  }
  return text;
}
