#!/usr/bin/env node
// Rebuild hms_en_20P.json.gz: Bambu's HMS message table for the X2D (serial prefix 20P), from Bambu Studio's
// bundled resource resources/hms/hms_en_20P.json (AGPL-3.0, github.com/bambulab/BambuStudio). Founder 2026-12-01:
// "refresh the HMS table from latest Bambu Studio too".
//
// 🔴 STUDIO ONLY, BY LEGAL RULING (2026-12-01, handover/2bee_app/_done/
// 2026-12-01-14-20-05-legal-hms-online-texts-ruling-studio-only-in-git.md). Bambu's newer ONLINE table (the one
// Studio downloads at run time) carries no licence, so its texts never go into git, the web bundle or a release.
// The bridge overlays them at run time only (bridge.mjs loadOnlineHms, cached outside the repository). Do not add
// an online source to this script.
//
// Usage:
//   node build-hms-table.mjs                    # fetch the resource from BambuStudio master, write the .gz here
//   node build-hms-table.mjs --studio a.json    # from a file already downloaded
// Exit: 0 written · 1 the source could not be read or had no entries (nothing written) · 2 bad invocation.

import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const STUDIO_URL = 'https://raw.githubusercontent.com/bambulab/BambuStudio/master/resources/hms/hms_en_20P.json';
const OUT = new URL('./hms_en_20P.json.gz', import.meta.url);

const args = process.argv.slice(2);
let file = null;
if (args.length) {
  if (args.length !== 2 || args[0] !== '--studio') {
    process.stderr.write(`usage: node build-hms-table.mjs [--studio <file>]\n`);
    process.exit(2);
  }
  file = args[1];
}

/** `{ ecode: intro }` for one table kind, upper-case keys, empty texts dropped. */
function texts(doc, kind) {
  const list = doc?.data?.[kind]?.en;
  if (!Array.isArray(list)) throw new Error(`no data.${kind}.en list`);
  const out = {};
  for (const e of list) {
    const k = String(e?.ecode ?? '').toUpperCase();
    const t = typeof e?.intro === 'string' ? e.intro.trim() : '';
    if (/^[0-9A-F]+$/.test(k) && t) out[k] = t;
  }
  if (!Object.keys(out).length) throw new Error(`data.${kind}.en has no texts`);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

try {
  let studio;
  if (file) studio = JSON.parse(readFileSync(file, 'utf8'));
  else {
    const r = await fetch(STUDIO_URL, { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`${STUDIO_URL} answered ${r.status}`);
    studio = await r.json();
  }
  const doc = {
    error: texts(studio, 'device_error'),
    hms: texts(studio, 'device_hms'),
    source: `bambulab/BambuStudio master resources/hms/hms_en_20P.json (AGPL-3.0), built ${new Date().toISOString().slice(0, 10)} by build-hms-table.mjs; 20P = the X2D serial prefix (resources/printers/N6.json sn_prefix)`,
    ver: Number(studio.ver) || null,
  };
  writeFileSync(OUT, gzipSync(Buffer.from(JSON.stringify(doc))));
  process.stdout.write(`hms ${Object.keys(doc.hms).length} · error ${Object.keys(doc.error).length} · ver ${doc.ver}\nwrote ${OUT.pathname}\n`);
} catch (e) {
  process.stderr.write(`NOT written: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
}
