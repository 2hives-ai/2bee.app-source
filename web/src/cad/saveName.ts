// The name the Save box starts with (founder 2026-11-12: "when I click save in the cad automatically add a name for
// the design (prefill)").
//
// Order: the design's own title (the card it was opened from) -> the file name -> the first comment line of the
// source -> "Design <date>".
//
// Since 2026-12-01 (founder: *"Saved · CNC limit switch bracket (cnc_limit_switch_bracket_z) 6" became just
// version 6?"*) a save over the name of the SAME design makes a new version (`store.ts::saveCadModel`), so the
// prefill keeps that name ({@link prefillName}). A taken name that holds something else (a drawing file, or a
// model of another design) still gets " 2", " 3", ...: making it a version of an unrelated record is not what the
// person meant. {@link findCopyGroups} finds the numbered copies the old rule left behind, for the merge offer.

import { isCadRecord } from './record';

const MAX = 120;

function tidy(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, MAX).trim();
}

/** `2bee_household/pot_saucer_18cm_3d.scad` -> `Pot saucer 18cm 3d`. */
export function nameFromPath(path: string): string {
  const base = path.split('/').pop() ?? '';
  const words = base.replace(/\.scad$/i, '').replace(/[_-]+/g, ' ').trim();
  return words ? tidy(words.charAt(0).toUpperCase() + words.slice(1)) : '';
}

/** The first `//` comment line, without a leading file name such as `foo.scad —`. */
export function nameFromSource(source: string): string {
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (!line.startsWith('//')) return '';
    const text = line.replace(/^\/\/+\s*/, '').replace(/^[\w.-]+\.scad\s*[—–:-]\s*/i, '');
    if (text) return tidy(text.replace(/[.;:,]+$/, ''));
  }
  return '';
}

export function suggestSaveName(o: { savedName: string | null; title?: string | null; path?: string; source?: string; now?: Date }): string {
  if (o.savedName) return o.savedName;
  const d = o.now ?? new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    tidy(o.title ?? '') ||
    nameFromPath(o.path ?? '') ||
    nameFromSource(o.source ?? '') ||
    `Design ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`
  );
}

/** `base` if free, else the first free `base 2`, `base 3`, ... */
export function uniqueName(base: string, taken: readonly string[]): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  for (let i = 2; ; i++) {
    const tail = ` ${i}`;
    const n = base.slice(0, MAX - tail.length) + tail;
    if (!set.has(n)) return n;
  }
}

/** One saved row, as `store.ts::list('drawings')` returns it. */
export interface SavedRow {
  name: string;
  saved_at: number;
  data: unknown;
}

function cadPath(data: unknown): string | undefined {
  return isCadRecord(data) && typeof data.cad.path === 'string' && data.cad.path ? data.cad.path : undefined;
}

/**
 * The name the Save box starts with, given the saved list.
 *
 * `suggestion` itself when it is free, or when it holds a 2bee.cad model of the same design: saving then makes the
 * next version of it. "Same design" is the same library path, or a record saved without one (every record saved
 * before 2026-12-01, and any design that imports nothing). Otherwise the first free `suggestion N`.
 */
export function prefillName(suggestion: string, rows: readonly SavedRow[], path?: string): string {
  const hit = rows.find((r) => r.name === suggestion);
  if (!hit) return suggestion;
  const p = cadPath(hit.data);
  if (isCadRecord(hit.data) && (!p || !path || p === path)) return suggestion;
  return uniqueName(suggestion, rows.map((r) => r.name));
}

/** Saved copies of one design, as the old " 2", " 3", ... rule left them. `names` is base first, then by number. */
export interface CopyGroup {
  base: string;
  names: string[];
}

const COPY_RE = /^(.+) ([2-9]|[1-9]\d+)$/;

/**
 * Groups of saved 2bee.cad models whose names are `base`, `base 2`, `base 3`, ... (at least two of them).
 *
 * ⚠ A NAME PATTERN, NOT PROOF. `Shelf 2` may be a different design someone named on purpose; the merge is OFFERED
 * with every name listed and runs only when the person confirms. Two guards narrow it: a drawing file is never
 * part of a group (and a base name that holds one drops the group), and a group whose records carry different
 * library paths is not offered, because those are different designs.
 */
export function findCopyGroups(rows: readonly SavedRow[]): CopyGroup[] {
  const byName = new Map(rows.map((r) => [r.name, r]));
  const groups = new Map<string, { n: number; name: string }[]>();
  for (const r of rows) {
    const m = COPY_RE.exec(r.name);
    if (!m || !isCadRecord(r.data)) continue;
    const list = groups.get(m[1]) ?? [];
    list.push({ n: Number(m[2]), name: r.name });
    groups.set(m[1], list);
  }
  const out: CopyGroup[] = [];
  for (const [base, copies] of groups) {
    const b = byName.get(base);
    if (b && !isCadRecord(b.data)) continue;
    const names = [...(b ? [base] : []), ...copies.sort((x, y) => x.n - y.n).map((c) => c.name)];
    if (names.length < 2) continue;
    const paths = new Set(names.map((n) => cadPath(byName.get(n)!.data)).filter((p): p is string => !!p));
    if (paths.size > 1) continue;
    out.push({ base, names });
  }
  return out.sort((a, b) => a.base.localeCompare(b.base));
}
