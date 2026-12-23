'use strict';
// Shared by the wire-capture tests (wireCapture.test.js: the JavaScript path; wireCaptureService.test.js: the Python AI service path).
// Synthetic people only.

const PII = {
  name: 'Priya Natarajan',
  email: 'priya.natarajan@example.org',
  phone: '+44 7700 900123',
  phone2: '(212) 555-0187',
  mobile: '9876543210',
  street: '17 Elm Grove Road',
  link: 'linkedin.com/in/priya-natarajan-synth',
  gh: 'github.com/priyanat',
};
// What must not leave toward a provider that needs none of it (the name is a separate check: the parse path sends it, by design).
const CONTACT = [PII.email, '7700 900123', '555-0187', PII.mobile, PII.street, PII.link, PII.gh];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const UPLOADED = [
  PII.name,
  `Email: ${PII.email} | Mobile: ${PII.mobile} | Alt: ${PII.phone2}`,
  `${PII.street}, Leeds LS6 2AB`,
  `https://www.${PII.link} | ${PII.gh}`,
  'Summary: data engineer who builds Python and SQL pipelines for retail analytics.',
  'Experience: Northwind Analytics, 2017 to 2022, built ETL in Python and Airflow.',
  'Education: BSc Computer Science, University of Leeds, graduated 2016',
  'Skills: Python, SQL, Airflow, Docker',
];

// The reply of the fake model: the same builders the stub provider uses, chosen by the opening words of the system prompt.
const REPLIES = [
  ['You extract structured data from a resume', 'resumeStructure'],
  ['You review resumes', 'resumeReview'],
  ['You write a short, encouraging', 'atsExplanation'],
  ['You write a one-sentence explanation', 'jobMatchExplanation'],
  ['You are a career coach', 'careerCoachReply'],
  ['You explain a skill gap', 'skillGapExplanation'],
  ['You recommend specific', 'learningRecommendations'],
  ['You write ', 'interviewQuestions'],
];
function modelReply(messages) {
  const builders = require('../../../src/ai/client/providers/stubBuilders');
  const system = String(messages[0]?.content ?? '');
  const hit = REPLIES.find(([prefix]) => system.startsWith(prefix));
  const content = hit ? builders[hit[1]](messages) : builders.candidateSummaryReply(messages);
  return typeof content === 'string' ? content : JSON.stringify(content);
}


async function docx(lines) {
  const JSZip = require('jszip');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  const paragraphs = lines.map((l) => `<w:p><w:r><w:t xml:space="preserve">${l.replace(/&/g, '&amp;')}</w:t></w:r></w:p>`).join('');
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}</w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}


module.exports = { PII, CONTACT, sleep, UPLOADED, modelReply, docx };
