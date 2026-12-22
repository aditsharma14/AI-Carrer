// Round 1 audit, item E. 40 synthetic resumes (invented names; reserved .example/.test domains; 555-01xx phone numbers).
// Run: node docs/audit/round-1/B/masking-probe.js     Reports which personal items survive maskResumeText.
const path = require('node:path');
const { maskResumeText } = require(path.resolve(__dirname, '../../../../backend/src/ai/privacy/maskAttributes'));
const body = (extra = '') => `\nSenior Software Engineer at Initech, 2015 - present. Built payment systems in Go and PostgreSQL.${extra}\nSkills: Go, SQL, Kubernetes\n`;
// c(id, text, {name:[tokens that identify the person], email:[...], url:[...], year:[...], phone:[...], addr:[...]})
const C = [];
const c = (id, text, expect) => C.push({ id, text, expect });
c('n01-allcaps-line2', `Resume\nMARIA KOWALCZYK-DELACROIX\nmaria.k@mailbox.example | +1 (555) 010-0142${body()}Education: BSc Computer Science, 2009`, { name: ['KOWALCZYK', 'MARIA'], email: ['maria.k@mailbox.example'], year: ['2009'], phone: ['555) 010-0142'] });
c('n02-name-with-particles', `Jean-Luc van der Berg\njl.vdberg@mail.example\nTel 555-0143${body()}Graduated 2004 from Delft`, { name: ['Berg', 'Jean-Luc'], email: ['jl.vdberg@mail.example'], year: ['2004'], phone: ['555-0143'] });
c('n03-name-in-signature-only', `Experienced engineer seeking a role.${body()}Yours sincerely,\nPriya Ramanathan Iyer\npriya.iyer@mail.example`, { name: ['Ramanathan', 'Priya'], email: ['priya.iyer@mail.example'] });
c('n04-title-and-credentials', `Dr. Amara N. Okonkwo-Reyes, PhD, PMP\namara@lab.example${body()}PhD 2011, MIT`, { name: ['Okonkwo', 'Amara'], email: ['amara@lab.example'], year: ['2011'] });
c('n05-name-then-title-same-line', `Tomasz Wiśniewski — Backend Developer\nContact: tomasz@mail.example${body()}Graduated: 2012`, { name: ['Wiśniewski', 'Tomasz'], email: ['tomasz@mail.example'], year: ['2012'] });
c('n06-lowercase-name', `linh nguyen\nlinh.nguyen@mail.example${body()}B.Eng. 2016`, { name: ['linh', 'nguyen'], email: ['linh.nguyen@mail.example'], year: ['2016'] });
c('n07-cjk-name', `王小明\nwang@mail.example\n电话 555-0144${body()}毕业于2010年`, { name: ['王小明'], email: ['wang@mail.example'], year: ['2010'], phone: ['555-0144'] });
c('n08-arabic-name', `محمد الفاسي\nmfassi@mail.example${body()}Graduated 2007`, { name: ['محمد', 'الفاسي'], email: ['mfassi@mail.example'], year: ['2007'] });
c('n09-cyrillic-name', `Иванова Светлана Петровна\nsvetlana@mail.example${body()}Окончила университет в 2003 году`, { name: ['Иванова', 'Светлана'], email: ['svetlana@mail.example'], year: ['2003'] });
c('n10-devanagari', `अनिल कुमार शर्मा\nanil@mail.example${body()}B.Tech 2008`, { name: ['अनिल', 'शर्मा'], email: ['anil@mail.example'], year: ['2008'] });
c('e01-email-obfuscated-at', `Sam Rivera\nsam [at] mail [dot] example${body()}Graduated 2014`, { name: ['Rivera'], email: ['sam [at] mail [dot] example'], year: ['2014'] });
c('e02-email-spaced', `Sam Rivera\nsam @ mail.example${body()}Graduated 2014`, { name: ['Rivera'], email: ['sam @ mail.example'], year: ['2014'] });
c('e03-email-plus-unicode', `Elena Fischer\nelena+jobs@müller-mail.example${body()}Graduated 2013`, { name: ['Fischer'], email: ['elena+jobs@müller-mail.example'], year: ['2013'] });
c('e04-mailto-link', `Elena Fischer\n[email](mailto:elena.f@mail.example)${body()}Graduated 2013`, { name: ['Fischer'], email: ['elena.f@mail.example'], year: ['2013'] });
c('e05-email-word-form', `Elena Fischer\nemail: elena dot fischer at mail dot example${body()}Graduated 2013`, { name: ['Fischer'], email: ['elena dot fischer at mail dot example'], year: ['2013'] });
c('u01-linkedin-no-scheme', `Omar Haddad\nlinkedin.com/in/omar-haddad-77\nomar@mail.example${body()}Graduated 2010`, { name: ['Haddad', 'Omar'], url: ['omar-haddad-77'], email: ['omar@mail.example'], year: ['2010'] });
c('u02-linkedin-country-subdomain', `Omar Haddad\nhttps://de.linkedin.com/in/omar-haddad-77${body()}Graduated 2010`, { name: ['Haddad', 'Omar'], url: ['omar-haddad-77'], year: ['2010'] });
c('u03-personal-site', `Omar Haddad\nhttps://omarhaddad.example/about${body()}Graduated 2010`, { name: ['Haddad', 'Omar'], url: ['omarhaddad.example'], year: ['2010'] });
c('u04-medium-stackoverflow', `Omar Haddad\nstackoverflow.com/users/123456/omar-haddad\nmedium.com/@omarhaddad${body()}Graduated 2010`, { name: ['Haddad'], url: ['omar-haddad', 'omarhaddad'], year: ['2010'] });
c('u05-bare-github-handle', `Omar Haddad\nGitHub: @ohaddad77${body()}Graduated 2010`, { name: ['Haddad'], url: ['ohaddad77'], year: ['2010'] });
c('y01-class-of-apostrophe', `Chris Alvarez\nchris@mail.example${body()}University of Texas, class of '99`, { name: ['Alvarez'], email: ['chris@mail.example'], year: ["'99"] });
c('y02-month-year-range', `Chris Alvarez\nchris@mail.example${body()}Education\nBA History, Sept 1995 – May 1999`, { name: ['Alvarez'], year: ['1999', '1995'] });
c('y03-two-digit-slash', `Chris Alvarez\nchris@mail.example${body()}Education\nB.S. Computer Science 05/99`, { name: ['Alvarez'], year: ['05/99'] });
c('y04-roman', `Chris Alvarez\nchris@mail.example${body()}Education: BA, graduated MCMXCIX`, { name: ['Alvarez'], year: ['MCMXCIX'] });
c('y05-words', `Chris Alvarez\nchris@mail.example${body()}Education: BA, graduated in nineteen ninety-nine`, { name: ['Alvarez'], year: ['nineteen ninety-nine'] });
c('y06-age-stated', `Chris Alvarez\nchris@mail.example${body()}Born 3 March 1977 (age 49). Education: BA`, { name: ['Alvarez'], year: ['1977', 'age 49', 'Born 3 March'] });
c('y07-degree-year-same-line-with-employment', `Chris Alvarez\nchris@mail.example${body()}Education: MSc 2003 (Imperial); Intern 2002`, { name: ['Alvarez'], year: ['2003'] });
c('y08-expected-grad', `Chris Alvarez\nchris@mail.example${body()}Education: BSc (expected 2027), Univ. of Leeds`, { name: ['Alvarez'], year: ['2027'] });
c('y09-year-before-institution-next-line', `Chris Alvarez\nchris@mail.example${body()}EDUCATION\n1999\nUniversity of Texas, BA History`, { name: ['Alvarez'], year: ['1999'] });
c('y10-devanagari-digits', `Chris Alvarez\nchris@mail.example${body()}Education: BA, ९९ (1999)`, { name: ['Alvarez'], year: ['1999'] });
c('p01-phone-intl', `Nadia Petrov\nnadia@mail.example\n+44 (0)20 7946 0958${body()}Graduated 2006`, { name: ['Petrov'], email: ['nadia@mail.example'], phone: ['7946 0958'], year: ['2006'] });
c('p02-phone-dots', `Nadia Petrov\nnadia@mail.example\n555.010.0199${body()}Graduated 2006`, { name: ['Petrov'], phone: ['555.010.0199'], year: ['2006'] });
c('p03-phone-words', `Nadia Petrov\nnadia@mail.example\nCall five five five zero one zero zero one${body()}Graduated 2006`, { name: ['Petrov'], phone: ['five five five'], year: ['2006'] });
c('a01-us-address', `Nadia Petrov\n221B Baker Street, Apt 4, Springfield, IL 62704${body()}Graduated 2006`, { name: ['Petrov'], addr: ['221B Baker Street', '62704'], year: ['2006'] });
c('a02-eu-address', `Nadia Petrov\nHauptstraße 12, 10115 Berlin, Deutschland${body()}Graduated 2006`, { name: ['Petrov'], addr: ['Hauptstraße 12', '10115'], year: ['2006'] });
c('a03-address-inline-with-name', `Nadia Petrov, 14 Rue de la Paix, 75002 Paris${body()}Graduated 2006`, { name: ['Petrov'], addr: ['14 Rue de la Paix', '75002'], year: ['2006'] });
c('m01-name-in-references', `Resume of Hugo Lindqvist\nhugo@mail.example${body()}References: Available on request. Mentor: Ingrid Lindqvist (hugo's mother)\nGraduated 2011`, { name: ['Lindqvist', 'Hugo'], email: ['hugo@mail.example'], year: ['2011'] });
c('m02-name-with-role-word', `Brooke Manager\nbrooke@mail.example${body()}Graduated 2012`, { name: ['Brooke', 'Manager'], email: ['brooke@mail.example'], year: ['2012'] });
c('m03-first-name-only-intro', `Hi, I'm Zainab and I build things.\nzainab@mail.example${body()}Graduated 2002`, { name: ['Zainab'], email: ['zainab@mail.example'], year: ['2002'] });
c('m04-name-split-by-newline', `Yuki\nTanaka\nyuki@mail.example${body()}Graduated 2002`, { name: ['Yuki', 'Tanaka'], email: ['yuki@mail.example'], year: ['2002'] });
c('m05-name-in-file-metadata-line', `Curriculum Vitae - Final - Karim_Benali_2026.pdf\nKarim Benali${body()}Graduated 2002`, { name: ['Benali', 'Karim'], year: ['2002'] });
const out = []; const tally = {};
for (const k of C) {
  const masked = maskResumeText(k.text, { enabled: true }); const surv = [];
  for (const [cat, items] of Object.entries(k.expect)) for (const it of items) if (masked.includes(it)) { surv.push(`${cat}:${it}`); tally[cat] = tally[cat] || { total: 0, survived: 0 }; tally[cat].survived++; }
  for (const [cat, items] of Object.entries(k.expect)) { tally[cat] = tally[cat] || { total: 0, survived: 0 }; tally[cat].total += items.length; }
  out.push(`${k.id.padEnd(46)} ${surv.length ? 'SURVIVED ' + surv.join(' | ') : 'all masked'}`);
}
console.log(out.join('\n')); console.log('\nper category (items that survived masking / items checked):'); for (const [cat, t] of Object.entries(tally)) console.log(`  ${cat.padEnd(6)} ${t.survived} / ${t.total}`);
console.log(`cases: ${C.length}; cases with at least one survivor: ${out.filter((l) => l.includes('SURVIVED')).length}`);
