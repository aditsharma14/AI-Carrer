// Chunk along EXISTING structure, not fixed-size token windows — a resume
// already has natural boundaries (one chunk per experience entry, one for
// skills) and arbitrary 500-token chunking would split a single job's
// bullet points mid-thought for no benefit. See docs/ARCHITECTURE.md §6.2.

const { maskResumeVersion } = require('../privacy/maskAttributes');

function chunkResume(structuredData) {
  const chunks = [];

  if (structuredData.summary) {
    chunks.push({ type: 'summary', text: structuredData.summary });
  }
  if (structuredData.skills?.length) {
    chunks.push({ type: 'skills', text: `Skills: ${structuredData.skills.join(', ')}` });
  }
  for (const exp of structuredData.experience || []) {
    chunks.push({
      type: 'experience',
      text: `${exp.title} at ${exp.company} (${exp.startDate} - ${exp.endDate || 'Present'}): ${exp.description || ''}`,
    });
  }
  for (const edu of structuredData.education || []) {
    chunks.push({ type: 'education', text: `${edu.degree}, ${edu.school} (${edu.year || ''})` });
  }

  return chunks;
}

// Groups a flat message list into user+assistant turn-pairs — the natural
// unit of "one exchange" in a coaching conversation, each becoming one
// retrievable chunk with its own timestamp for recency reranking later.
function chunkConversation(messages) {
  const chunks = [];
  for (let i = 0; i < messages.length; i += 2) {
    const pair = messages.slice(i, i + 2);
    chunks.push({
      type: 'conversation_turn',
      text: pair.map((m) => `${m.role}: ${m.text}`).join('\n'),
      createdAt: pair[0]?.createdAt,
    });
  }
  return chunks;
}

// Paragraph-sized pieces of plain text, for a resume that has text but no usable structure.
const MAX_CHUNK_CHARS = 800;
const PARAGRAPH_BREAK = /(?:\r?\n){2,}/;

function chunkText(text, type = 'text') {
  const chunks = [];
  let current = '';
  for (const paragraph of String(text || '').split(PARAGRAPH_BREAK)) {
    const trimmed = paragraph.trim();
    if (!trimmed) continue;
    if (current && current.length + trimmed.length + 1 > MAX_CHUNK_CHARS) {
      chunks.push({ type, text: current });
      current = '';
    }
    current = current ? `${current}\n${trimmed}` : trimmed;
    while (current.length > MAX_CHUNK_CHARS * 2) {
      chunks.push({ type, text: current.slice(0, MAX_CHUNK_CHARS) });
      current = current.slice(MAX_CHUNK_CHARS);
    }
  }
  if (current) chunks.push({ type, text: current });
  return chunks;
}

// What is embedded for a stored resume version: its structured chunks (summary, skills, one
// per job, education) or, when it has none, its raw text in paragraph-sized pieces.
function chunkResumeVersion(rawVersion) {
  // Masked first (name, contact details, graduation year; MASK_PROTECTED_ATTRIBUTES): the chunks are what is embedded, stored and
  // retrieved, so the stored vectors and chunk texts never carry them. The stored version keeps the raw text for display.
  const version = maskResumeVersion(rawVersion);
  const structured = chunkResume(version?.structuredData || {});
  if (structured.length > 0) return structured;
  return chunkText(version?.rawText, 'text');
}

// What is embedded for a job: the title and description (the part a candidate is matched
// against) and, when listed, its required skills as their own chunk.
function chunkJob(job) {
  const chunks = [];
  const body = [job.title, job.description].filter(Boolean).join('\n');
  chunks.push(...chunkText(body, 'job'));
  const skills = job.requirements?.skills || [];
  if (skills.length) chunks.push({ type: 'job_skills', text: `Required skills: ${skills.join(', ')}` });
  return chunks;
}

module.exports = { chunkResume, chunkConversation, chunkText, chunkResumeVersion, chunkJob, MAX_CHUNK_CHARS };
