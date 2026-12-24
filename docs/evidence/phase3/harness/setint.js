const { MongoClient } = require('C:/MyCode/AI-Carrer/backend/node_modules/mongodb');
const P = require('./personas.json');
(async () => {
  const c = await MongoClient.connect('mongodb://localhost:27117/?directConnection=true'); const db = c.db('ai_career_phase3');
  const u = await db.collection('users').findOne({ email: P.interviewer.email });
  const r = await db.collection('memberships').updateMany({ userId: u._id, role: 'recruiter' }, { $set: { role: 'interviewer' } });
  console.log('memberships flipped to interviewer:', r.modifiedCount); await c.close();
})();
