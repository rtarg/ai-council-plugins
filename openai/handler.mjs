import { extractDocumentText } from '../../utils/extract.mjs';

function formatAttachments(text, attachments) {
  const content = [];
  if (text) content.push({ type: 'text', text });

  for (const att of attachments) {
    if (att.type === 'image') {
      content.push({
        type: 'image_url',
        image_url: { url: `data:${att.mimeType};base64,${att.data}` },
      });
    }
  }

  return content;
}

async function callOpenAIResponses(apiKey, formatted, systemPrompt, model) {
  const input = [];
  for (const m of formatted) {
    if (m.role === 'system') continue;
    if (Array.isArray(m.content)) {
      const parts = m.content.map(p => {
        if (p.type === 'text') return { type: 'input_text', text: p.text };
        if (p.type === 'image_url') return { type: 'input_image', image_url: p.image_url.url };
        return null;
      }).filter(Boolean);
      input.push({ role: m.role, content: parts });
    } else {
      input.push({ role: m.role, content: m.content });
    }
  }

  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || 'gpt-4o',
      input,
      ...(systemPrompt && { instructions: systemPrompt }),
      tools: [{ type: 'web_search' }],
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    const code = data.error?.code || data.error?.type || res.status;
    const msg = data.error?.message || JSON.stringify(data);
    throw new Error(`[${code}] ${msg}`);
  }

  const textParts = (data.output || [])
    .filter(item => item.type === 'message')
    .flatMap(item => item.content || [])
    .filter(block => block.type === 'output_text')
    .map(block => block.text);

  const text = textParts.join('');
  if (!text) {
    throw new Error('Empty response from ChatGPT (Responses API)');
  }
  return text;
}

export async function call(secrets, messages, attachments, effort = 'medium', systemPrompt = '', webSearch = false, model = '') {
  const apiKey = await secrets.get('OPENAI_MAIN_KEY');

  const formatted = [];
  if (systemPrompt) formatted.push({ role: 'system', content: systemPrompt });
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const isLast = i === messages.length - 1;

    if (isLast && m.role === 'user' && attachments?.length) {
      let fullText = m.content || '';
      for (const att of attachments) {
        if (att.type === 'text') {
          fullText += `\n\n--- Contents of ${att.name} ---\n${att.data}\n--- End of ${att.name} ---`;
        } else if (att.type === 'document') {
          const extracted = await extractDocumentText(att);
          fullText += `\n\n--- Extracted text from ${att.name} ---\n${extracted}\n--- End of ${att.name} ---`;
        }
      }
      const content = formatAttachments(fullText, attachments);
      formatted.push({ role: m.role, content });
    } else {
      formatted.push({ role: m.role, content: m.content });
    }
  }

  if (webSearch) {
    return callOpenAIResponses(apiKey, formatted, systemPrompt, model);
  }

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model: model || 'gpt-4o', messages: formatted }),
  });
  const data = await res.json();
  if (!res.ok) {
    const code = data.error?.code || data.error?.type || res.status;
    const msg = data.error?.message || JSON.stringify(data);
    throw new Error(`[${code}] ${msg}`);
  }

  const text = data.choices?.[0]?.message?.content;
  if (!text) {
    const reason = data.choices?.[0]?.finish_reason;
    if (reason && reason !== 'stop') {
      throw new Error(`Response stopped (${reason})`);
    }
    throw new Error('Empty response from ChatGPT');
  }
  return text;
}
