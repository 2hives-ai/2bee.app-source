// The 10 mm floor grid of every 3D view (`src/view3d/grid10.ts`, `Grid10Note.tsx`).
//
// Founder 2026-12-01: "In all 3d canvas show 10mm to able to reference how big is
// the object, make the grid 10mmx10mm".
//
// WHAT RUNS HERE
// - The EMITTED geometry: the line positions in the BufferGeometry the views add
//   to their scenes, not the size or divisions that were asked for. Spacing is
//   measured from the vertices.
// - The rects that make a divisions-based grid look right are avoided on purpose
//   (a bed of 1225 mm, a part from 3.7 to 47.2 mm): there "size / divisions" and
//   "every multiple of 10" give different lines, so only the second passes.
// - The words, rendered with renderToStaticMarkup.
// - A census of the 3D views: every file in src/ that makes a `new THREE.Scene()`
//   draws this grid and shows the words, or is named below with the reason it
//   does not. A new 3D view that skips the grid turns this red.
//
// WHAT DOES NOT RUN HERE: no WebGL in node, so nothing here shows the grid is
// visible on screen, in front of or behind anything, in either theme.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as THREE from 'three';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  GRID10_TEXT,
  GRID_CELL_MM,
  GRID_MAX_CELLS,
  disposeGrid10,
  gridStops,
  makeGrid10,
  paintGrid10,
  snapOut,
} from '../src/view3d/grid10';
import { Grid10Note } from '../src/view3d/Grid10Note';

const SRC = join(import.meta.dirname, '..', 'src');

/** The x of every line parallel to Y, and the y of every line parallel to X, read off the vertices. */
function linesOf(g: THREE.Group, name: 'grid10-minor' | 'grid10-major') {
  const l = g.children.find((c) => c.name === name) as THREE.LineSegments | undefined;
  assert.ok(l, `${name} missing from the grid group`);
  const p = l.geometry.getAttribute('position');
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < p.count; i += 2) {
    const [ax, ay, az, bx, by, bz] = [p.getX(i), p.getY(i), p.getZ(i), p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)];
    assert.equal(az, 0, 'a grid vertex is off z = 0');
    assert.equal(bz, 0, 'a grid vertex is off z = 0');
    if (ax === bx) xs.push(ax);
    else if (ay === by) ys.push(ay);
    else assert.fail(`a grid line is diagonal: (${ax},${ay}) to (${bx},${by})`);
  }
  return { xs, ys };
}

function allLines(g: THREE.Group) {
  const a = linesOf(g, 'grid10-minor');
  const b = linesOf(g, 'grid10-major');
  return {
    xs: [...a.xs, ...b.xs].sort((p, q) => p - q),
    ys: [...a.ys, ...b.ys].sort((p, q) => p - q),
    majorXs: b.xs.sort((p, q) => p - q),
  };
}

function gaps(v: number[]): number[] {
  return v.slice(1).map((x, i) => x - v[i]);
}

test('the cell is 10 mm', () => {
  assert.equal(GRID_CELL_MM, 10);
});

test('a 1225 x 600 bed: lines every 10 mm from 0, none past the edge, 100 mm lines stronger', () => {
  const g = makeGrid10({ x0: 0, y0: 0, x1: 1225, y1: 600 }, 0xff0000, 0x00ff00);
  const { xs, ys, majorXs } = allLines(g);
  assert.equal(xs[0], 0);
  assert.equal(xs.at(-1), 1220, 'a line was drawn past the 1225 mm edge, or the last one is missing');
  assert.equal(xs.length, 123);
  assert.deepEqual([...new Set(gaps(xs))], [10], 'the X lines are not all 10 mm apart');
  assert.equal(ys.length, 61);
  assert.deepEqual([...new Set(gaps(ys))], [10], 'the Y lines are not all 10 mm apart');
  assert.deepEqual(majorXs, [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200]);
  disposeGrid10(g);
});

test('lines sit on whole multiples of 10 of the frame, not on fractions of the rect', () => {
  // A size/divisions grid over 3.7..47.2 would put lines at 3.7, 14.575, ...; this one at 10, 20, 30, 40.
  const g = makeGrid10({ x0: 3.7, y0: -47.2, x1: 47.2, y1: -3.7 }, 0, 0);
  const { xs, ys } = allLines(g);
  assert.deepEqual(xs, [10, 20, 30, 40]);
  assert.deepEqual(ys, [-40, -30, -20, -10]);
});

test('snapOut grows to whole cells, with the margin, and is not fooled by float noise', () => {
  assert.deepEqual(snapOut({ x0: 3.7, y0: -0.4, x1: 47.2, y1: 9.99 }), { x0: 0, y0: -10, x1: 50, y1: 10 });
  assert.deepEqual(snapOut({ x0: 0, y0: 0, x1: 100, y1: 40 }, 10), { x0: -10, y0: -10, x1: 110, y1: 50 });
  // 0.1 + 0.2 is 0.30000000000000004; ten of them must not become a whole extra cell.
  assert.deepEqual(snapOut({ x0: 0, y0: 0, x1: (0.1 + 0.2) * 100, y1: 30 }), { x0: 0, y0: 0, x1: 30, y1: 30 });
});

test('a rect past the cap is cut down around its centre, and the squares stay 10 mm', () => {
  const stops = gridStops(0, 50_000);
  assert.ok(stops.length <= GRID_MAX_CELLS + 1, `${stops.length} lines on one side`);
  assert.deepEqual([...new Set(gaps(stops.map((s) => s.at)))], [10], 'the cap changed the cell size');
  assert.equal(stops[0].at, 15_000);
  assert.equal(stops.at(-1)!.at, 35_000);
  assert.deepEqual(gridStops(NaN, 10), []);
});

test('paintGrid10 recolours both line sets in place', () => {
  const g = makeGrid10({ x0: 0, y0: 0, x1: 200, y1: 200 }, 0x000000, 0x000000);
  paintGrid10(g, 0xff0000, 0x00ff00);
  const col = (n: string) => ((g.children.find((c) => c.name === n) as THREE.LineSegments).material as THREE.LineBasicMaterial).color.getHex();
  assert.equal(col('grid10-major'), 0xff0000);
  assert.equal(col('grid10-minor'), 0x00ff00);
});

test('the grid is not pickable', () => {
  const g = makeGrid10({ x0: -50, y0: -50, x1: 50, y1: 50 }, 0, 0);
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 100), new THREE.Vector3(0, 0, -1));
  ray.params.Line.threshold = 5;
  assert.deepEqual(ray.intersectObject(g, true), []);
});

test('the words say 10 mm', () => {
  const html = renderToStaticMarkup(createElement(Grid10Note, { testid: 'n' }));
  assert.match(html, /data-testid="n"/);
  assert.ok(html.includes(GRID10_TEXT), html);
  assert.match(GRID10_TEXT, /\b10 mm\b/);
});

/* ── Census: every 3D view draws the grid and shows the words ─────────────── */

/** 3D views that do NOT get the grid, and why. A file here is a decision, not an oversight. */
const NO_GRID: Record<string, string> = {
  'shop-setup/Measure3D.tsx':
    'illustrations in arbitrary scene units (measureSpec.ts: "units are arbitrary scene units", not to scale); a 10 mm grid would state a scale the picture does not have',
};

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

test('every file that makes a THREE.Scene draws the 10 mm grid and shows its words', () => {
  const views = walk(SRC).filter((p) => /new THREE\.Scene\(\)/.test(readFileSync(p, 'utf8')));
  assert.ok(views.length >= 9, `only ${views.length} 3D views found; the census has gone blind`);
  const missing: string[] = [];
  for (const p of views) {
    const rel = relative(SRC, p);
    if (NO_GRID[rel]) continue;
    const src = readFileSync(p, 'utf8');
    if (!/\bmakeGrid10\(/.test(src)) missing.push(`${rel}: no makeGrid10()`);
    if (!/<Grid10Note\b/.test(src)) missing.push(`${rel}: no <Grid10Note>`);
    if (/new THREE\.GridHelper\(/.test(src)) missing.push(`${rel}: still builds a THREE.GridHelper`);
  }
  assert.deepEqual(missing, []);
  for (const rel of Object.keys(NO_GRID)) {
    assert.ok(views.some((p) => relative(SRC, p) === rel), `${rel} is exempt but no longer makes a scene: drop the exemption`);
  }
});
