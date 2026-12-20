import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  resolveTheme,
  readPreference,
  writePreference,
  applyTheme,
  nextPreference,
  STORAGE_KEY,
} from './theme';

describe('theme preference', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.colorScheme = '';
  });

  it('follows the system when the person has not chosen', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('an explicit choice wins over the system', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('reads the stored choice, and falls back to system for anything unknown', () => {
    expect(readPreference()).toBe('system');
    localStorage.setItem(STORAGE_KEY, 'dark');
    expect(readPreference()).toBe('dark');
    localStorage.setItem(STORAGE_KEY, 'purple');
    expect(readPreference()).toBe('system');
  });

  it('still works when storage is blocked', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readPreference()).toBe('system');
    spy.mockRestore();
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => writePreference('dark')).not.toThrow();
    set.mockRestore();
  });

  it('writes the choice, and removes it when the person goes back to the system setting', () => {
    writePreference('dark');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('dark');
    writePreference('system');
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('sets data-theme and the browser color-scheme on the page', () => {
    applyTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    applyTheme('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  it('cycles light, dark, system', () => {
    expect(nextPreference('light')).toBe('dark');
    expect(nextPreference('dark')).toBe('system');
    expect(nextPreference('system')).toBe('light');
  });
});
