const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const env = require('./env');
const logger = require('./logger');

async function connectDb() {
  // strictQuery: querying a field that isn't in the schema throws instead of
  // silently returning nothing — catches typos in repository queries at dev
  // time instead of "why is this list always empty in production."
  mongoose.set('strictQuery', true);

  await mongoose.connect(/** @type {any} */ (env.mongoUri));

  // Mask credentials before logging — "mongodb://user:pass@host" must never
  // end up in a log aggregator in plain text.
  const safeUri = /** @type {any} */ (env.mongoUri).replace(/\/\/[^@]*@/, '//***@');
  logger.info('mongodb connected', { uri: safeUri });

  return mongoose.connection;
}

// Every *.model.js under src/modules, so the whole schema (and every index) is registered even in a process that has not imported a model yet.
function loadModels(dir = path.join(__dirname, '..', 'modules')) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) loadModels(full);
    else if (entry.name.endsWith('.model.js')) require(full);
  }
}

// Mongoose builds indexes in the background after connecting. On a database that is new or empty, the unique ones (one email per user, one
// application per job and candidate ...) may not exist yet when the first requests or jobs arrive, and a duplicate would be stored. Entry
// points call this after connectDb(): it resolves when every build has finished, and rejects naming the model when one fails (typically
// a unique index over rows that already hold duplicates), so a process never serves traffic without its constraints.
/** @param {{ modelName: string, collection: { name: string }, init: () => Promise<any> }[]} [models] default: every registered model */
async function waitForIndexes(models) {
  let list = models;
  if (!list) {
    loadModels();
    list = Object.values(mongoose.models);
  }
  await Promise.all(
    list.map((model) =>
      model.init().catch((/** @type {any} */ err) => {
        throw new Error(`index build failed for model ${model.modelName} (collection ${model.collection.name}): ${err.message}`);
      })
    )
  );
  logger.info('mongodb indexes ready', { models: list.length });
}

async function disconnectDb() {
  await mongoose.disconnect();
}

module.exports = { connectDb, waitForIndexes, loadModels, disconnectDb, mongoose };
