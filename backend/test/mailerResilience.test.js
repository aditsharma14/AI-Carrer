import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { sendEmail } = require('../src/lib/mailer');

const message = { to: 'a@example.com', subject: 's', text: 't' };

describe('sendEmail through the resilience layer', () => {
  it('delivers through a working transport', async () => {
    const transport = { sendMail: async () => ({ messageId: 'm1' }) };
    expect(await sendEmail(message, { transport })).toEqual({ delivered: true, messageId: 'm1' });
  });

  it('after five failures the breaker opens and the sixth send is refused without touching the server', async () => {
    let calls = 0;
    const transport = { sendMail: async () => { calls += 1; throw new Error('ECONNREFUSED'); } };
    for (let i = 0; i < 5; i++) await expect(sendEmail(message, { transport })).rejects.toThrow('ECONNREFUSED');
    await expect(sendEmail(message, { transport })).rejects.toThrow(/circuit open/);
    expect(calls).toBe(5);
  });

  it('a separate transport has its own breaker', async () => {
    const down = { sendMail: async () => { throw new Error('down'); } };
    for (let i = 0; i < 5; i++) await expect(sendEmail(message, { transport: down })).rejects.toThrow();
    const up = { sendMail: async () => ({ messageId: 'm2' }) };
    expect((await sendEmail(message, { transport: up })).delivered).toBe(true);
  });
});
