// The name a plate gets on the printer (founder 2026-12-19: "make a meaningful name of the file as on the printer
// I can see the file names").
//
// The X2D lists its files by name, so the name says what is on the plate: the parts (with how many copies), the
// filament, and which plate when the job has more than one. Example: `gutter_clip_x4_ASA`,
// `gutter_clip_x2-star_plate_PLA_plate2of3`.
//
// The printer bridge still owns the final name: it keeps [A-Za-z0-9_-] only, cuts it to 64 characters and adds
// the first 8 hex of the G-code's MD5 (`remoteName` in tools/printer-bridge/bridge.mjs). That suffix is what
// keeps two different slices of the same parts apart, so this name does not need to.

/** At most this many characters before the bridge adds its suffix (the printer screen cuts long names). */
export const NAME_MAX = 48;

/** A part's file name without the extension, the `_3d` process suffix and the `2bee_` prefix, in [A-Za-z0-9_]. */
export function partLabel(fileName: string): string {
  let s = String(fileName).replace(/\.(stl|3mf|obj|step|stp)$/i, '');
  s = s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  s = s.replace(/^2bee_/i, '').replace(/_3d(?=$|_part\d+$)/i, '');
  return s || 'part';
}

/**
 * The file name (without extension or hash) for one plate.
 * `parts`: the file name of every object on the plate, one entry per copy.
 * `types`: the filament type per filament in the G-code (repeats are folded).
 */
export function plateFileName(args: { parts: readonly string[]; types: readonly string[]; plate: number | null; plates: number }): string {
  const counts = new Map<string, number>();
  for (const p of args.parts) {
    const k = partLabel(p);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const items = [...counts].map(([k, n]) => (n > 1 ? `${k}_x${n}` : k));
  const types = [...new Set(args.types.filter(Boolean).map((t) => t.replace(/[^A-Za-z0-9]+/g, '')))].filter(Boolean);
  const tail = [types.join('-'), args.plates > 1 && args.plate ? `plate${args.plate}of${args.plates}` : ''].filter(Boolean).join('_');
  const room = NAME_MAX - (tail ? tail.length + 1 : 0);

  // As many parts as fit, then "and_N_more" for the rest.
  let head = '';
  for (let i = 0; i < items.length; i++) {
    const more = items.length - i - 1;
    const next = head ? `${head}-${items[i]}` : items[i];
    const withMore = more ? `${next}-and_${more}_more` : next;
    if (withMore.length <= room || !head) {
      head = next;
      continue;
    }
    head = `${head}-and_${items.length - i}_more`;
    break;
  }
  if (!head) head = 'plate';
  head = head.slice(0, Math.max(8, room));
  return [head, tail].filter(Boolean).join('_').slice(0, NAME_MAX);
}
