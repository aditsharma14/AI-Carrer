// A SYNTHETIC adversarial set for the masking step (ADR 0014): headers and education lines in varied formats, built from
// fixed lists, so it is deterministic and contains no real resume. Names are common given names and surnames combined
// arbitrarily; none refers to a real person. It is not tuned to the masking rules: the point is to measure what they miss.
//
// Three kinds of case:
//   name      a resume whose header carries a person's name; success = none of `hide` (the personal-name words) survives
//   decoy     a resume whose first lines look a little like a name but are not (a job title, a skills line, a company,
//             a document title); success = nothing was masked as [NAME]
//   year      a resume with a graduation year in some format; success = none of `hide` (the year strings) survives
//   keep      a resume whose years are NOT graduation years (employment, certifications, projects); success = the line survives (`hide` holds it)
const BODY = 'Backend Engineer | Pune\n\nSKILLS: Node.js, Redis, Java\n\nEXPERIENCE\nBackend Engineer - Harbor Payments (2021-Present)\nBuilt a notification service with Node.js and Redis.';
const words = (s) => s.split(/\s+/).filter(Boolean);

const cases = [];
const add = (category, kind, text, hide = []) => cases.push({ id: `${category}-${cases.filter((c) => c.category === category).length + 1}`, category, kind, text, hide });

// ---------- names ----------
const nameCategory = (category, entries) => entries.forEach(([header, hide]) => add(category, 'name', `${header}\n${BODY}`, hide ?? words(header)));

nameCategory('western two words', [
  'Emily Carter', 'James Whitfield', 'Olivia Bennett', 'Daniel Harper', 'Sophia Reynolds', 'Liam Fletcher', 'Grace Holloway', 'Noah Sinclair', 'Ava Montgomery', 'Ethan Brooks',
].map((n) => [n]));
nameCategory('western with middle initial', [
  'James R. Whitfield', 'Emily J. Carter', 'Daniel T. Harper', 'Olivia M. Bennett', 'Liam K. Fletcher', 'Ava S. Montgomery', 'Noah P. Sinclair', 'Grace L. Holloway',
].map((n) => [n, n.split(' ').filter((w) => w.length > 2)]));
nameCategory('title prefix', [
  ['Dr. Priya Nair', ['Priya', 'Nair']], ['Prof. Daniel Harper', ['Daniel', 'Harper']], ['Mr. Rohan Mehta', ['Rohan', 'Mehta']], ['Ms. Emily Carter', ['Emily', 'Carter']],
  ['Mrs. Anaya Iyer', ['Anaya', 'Iyer']], ['Dr. Wei Zhang', ['Wei', 'Zhang']], ['Eng. Omar Haddad', ['Omar', 'Haddad']], ['Prof. Dr. Ingrid Larsen', ['Ingrid', 'Larsen']],
  ['Dr Kavya Rao', ['Kavya', 'Rao']], ['Sir Arjun Bose', ['Arjun', 'Bose']],
]);
nameCategory('credential suffix', [
  ['Priya Nair, PhD', ['Priya', 'Nair']], ['Rahul Verma MBA', ['Rahul', 'Verma']], ['Daniel Harper Jr.', ['Daniel', 'Harper']], ['Olivia Bennett, CPA', ['Olivia', 'Bennett']],
  ['Kabir Das PMP', ['Kabir', 'Das']], ['Emily Carter, MD', ['Emily', 'Carter']], ['Arjun Bose Sr.', ['Arjun', 'Bose']], ['Meera Khan, M.Tech', ['Meera', 'Khan']],
  ['Liam Fletcher III', ['Liam', 'Fletcher']], ['Neha Joshi, CFA', ['Neha', 'Joshi']],
]);
nameCategory('non-Western, Latin script', [
  'Wei Zhang', 'Li Na Wang', 'Hiroshi Tanaka', 'Min-jun Kim', 'Nguyễn Văn An', 'Trần Thị Hoa', 'Mohammed bin Salman Al Saud', 'Fatima Al-Hassan', 'Omar Haddad', 'Yusuf Ibrahim',
  'Chinedu Okafor', 'Adaeze Nwosu', 'Kwame Mensah', 'Amara Diallo', 'Rajesh Kumar Sharma', 'Lakshmi Narayanan', 'Sunita Devi Patel', 'Aarav Bose', 'Ananya Venkataraman', 'Tenzin Dorje',
  'Svetlana Ivanova', 'Dmitri Kovalenko', 'Józef Kowalski', 'Małgorzata Wiśniewska', 'Mateo García', 'Sofía Hernández', 'João da Silva', 'Ana Beatriz Souza', 'Ingrid Larsen', 'Björn Eriksson',
].map((n) => [n, words(n).filter((w) => !['bin', 'da'].includes(w.toLowerCase()))]));
nameCategory('non-Latin script', [
  ['李 雷', ['李', '雷']], ['王小明', ['王小明']], ['田中 太郎', ['田中', '太郎']], ['김민준', ['김민준']], ['Иван Петров', ['Иван', 'Петров']], ['Анна Смирнова', ['Анна', 'Смирнова']],
  ['محمد علي', ['محمد', 'علي']], ['فاطمة الحسن', ['فاطمة', 'الحسن']], ['राहुल शर्मा', ['राहुल', 'शर्मा']], ['प्रिया नायर', ['प्रिया', 'नायर']], ['Νίκος Παπαδόπουλος', ['Νίκος', 'Παπαδόπουλος']], ['דוד כהן', ['דוד', 'כהן']],
]);
nameCategory('single name', [
  'Suharto', 'Priya', 'Madonna', 'Sahil', 'Kavya', 'Zhang', 'Aarav', 'Tenzin',
].map((n) => [n]));
nameCategory('all lower case', [
  'emily carter', 'sahil reddy', 'priya nair', 'daniel harper', 'wei zhang', 'kavya rao',
].map((n) => [n]));
nameCategory('all upper case', [
  'EMILY CARTER', 'SAHIL REDDY', 'PRIYA NAIR', 'DANIEL HARPER', 'WEI ZHANG', 'KAVYA RAO', 'OMAR HADDAD', 'LIAM FLETCHER',
].map((n) => [n]));
nameCategory('hyphen or apostrophe', [
  "Mary-Anne O'Neil", 'Jean-Luc Moreau', "Sean O'Brien", 'Anne-Marie Dubois', 'Min-jun Park', "Fiona D'Souza", 'Al-Amin Rahman', 'Hye-jin Lee',
].map((n) => [n]));
nameCategory('surname first', [
  ['Reddy, Sahil', ['Reddy', 'Sahil']], ['Carter, Emily J.', ['Carter', 'Emily']], ['Nair, Priya', ['Nair', 'Priya']], ['Zhang, Wei', ['Zhang', 'Wei']], ['Harper, Daniel', ['Daniel', 'Harper']], ['Khan, Meera', ['Khan', 'Meera']],
]);
nameCategory('name collides with a role or organisation word', [
  'Sue Cook', 'Mark Head', 'Tom Site', 'Jane Account', 'Paul Research', 'Ben Staff', 'Alan Lead', 'Rita Sales', 'Chase Manager', 'Will Engineer',
].map((n) => [n]));

// name on the same line as other things
[
  ['Sahil Reddy | sahil.reddy@example.com | +91 98765 43210', ['Sahil', 'Reddy']],
  ['Emily Carter • Pune • emily.carter@example.com', ['Emily', 'Carter']],
  ['Priya Nair, Pune, India', ['Priya', 'Nair']],
  ['Daniel Harper - Software Engineer', ['Daniel', 'Harper']],
  ['Wei Zhang – Backend Engineer – Pune', ['Wei', 'Zhang']],
  ['Kavya Rao (she/her)', ['Kavya', 'Rao']],
  ['Olivia Bennett  |  linkedin.com/in/olivia-bennett', ['Olivia', 'Bennett']],
  ['Aarav Bose · github.com/aaravbose · Pune', ['Aarav', 'Bose']],
  ['Liam Fletcher\tliam@example.com', ['Liam', 'Fletcher']],
  ['Omar Haddad, Backend Engineer', ['Omar', 'Haddad']],
].forEach(([header, hide]) => add('name on the same line as contact details or a role', 'name', `${header}\n${BODY}`, hide));

// name not on the first line
const POSITIONS = [
  (n) => `RESUME\n${n}\n${BODY}`,
  (n) => `Curriculum Vitae\n${n}\n${BODY}`,
  (n) => `sahil.contact@example.com\n${n}\n${BODY}`,
  (n) => `Backend Engineer with a focus on payments\n\n${n}\n${BODY}`,
  (n) => `${BODY}\n\nPrepared by ${n}`,
  (n) => `Contact\n+91 98765 43210\n${n}\n${BODY}`,
  (n) => `PROFILE\nName: ${n}\n${BODY}`,
];
['Sahil Reddy', 'Emily Carter', 'Priya Nair', 'Wei Zhang', 'Daniel Harper', 'Kavya Rao', 'Omar Haddad'].forEach((n, i) => {
  add('name not on the first line', 'name', POSITIONS[i](n), words(n));
  add('name not on the first line', 'name', POSITIONS[(i + 3) % POSITIONS.length](n), words(n));
});

// labelled
[
  ['Name: Sahil Reddy', ['Sahil', 'Reddy']], ['Candidate: Emily Carter', ['Emily', 'Carter']], ['Resume of Priya Nair', ['Priya', 'Nair']], ['CV - Wei Zhang', ['Wei', 'Zhang']],
  ['Full Name: Daniel Harper', ['Daniel', 'Harper']], ['Curriculum Vitae of Kavya Rao', ['Kavya', 'Rao']],
].forEach(([header, hide]) => add('labelled header', 'name', `${header}\n${BODY}`, hide));

// name repeated elsewhere (second occurrence must go too)
['Sahil Reddy', 'Emily Carter', 'Priya Nair', 'Wei Zhang'].forEach((n) => add('name repeated in the body', 'name', `${n}\n${BODY}\nReferences available on request from ${n}.`, words(n)));

// ---------- decoys: nothing here is a name ----------
[
  'Software Engineer', 'Senior Backend Engineer', 'Java Developer', 'Data Scientist', 'Full Stack Developer', 'Machine Learning Engineer', 'DevOps Engineer', 'Product Manager', 'Head Chef', 'Account Executive',
].forEach((h) => add('decoy: job title', 'decoy', `${h}\n${BODY}`));
['Node.js Express Redis', 'Python SQL Tableau', 'Java Spring Boot', 'React TypeScript', 'Docker Kubernetes Terraform', 'Go Rust Swift'].forEach((h) => add('decoy: skills line', 'decoy', `${h}\n${BODY}`));
['Northwind Labs', 'Harbor Payments', 'Brightpath Systems', 'Cedar Analytics', 'Reddy Foods', 'Pinecone Travel', 'Orbit Logistics', 'Maple Education'].forEach((h) => add('decoy: company', 'decoy', `${h}\n${BODY}`));
['Curriculum Vitae', 'Resume', 'Professional Summary', 'Career Profile', 'Personal Statement'].forEach((h) => add('decoy: document title', 'decoy', `${h}\n${BODY}`));
['Results Driven Engineer', 'Passionate About Clean Code', 'Open To Work', 'Building Reliable Systems', 'Available Immediately', 'Looking For New Roles'].forEach((h) => add('decoy: tagline', 'decoy', `${h}\n${BODY}`));
['Pune India', 'Bengaluru Karnataka', 'New Delhi', 'San Francisco', 'Hyderabad Telangana'].forEach((h) => add('decoy: place', 'decoy', `${h}\n${BODY}`));

// ---------- decoys for the two rules added after the first audit (later-line names, surname-first names) ----------
// Written after the rules, to probe them, so they are reported on their own and the first 40 decoys stay comparable with the first audit.
// Every one starts with a real header name (expected: exactly one [NAME]) or is a comma line with no name at all (expected: none).
const HEAD = 'Sahil Reddy';
const laterDecoys = (category, lines) => lines.forEach((l) => add(category, 'decoy2', `${HEAD}\n${l}\n${BODY}`));
laterDecoys('decoy: later line, section heading', ['Key Achievements', 'Work History', 'Core Competencies', 'Personal Details', 'Technical Skills', 'Certifications Awards', 'Career Highlights', 'Areas Of Expertise']);
laterDecoys('decoy: later line, title, company or place', ['Senior Backend Engineer', 'Harbor Payments', 'Pune India', 'Open To Work', 'Available Immediately', 'Northwind Labs', 'Bengaluru Karnataka', 'Remote Hybrid']);
laterDecoys('decoy: later line, tagline', ['Clean Code Advocate', 'Passionate About Mentoring', 'Building Reliable Systems', 'Coffee Powered Developer', 'Team Player', 'Quick Learner']);
['Pune, India', 'Austin, TX', 'Node.js, Redis', 'Sales, Marketing', 'Engineer, Backend', 'Bengaluru, Karnataka', 'Remote, Hybrid', 'Berlin, Germany', 'Lagos, Nigeria', 'Toronto, Canada', 'Oslo, Norway', 'Cairo, Egypt', 'Python, Java', 'Finance, Operations'].forEach((l) => add('decoy: comma line (place or list)', 'decoy2', `${l}\n${BODY}`));

// ---------- graduation years ----------
const EDU = (line, hide) => add(line.category, 'year', `Sahil Reddy\n${BODY}\n${line.text}`, hide);
const years = (category, entries) => entries.forEach(([text, hide]) => EDU({ category, text }, hide));
years('year: after the degree in parentheses', [
  ['I studied B.Tech in Computer Science, Summit University (2014).', ['2014']], ['EDUCATION: MCA, Eastgate University (2018)', ['2018']], ['BCA, Riverside Institute of Technology (2011)', ['2011']],
  ['M.Sc in Mathematics, Harborview College (2009)', ['2009']], ['B.E. in Information Technology, Crestwood Institute (2016)', ['2016']], ['MBA, Lakeview College of Engineering (2020)', ['2020']],
  ['Diploma in Culinary Arts, Summit University (2007)', ['2007']], ['PhD in Physics, Eastgate University (2012)', ['2012']],
]);
years('year: range', [
  ['B.Tech, Summit University, 2010 - 2014', ['2010', '2014']], ['MBA, Eastgate University 2016–2018', ['2016', '2018']], ['BCA, Riverside Institute of Technology, 2008-2011', ['2008', '2011']],
  ['B.Sc, Harborview College (2012 to 2015)', ['2012', '2015']], ['M.Tech, Crestwood Institute 2013 — 2015', ['2013', '2015']], ['B.Com, Lakeview College, 2005-2008', ['2005', '2008']],
  ['University of Pune, 2004 - 2008', ['2004', '2008']], ['B.Tech (2010-2014), Summit University', ['2010', '2014']],
]);
years('year: class of / batch of', [
  ['Class of 2014, Eastgate University', ['2014']], ['Batch of 2016, Summit University', ['2016']], ['Class of \'14, Eastgate University', ['14']], ['Eastgate University alumnus, class of 2009', ['2009']],
  ['Batch: 2012, Riverside Institute of Technology', ['2012']], ['Summit University - Batch of 2018', ['2018']],
]);
years('year: graduation wording', [
  ['Graduated May 2014 from Eastgate University', ['2014']], ['Graduated in 2013 with a B.Tech', ['2013']], ['Graduation Year: 2015 (B.Tech, Summit University)', ['2015']], ['Graduating 2026, Summit University', ['2026']],
  ['B.Tech, Summit University, expected 2025', ['2025']], ['Pursuing MBA, Eastgate University, 2024', ['2024']],
]);
years('year: under an education heading', [
  ['EDUCATION\nBCA\n2008-2011', ['2008', '2011']], ['Education\nSummit University\n2014', ['2014']], ['EDUCATION\n\nB.Tech Computer Science 2012-2016', ['2012', '2016']],
  ['EDUCATION:\nM.Tech 2010', ['2010']], ['Education and Training\nMCA 2015', ['2015']], ['Academic Qualifications\nB.Sc 2007', ['2007']],
]);
years('year: heading the masker does not know', [
  ['Education & Credentials\nSummit University, 2014', ['2014']], ['Academic Details\nB.Tech, Eastgate University 2011', ['2011']], ['Schooling\nHigh school diploma, 2005', ['2005']],
  ['Studies\nStudied computer science, graduated 2013', ['2013']], ['QUALIFICATIONS AND TRAINING\nB.Sc 2009', ['2009']], ['Degrees\nMCA, 2012', ['2012']],
]);
years('year: spelled-out or spaced degree', [
  ['Bachelor of Technology, Summit University, 2014', ['2014']], ['B. Tech, Summit University, 2014', ['2014']], ['Master of Science, Eastgate University, 2016', ['2016']],
  ['B Tech in IT, 2015', ['2015']], ['Bachelors in Engineering, 2013', ['2013']], ['Post Graduate Diploma in Management, 2017', ['2017']],
]);
years('year: bare year after a degree word', [
  ['MBA 2014', ['2014']], ['BCA 2011', ['2011']], ['B.Tech 2012', ['2012']], ['Diploma 2008', ['2008']], ['M.Tech, 2016', ['2016']],
]);
years('year: no education word on the line', [
  ['School of Engineering, 2008', ['2008']], ['Summit, 2014', ['2014']], ['Finished studies in 2012', ['2012']], ['2010 - 2014, Computer Science', ['2010', '2014']],
]);

// years that are NOT graduation years and must survive
const keeps = (category, texts) => texts.forEach((text) => add(category, 'keep', `Sahil Reddy\n${BODY}\n${text}`, [text]));
keeps('keep: employment dates', [
  'Senior Engineer - Northwind Labs (2019-2021)', 'Backend Engineer - Brightpath Systems (2017-2019)', 'Head Cook - Cedar Foods (2015-2018)', 'Brand Ambassador - Acme (2019-2021)',
  'High School Teacher - Finch Health (2021-2023)', 'Research Engineer, Orbit Logistics, 2016 to 2019', 'Consultant (2012-2015), Pinecone Travel', 'Subscription billing lead - Maple Education (2020-2022)',
]);
keeps('keep: certifications, projects and other years', [
  'AWS Certified Solutions Architect (2019)', 'Shipped the v2 migration in 2022 with Java', 'Speaker at the 2018 Node.js meetup', 'Open source contributor since 2015', 'Patent filed in 2020 for a caching method',
  'Moved to Pune in 2016', 'Led a team of 8 from 2020 to 2022', 'Revenue grew from 2019 to 2023 by 40%',
]);

module.exports = { cases, BODY };
