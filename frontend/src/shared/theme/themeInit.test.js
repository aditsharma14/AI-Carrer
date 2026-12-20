import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { cwd } from 'node:process';

// public/theme-init.js runs in <head> before the first paint (a separate file, because the page's CSP allows no inline script).
const source = fs.readFileSync(path.resolve(cwd(), 'public/theme-init.js'), 'utf8');
const run = () => new Function(source)();

describe('theme-init.js (applies the theme before first paint)', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('uses the stored choice', () => {
    localStorage.setItem('theme', 'dark');
    run();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('follows the system when nothing is stored (light in jsdom, which has no dark preference)', () => {
    run();
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('ignores an unknown stored value', () => {
    localStorage.setItem('theme', 'purple');
    run();
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('does not throw when storage is blocked', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('blocked');
      },
    });
    try {
      expect(run).not.toThrow();
      expect(document.documentElement.dataset.theme).toBe('light');
    } finally {
      Object.defineProperty(window, 'localStorage', /** @type {PropertyDescriptor} */ (original));
    }
  });
});
