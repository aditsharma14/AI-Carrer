import { useEffect, useState } from 'react';
import { Moon, Monitor, Sun } from 'lucide-react';
import {
  applyTheme,
  nextPreference,
  readPreference,
  resolveTheme,
  systemPrefersDark,
  writePreference,
} from './theme';

const ICONS = { light: Sun, dark: Moon, system: Monitor };

// One button that cycles light, dark, system. The label always says the current choice and what a click does (WCAG 4.1.2).
export function ThemeToggle() {
  const [preference, setPreference] = useState(readPreference);

  useEffect(() => {
    applyTheme(/** @type {'light' | 'dark'} */ (resolveTheme(preference, systemPrefersDark())));
    if (preference !== 'system' || !window.matchMedia) return undefined;
    // Following the system: change with it while the page is open.
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme(query.matches ? 'dark' : 'light');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [preference]);

  const next = nextPreference(preference);
  const Icon = ICONS[/** @type {keyof typeof ICONS} */ (preference)];
  return (
    <button
      type="button"
      onClick={() => {
        writePreference(next);
        setPreference(next);
      }}
      aria-label={`Theme: ${preference}. Switch to ${next}.`}
      className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}
