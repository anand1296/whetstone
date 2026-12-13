/**
 * Per-device preferences (theme, practice mode, list filters).
 * Unlike progress, these are conveniences: they never sync and losing them is harmless.
 */
import { isLevel, type Level } from '../content/types.ts';
import { isFacetId } from '../content/facets.ts';
import { isFrameworkId, isLanguageId, type FrameworkId, type LanguageId } from '../features/section/frameworks.ts';
import { createStore } from './createStore.ts';
import { readJson, writeJson } from './persistence/local.ts';

export type ThemePref = 'system' | 'light' | 'dark';
export type StatusFilter = 'all' | 'todo' | 'done';
export type LevelFilter = 'all' | Level;

export interface Prefs {
  theme: ThemePref;
  /** Hide answers until the learner has attempted them out loud. */
  practiceMode: boolean;
  /** Which framework's code to show in answers that have variants. */
  framework: FrameworkId;
  /** Which language's code to show in backend answers that have variants. */
  language: LanguageId;
  status: StatusFilter;
  level: LevelFilter;
  /** Legacy: the topic chips from before plans existed. Read once to create a first plan, then cleared. */
  facets: string[];
  /** The plan this device is working in (drives the sidebar, review and "up next"). Plans themselves sync; this does not. */
  activePlanId: string | null;
}

const PREFS_KEY = 'whetstone:prefs:v1';

export const DEFAULT_PREFS: Prefs = { theme: 'system', practiceMode: false, framework: 'react', language: 'nodejs', status: 'all', level: 'all', facets: [], activePlanId: null };

function parsePrefs(input: unknown): Prefs {
  if (typeof input !== 'object' || input === null) return DEFAULT_PREFS;
  const theme = 'theme' in input ? input.theme : undefined;
  const practiceMode = 'practiceMode' in input ? input.practiceMode : undefined;
  const framework = 'framework' in input ? input.framework : undefined;
  const language = 'language' in input ? input.language : undefined;
  const status = 'status' in input ? input.status : undefined;
  const level = 'level' in input ? input.level : undefined;
  const facets = 'facets' in input ? input.facets : undefined;
  const activePlanId = 'activePlanId' in input ? input.activePlanId : undefined;
  return {
    theme: theme === 'light' || theme === 'dark' || theme === 'system' ? theme : DEFAULT_PREFS.theme,
    practiceMode: typeof practiceMode === 'boolean' ? practiceMode : DEFAULT_PREFS.practiceMode,
    framework: isFrameworkId(framework) ? framework : DEFAULT_PREFS.framework,
    language: isLanguageId(language) ? language : DEFAULT_PREFS.language,
    status: status === 'todo' || status === 'done' || status === 'all' ? status : DEFAULT_PREFS.status,
    level: typeof level === 'string' && (level === 'all' || isLevel(level)) ? level : DEFAULT_PREFS.level,
    facets: Array.isArray(facets) ? facets.filter((t): t is string => typeof t === 'string' && isFacetId(t)) : DEFAULT_PREFS.facets,
    activePlanId: typeof activePlanId === 'string' && activePlanId !== '' && activePlanId.length <= 120 ? activePlanId : null,
  };
}

export const prefsStore = createStore<Prefs>(DEFAULT_PREFS);

export function updatePrefs(change: Partial<Prefs>): void {
  prefsStore.setState((prev) => ({ ...prev, ...change }));
}

function applyTheme(theme: ThemePref): void {
  const root = document.documentElement;
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
}

export function initPrefs(): void {
  prefsStore.setState(() => parsePrefs(readJson(PREFS_KEY)));
  const initial = prefsStore.getState().theme;
  // "system" leaves any host-provided data-theme alone on first load.
  if (initial !== 'system') applyTheme(initial);
  let lastTheme = initial;
  prefsStore.subscribe(() => {
    const prefs = prefsStore.getState();
    writeJson(PREFS_KEY, prefs);
    if (prefs.theme !== lastTheme) {
      lastTheme = prefs.theme;
      applyTheme(prefs.theme);
    }
  });
}
