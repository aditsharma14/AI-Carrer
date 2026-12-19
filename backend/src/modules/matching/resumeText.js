// The text a resume is matched on. An uploaded resume has the text of its file
// (rawText). A resume built by hand, or edited (an edit writes a new version with no
// file text), has only structured data, so its text is built from that. Returning an
// empty string for a version with neither is deliberate: it scores low instead of failing.
/**
 * @param {{ rawText: any; structuredData: any; }} version
 */
function resumeTextForMatching(version) {
  if (version?.rawText) return version.rawText;
  const data = version?.structuredData;
  if (!data) return '';

  const parts = [
    data.summary,
    data.skills?.length ? `Skills: ${data.skills.join(', ')}` : '',
    ...(data.experience || []).map((/** @type {{ title: any; company: any; description: any; }} */ e) => [e.title && e.company ? `${e.title} at ${e.company}` : e.title || e.company, e.description].filter(Boolean).join('. ')),
    ...(data.education || []).map((/** @type {{ degree: any; school: any; }} */ e) => [e.degree, e.school].filter(Boolean).join(', ')),
  ];
  return parts.filter(Boolean).join('\n');
}

module.exports = { resumeTextForMatching };
