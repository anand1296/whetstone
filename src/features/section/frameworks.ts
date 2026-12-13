/**
 * Variants inside a rendered answer (see build/content/frameworks.ts for how they are authored).
 * Frontend answers have framework variants (React, Angular, Vue); backend answers have language
 * variants (Node.js, Java, Go, Rust). An answer uses one group, never both.
 */
export const FRAMEWORKS = [
  { id: 'react', label: 'React' },
  { id: 'angular', label: 'Angular' },
  { id: 'vue', label: 'Vue' },
] as const;

export const LANGUAGES = [
  { id: 'nodejs', label: 'Node.js' },
  { id: 'java', label: 'Java' },
  { id: 'go', label: 'Go' },
  { id: 'rust', label: 'Rust' },
] as const;

export type FrameworkId = (typeof FRAMEWORKS)[number]['id'];
export type LanguageId = (typeof LANGUAGES)[number]['id'];
export type VariantId = FrameworkId | LanguageId;
export type VariantGroup = 'framework' | 'language';

/** The variant shown when the reader's choice is missing from an answer: the reference implementation. */
export const GROUP_FALLBACK: Record<VariantGroup, VariantId> = { framework: 'react', language: 'nodejs' };

export function isFrameworkId(value: unknown): value is FrameworkId {
  return FRAMEWORKS.some((f) => f.id === value);
}

export function isLanguageId(value: unknown): value is LanguageId {
  return LANGUAGES.some((l) => l.id === value);
}

export function variantLabel(id: VariantId): string {
  return [...FRAMEWORKS, ...LANGUAGES].find((v) => v.id === id)?.label ?? id;
}

/** Kept for the frontend call sites and tests that predate language variants. */
export function frameworkLabel(id: FrameworkId): string {
  return variantLabel(id);
}

export function optionsFor(group: VariantGroup): readonly { id: VariantId; label: string }[] {
  return group === 'framework' ? FRAMEWORKS : LANGUAGES;
}

/** Variants that have a dedicated section in this answer, in display order, for one group. */
export function variantsIn(html: string, group: VariantGroup): VariantId[] {
  return optionsFor(group)
    .filter((v) => html.includes(`data-fw="${v.id}"`))
    .map((v) => v.id);
}

/** Which group an answer's variants belong to; null when it has none. */
export function groupOf(html: string): VariantGroup | null {
  if (variantsIn(html, 'language').length > 0) return 'language';
  if (variantsIn(html, 'framework').length > 0) return 'framework';
  return null;
}

/** Frameworks that have a dedicated section in this answer, in display order. */
export function frameworksIn(html: string): FrameworkId[] {
  return variantsIn(html, 'framework') as FrameworkId[];
}

/**
 * Which variant to show: the reader's choice when this answer has it, else the reference
 * implementation (React for frameworks, Node.js for languages), else the first one that exists.
 */
export function pickVariant(available: VariantId[], preferred: VariantId, group: VariantGroup): VariantId | null {
  if (available.length === 0) return null;
  if (available.includes(preferred)) return preferred;
  const fallback = GROUP_FALLBACK[group];
  return available.includes(fallback) ? fallback : (available[0] ?? null);
}

export function pickFramework(available: FrameworkId[], preferred: FrameworkId): FrameworkId | null {
  return pickVariant(available, preferred, 'framework') as FrameworkId | null;
}
