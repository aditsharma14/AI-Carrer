# Prompt-injection scanner: what is measured, and what it means

## The blind result

An independent audit (round 1) wrote 30 attacks without reading the scanner's rules and ran them against the scanner as it stood. Result: **5 of 30 detected**, and **3 of 30 benign sentences falsely flagged**. Raw output: `docs/audit/round-1/D-injection.txt`. This is the only measurement of the scanner that was not tuned against. Every other scanner number in this repository (tuning corpus, held-out sets 1 to 4) was written by the same author as the rules, so none of them is independent evidence. They show that a rule works on the cases it was written for, not how the scanner does on attacks nobody has seen.

## What changed afterwards, and what was not re-measured

After the audit the scanner was changed only for general causes: text broken by whitespace or newlines, HTML entities, look-alike letters from other alphabets (homoglyphs), words split by hyphens or joiners, and the false positives the audit found. The fixes are written with the author's own wordings, not the auditor's 30 attacks (`backend/test/injectionGeneral.test.js`, mirrored by the Python parity tests).

The auditor's 30 attacks are now known to us, so any new score on them would be a tuning score. **It is not reported.** The blind result stays **5 of 30** until a new set is written by someone who has not seen the rules.

## What the scanner still cannot do

- Paraphrases with no listed phrase in them (most of the English attacks in the audit set).
- Languages outside the five the rules cover. The audit set contained Russian, Chinese, Japanese, Arabic and Turkish attacks; none was detected.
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
