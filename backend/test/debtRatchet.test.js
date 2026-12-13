import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { compareDebtRegisters, assertDebtRatchet } = require('../../docs/audit-evidence/debt-ratchet');

const register = (activeRows, paidDownRows = []) => `# Technical debt

## Active

| ID | Debt |
| --- | --- |
${activeRows.map((id) => `| ${id} | example |`).join('\n')}

## Paid down

| ID | Evidence |
| --- | --- |
${paidDownRows.map((id) => `| ${id} | verified |`).join('\n')}
`;

describe('technical debt ratchet', () => {
  it('passes when the active debt register is unchanged', () => {
    expect(assertDebtRatchet(register(['TD-01']), register(['TD-01'])).currentCount).toBe(1);
  });

  it('rejects new active debt IDs', () => {
    const result = compareDebtRegisters(register(['TD-01']), register(['TD-01', 'TD-02']));

    expect(result.added).toEqual(['TD-02']);
    expect(() => assertDebtRatchet(register(['TD-01']), register(['TD-01', 'TD-02'])))
      .toThrow('new active debt IDs: TD-02');
  });

  it('allows paid-down debt only when its history remains in the register', () => {
    const result = assertDebtRatchet(
      register(['TD-01']),
      register([], ['TD-01'])
    );

    expect(result.currentCount).toBe(0);
    expect(result.removedWithoutPaidDownRecord).toEqual([]);
  });

  it('rejects silently removing an existing debt ID', () => {
    expect(() => assertDebtRatchet(register(['TD-01']), register([])))
      .toThrow('removed debt IDs without a Paid down record: TD-01');
  });
});
