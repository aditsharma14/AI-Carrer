import { Moon, Monitor, Sun } from 'lucide-react';
import { nextPreference } from './theme';
import { useThemePreference } from './useTheme';

const ICONS = { light: Sun, dark: Moon, system: Monitor };

// One button that cycles light, dark, system. The label always says the current choice and what a click does (WCAG 4.1.2).
export function ThemeToggle() {
  const [preference, setPreference] = useThemePreference();
  const next = nextPreference(preference);
  const Icon = ICONS[/** @type {keyof typeof ICONS} */ (preference)];
  return (
    <button
      type="button"
      onClick={() => setPreference(next)}
      aria-label={`Theme: ${preference}. Switch to ${next}.`}
      className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}
