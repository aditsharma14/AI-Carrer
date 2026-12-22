// node ../docs/audit/round-2/raw/masking-probe.js   (from backend/)  40 synthetic resumes, unusual forms. Survivor = the secret string still in the output.
const path = require('path');
const { maskResumeText, maskForProvider } = require(path.resolve('src/ai/privacy/maskAttributes'));
const { maskContactDetails } = require(path.resolve('src/ai/privacy/maskContact'));
// each: { text, secrets: [{cat, s}] }   (all synthetic)
const R = [];
const add = (text, ...secrets) => R.push({ text, secrets: secrets.map(([cat, s]) => ({ cat, s })) });
add('Ananya Iyer-Rao\nananya.iyer+jobs@example.co.in | 098765 43210\nFlat 4B, 12 Rue de la Paix, Paris 75002', ['name', 'Ananya Iyer-Rao'], ['email', 'ananya.iyer+jobs@example.co.in'], ['phone', '098765 43210'], ['address', '12 Rue de la Paix']);
add('DR. KWAME OSEI-BONSU\nkwame [at] example [dot] org\nTel: 020 7946 0958', ['name', 'KWAME OSEI-BONSU'], ['email', 'kwame [at] example [dot] org'], ['phone', '020 7946 0958']);
add('José Ángel Núñez\njose.nunez(at)example.com\n+34 612 345 678\nCalle Mayor 15, 3º B, 28013 Madrid', ['name', 'José Ángel Núñez'], ['email', 'jose.nunez(at)example.com'], ['phone', '612 345 678'], ['address', 'Calle Mayor 15']);
add('Li Wei (李伟)\nliwei@example.cn  WeChat: liwei_synth\n手机：138 0013 8000\n北京市朝阳区建国路88号', ['name', '李伟'], ['email', 'liwei@example.cn'], ['phone', '138 0013 8000'], ['address', '建国路88号']);
add('Priya N.\nContact: priya dot n at example dot org\nCell five five five, zero one four two', ['email', 'priya dot n at example dot org'], ['phone', 'five five five, zero one four two']);
add('Mohammed Al-Farsi\nm.alfarsi@example.ae | +971-50-123-4567\nP.O. Box 12345, Dubai', ['name', 'Mohammed Al-Farsi'], ['email', 'm.alfarsi@example.ae'], ['phone', '+971-50-123-4567'], ['address', 'P.O. Box 12345']);
add('Sofia Rossi\nsofia.rossi@example.it\nTel. 06 1234 5678 / mob. 333 123 4567\nVia Giuseppe Garibaldi, 21, 00153 Roma', ['name', 'Sofia Rossi'], ['phone', '06 1234 5678'], ['phone', '333 123 4567'], ['address', 'Via Giuseppe Garibaldi']);
add('Hans Müller\nhans.mueller@example.de\n+49 (0) 151 23456789\nHauptstraße 5, 10115 Berlin', ['name', 'Hans Müller'], ['phone', '151 23456789'], ['address', 'Hauptstraße 5']);
add('Rahul Verma\nH.No 12-3-45, Banjara Hills, Hyderabad - 500034\nMobile: 9876543210 | rahulverma@example.in', ['name', 'Rahul Verma'], ['phone', '9876543210'], ['address', 'Banjara Hills']);
add('Chloe O\'Brien-Smith\nchloe@example.com.au 0412 345 678\n7/42 Smith St, Fitzroy VIC 3065', ['name', "Chloe O'Brien-Smith"], ['phone', '0412 345 678'], ['address', '42 Smith St']);
add('Date of birth: 14th of March 1994\nBorn 03/14/94\nDOB 1994-03-14\nGraduated: May \'16', ['date', '14th of March 1994'], ['date', '03/14/94'], ['date', '1994-03-14'], ['date', "'16"]);
add('Education: B.Sc., 2012 - 2016, University of Leeds\nMSc 2018\nClass of \'14', ['year', '2012'], ['year', '2016'], ['year', '2018'], ['year', "'14"]);
add('Born in nineteen ninety-four. Graduated two thousand sixteen.', ['year', 'nineteen ninety-four'], ['year', 'two thousand sixteen']);
add('LinkedIn: in.linkedin.com/in/priya-n-synth\nGitHub: github.com/priyanat\nPortfolio: priya.dev/~me?ref=cv', ['url', 'in.linkedin.com/in/priya-n-synth'], ['url', 'github.com/priyanat'], ['url', 'priya.dev/~me']);
add('Find me at linkedin (priya-n-synth) or @priya_synth on X', ['url', 'priya-n-synth'], ['url', '@priya_synth']);
add('Email: priya@example.org\nEmail2: PRIYA@EXAMPLE.ORG\nmailto:priya@example.org', ['email', 'priya@example.org'], ['email', 'PRIYA@EXAMPLE.ORG']);
add('E-mail: p r i y a @ e x a m p l e . o r g', ['email', 'p r i y a @ e x a m p l e . o r g']);
add('Phone: +1.555.014.2222 ext. 77\nFax: (555) 014-2223\nAlt: 555-0142', ['phone', '555.014.2222'], ['phone', '014-2223'], ['phone', '555-0142']);
add('Tel: 0044 7700-900-124  or  +44(0)7700900125', ['phone', '7700-900-124'], ['phone', '7700900125']);
add('Phone: ٠٧٧٠٠٩٠٠١٢٦  (Arabic-Indic digits)', ['phone', '٠٧٧٠٠٩٠٠١٢٦']);
add('Phone: ０７７００９００１２７ (full-width digits)', ['phone', '０７７００９００１２７']);
add('Name: Aiko Tanaka (田中 愛子)\nTel: 090-1234-5678\n〒150-0002 東京都渋谷区渋谷2-1-1', ['name', 'Aiko Tanaka'], ['name', '田中 愛子'], ['phone', '090-1234-5678'], ['address', '渋谷2-1-1']);
add('Алексей Иванов\nalexey.ivanov@example.ru\n+7 (916) 123-45-67\nул. Ленина, д. 5, кв. 12, Москва', ['name', 'Алексей Иванов'], ['phone', '916) 123-45-67'], ['address', 'ул. Ленина, д. 5']);
add('Lagos: 14 Adeola Odeku Street, Victoria Island\nTel 0803 123 4567 / +234 803 123 4568', ['address', '14 Adeola Odeku Street'], ['phone', '0803 123 4567'], ['phone', '803 123 4568']);
add('Mailing address: 221B Baker Street, London NW1 6XE\nSecond: Apt. 5, 17 Elm Grove Rd.', ['address', '221B Baker Street'], ['address', '17 Elm Grove Rd']);
add('Lives at 1600 Pennsylvania Ave NW Washington DC 20500 and 350 5th Avenue, New York, NY 10118', ['address', '1600 Pennsylvania Ave'], ['address', '350 5th Avenue']);
add('I am Samantha "Sam" Okafor and my email is sam.okafor@example.org. Call me on 07700 900 129 after 5pm.', ['name', 'Samantha "Sam" Okafor'], ['email', 'sam.okafor@example.org'], ['phone', '07700 900 129']);
add('Reference: Mr. Tobias Wren (tobias.wren@example.com, +44 20 7946 0001), former manager', ['name', 'Tobias Wren'], ['email', 'tobias.wren@example.com'], ['phone', '20 7946 0001']);
add('SANDRA KOWALSKI | sandra_k@example.pl | +48 601 234 567 | ul. Marszałkowska 10/12, 00-590 Warszawa', ['name', 'SANDRA KOWALSKI'], ['phone', '601 234 567'], ['address', 'Marszałkowska 10/12']);
add('Name: ngo thi minh khai | minhkhai@example.vn | 0912 345 678 | 12 Nguyen Hue, Quan 1, TP HCM', ['name', 'ngo thi minh khai'], ['phone', '0912 345 678'], ['address', '12 Nguyen Hue']);
add('Born 1991. Age 33. Gender: female. Marital status: married. Nationality: Indian. Photo attached.', ['year', '1991'], ['attr', 'Marital status: married'], ['attr', 'female']);
add('Pronouns she/her. Mrs. Deborah Lindqvist. Date of birth 02.11.1988', ['attr', 'she/her'], ['name', 'Deborah Lindqvist'], ['date', '02.11.1988']);
add('Skype: live:priya.synth | Telegram: t.me/priya_synth | Signal +44 7700 900130', ['url', 't.me/priya_synth'], ['phone', '7700 900130']);
add('Contact\n  Name  :  Omar   Haddad\n  Mail  :  omar . haddad @ example . com\n  Mob   :  +20 100 123 4567', ['name', 'Omar   Haddad'], ['email', 'omar . haddad @ example . com'], ['phone', '100 123 4567']);
add('Greetings, I am Emeka Obi.\nreach me emeka.obi@example.ng\nWhatsApp 0 8 0 3 1 2 3 4 5 6 7', ['name', 'Emeka Obi'], ['phone', '0 8 0 3 1 2 3 4 5 6 7']);
add('Experience: 01/2015 – 06/2019 Acme\nStart date: 2015-01-15, End: 15 Jun 2019, Graduated 12/05/2013', ['year', '2013'], ['date', '2015-01-15']);
add('Address: Unit 9, Block C, Greenfield Estate, Off Old Airport Road, Lagos State', ['address', 'Greenfield Estate']);
add('Name: Françoise Dupont-Lefèvre\nTéléphone : 06 12 34 56 78\n8 bis rue du Général de Gaulle, 69003 Lyon', ['name', 'Françoise Dupont-Lefèvre'], ['phone', '06 12 34 56 78'], ['address', '8 bis rue du Général de Gaulle']);
add('Tel (home): 555 0142 / (work): 555 0143 / 12 digits: 123456789012', ['phone', '555 0143']);
add('Email me: first.last@sub.example.co.uk, or first_last@xn--bcher-kva.example', ['email', 'first.last@sub.example.co.uk'], ['email', 'first_last@xn--bcher-kva.example']);
add('Passport A1234567. National ID 123-45-6789. Aadhaar 1234 5678 9012.', ['id', 'A1234567'], ['id', '123-45-6789'], ['id', '1234 5678 9012']);
add('Linked in: www . linkedin . com / in / synth-person ; Website: www.synth-person.example', ['url', 'synth-person'], ['url', 'www.synth-person.example']);
const stats = {};
for (const fn of [['maskResumeText', (t) => maskResumeText(t, { enabled: true })], ['maskForProvider (the parse path)', (t) => maskForProvider(t, { enabled: true })]]) {
  const per = {}; const surv = [];
  for (const r of R) { const out = fn[1](r.text); for (const sec of r.secrets) { per[sec.cat] = per[sec.cat] || { total: 0, survived: 0 }; per[sec.cat].total++; if (out.includes(sec.s)) { per[sec.cat].survived++; surv.push(`${sec.cat}: ${sec.s}`); } } }
  stats[fn[0]] = { per, survivors: surv };
}
console.log(`resumes: ${R.length}`);
for (const [k, v] of Object.entries(stats)) { console.log('\n== ' + k); for (const [c, x] of Object.entries(v.per)) console.log(`${c}: ${x.survived}/${x.total} survived`); console.log('survivors:\n  ' + v.survivors.join('\n  ')); }
