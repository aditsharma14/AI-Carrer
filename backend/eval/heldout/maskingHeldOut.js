// Audit round 2 fixes, M2: a held-out set for the contact masking. Written BEFORE the new phone and address rules were written, and
// frozen: a rule change never edits this file (git history shows it). Synthetic people and numbers only (reserved or invented).
// Each item: a text, the secrets that must be gone from the masked text, and the keep-strings that must survive unchanged (years, date
// ranges, salaries, ids, scores, version numbers: what a careless rule would mask by mistake).
const items = [];
const add = (text, secrets = [], keep = []) => items.push({ text, secrets, keep });

// --- phone numbers: Indian and national formats ---
add('Contact: +91 98765 43210', [['phone', '98765 43210']]);
add('Mobile 98765-43210 | Landline 080-2345 6789', [['phone', '98765-43210'], ['phone', '2345 6789']]);
add('Phone: 09876543210', [['phone', '09876543210']]);
add('WhatsApp: 91-9876501234', [['phone', '9876501234']]);
add('Ph: 9988776655', [['phone', '9988776655']]);
add('Call 7001234567 or 8123456780 any time', [['phone', '7001234567'], ['phone', '8123456780']]);
add('M: +91-9123456789, E: asha.rao@example.in', [['phone', '9123456789'], ['email', 'asha.rao@example.in']]);
add('Tel: (011) 2345 6789', [['phone', '2345 6789']]);
add('US: (415) 555-0132 / 415.555.0199 / 1-800-555-0100', [['phone', '555-0132'], ['phone', '415.555.0199'], ['phone', '800-555-0100']]);
add('UK mobile 07911 123456 and +44 (0)20 7946 0018', [['phone', '07911 123456'], ['phone', '7946 0018']]);
add('Germany: 0151 12345678, +49 30 1234567', [['phone', '0151 12345678'], ['phone', '30 1234567']]);
add('France: +33 6 12 34 56 78 ; 01 23 45 67 89', [['phone', '6 12 34 56 78'], ['phone', '01 23 45 67 89']]);
add('Spain: +34 612 345 678', [['phone', '612 345 678']]);
add('Brasil: (11) 91234-5678', [['phone', '91234-5678']]);
add('Australia: +61 4 1234 5678', [['phone', '4 1234 5678']]);
add('Singapore: +65 9123 4567', [['phone', '9123 4567']]);
add('South Africa: 082 123 4567', [['phone', '082 123 4567']]);
add('Pakistan: 0300 1234567', [['phone', '0300 1234567']]);
add('Bangladesh: 01712-345678', [['phone', '01712-345678']]);
add('Philippines: 0917 123 4567', [['phone', '0917 123 4567']]);
add('Mexico: +52 55 1234 5678', [['phone', '55 1234 5678']]);
add('Turkey: 0532 123 45 67', [['phone', '0532 123 45 67']]);
add('Japan: 03-1234-5678', [['phone', '03-1234-5678']]);
add('Korea: 010-1234-5678', [['phone', '010-1234-5678']]);
add('Thailand: 081 234 5678', [['phone', '081 234 5678']]);
add('Kenya: +254 712 345678', [['phone', '712 345678']]);
add('Hindi: फ़ोन ९८७६५४३२१०', [['phone', '९८७६५४३२१०']]);
add('Bengali: মোবাইল ০১৭১২৩৪৫৬৭৮', [['phone', '০১৭১২৩৪৫৬৭৮']]);
add('Arabic: هاتف ٠٥٠١٢٣٤٥٦٧', [['phone', '٠٥٠١٢٣٤٥٦٧']]);
add('Fullwidth: ０９０１２３４５６７８', [['phone', '０９０１２３４５６７８']]);

// --- addresses: street lines, flattened text, other conventions ---
add('Flat 302, Sunrise Apartments, MG Road, Bengaluru 560001', [['address', 'Flat 302'], ['address', 'MG Road']]);
add('Address: 12/B, Gandhi Road, Pune', [['address', '12/B, Gandhi Road']]);
add('Plot 12, Sector 18, Noida', [['address', 'Plot 12']]);
add('House No. 7, Street 5, Islamabad', [['address', 'House No. 7']]);
add('221 B Baker Street London', [['address', '221 B Baker Street']]);
add('742 Evergreen Terrace, Springfield', [['address', '742 Evergreen Terrace']]);
add('1 Infinite Loop, Cupertino, CA 95014', [['address', '1 Infinite Loop']]);
add('10 Downing Street, London SW1A 2AA', [['address', '10 Downing Street']]);
add('PO Box 4821, Nairobi', [['address', 'PO Box 4821']]);
add('Apt 4C, 88 Orchard Blvd, Singapore 238839', [['address', '88 Orchard Blvd']]);
add('Home: 45 Park Lane Dublin 4', [['address', '45 Park Lane']]);
add('Priya Menon 9 Mill Road Cambridge CB1 2AD summary data engineer', [['address', '9 Mill Road']]);
add('Email priya@example.org. I live at 31 Rosewood Avenue, Leeds. I build data pipelines.', [['email', 'priya@example.org'], ['address', '31 Rosewood Avenue']]);
add('Lives at 66 Cedar Drive NW Calgary and works in data.', [['address', '66 Cedar Drive']]);
add('Calle de Alcalá 120, 28009 Madrid', [['address', 'Calle de Alcalá 120']]);
add('Rua Augusta 1500, São Paulo', [['address', 'Rua Augusta 1500']]);
add('Königsallee 22, 40212 Düsseldorf', [['address', 'Königsallee 22']]);
add('Sector 5, Salt Lake City, Kolkata 700091', [['address', 'Sector 5']]);

// --- things that must NOT be masked ---
add('Worked 2015-2019 at Acme, then Jan 2018 – Mar 2021 at Beta; 2019 - present', [], ['2015-2019', 'Jan 2018 – Mar 2021', '2019 - present']);
add('Salary: $85,000 per year; previous CTC ₹12,00,000; bonus 15000', [], ['$85,000', '₹12,00,000', '15000']);
add('Increased conversion by 37.5% and cut latency from 1200 ms to 340 ms', [], ['37.5%', '1200 ms', '340 ms']);
add('Built on Python 3.12.4, Node 20.11.1 and v2.0.1 of the SDK', [], ['3.12.4', '20.11.1', 'v2.0.1']);
add('Ticket JIRA-4821, order #774129, employee id 482913', [], ['JIRA-4821', '#774129', '482913']);
add('Scored 87/100 on the assessment and 9.1 CGPA, rank 142', [], ['87/100', '9.1 CGPA', 'rank 142']);
add('Managed a team of 12 and a budget of 2500000 over 36 months', [], ['2500000', '36 months']);
add('Class of 2016; GPA 3.8; graduated 2016 from Leeds', [], ['GPA 3.8']);
add('Read 1,234,567 rows per day across 4096 partitions', [], ['1,234,567', '4096']);
add('Shipped in Q3 2022, 18 releases, 99.95% uptime', [], ['Q3 2022', '99.95%']);
add('Visited 10 countries; 3 patents; 200 employees; 5000 users', [], ['5000 users', '200 employees']);
add('Skills: C++17, ES2020, HTML5, Python 3, S3, EC2', [], ['C++17', 'ES2020', 'HTML5', 'Python 3']);
add('Built a pipeline for 1 million records on 12 nodes in 2019-2020', [], ['2019-2020', '1 million']);
add('The 24 Hours of Le Mans app and the 100 Days of Code course', [], ['100 Days of Code']);
module.exports = { items };
