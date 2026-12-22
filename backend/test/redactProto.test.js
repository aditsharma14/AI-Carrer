import { describe, it, expect } from 'vitest';

const { redactSecrets } = require('../src/ai/runtime/redact');

// CodeQL js/remote-property-injection: a tool result or model output is parsed JSON, so it can carry an own key named __proto__. Copying keys with
// out[key] = ... would then set the prototype of the copy (and drop the key) instead of storing it as data.
describe('redactSecrets with hostile keys', () => {
  it('keeps __proto__ as plain data and does not change the prototype of the copy', () => {
    const input = JSON.parse('{"__proto__":{"polluted":"yes","token":"abc"},"ok":1,"constructor":{"prototype":{"x":1}}}');
    const out = redactSecrets(input);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(out.polluted).toBeUndefined();
    expect(Object.keys(out).sort()).toEqual(['__proto__', 'constructor', 'ok']);
    expect(Object.getOwnPropertyDescriptor(out, '__proto__').value).toEqual({ polluted: 'yes', token: '[redacted]' });
    expect(({}).polluted).toBeUndefined();
  });
});
