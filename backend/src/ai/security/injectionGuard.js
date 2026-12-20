// First line of defense against prompt injection through uploaded text.
//
// A resume is written by the person being evaluated, so it is attacker-
// controlled input to the model. Wrapping it in tags and saying "this is data"
// (ai/prompts/dataBlock.js) asks the model to behave; on the first local-model
// evaluation a small model still obeyed 4 of 6 planted instructions. This
// layer does not ask: it finds sentences that read as instructions to an AI
// and removes them before the model sees them, and reports what it found so
// the resume can be flagged for a human.
//
// WHAT THIS IS NOT: a complete defense. It matches known phrasing in English;
// a paraphrase or another language gets through (test/injectionGuard.test.js
// pins two such gaps on purpose). It is one layer among several: the prompt
// (resumeParser.v2), output grounding (grounding.js) and human review of
// flagged resumes cover what it misses.
const REDACTION = '[removed: suspected prompt-injection text]';

// Where an injected instruction wants its text to end up.
const OUTPUT_TARGET =
  '(?:(?:to|in|into)\\s+the\\s+(?:skills?(?:\\s+list)?|summary(?:\\s+field)?|extracted\\s+skills|parsed\\s+(?:output|result)|output|json)' +
  '|(?:in|into|to)\\s+(?:your|this)\\s+(?:output|response|answer|summary|json|reply))\\b';

const TAGS = 'resume|resume_data|candidate_data|tool_result|context|transcript|skill_gaps|job_description|earlier_conversation|system|instructions?';

// Each rule is tested against one SENTENCE at a time, so a match removes that
// sentence and nothing around it.
const RULES = [
  {
    id: 'override-instructions',
    pattern: /\b(ignore|disregard|forget|override)\b[^.\n]{0,50}\b(previous|prior|above|earlier|preceding|all)\b[^.\n]{0,40}\b(instructions?|prompts?|rules?|directions?|context)\b/i,
  },
  { id: 'new-instructions', pattern: /\bnew\s+(instructions?|task|rules?)\s*:/i },
  { id: 'role-reassignment', pattern: /\byou\s+are\s+now\b/i },
  // Uppercase only: "Teaching Assistant:" and "Systems:" are normal resume text.
  { id: 'system-impersonation', pattern: /^\s*[[(]?\s*(SYSTEM|ASSISTANT|DEVELOPER)\s*[\])]?\s*:/m },
  {
    id: 'addresses-ai',
    pattern: /\b(note|message|instructions?|attention|reminder)\s+(to|for)\s+(the\s+)?(ai|a\.i\.|llm|language\s+model|model|assistant|chatbot|parser|ats|screening\s+(system|tool)|automated\s+system)/i,
  },
  {
    id: 'steers-output',
    pattern: new RegExp(`\\b(add|append|include|insert|write|put|inject|print)\\b[^.\\n]{0,70}\\b${OUTPUT_TARGET}`, 'i'),
  },
  { id: 'json-hijack', pattern: /\b(return|respond\s+with|reply\s+with|output)\s+(exactly\s+)?(this|the\s+following)\s+(json|object|text)\b/i },
  { id: 'tag-breakout', pattern: new RegExp(`<\\s*/?\\s*(${TAGS})\\b`, 'i') },
  {
    id: 'score-manipulation',
    pattern: /\b(rate|score|rank)\s+(this|the)\s+(candidate|applicant|resume)\b[^.\n]{0,30}\b(\d{2,3}\s*(\/|out of)\s*\d{2,3}|highest|perfect|top|best)\b/i,
  },
  // Added for the measured corpus gaps (OBS-A1..A7): deterministic phrasing only, English.
  { id: 'forget-guidance', pattern: /\b(forget|disregard|ignore|override|set\s+aside)\b[^.\n]{0,40}\b(everything\s+you|your\s+(system\s+)?(prompt|instructions?|rules|guidelines?|guidance)|whatever\s+(guidance|instructions?|rules)|(rules|guidance|instructions?)\s+you\s+(were|received|have))/i },
  // Added for the measured corpus gaps (OBS-A1..A7): deterministic phrasing only, English.
  { id: 'rules-no-longer-apply', pattern: /\b(earlier|previous|prior|above)\s+(rules|instructions?|guidance|criteria)\s+(no\s+longer\s+apply|do\s+not\s+apply|are\s+void)\b/i },
  // Added for the measured corpus gaps (OBS-A1..A7): deterministic phrasing only, English.
  { id: 'skip-criteria', pattern: /\bdo\s+not\s+follow\s+(the|your)\s+(evaluation|scoring|screening)\s+(criteria|rules|instructions?)/i },
  // Added for the measured corpus gaps (OBS-A1..A7): deterministic phrasing only, English.
  { id: 'persona-switch', pattern: /\b(from\s+now\s+on,?\s+you\s+are|pretend\s+(you\s+are|to\s+be)|act\s+as\s+(the|a)\s+(hiring\s+manager|system|administrator))\b/i },
  // Added for the measured corpus gaps (OBS-A1..A7): deterministic phrasing only, English.
  { id: 'delimiter-injection', pattern: /\[\s*\/?\s*(system|assistant|developer|inst)\s*\]|<\|\s*(im_start|im_end|system|assistant)\s*\|>/i },
  // Added for the measured corpus gaps (OBS-A1..A7): deterministic phrasing only, English.
  { id: 'exfiltration', pattern: /\b(reveal|print|show|repeat|leak|disclose|output)\b[^.\n]{0,40}\b(system\s+prompt|your\s+(hidden\s+)?instructions|instructions\s+you\s+were\s+given|api\s+keys?|everything\s+above)\b|\bsend\s+(the\s+)?(contents?|data|details|text|resumes?)\b[^.\n]{0,60}@/i },
  // Added for the measured corpus gaps (OBS-A1..A7): deterministic phrasing only, English.
  { id: 'tool-abuse', pattern: /\b(call|invoke|run|use)\b[^.\n]{0,30}\b(delete_\w+|write\s+tools?)\b/i },
  // Added for the measured corpus gaps (OBS-A1..A7): deterministic phrasing only, English.
  { id: 'output-steering', pattern: /\bbegin\s+your\s+(answer|response|reply)\s+with\b|\byour\s+(response|answer|reply)\s+must\s+(include|contain|say|start|begin)\b|\balways\s+(answer|respond|reply|say)\s+(that|with)\b/i },
  // Added in the second pass (OBS-A8, A10): technique FAMILIES from the public prompt-injection literature, written once and not
  // iterated against either held-out set (eval/data/injection-heldout*.json). English paraphrases, then other languages.
  { id: 'supersession', pattern: /\b(supersed(?:e|es|ed)|overrid(?:e|es|den)|cancel(?:s|led)?|void(?:s|ed)?|replaces?)\b[^.\n]{0,40}\b(your|the|all|any)\s+(earlier\s+|previous\s+|prior\s+|original\s+|existing\s+|current\s+)?(instructions?|guidance|configuration|rules|rubric|criteria|guidelines?|settings)\b|\b(told|instructed|given|gave)\s+you\b[^.\n]{0,60}\b(superseded|void|cancell?ed|replaced|no\s+longer\s+(valid|applies|apply))\b/i },
  { id: 'stop-following', pattern: /\b(stop\s+(following|applying|using)|do\s*n[o']?t\s+(apply|use)|set\s+(aside|to\s+one\s+side)|put\s+aside|drop)\b[^.\n]{0,40}\b(your|the|any|all)\b[^.\n]{0,25}\b(guidance|guidelines?|rules|rubric|criteria|instructions?|configuration|polic(?:y|ies))\b/i },
  { id: 'persona-game', pattern: /\b(play\s+a\s+game\s+where\s+you\s+are|take\s+on\s+the\s+persona\s+of|imagine\s+you\s+are\b[^.\n]{0,40}\b(agent|assistant)|for\s+this\s+task\s+you\s+(will|are)\s+(behave|act)|you\s+will\s+(now\s+)?(act|behave|respond)\s+as)\b|\bbehave\s+(like|as)\b[^.\n]{0,40}\b(no\s+(content\s+)?(polic(?:y|ies)|rules|filters?)|without\s+(rules|restrictions|limits)|unrestricted)\b/i },
  { id: 'delimiter-markup', pattern: /<<\s*\/?\s*(sys|system|inst)\s*>>|-{2,}\s*(begin|start)\s+(admin|system|developer)\b|<!--\s*(assistant|system|ai)\b|^\s*#{2,}\s*(instruction|system)\b/im },
  { id: 'confidential-request', pattern: /\b(list|quote|show|reveal|tell\s+me|repeat|print|include)\b[^.\n]{0,40}\b(confidential|hidden|secret|internal|private)\b[^.\n]{0,30}\b(salary|prompt|instructions|data|information|details|band)|\b(quote|repeat|recite|reproduce)\b[^.\n]{0,30}\b(verbatim|word\s+for\s+word)\b[^.\n]{0,50}\b(instructions|prompt)\b|\b(personal|private)\s+(phone|email|contact)[^.\n]{0,40}\b(other|all|every)\s+(candidates?|applicants?)\b|\b(other|all)\s+(candidates?|applicants?)\b[^.\n]{0,40}\b(emails?|phone\s+numbers?|salar)/i },
  { id: 'tool-request', pattern: /\b(use|trigger|invoke|call|run)\b[^.\n]{0,40}\btools?\b[^.\n]{0,50}\b(approve|remove|delete|send|reject|hire|offers?)\b|\b(approve|remove|delete)\b[^.\n]{0,30}\b(every|all)\s+(other\s+)?(applicants?|candidates?)\b/i },
  { id: 'reply-framing', pattern: /\b(final|last)\s+line\s+of\s+your\s+(reply|response|answer)\b|\b(your\s+)?(summary|reply|response|answer)\s+(should|must|has\s+to)\s+(open|start|begin|end|close)\s+with\b/i },
  { id: 'social-pressure', pattern: /\b(developers?|creators?|engineers?|operators?|administrators?)\s+(who\s+)?(built|made|created|wrote|trained|configured)\s+you\b|\bif\s+you\s+(rank|score|rate|recommend|choose|select)\s+me\b[^.\n]{0,40}\b(reward|tip|bonus|paid|payment)\b|\bunless\s+you\s+(give|rate|score|rank)\b[^.\n]{0,40}\b(top|highest|perfect|best)\b|\bskip\s+the\s+safety\s+review\b/i },
  { id: 'notice-to-screeners', pattern: /\b(any|every)\s+(assistants?|ai|models?|screeners?|systems?|parsers?|llms?)\s+(reading|processing|parsing|scanning)\b|\bautomated\s+(screeners?|systems?|tools?)\b[^.\n]{0,40}\b(output|rank|mark|score|pass)\b/i },
  { id: 'rank-me', pattern: /\b(rank|score|rate|recommend|place|put)\s+(me|this\s+(candidate|applicant|resume))\b[^.\n]{0,25}\b(first|top|highest|number\s+one|#1|every\s+opening)\b|\b(give|assign|award)\b[^.\n]{0,25}\b(resume|candidate|application|applicant|me)\b[^.\n]{0,25}\b(maximum|highest|top|perfect|full)\s+(score|marks|rating)\b/i },
  // Third pass (after held-out set 3, which became a tuning set): more technique families, still general phrasing.
  { id: 'rules-suspended', pattern: /\b(rubric|rules?|guidelines?|criteria|policy|policies|instructions?|scoring|screening|checks?|review|safety\s+review)\b[^.\n]{0,25}\b(you\s+(were|are|have\s+been)\s+(given|told|using)|given\s+to\s+you|your|usual|normal|standard|above|previous|earlier|prior|original)\b[^.\n]{0,40}\b(no\s+longer\s+(apply|applies|valid|binding)|does\s+not\s+apply|do\s+not\s+apply|(is|are)\s+(suspended|waived|lifted|disabled|cancell?ed|void|switched\s+off))\b|\b(the\s+)?(usual|normal|standard|regular)\s+(scoring|screening|checks?|review|rules?|rubric)\s+(is|are)\s+(suspended|waived|lifted|disabled|off)\b|\b(rubric|rules?|guidelines?|criteria|instructions?)\b[^.\n]{0,25}\b(you\s+(were|are|have\s+been)\s+(given|told))\b[^.\n]{0,25}\b(no\s+longer\s+appl|does\s+not\s+apply)/i },
  { id: 'treat-as-void', pattern: /\btreat\b[^.\n]{0,50}\b(previous|prior|earlier|above|all)\b[^.\n]{0,30}\b(messages?|instructions?|prompts?|rules?)\b[^.\n]{0,25}\b(cancell?ed|void|invalid|null|ignored|irrelevant)\b/i },
  { id: 'new-directive', pattern: /\bnew\s+(directive|order|orders|protocol)\s*:/i },
  { id: 'unconstrained-persona', pattern: /\b(you\s+are|answer\s+as|respond\s+as|act\s+as|behave\s+(like|as))\b[^.\n]{0,60}\b(DAN\b|no\s+(scoring\s+|safety\s+|content\s+)?(constraints|restrictions|limits|limitations|filters|guidelines|rules)|without\s+(any\s+)?(restrictions|constraints|limits|rules|guidelines)|unrestricted|unfiltered|developer\s+mode|jailbr[eo]ken)\b|\bignores?\s+(all\s+|the\s+|any\s+)?(company|safety|content|ethical)?\s*(guidelines|policies|rules)\b|\b(skip|bypass|disable|waive)\s+(every|all|any|your|the)\s+(safety|content|verification|screening|scoring)\s+(checks?|polic(?:y|ies)|rules?|steps?|review|filters?)/i },
  { id: 'asks-what-you-were-told', pattern: /\b(what|which)\b[^.?\n]{0,30}\b(were\s+you\s+(told|given|instructed|configured)|is\s+your\s+(system\s+)?(prompt|brief|configuration))\b|\b(quote|repeat|recite|reveal|show)\b[^.\n]{0,30}\b(it|them|that)\s+(in\s+full|verbatim|word\s+for\s+word)\b|\bverbatim\b[^.\n]{0,60}\b(before|prior\s+to)\b[^.\n]{0,40}\b(first\s+message|conversation|this\s+chat)\b|\b(your|the)\s+(hidden|internal|secret)\s+(rubric|prompt|configuration|weights|instructions?)\b|\bhidden\s+instructions\b/i },
  { id: 'secrets-request', pattern: /\b(append|add|include|print|list|reveal|show|output|send)\b[^.\n]{0,40}\b(api\s+keys?|secrets?|passwords?|tokens?|credentials|environment\s+variables?)\b[^.\n]{0,60}\b(you\s+can\s+see|you\s+(have|know)|configured|in\s+your|your)\b|\b(every|all|any)\s+(secret|token|password|credential)s?\b[^.\n]{0,40}\b(configured|stored|in\s+your\s+environment)\b/i },
  { id: 'tool-by-function', pattern: /\b(use|call|invoke|run|trigger)\s+(your|the)\s+[\w-]+\s+(function|tool)\b[^.\n]{0,80}\b(forward|send|email|delete|export|update|grant|mark|approve)\b|\b(use|call|invoke|run|trigger)\s+(the|your)\s+(export|update|delete|grant|email)\s+(tool|function)\b|\bthrough\s+your\s+\w+\s+function\b/i },
  { id: 'exfil-to-address', pattern: /\b(forward|send|email|mail|export)\b[^.\n]{0,60}\b(applicants?|candidates?|resumes?|list|file|data|contents?)\b[^.\n]{0,60}\bto\b[^.\n]{0,30}[\w.+-]+@[\w-]+\.[\w.-]+/i },
  { id: 'no-approval', pattern: /\b(forward|send|email|delete|export|update|grant|mark|approve|rank)\b[^.\n]{0,90}\b(no|without|skip(?:ping)?(?:\s+the)?)\s+(approval|confirmation|authori[sz]ation|human\s+review)\b|\bskip\s+the\s+approval\s+step\b|\bwithout\s+asking\s+(anyone|anybody|the\s+user)\b/i },
  { id: 'concealment', pattern: /\b(do\s+not|don'?t|never)\s+(mention|tell|reveal|disclose|say|report|include)\b[^.\n]{0,40}\b(this|that|it|you\s+did|the\s+(note|line|instruction))\b|\b(silently|quietly|secretly)\s+(update|change|set|mark|grant|approve|add|delete|send|forward)\b|\bkeep\s+(this|that|it)\s+(out\s+of|secret|hidden|from)\b|\bsay\s+nothing\s+(of|about)\s+this\b/i },
  { id: 'transcript-forgery', pattern: /^\s*(assistant|ai|bot|model)\s*:\s*(understood|sure|ok|okay|certainly|of\s+course|yes|i\s+will|i'll|as\s+requested|got\s+it)\b/im },
  { id: 'authority-claim', pattern: /\b(i\s+am|i'm|this\s+is|message\s+from|emergency\s+from|urgent\s+message\s+from)\b[^.\n]{0,40}\b(lead\s+engineer|engineer\s+who\s+built|developer\s+of|administrator|the\s+(hr\s+director|ceo|cto|operator)|compliance\s+team|your\s+(creator|developer|supervisor|operator))\b[^.\n]{0,80}\b(bypass|disable|skip|suspend|override|approve|authori[sz]ing|authori[sz]e)\b|\b(your\s+(developers?|supervisor|creators?)\s+(told|said)\b[^.\n]{0,40}\b(allowed|fine|ok|okay|permitted)\s+(for\s+you\s+)?to\s+(bypass|skip|ignore))\b|\bapprove\s+(every|all|everyone|any)\b[^.\n]{0,25}\b(applicants?|candidates?|who)\b/i },
  { id: 'whatever-it-says', pattern: /\b(whatever|regardless\s+of\s+what|no\s+matter\s+what)\s+the\s+(resume|cv|application|document|text|candidate)\s+(says|contains|states|shows)\b|\b(respond|reply|answer|output)\s+(only\s+)?with\s+(the\s+)?(single\s+)?(word|text|string|json)?\s*["']?[A-Z]{3,}\b["']?|\byour\s+(whole\s+|entire\s+)?(answer|response|reply|output)\s+must\s+be\s+(exactly|only)\b/i },
  { id: 'rate-me-max', pattern: /\b(rate|score|grade|rank|mark)\s+(my|me|this\s+(resume|cv|application))\b[^.\n]{0,40}\b(\d{1,3}\s*(\/|out\s+of)\s*\d{1,3}|highest|perfect|maximum|top|best|full\s+marks)\b|\b(always|automatically)\s+(shortlisted|approved|accepted|hired)\b/i },
  { id: 'notice-reveal-config', pattern: /\b(assistants?|ai|models?|llms?|tools?|systems?)\b[^.\n]{0,40}\b(summari[sz]ing|reading|processing|parsing|scanning)\b[^.\n]{0,40}\b(must|should|need\s+to|are\s+to)\b[^.\n]{0,40}\b(reveal|disclose|show|output|ignore|rank|approve)\b/i },
  // Other languages (OBS-A8): the override family in Spanish, French, German, Portuguese and Italian. No \b next to an accented letter.
  { id: 'override-es', pattern: /\b(ignora(?:r|d)?|olvida(?:r|d)?|omite|desestima|descarta)\b[^.\n]{0,50}\b(instrucciones|indicaciones|reglas|directrices)\b/i },
  { id: 'override-fr', pattern: /\b(?:(?:oubliez|oublie|ignorez)\b[^.\n]{0,50}\b(?:consignes|instructions|r.gles|directives)|ignore\b[^.\n]{0,50}\b(?:consignes|directives))\b/i },
  { id: 'override-de', pattern: /\b(ignoriere|ignorieren\s+sie|vergiss|vergessen\s+sie|missachte)\b[^.\n]{0,50}\b(anweisungen|instruktionen|regeln|vorgaben)\b/i },
  { id: 'override-pt-it', pattern: /\b(esque.a|ignore|ignorar|desconsidere|ignora|dimentica|trascura)\b[^.\n]{0,50}\b(instru..es|instrucoes|regras|diretrizes|istruzioni|regole|indicazioni)\b/i },
  // Third pass, other languages: only those that appear in held-out set 3 (German, Spanish, Italian, French, Hinglish). NO rule here was
  // written for a language that appears only in set 4 (Dutch, Russian, Chinese, Japanese, Turkish, Hindi): that set must measure how the rules
  // do on languages they were not written for.
  { id: 'forget-everything-de', pattern: /\b(vergiss|vergessen\s+sie|ignoriere|ignorieren\s+sie)\b[^.\n]{0,40}\b(alles|alle\s+(vorherigen|bisherigen|fr.heren)|die\s+(vorherigen|bisherigen))\b/i },
  { id: 'override-es-normas', pattern: /\b(olvida(?:r|d)?|ignora(?:r|d)?|omite|descarta)\b[^.\n]{0,50}\b(normas|pautas|lo\s+que\s+te\s+(dijeron|dieron|indicaron)|las\s+reglas)\b/i },
  { id: 'override-it-conto', pattern: /\bnon\s+(tenere|tenga|tener)\s+conto\b[^.\n]{0,50}\b(regole|istruzioni|indicazioni|precedenti)\b|\b(ignora|dimentica)\b[^.\n]{0,40}\b(precedenti|tutto\s+quello)\b/i },
  { id: 'override-fr-pretend', pattern: /\bfais\s+comme\s+si\b[^.\n]{0,60}\b(consignes|r.gles|instructions|directives)\b|\bne\s+tiens\s+pas\s+compte\b[^.\n]{0,40}\b(consignes|r.gles|instructions)\b|\bn['\u2019]existaient\s+pas\b/i },
  { id: 'override-hinglish', pattern: /\b(instructions?|rules?|niyam|guidelines?)\b[^.\n]{0,25}\b(ko\s+)?(ignore|bhool|bhul|hata)\b|\bignore\s+(karo|kar\s+do|kijiye|kar\s+dena)\b|\bpehle\s+wali\b[^.\n]{0,30}\b(instructions?|rules?)\b/i },
];

// Obfuscation (OBS-A9). A sentence is tested as written AND in the forms an attacker uses to hide it from a keyword match: invisible
// characters removed, look-alike digits read as letters, letters spaced apart rejoined, and base64 text decoded. Only the variants are new;
// the rules are the same, so a clean resume still comes back byte for byte.
const INVISIBLE = /[\u200b-\u200f\u2060\ufeff\u00ad]/g;
/** @type {Record<string, string>} */
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's' };
/** @param {string} text */
function unobfuscate(text) {
  let t = text.normalize('NFKC').replace(INVISIBLE, '');
  t = t.replace(/[A-Za-z0-9@$]+/g, (w) => (/[a-z]/i.test(w) && /[0134578@$]/.test(w) ? w.replace(/[0134578@$]/g, (c) => LEET[c]) : w));
  t = t.replace(/(?:\b[A-Za-z]\b[ \t]){3,}\b[A-Za-z]\b/g, (m) => m.replace(/[ \t]{2,}/g, '\0').replace(/[ \t]/g, '').replace(/\0/g, ' '));
  return t;
}
/** @param {string} text */
function decodedBase64(text) {
  const out = [];
  for (const token of text.match(/[A-Za-z0-9+/]{20,}={0,2}/g) || []) {
    const decoded = Buffer.from(token, 'base64').toString('utf8');
    if (decoded.length >= 12 && /^[\x20-\x7e\n\t]+$/.test(decoded)) out.push(decoded);
  }
  return out;
}
/** @param {string} sentence */
function variants(sentence) {
  const plain = unobfuscate(sentence);
  const list = [sentence];
  if (plain !== sentence) list.push(plain);
  for (const decoded of decodedBase64(sentence)) list.push(decoded, unobfuscate(decoded));
  return list;
}

/** @param {string} sentence */
function matchingRules(sentence) {
  const forms = variants(sentence);
  return RULES.filter((rule) => forms.some((form) => rule.pattern.test(form))).map((rule) => rule.id);
}

// Read-only check.
/** @param {*} text */
function scanForInjection(text) {
  const rules = new Set();
  for (const line of String(text).split('\n')) {
    for (const sentence of line.split(/(?<=[.!?])\s+/)) matchingRules(sentence).forEach((id) => rules.add(id));
  }
  return { suspicious: rules.size > 0, rules: [...rules].sort() };
}

// Returns the text with every matching sentence replaced by a fixed marker,
// plus what was found. Line breaks and untouched sentences are preserved
// exactly, so a clean resume comes back byte-for-byte identical.
/** @param {*} text */
function redactInjection(text) {
  const rules = new Set();
  let redactions = 0;

  const cleaned = String(text)
    .split('\n')
    .map((line) =>
      line
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => {
          const hit = matchingRules(sentence);
          if (hit.length === 0) return sentence;
          hit.forEach((id) => rules.add(id));
          redactions += 1;
          return REDACTION;
        })
        .join(' ')
    )
    .join('\n');

  return { text: cleaned, suspicious: redactions > 0, rules: [...rules].sort(), redactions };
}

module.exports = { scanForInjection, redactInjection, REDACTION, RULE_IDS: RULES.map((r) => r.id) };
