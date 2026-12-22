import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { waitForIndexes, loadModels } = require('../src/config/db');
const logger = require('../src/config/logger');

// Unit level (no database): the integration test startupIndexes.test.js runs the real entry files against a real MongoDB.
describe('waitForIndexes', () => {
  const model = (modelName, init) => ({ modelName, collection: { name: `${modelName.toLowerCase()}s` }, init });

  it('resolves only when every model has finished building, and logs how many', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => logger);
    const done = [];
    let release;
    const slow = model('Slow', () => new Promise((resolve) => { release = () => { done.push('slow'); resolve(); }; }));
    const fast = model('Fast', async () => { done.push('fast'); });
    let resolved = false;
    const p = waitForIndexes([slow, fast]).then(() => { resolved = true; });
    await new Promise((r) => setTimeout(r, 10));
    expect(resolved).toBe(false); // the slow build is still running
    release();
    await p;
    expect(done.sort()).toEqual(['fast', 'slow']);
    expect(info).toHaveBeenCalledWith('mongodb indexes ready', { models: 2 });
    info.mockRestore();
  });

  it('rejects naming the model and the collection when a build fails', async () => {
    const boom = model('User', async () => { throw new Error('E11000 duplicate key error'); });
    await expect(waitForIndexes([model('Ok', async () => {}), boom])).rejects.toThrow('index build failed for model User (collection users): E11000 duplicate key error');
  });
});

describe('loadModels', () => {
  it('requires every *.model.js in the tree and nothing else', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'models-'));
    fs.mkdirSync(path.join(root, 'a/b'), { recursive: true });
    const mark = (file, name) => fs.writeFileSync(path.join(root, file), `globalThis.__loaded = (globalThis.__loaded || []).concat('${name}');`);
    mark('a/one.model.js', 'one');
    mark('a/b/two.model.js', 'two');
    mark('a/b/notamodel.js', 'other');
    globalThis.__loaded = [];
    loadModels(root);
    expect(globalThis.__loaded.sort()).toEqual(['one', 'two']);
    delete globalThis.__loaded;
  });
});
