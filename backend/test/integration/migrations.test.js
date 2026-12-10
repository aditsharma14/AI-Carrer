import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { migrate, status } = require('../../src/migrations/runner');
const migrations = require('../../src/migrations');

// The same migration the unit test runs against a fake, here on a real MongoDB: dry-run, up, up again, down, up.
describe('migrations on a real MongoDB', () => {
  let harness;
  let db;
  beforeAll(async () => {
    harness = await startHarness();
    db = harness.mongoose.connection.db;
    await db.collection('schema_migrations').deleteMany({});
  });
  afterAll(async () => {
    await harness.stop();
  });
  const names = async () => (await db.collection('auditlogs').indexes()).map((i) => i.name);

  it('up, up again (no-op), down, up: the index set follows and the record is kept in step', async () => {
    const dry = await migrate(db, migrations, { dryRun: true });
    expect(dry.ran).toHaveLength(1);
    expect((await status(db, migrations))[0].applied).toBe(false);

    await migrate(db, migrations);
    expect(await names()).toContain('orgId_1_createdAt_-1__id_-1');
    expect(await names()).not.toContain('orgId_1_createdAt_-1');
    expect((await migrate(db, migrations)).ran).toEqual([]);

    await migrate(db, migrations, { direction: 'down' });
    expect(await names()).toContain('orgId_1_createdAt_-1');
    expect(await names()).not.toContain('orgId_1_createdAt_-1__id_-1');
    expect((await status(db, migrations))[0].applied).toBe(false);

    await migrate(db, migrations);
    expect(await names()).toContain('orgId_1_actorUserId_1_createdAt_-1__id_-1');
  });
});
