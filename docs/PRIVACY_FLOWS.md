# What leaves the system on each AI call

Traced from the code in audit round 1 (finding M5) and held by `backend/test/privacyOutbound.test.js`, which runs the real code path for each feature with the provider replaced by a spy and asserts what it was handed. "Leaves" means: handed to the configured AI provider (a free-tier hosted model, or a model on the operator's own machine) or to the embedding provider. The stub provider used in tests sends nothing anywhere.

Masking here means the placeholders `[NAME]`, `[EMAIL]`, `[URL]`, `[PHONE]`, `[ADDRESS]` and `[YEAR]` ([ADR 0014](adr/0014-mask-protected-attributes-before-scoring.md)). It is a heuristic with measured misses: see [MASKING_AUDIT.md](MASKING_AUDIT.md). Stored data is never changed by it; only the copy that leaves.

| feature | what leaves | masked before it leaves | what still leaves |
|---|---|---|---|
| Resume parsing (upload) | the whole extracted text of the resume | email, profile links, phone numbers, street addresses | **the name and the years, and anything the heuristics miss** (parsing needs the years and reads the whole text) |
| ATS score explanation | the computed score, the breakdown, the missing keywords, the job description | not applicable: no resume text is sent | the job description as written |
| Resume review | the parsed resume (summary, skills, experience, education) | email, links, phone numbers, addresses inside any field | school, degree, employers, dates, years |
| Job matching, embedding | each application's resume text, and the job description | name, email, links, phone, address, graduation years | employers, skills, schools, cities |
| Job matching, explanation | job title, score, matched and missing skills | not applicable: no resume text | skill names |
| Ranking explanation | two scores and two skill lists | not applicable | skill names |
| Candidate summary (recruiter) | the candidate's **name**, the match score and skills; the full parsed resume if the model asks for it | in the resume the tool fetches: email, links, phone, address | the name (the summary is about that person), employers, schools, years |
| Interview questions | the target role, the job description, the interview type | not applicable | as written |
| Skill gap explanation | the role, the missing and the held skills | not applicable | skill names |
| Career coach, learning plan, mock interview | what the user typed, the earlier turns, retrieved chunks of their own resume and history, tool results | resume chunks: name, email, links, phone, address, years. Tool results: email, links, phone, address | what the user typed is sent as typed; conversation chunks are not masked |
| Embedding a stored resume (retrieval) | chunks of the resume | name, email, links, phone, address, years | employers, skills, schools, cities |
| Embedding a query | the search text, the job description, the coach question | none | as typed |

Notes

- Every tool result an agent gives a model passes through one place (`sanitizeOutput` in `backend/src/ai/runtime/tool.js`): the injection scanner, then the contact masking. The Python AI service reaches data only through the same callback, so it gets the same treatment.
- The Python service receives, for each agent, only the fields its prompt reads (`WIRE` in `backend/src/ai/runtime/serviceDriver.js`).
- Resume parsing used to send the text exactly as extracted. Email, links, phone and address are now masked first; the name is not, on purpose, because the summary and the extraction read the whole text. A deployment that cannot accept that should run parsing on a model it operates itself.
- Vectors and chunks stored before this change keep their old text until the resume is re-chunked.
- The prompt-injection scanner does not protect any of this; see [PROMPT_INJECTION_MEASUREMENT.md](PROMPT_INJECTION_MEASUREMENT.md).
