import { describe, it, expect, beforeEach } from 'vitest';
import crypto from 'node:crypto';

// The VectorStore contract (ai/rag/vectorStore.js), written against the INTERFACE. Any
// implementation can reuse it:
//
//   describeVectorStoreContract('MongoVectorStore', {
//     create: ({ maxCandidates }) => store,   // a fresh store, using the current model
//     reset: async () => {},                  // remove everything it holds
//     model: 'stub/stub-64',                  // the model name records are written with
//   });
export function describeVectorStoreContract(name, { create, reset, model }) {
  describe(`VectorStore contract: ${name}`, () => {
    let store;
    const oid = () => crypto.randomBytes(12).toString('hex');
    const orgA = oid();
    const orgB = oid();

    const record = (over) => {
      const vector = over.vector || [1, 0, 0, 0];
      return {
        orgId: orgA,
        ownerType: 'resumeVersion',
        ownerId: oid(),
        chunkIndex: 0,
        chunkType: 'summary',
        text: 'text',
        contentHash: crypto.randomBytes(8).toString('hex'),
        model,
        dimension: vector.length,
        vector,
        ...over,
      };
    };
    const countOf = async (args) => (await store.listChunks({ model, ...args })).length;

    beforeEach(async () => {
      await reset();
      store = create({});
    });

    it('upsert is idempotent: the same chunk twice is stored once and not rewritten', async () => {
      const r = record({ text: 'original' });
      expect(await store.upsert([r])).toEqual({ inserted: 1, existing: 0 });
      expect(await store.upsert([{ ...r, text: 'CHANGED', vector: [0, 1, 0, 0] }])).toEqual({ inserted: 0, existing: 1 });

      const [stored] = await store.listChunks({ orgId: orgA, ownerType: 'resumeVersion', ownerIds: [r.ownerId], model });
      expect(stored.text).toBe('original');
      expect(Array.from(stored.vector)).toEqual([1, 0, 0, 0]);
    });

    it('search returns the k nearest chunks, best first, with their text', async () => {
      await store.upsert([
        record({ chunkType: 'a', text: 'exact', vector: [1, 0, 0, 0] }),
        record({ chunkType: 'b', text: 'near', vector: [0.9, 0.1, 0, 0] }),
        record({ chunkType: 'c', text: 'far', vector: [0, 0, 1, 0] }),
      ]);
      const { hits } = await store.search({ orgId: orgA, ownerType: 'resumeVersion', queryVector: [1, 0, 0, 0], k: 2, model });
      expect(hits.map((h) => h.text)).toEqual(['exact', 'near']);
      expect(hits[0].score).toBeCloseTo(1, 5);
      expect(hits[0].score).toBeGreaterThan(hits[1].score);
    });

    it('is tenant scoped: another organization never sees these vectors', async () => {
      await store.upsert([record({ orgId: orgA, text: 'A secret' })]);
      await store.upsert([record({ orgId: orgB, text: 'B own' })]);

      const asB = await store.search({ orgId: orgB, ownerType: 'resumeVersion', queryVector: [1, 0, 0, 0], k: 10, model });
      expect(asB.hits.map((h) => h.text)).toEqual(['B own']);
      expect(await countOf({ orgId: orgB, ownerType: 'resumeVersion' })).toBe(1);
    });

    it('refuses a search with no tenant, and a cross-tenant search that does not name its owners', async () => {
      await expect(store.search({ ownerType: 'resumeVersion', queryVector: [1, 0, 0, 0], model })).rejects.toThrow(/orgId/);
      await expect(store.search({ acrossOrgs: true, ownerType: 'resumeVersion', queryVector: [1, 0, 0, 0], model })).rejects.toThrow(/ownerIds/);
      await expect(store.search({ acrossOrgs: true, ownerType: 'resumeVersion', filter: { ownerIds: [] }, queryVector: [1, 0, 0, 0], model })).rejects.toThrow(/ownerIds/);
    });

    it('a cross-tenant search reaches only the owners it names', async () => {
      const wanted = record({ orgId: orgB, text: 'wanted' });
      const other = record({ orgId: orgB, text: 'not named' });
      await store.upsert([wanted, other, record({ orgId: orgA, text: 'unrelated' })]);

      const { hits } = await store.search({ acrossOrgs: true, ownerType: 'resumeVersion', filter: { ownerIds: [wanted.ownerId] }, queryVector: [1, 0, 0, 0], k: 10, model });
      expect(hits.map((h) => h.text)).toEqual(['wanted']);
    });

    it('ignores vectors from another model and another dimension', async () => {
      await store.upsert([
        record({ text: 'current' }),
        record({ text: 'other model', model: 'someone-else/other' }),
        record({ text: 'other dimension', vector: [1, 0, 0, 0, 0, 0] }),
      ]);
      const { hits } = await store.search({ orgId: orgA, ownerType: 'resumeVersion', queryVector: [1, 0, 0, 0], k: 10, model });
      expect(hits.map((h) => h.text)).toEqual(['current']);
    });

    it('a query loads at most the candidate cap, and says when it was cut short', async () => {
      const small = create({ maxCandidates: 3 });
      await small.upsert(Array.from({ length: 8 }, (_, i) => record({ text: `chunk ${i}` })));
      const result = await small.search({ orgId: orgA, ownerType: 'resumeVersion', queryVector: [1, 0, 0, 0], k: 20, model });
      expect(result.truncated).toBe(true);
      expect(result.scanned).toBe(3);
      expect(result.hits.length).toBeLessThanOrEqual(3);

      const roomy = await store.search({ orgId: orgA, ownerType: 'resumeVersion', queryVector: [1, 0, 0, 0], k: 20, model });
      expect(roomy.truncated).toBe(false);
      expect(roomy.scanned).toBe(8);
    });

    it('deleteByOwner removes that owner only; exceptModel keeps the current model', async () => {
      const keep = record({ text: 'other owner' });
      const target = record({ chunkIndex: 0 });
      const targetOld = record({ ownerId: target.ownerId, chunkIndex: 0, model: 'old/model', text: 'old model' });
      await store.upsert([keep, target, targetOld]);

      await store.deleteByOwner({ orgId: orgA, ownerType: 'resumeVersion', ownerId: target.ownerId, exceptModel: model });
      expect(await countOf({ orgId: orgA, ownerType: 'resumeVersion', ownerIds: [target.ownerId] })).toBe(1);
      expect(await countOf({ orgId: orgA, ownerType: 'resumeVersion', ownerIds: [target.ownerId], model: 'old/model' })).toBe(0);

      await store.deleteByOwner({ orgId: orgA, ownerType: 'resumeVersion', ownerId: target.ownerId });
      expect(await countOf({ orgId: orgA, ownerType: 'resumeVersion', ownerIds: [target.ownerId] })).toBe(0);
      expect(await countOf({ orgId: orgA, ownerType: 'resumeVersion', ownerIds: [keep.ownerId] })).toBe(1);
    });

    it('deleteByOwner cannot reach another organization\'s vectors', async () => {
      const theirs = record({ orgId: orgB });
      await store.upsert([theirs]);
      await store.deleteByOwner({ orgId: orgA, ownerType: 'resumeVersion', ownerId: theirs.ownerId });
      expect(await countOf({ orgId: orgB, ownerType: 'resumeVersion', ownerIds: [theirs.ownerId] })).toBe(1);
    });

    it('prune keeps only the listed chunks of one owner', async () => {
      const ownerId = oid();
      const c0 = record({ ownerId, chunkIndex: 0 });
      const c1 = record({ ownerId, chunkIndex: 1 });
      const c2 = record({ ownerId, chunkIndex: 2 });
      await store.upsert([c0, c1, c2]);
      await store.prune({ orgId: orgA, ownerType: 'resumeVersion', ownerId, model, keep: [{ chunkIndex: 0, contentHash: c0.contentHash }, { chunkIndex: 2, contentHash: c2.contentHash }] });
      const left = await store.listChunks({ orgId: orgA, ownerType: 'resumeVersion', ownerIds: [ownerId], model });
      expect(left.map((c) => c.chunkIndex)).toEqual([0, 2]);
    });

    it('ownersWithVectors reports which of the named owners have vectors under the model', async () => {
      const has = record({});
      const hasOld = record({ model: 'old/model' });
      await store.upsert([has, hasOld]);
      const found = await store.ownersWithVectors({ acrossOrgs: true, ownerType: 'resumeVersion', ownerIds: [has.ownerId, hasOld.ownerId, oid()], model });
      expect(found).toEqual([has.ownerId]);
    });
  });
}
