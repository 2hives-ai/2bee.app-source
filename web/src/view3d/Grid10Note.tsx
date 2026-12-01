/**
 * The words that go with the 10 mm floor grid (`grid10.ts`): a small square and
 * "10 mm grid", in a corner of a 3D view. Founder 2026-12-01: *"In all 3d canvas
 * show 10mm to able to reference how big is the object"*.
 *
 * Text only: no button, no toggle (founder: *"simple as possible, no extra
 * buttons"*). Styles are inline and use the theme's custom properties with
 * fallbacks, because the views that use it live on pages with different
 * stylesheets (the app's `styles.css`, `print3d.html`'s brand tokens), and a node
 * test cannot load a `.css` import. Each caller places it (`style`), because each
 * view already has things in some of its corners.
 */
import type { CSSProperties } from 'react';
import { GRID10_TEXT, GRID10_TITLE } from './grid10';

const BASE: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  padding: '1px 6px',
  borderRadius: 'var(--radius, 4px)',
  background: 'color-mix(in srgb, var(--panel, var(--color-bg-card, #ffffff)) 80%, transparent)',
  color: 'var(--muted, var(--color-text-muted, #777777))',
  font: '11px/1.4 var(--font-primary, inherit)',
  whiteSpace: 'nowrap',
  pointerEvents: 'none',
  userSelect: 'none',
};

const SQUARE: CSSProperties = {
  display: 'inline-block',
  width: 8,
  height: 8,
  border: '1px solid currentColor',
  boxSizing: 'border-box',
};

/** Bottom-right of a positioned view: the corner most views leave free. */
export const GRID10_CORNER: CSSProperties = { position: 'absolute', right: 10, bottom: 8, zIndex: 1 };

export function Grid10Note({ style, testid = 'grid10-note' }: { style?: CSSProperties; testid?: string }) {
  return (
    <span data-testid={testid} title={GRID10_TITLE} style={{ ...BASE, ...style }}>
      <i aria-hidden="true" style={SQUARE} />
      {GRID10_TEXT}
    </span>
  );
}
