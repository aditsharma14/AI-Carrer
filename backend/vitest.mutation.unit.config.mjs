import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.mjs';

// The unit mutation run (stryker.config.json). Same tests as the unit run, except the `any` ratchet: that test counts the `any` words in the
// source text, and Stryker rewrites the source (a mutated line is written out twice, so a cast in it is counted twice). The ratchet still runs
// in every normal unit run.
export default mergeConfig(base, defineConfig({ test: { exclude: ['test/anyRatchet.test.js'] } }));
