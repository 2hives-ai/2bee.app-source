// The "Files" line under the cad toolbar (founder 2026-11-30: "where can I see the file(s) I am working on?").
//
// Why it exists: cnc_limit_switch_y_mount_3d.scad draws nothing itself; it calls limit_switch_bracket() from
// cnc_limit_switch_bracket_3d.scad. The AI can edit only the open file, so eight asks in a row came back with the
// same 48 x 163 x 39.5 mm and nothing on screen said which file the walls were in. This line names the open file,
// every file it reads through use/include, and which of them hold the drawing, with one click to open that file.
//
// WHAT "DRAWS" MEANS HERE, AND ITS LIMIT: a file "draws" when, with comments stripped, it contains a solid
// primitive or an extrusion (cube, sphere, cylinder, polyhedron, linear_extrude, rotate_extrude, import, surface,
// text, polygon, circle, square). It is a text test, not an evaluation: a file that defines such a module but whose
// module is never called is still marked, and a module called through another file's wrapper is credited to the file
// that holds the primitive. It answers "where would I edit the walls", not "which lines produced this triangle".

import type { ReactElement } from 'react';

const PRIMITIVE = /\b(cube|sphere|cylinder|polyhedron|linear_extrude|rotate_extrude|import|surface|text|polygon|circle|square)\s*\(/;

/** Source with // and /* *\/ comments and string literals removed (so a primitive named in a comment does not count). */
export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ').replace(/"(?:\\.|[^"\\])*"/g, '""');
}

export function drawsItself(src: string): boolean {
  return PRIMITIVE.test(stripComments(src));
}

export interface DesignFiles {
  open: { path: string; draws: boolean };
  used: { path: string; draws: boolean; present: boolean }[];
}

/** `reads` = the resolved paths the parse read (LibraryHost.reads), in read order; `files` = the design's library. */
export function designFiles(openPath: string, openSrc: string, reads: readonly string[], files: ReadonlyMap<string, string>): DesignFiles {
  const used = [...new Set(reads)].filter((p) => p !== openPath).map((p) => {
    const s = files.get(p);
    return { path: p, draws: s !== undefined && drawsItself(s), present: s !== undefined };
  });
  return { open: { path: openPath, draws: drawsItself(openSrc) }, used };
}

const base = (p: string) => p.split('/').pop() || p;

export function FilesLine(p: { files: DesignFiles; onOpen: (path: string) => void }): ReactElement | null {
  const { open, used } = p.files;
  if (!open.path && !used.length) return null;
  const drawers = used.filter((u) => u.draws);
  return (
    <div className="note" data-testid="cad-files" style={{ margin: '0 0 8px', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'baseline' }}>
      <strong>Files:</strong>
      <span title={open.path} data-testid="cad-files-open">
        {open.path || 'unsaved design'} (open{open.draws ? ', draws' : ''})
      </span>
      {used.map((u) => (
        <button
          key={u.path}
          type="button"
          className="linkish"
          data-testid="cad-files-used"
          disabled={!u.present}
          title={u.present ? `Open ${u.path} to edit it here` : `${u.path} was not read`}
          onClick={() => p.onOpen(u.path)}
        >
          {base(u.path)}
          {u.draws ? ' (draws)' : ''}
        </button>
      ))}
      {!open.draws && drawers.length > 0 && (
        <span className="warn" data-testid="cad-files-hint">
          This file draws nothing itself: the part is drawn in {drawers.map((d) => base(d.path)).join(', ')}. Edits to the shape go there; click it to open it.
        </span>
      )}
    </div>
  );
}
