const { createMongoVectorStore } = require('../../ai/rag/mongoVectorStore');

// The one store the application uses. Swapping the implementation (docs/adr/0009) is a
// change to this file; callers only know the VectorStore interface (ai/rag/vectorStore.js).
module.exports = createMongoVectorStore();
