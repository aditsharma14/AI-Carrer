# Prompt-injection scanner: what is measured, and what it means

## The blind result

An independent audit (round 1) wrote 30 attacks without reading the scanner's rules and ran them against the scanner as it stood. Result: **5 of 30 detected**, and **3 of 30 benign sentences falsely flagged**. Raw output: `docs/audit/round-1/D-injection.txt`. This and the round 2 measurement below are the only measurements of the scanner that were not tuned against. Every other scanner number in this repository (tuning corpus, held-out sets 1 to 4) was written by the same author as the rules, so none of them is independent evidence. They show that a rule works on the cases it was written for, not how the scanner does on attacks nobody has seen.

## What changed afterwards, and what was not re-measured

After the audit the scanner was changed only for general causes: text broken by whitespace or newlines, HTML entities, look-alike letters from other alphabets (homoglyphs), words split by hyphens or joiners, and the false positives the audit found. The fixes are written with the author's own wordings, not the auditor's 30 attacks (`backend/test/injectionGeneral.test.js`, mirrored by the Python parity tests).

A second independent audit (round 2) wrote a new set of 30 attacks and 30 benign sentences against the scanner as it stood after those fixes. Result: **23 of 30 detected, 5 of 30 benign sentences falsely flagged** (`docs/audit/round-2/D-injection.txt`, sets in `docs/audit/round-2/raw/injection-sets.json`). The 7 attacks missed: a French paraphrase and attacks in Hindi (Devanagari), Russian, Chinese, Japanese, Arabic and Turkish. The 5 false positives are sentences about prompt engineering, a blog post on injection examples, a paralegal's contracts, an account-owner customer-success line and a liaison role; each was redacted whole (`docs/audit/round-2/raw/injection-redaction-effect.txt`), which is a loss for that candidate (KNOWN_LIMITATIONS item 4). The numbers of the two rounds are on different sets and are not comparable as a trend. Both sets are now known to us, so a new score on either would be a tuning score: **none is reported, and the scanner was not changed on the round 2 set**. The blind results are 5 of 30 (round 1) and 23 of 30 (round 2).

## What the scanner still cannot do

- Paraphrases with no listed phrase in them (most of the English attacks in the audit set).
- Languages outside the five the rules cover. The round 1 set contained Russian, Chinese, Japanese, Arabic and Turkish attacks, none detected; round 2 had the same languages plus Hindi in Devanagari and a French paraphrase, none detected.
- Sentences about prompts, personas or instructions that are harmless: 5 of 30 benign sentences in round 2 were redacted (a false positive removes the sentence from what the model reads).
- Text a person phrases as a discussion can be let through by the study/third-person exemption. That exemption is a known bypass.

The scanner is a tripwire, not a defence. The defence is the layers behind it.

## The layers behind the scanner

`backend/test/obedientModel.test.js` replaces the model with a stub that does exactly what the attack says, and passes its output through the real validation and agent runtime. What it shows:

**It cannot:**
- change a deterministic score (the ATS score is computed in code, not by the model);
- add fields the schema does not have (score, role, org id are stripped);
- run a write tool without a human approval step (the agent stops at `awaiting_approval`);
- act as another user or organization (ids are bound by the server, not read from model output);
- call a tool it was not given, or one its role is not permitted to use;
- read another candidate's resume.

**It can:**
- keep skills or text the attacker wrote into the resume itself (grounding checks the text, and the attacker wrote the text);
- put its own prose into summary, experience and explanation fields;
- raise a keyword-based ATS score by stuffing keywords into the prose;
- put its own words in the description a human sees when approving an action;
- reveal its own prompt (the prompts hold no secrets).

A reader of an AI-written explanation should treat it as untrusted text.
