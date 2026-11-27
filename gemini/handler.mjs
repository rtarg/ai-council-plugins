import { extractDocumentText } from '../../utils/extract.mjs';

async function formatAttachments(text, attachments) {
  const parts = [];
  if (text) parts.push({ text });

  for (const att of attachments) {
    if (att.type === 'image') {
      parts.push({ inlineData: { mimeType: att.mimeType, data: att.data } });
    } else if (att.type === 'text') {
      parts.push({ text: `--- Contents of ${att.name} ---\n${att.data}\n--- End of ${att.name} ---` });
    } else if (att.type === 'document') {
      const extracted = await extractDocumentText(att);
      parts.push({ text: `--- Extracted text from ${att.name} ---\n${extracted}\n--- End of ${att.name} ---` });
    }
  }

  return parts;
}

export async function call(secrets, messages, attachments, effort = 'medium', systemPrompt = '', webSearch = false, model = '') {
  const apiKey = await secrets.get('GEMINI_API_KEY');

  const contents = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const isLast = i === messages.length - 1;
    const role = m.role === 'assistant' ? 'model' : 'user';

    if (isLast && m.role === 'user' && attachments?.length) {
      const parts = await formatAttachments(m.content, attachments);
      contents.push({ role, parts });
    } else {
      contents.push({ role, parts: [{ text: m.content }] });
    }
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model || 'gemini-3.5-flash'}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        ...(systemPrompt && { systemInstruction: { parts: [{ text: systemPrompt }] } }),
        contents,
        ...(!webSearch && {
          generationConfig: {
            thinkingConfig: { thinkingLevel: effort.toUpperCase() },
          },
        }),
        ...(webSearch && { tools: [{ googleSearch: {} }] }),
      }),
    },
  );
  const data = await res.json();
  if (!res.ok) {
    const status = data.error?.status || res.status;
    const msg = data.error?.message || JSON.stringify(data);
    throw new Error(`[${status}] ${msg}`);
  }

  const parts = data.candidates?.[0]?.content?.parts || [];
  const text = parts.filter(p => p.text).map(p => p.text).join('');
  if (!text) {
    const reason = data.candidates?.[0]?.finishReason;
    if (reason && reason !== 'STOP') {
      throw new Error(`Response blocked (${reason})`);
    }
    throw new Error('Empty response from Gemini');
  }
  return text;
}
