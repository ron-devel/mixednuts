/** The branch the real site is built from. */
export const PRODUCTION = 'main';

/**
 * What kind of trial a build is, as a word to show after "mixednuts"; empty for the real site.
 * - `named` (the build variable STAGE) wins: "production" or "none" forces the real site, any other word is shown as is.
 * - Otherwise a known branch other than `main` is "Staging".
 * - An unknown branch (no git, a detached checkout "HEAD") counts as the real site, so it is never marked by mistake.
 */
export function stageOf(branch, named) {
  const said = (named ?? '').trim();
  if (/^(production|prod|none|off)$/i.test(said)) return '';
  if (said) return said;
  if (branch && branch !== PRODUCTION && branch !== 'HEAD') return 'Staging';
  return '';
}

/** The version in a few signs: "v12 · 2026-12-06 · abc1234"; parts not known are left out. */
export function versionOf({ number, date, sha }) {
  return [number ? `v${number}` : '', date, sha].filter(Boolean).join(' · ');
}
