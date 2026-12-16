// 2bee.cad stage 2 — the 3D preview.
//
// 🔴 THE ONE RULE THIS FILE EXISTS TO KEEP. A viewport is the most persuasive
// artefact this lane produces: a shaded solid looks finished in a way a scene
// tree never does, and the person looking at it is deciding whether to cut it.
// So everything the kernel could not establish is stated ON THE PICTURE, and
// anything that would have to be guessed is not drawn at all:
//
//   · A part whose audit is not `closed` is drawn in the ERROR colour with its
//     wireframe over it, so it cannot be mistaken for a clean solid at a glance,
//     and the verdict is named in the overlay. It is deliberately NOT drawn in
//     the normal material and quietly listed in a panel somewhere.
//   · A refused construct is drawn as NOTHING — no ghost, no outline, no
//     placeholder. A refused `difference()` does not get its operands drawn:
//     that would show material the source says was removed. The mesher's own
//     `trustDetail` — printed here whenever the verdict is not clean — is what
//     says the picture is a SUBSET of the model, and it carries the count.
//     ⚠ The ITEMISED list is the console pane's, and the number of rows it
//     holds is on the dock tab's badge, which is visible whatever pane is
//     showing. This surface no longer repeats either.
//   · A 2D shape is drawn as a zero-thickness plate in a muted colour, labelled
//     2D, and casts no shadow. Giving it a thickness would invent an extrusion
//     the source never wrote.
//   · While the source has changed and the mesh has not caught up, the whole
//     viewport is marked STALE and dimmed. An out-of-date picture presented as
//     current is the same lie as a wrong one, arriving more slowly.
//
// House style: `MeshStandardMaterial` with `flatShading`, low-poly, real
// shadows. Every colour is RESOLVED at runtime from the brand tokens through a
// hidden probe element — the same mechanism `Viewport.tsx` uses and for the same
// reason: `web/src/styles.css` keeps no palette of its own, so a hex literal
// here would be a second copy of a value this app deliberately stopped holding.

import { pickLeaf, type MeshLeaf } from './mesh';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { dragMode } from '../view3d/mouse';
import { disposeGrid10, makeGrid10, paintGrid10, snapOut } from '../view3d/grid10';
import { Grid10Note } from '../view3d/Grid10Note';
import type { MeshPart, MeshResult } from './mesh';
import {
  AXES,
  AXIS_DIRECTION,
  TICK_DIRECTION,
  rulerPlan,
  rulerSignature,
  type RulerPlan,
} from './rulers';
import {
  CAMERA_FOV_DEG,
  orthoFrustum,
  worldPerPixel,
  type Projection,
  zoomTowardCursor,
} from '../projection';
// 🔴 THE GL GUARD AND THE ABSENCE PANEL ARE SHARED WITH THE CNC VIEWPORT, ON
// PURPOSE. There are exactly two `WebGLRenderer` construction sites in this app
// and both fail the same way — an exception out of an effect blanks the whole
// tree — so a fix that lived in one file would be half a fix, and two copies of
// the same sentence would be two sentences to keep true.
// ⚠ It lives in `Viewport.tsx` rather than in a module of its own because that
// was the boundary of the change that added it; a later pass may well want it
// somewhere neutral, and nothing here depends on where it sits.
import { GlUnavailable, tryRenderer } from '../Viewport';
import { NAMED_VIEWS, gizmoAxes, viewForAxis, viewTitle, type ViewName } from './gizmo';

/**
 * The origin triad's colours — X red, Y green, Z blue.
 *
 * 🔴 THIS IS A DELIBERATE COPY OF `Viewport.tsx`'s `AXIS_COLOR`, STATED RATHER
 * THAN AN ACCIDENT. That constant is module-private there and `Viewport.tsx` is
 * another lane's live file, so exporting it was not this change's to do. **Two
 * tabs disagreeing about which axis is Y is worse than neither having arrows**,
 * so the duplication is guarded: `tests/cad-camera-parity.test.ts` reads both
 * files and goes red if the six hex digits ever stop matching. If the two files
 * are ever free at the same time, this belongs in one module and the test
 * becomes an import.
 *
 * ⚠ The convention is not ours and is not a style choice: OpenSCAD's own
 * `showSmallaxes` uses (1,0,0) / (0,1,0) / (0,0,1) for X / Y / Z
 * (`src/glview/GLView.cc`), and so does every controller an operator has seen.
 * These are INSTRUMENT colours and stay outside the brand palette for the same
 * reason the move classes do — brand ruled instrument/safety colours out of
 * scope on purpose (2026-08-08).
 */
const AXIS_COLOR = { x: 0xd32f2f, y: 0x388e3c, z: 0x1976d2 };

/**
 * Where the camera is, as four numbers that survive a page refresh.
 *
 * 🔴 THE ZOOM IS ONE SCALAR AND IT IS `radius`, NOT A PROJECTION-SPECIFIC
 * NUMBER. `540bab9d66` established that at OpenSCAD's own source: there is one
 * `viewer_distance`, and the orthographic half-height is DERIVED from it
 * (`orthoHalfHeight`). Storing a frustum extent instead would be a second zoom
 * quantity that disagrees with the perspective one the moment either is
 * restored — which is the exact defect `projection.ts` exists to prevent. The
 * projection MODE is not in here either: it is the layout blob's, beside the
 * ruler toggles, where OpenSCAD keeps it too.
 *
 * ⚠ `target` IS THE ORBIT CENTRE, so restoring it restores what a pan did. It
 * is not `framing()`'s pivot — the two agree until the operator pans, and then
 * the pivot is what `Fit` would go back to and this is where they actually are.
 */
export interface CadCamera {
  /** Orbit azimuth, radians. */
  theta: number;
  /** Orbit elevation, radians, within the same band the drag handler clamps. */
  phi: number;
  /** THE zoom scalar — the orbit distance. See the note above. */
  radius: number;
  /** The orbit centre in world millimetres. */
  target: [number, number, number];
}

/**
 * Validate a camera that came back out of a store.
 *
 * 🔴 SAME RULE AS `readLayout` AND `readProjection`: a preference store going
 * bad may not put the viewport into a state nobody chose. Anything that is not
 * four finite numbers and a three-number target comes back `null`, which means
 * *"frame the model as usual"* — the behaviour of a browser that has never seen
 * this tab. A partial restore is not attempted: a camera with a good `radius`
 * and a `NaN` target is a black screen, and half a camera is not half a view.
 *
 * ⚠ `radius` AND `phi` ARE CLAMPED RATHER THAN REFUSED, because both have a
 * legitimate range this viewport already enforces on every gesture, and a value
 * one notch outside it is far more likely to be an old build's than an attack.
 * `theta` is not clamped: it is an angle and every real number is a direction.
 */
export function readCamera(v: unknown): CadCamera | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const c = v as Partial<CadCamera>;
  const t = c.target;
  if (!Array.isArray(t) || t.length !== 3) return null;
  const nums = [c.theta, c.phi, c.radius, ...t];
  if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  return {
    theta: c.theta as number,
    phi: Math.min(Math.PI - 0.05, Math.max(0.05, c.phi as number)),
    radius: Math.min(ZOOM_CLAMP.max, Math.max(ZOOM_CLAMP.min, c.radius as number)),
    target: [t[0] as number, t[1] as number, t[2] as number],
  };
}

export interface CadPreviewProps {
  result: MeshResult;
  /** The source has changed and this mesh is from the previous one. */
  stale: boolean;
  /**
   * The camera to open on, or `null` to frame the first model as usual.
   *
   * 🔴 READ EXACTLY ONCE, IN THE SETUP EFFECT, AND IT SUPPRESSES THE AUTOMATIC
   * FIT. Restoring a camera and then letting the first non-empty scene frame
   * itself would be a restore nobody can see — the founder would report the same
   * thing again and the code would look correct. So a seed sets `framedOnce`,
   * which is the one flag that automatic framing is gated on.
   *
   * ⚠ It is deliberately NOT a live prop. A camera pushed in on every render
   * would fight the operator's own orbit, which is the "viewport lurches under
   * your hands" defect this file has already fixed once for the mesh.
   */
  initialCamera?: CadCamera | null;
  /**
   * The camera moved. Debounced here, so a wheel spin is one call and not forty.
   *
   * ⚠ IT MUST NOT BE A `setState`. This fires from a pointer handler on a
   * surface whose whole interaction is dragging; a re-render per notch is the
   * thrash, not the storage. The caller is expected to write it somewhere and
   * return.
   */
  onCameraChange?: (camera: CadCamera) => void;
  /**
   * Give each SOLID part its own hue when the source states no colour (design
   * viewer, founder 2026-10-16: "open up in 3d in colored"). APPEARANCE ONLY, and
   * the viewer says so: a hue tells parts apart, it is not a material. A part
   * whose source chose a colour keeps it; an unsound part keeps the warning.
   */
  partHues?: boolean;
  /**
   * A plain click (no drag) on a part: which part, and where on it (founder
   * 2026-11-13: "point something on the object what is automatically put ... into
   * the AI assistant so I can refer to a specific item"). Absent = clicking does
   * nothing, as before. A click on empty space reports nothing; it never falls
   * back to a plane the way double-click re-centre does, because a reference to a
   * point that is not on the object would send the model a fake location.
   */
  onPickPart?: (pick: PartPick) => void;
  /**
   * Click-to-select (founder 2026-11-30: "highlights the whole cylinder, rectangle ... etc even I should able to
   * add/remove selection with ctrl"). A click selects the basic solid whose own surface the click is on
   * (`pickLeaf`), highlighted whole; Ctrl/Cmd+click adds or removes; a click on empty space clears. Called with the
   * full selection after every change. When the click matches no solid, `onPickPart` gets the point as before.
   */
  onSelectLeaves?: (leaves: MeshLeaf[]) => void;
  /**
   * DRAW A MARK FOR THE AI (founder 2026-12-16: *"able to draw on cad 2bee_app to reference for the ai
   * specific element (using mouse, right click and draw)"*). A right-CLICK (press and release, no drag)
   * turns draw mode on; while it is on, a left-drag draws a freehand mark; a right-click or Esc turns it
   * off. Right-DRAG still rotates (founder 2026-10-16, every 3D), so nothing else changes.
   * Each finished stroke is ray-cast against the parts and reported once. Only points ON a part count,
   * for the same reason a click on empty space reports nothing: a reference to a place that is not on
   * the object would send the model a fake location. A stroke that touches no part reports nothing and
   * says so on the view.
   */
  onDrawMark?: (mark: DrawMark) => void;
  /**
   * OpenSCAD's `view/showAxes`. Draws the origin cross AND the corner gizmo —
   * `GLView.cc:196`, `:225` and `:198` all gate on this one flag.
   */
  showAxes: boolean;
  /**
   * OpenSCAD's `view/showScaleProportional`. 🔴 A CHILD OF {@link showAxes}:
   * the renderer ANDs them (`GLView.cc:198`) and the menu disables this control
   * while axes are off (`MainWindow.cc:2761`). This component ANDs them too, so
   * a caller that lets the two disagree still cannot produce ticks with no axis
   * to sit on.
   */
  showScaleMarkers: boolean;
  /**
   * OpenSCAD's `view/orthogonalProjection`, as the word rather than as a bool.
   *
   * 🔴 REQUIRED, NOT OPTIONAL WITH A DEFAULT. A default here would let a caller
   * that forgot to wire the menu render a viewport that ignores the setting the
   * operator just changed — a control that looks live and reaches nothing. A
   * required prop makes that a red build at the one call site instead.
   *
   * ⚠ IT IS NOT A ZOOM. See `projection.ts`: this selects how the projection
   * matrix is built and touches no camera state. The orbit distance, the wheel,
   * the clamps, `Fit` and the ruler's decade are the same in both modes.
   */
  projection: Projection;
}

/**
 * 🔴 WHERE THE CAMERA ORBITS, AND HOW FAR AWAY IT SITS TO SEE THE WHOLE MODEL.
 *
 * Founder 2026-08-11: *"the center (mouse rotation) should be in the middle of
 * the base area"* — so the pivot is the bounding box's XY centre at **z = 0**,
 * not the box centre. What it WAS, measured before changing it: `frameScene`
 * took `centre`, the full three-axis midpoint of the bounds, so a 40 mm-tall box
 * standing on the bed orbited about a point 20 mm up in the air.
 *
 * 🔴 AND THE FRAMING RADIUS IS RE-DERIVED, NOT INHERITED. `span` used to be the
 * largest edge of the box, which is the right answer only while the camera looks
 * at the box's own centre. Moving the pivot down to z = 0 moves the model
 * off-centre in the view by exactly the height it stands, so the same radius no
 * longer contains it. This measures the half-extents **about the pivot** — which
 * makes the z half-extent `max(|z_max|, |z_min|)` rather than half the height —
 * so `Fit` still frames what the camera orbits. For a model already centred on
 * z = 0 the two agree exactly.
 *
 * 🔴 `null` IS THE WHOLE FALLBACK, AND IT IS THE ANSWER TO A REAL CASE. This tab
 * parses on every keystroke and a refusal cascade renders the tree minus every
 * subtree, so a scene can go momentarily empty in the middle of an edit — half a
 * typed `difference(`. `null` means **do not move the camera**: the caller keeps
 * the last framing it had. A pivot computed from empty bounds would be
 * `(0,0,0)` with an invented span, which is a camera move caused by a keystroke,
 * and is exactly the lurch this pivot change must not introduce.
 */
export interface SceneBounds {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}

export interface Framing {
  /** The orbit target. XY centre of the bounds, at z = 0. */
  pivot: [number, number, number];
  /** The largest full extent about that pivot. `frameScene` scales it. */
  span: number;
}

/**
 * 🔴 THE `&&` FROM `GLView.cc:198`, AS A FUNCTION SO IT CAN BE WATCHED GOING
 * RED.
 *
 * OpenSCAD renders its scale markers on `if (showaxes && showscale)`. Written
 * inline in a render loop that no harness can reach, this rule would be one
 * nothing asserts — and its failure is silent in the worst direction: ticks
 * drawn with no axis line under them, while the menu says the axes are off.
 */
export function rulersDrawn(showAxes: boolean, showScaleMarkers: boolean): boolean {
  return showAxes && showScaleMarkers;
}

export function framing(bounds: SceneBounds | null): Framing | null {
  if (!bounds) return null;
  const [ax, ay, az] = bounds.min;
  const [bx, by, bz] = bounds.max;
  if (![ax, ay, az, bx, by, bz].every((v) => Number.isFinite(v))) return null;

  const pivot: [number, number, number] = [(ax + bx) / 2, (ay + by) / 2, 0];
  /* Half-extents ABOUT THE PIVOT. X and Y reduce to half the box because the
   * pivot is their midpoint; Z does not, because the pivot is at zero and the
   * model may sit entirely above it. `Math.abs` on both ends rather than
   * `bz - 0`: a model built downward from the origin is the same problem
   * mirrored, and `bz` alone would be negative for it. */
  const half = Math.max(
    (bx - ax) / 2,
    (by - ay) / 2,
    Math.abs(bz),
    Math.abs(az),
  );
  return { pivot, span: Math.max(2 * half, 1) };
}

/** How a part is painted, decided by its audit and nothing else. */
type Paint = 'solid' | 'unsound' | 'flat';

function paintOf(p: MeshPart): Paint {
  if (p.dim === 2) return 'flat';
  return p.audit && p.audit.verdict === 'closed' ? 'solid' : 'unsound';
}

/**
 * 🔴 THE FLOOR UNDER A SOURCE-SPECIFIED ALPHA, AND WHY THERE IS ONE.
 *
 * This tab reserves ONE meaning for "you can see nothing here": the construct
 * was REFUSED and no geometry exists. `color("red", 0) cube(3)` still exports 12
 * facets in OpenSCAD — the solid is entirely there — so honouring alpha 0 to the
 * letter would draw a present part exactly as this file draws an absent one, and
 * the operator's only cue for the difference is a count in a panel.
 *
 * ⚠ IT IS A KNOWN, NAMED DIVERGENCE FROM OPENSCAD, not an oversight — OpenSCAD's
 * own preview does make an alpha-0 subtree invisible. Recorded in
 * `docs/audit/2026-08-11-scad-silent-divergence.md`.
 */
export const MIN_VISIBLE_OPACITY = 0.12;

/**
 * The corner gizmo's screen box, in CSS pixels — and the reason it is a shared
 * constant rather than two numbers.
 *
 * 🔴 THE BOTTOM-LEFT OF THIS CANVAS USED TO BE OCCUPIED, AND THE FIX IS NOW
 * STRUCTURAL RATHER THAN NUMERIC. `cad-preview-verdict` was a DOM overlay ON TOP
 * of the canvas at `left: 8, right: 8, bottom: 8`, present on every model — so a
 * gizmo drawn into the bottom-left of the WebGL surface rendered correctly and
 * was completely hidden behind it. The answer at the time was a shared
 * `GIZMO_CLEARANCE` that the box indented by, plus a test asserting the two
 * could not drift apart.
 *
 * ⚠ BOTH ARE GONE (2026-08-11, founder: *"remove cad-preview-verdict"*), AND
 * THEY WERE REMOVED TOGETHER RATHER THAN LEFT AS ORPHANS. **Every DOM overlay on
 * this picture is now anchored to the TOP**, so nothing can reach the
 * bottom-left corner at any pane size — a guarantee about the layout rather than
 * a number that has to keep matching another number. A constant and a test
 * guarding a collision that can no longer happen are the dead controls this lane
 * keeps filing, so the replacement assertion in
 * `tests/cad-camera-parity.test.ts` is on the PROPERTY: no overlay carries a
 * `bottom:`.
 */
export const GIZMO_BOX = { pad: 10, min: 56, max: 128 } as const;

/**
 * The wheel's zoom clamp, as data.
 *
 * 🔴 IT EXISTS BECAUSE {@link readCamera} HAS TO CLAMP THE SAME RANGE. A restored
 * camera comes out of a store anybody can edit, and a `radius` of `1e12` would
 * put the operator somewhere no gesture can reach — so the validator clamps. The
 * wheel handler keeps its literals (`tests/cad-camera-parity.test.ts` reads them
 * to prove the CAD clamp has not collapsed onto the machine-sized CNC one), so
 * this is a SECOND copy of two numbers, and a second copy with no guard is a
 * drift waiting for its first edit. `tests/cad-session.test.ts` reads the wheel
 * line out of this file and asserts it against these two fields.
 */
export const ZOOM_CLAMP = { min: 1, max: 200000 } as const;

/**
 * How long the camera must sit still before it is reported for storage.
 *
 * Long enough that one wheel spin or one drag is a single call; short enough
 * that a refresh a moment after letting go still restores where you were. The
 * mesh debounce next door is 250 ms for the same kind of reason.
 */
const CAMERA_SAVE_MS = 400;

/** How long the orbit-centre triad is on screen, in CSS pixels. */
const PIVOT_TRIAD_PX = 64;

/** A 2D plate's translucency, unchanged from before colour existed. */
const FLAT_OPACITY = 0.55;

/** What one part's material is, decided from the part and nothing else. */
export interface PartMaterial {
  /**
   * `#rrggbb` when the SOURCE said what colour this is; `null` when the theme
   * decides (which is every part that no `color()` covered, and every part the
   * rules below refuse to obey).
   */
  colour: string | null;
  opacity: number;
  transparent: boolean;
  /**
   * Non-null ⇒ the source stated a colour and it was deliberately NOT used.
   * The reason, so the overlay can say it rather than the picture quietly
   * disagreeing with the text the operator wrote.
   */
  overridden: 'unsound' | null;
}

const hex2 = (v: number): string =>
  Math.round(Math.min(1, Math.max(0, v)) * 255)
    .toString(16)
    .padStart(2, '0');

/**
 * A line of text as a camera-facing sprite, sized in WORLD units.
 *
 * 🔴 ONE WRITER, TWO CALLERS. The gizmo's X/Y/Z letters and the ruler's numbers
 * are the same problem — draw a glyph in a 3D scene that stays readable at any
 * orientation — and they were about to be two copies of the same forty lines.
 * The aspect ratio is measured from the 2D context rather than assumed, because
 * `-12.5` is four times as wide as `X` and a square sprite would squash it.
 *
 * ⚠ IT IS A SPRITE, WHERE OPENSCAD DRAWS HERSHEY VECTOR TEXT IN THE AXIS PLANE
 * (`GLView.cc:609 decodeMarkerValue`). A sprite always faces the viewer, so the
 * number is legible from every orbit position; OpenSCAD's lies flat and is read
 * edge-on from some. This is the CNC tab's approach and the one the corner gizmo
 * already uses, so it is also the one this app is consistent with.
 *
 * ⚠ The caller disposes. Every returned object is in `junk`.
 */
function glyphSprite(
  text: string,
  fill: string,
  size: number,
): { sprite: THREE.Sprite; junk: { dispose(): void }[] } {
  const cell = 128;
  const font = `bold ${Math.round(cell * 0.62)}px ui-sans-serif, system-ui, sans-serif`;
  const cv = document.createElement('canvas');
  const ctx2d = cv.getContext('2d');
  let ratio = 1;
  if (ctx2d) {
    ctx2d.font = font;
    cv.width = Math.ceil(Math.max(cell * 0.7, ctx2d.measureText(text).width + cell * 0.4));
    cv.height = cell;
    ratio = cv.width / cv.height;
    ctx2d.font = font; // sizing the canvas resets the 2d context
    ctx2d.textAlign = 'center';
    ctx2d.textBaseline = 'middle';
    ctx2d.lineWidth = Math.round(cell * 0.13);
    ctx2d.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx2d.strokeText(text, cv.width / 2, cv.height / 2);
    ctx2d.fillStyle = fill;
    ctx2d.fillText(text, cv.width / 2, cv.height / 2);
  } else {
    cv.width = cell;
    cv.height = cell;
  }
  const texture = new THREE.CanvasTexture(cv);
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(size * ratio, size, 1);
  return { sprite, junk: [texture, material] };
}

/**
 * The SHAPE of an axis arrow, as multiples of its own length. Never a position.
 *
 * 🔴 THE PLACEMENT RULE IS DELIBERATELY NOT IN HERE, and that is the whole
 * reason this is a form and not a component. The two tabs' z = 0 mean different
 * things: in the CNC scene it is the DECLARED work zero (`ZDatum` —
 * workpiece top or spoilboard top), and here it is OpenSCAD's world origin,
 * which is not a datum at all. A shared thing that carried a placement would
 * carry one tab's datum into the other, one level up where it is harder to see.
 * So the caller says where; this says what it looks like.
 *
 * ⚠ PREMISE CORRECTED 2026-08-11, CONCLUSION UNCHANGED. This paragraph used to
 * say `Viewport.tsx` lifts its triad to `aZ = 0.4`. It no longer does —
 * `37bdb0bc6d` removed the lift after measuring it at 0.23px in the view the
 * founder was actually looking at, i.e. it was never what he saw (*"the xyz
 * arros center seems on top of the workpeace"*; the geometry was, and `ZDatum`
 * is the fix). The lift is gone, the reason to keep placement out of a shared
 * form is not: it was never about that particular 0.4mm.
 */
export interface TriadForm {
  /** Arrowhead radius, ×length. */
  coneRadius: number;
  /** Arrowhead height, ×length. */
  coneHeight: number;
  coneSegments: number;
  /** Where the letter hangs, ×length from the arrow's root. */
  labelAt: number;
  /** Letter height, ×length. */
  labelSize: number;
}

/**
 * 🔴 THE CNC TAB'S ARROW, TRANSCRIBED — founder 2026-08-11: *"have the same xyz
 * arrow in 2bee.cad what already exists in 2bee.cnc"*.
 *
 * Read off `Viewport.tsx`'s `arrow()`: `ConeGeometry(len * 0.05, len * 0.17,
 * 10)`, the letter at `to + dir * len * 0.22` (so `1.22` from the root) at
 * `aLen * 0.3`.
 *
 * ⚠ IT IS A COPY, STATED, FOR THE SAME REASON {@link AXIS_COLOR} IS. A genuinely
 * shared component would have to live in a module both files import, and
 * `Viewport.tsx` is another lane's live file that this change may not edit — so
 * the guard is the one this lane already uses: `tests/cad-camera-parity.test.ts`
 * reads BOTH files and goes red if either set of ratios moves. If the two files
 * are ever free at the same time, this belongs in one module and that test
 * becomes an import.
 */
export const CNC_TRIAD_FORM: TriadForm = {
  coneRadius: 0.05,
  coneHeight: 0.17,
  coneSegments: 10,
  labelAt: 1.22,
  labelSize: 0.3,
};

/**
 * The corner gizmo's own, chunkier, proportions — and they are NOT unified with
 * {@link CNC_TRIAD_FORM} on purpose.
 *
 * ⚠ The gizmo is drawn into a box of 56–128 CSS pixels. A 0.05-radius shaft that
 * reads correctly on a 400-pixel-wide instrument is a hairline at 56, and an
 * orientation indicator nobody can see is the same as no indicator. Only the
 * PIVOT triad has to match the CNC tab — that is what the founder asked for —
 * and it does. Unifying these numbers for tidiness would trade a legible gizmo
 * for a consistent-looking table.
 */
/**
 * One shaft, one arrowhead, one letter — the single writer for both triads in
 * this file.
 *
 * ⚠ EVERY ARROW IS ONE UNIT LONG AND ROOTED AT ITS PARENT'S ZERO. Size and
 * position are the parent group's, which is what lets the same code be a
 * screen-fixed gizmo in one place and a world-space marker that tracks the orbit
 * centre in another, with no branch and no second copy.
 *
 * ⚠ The caller disposes; everything allocated is handed to `keep`.
 */
function axisArrow(opts: {
  dir: THREE.Vector3;
  colour: number;
  label: string;
  form: TriadForm;
  into: THREE.Object3D;
  keep: (x: { dispose(): void }) => void;
  /** False ⇒ drawn through the model. See the callers; both say why. */
  depthTest: boolean;
}): void {
  const { dir, colour, label, form, into, keep, depthTest } = opts;
  const from = new THREE.Vector3(0, 0, 0);
  const to = from.clone().add(dir);

  const shaftGeo = new THREE.BufferGeometry().setFromPoints([from, to]);
  const shaftMat = new THREE.LineBasicMaterial({ color: colour, depthTest, depthWrite: depthTest });
  keep(shaftGeo);
  keep(shaftMat);
  into.add(new THREE.Line(shaftGeo, shaftMat));

  const coneGeo = new THREE.ConeGeometry(form.coneRadius, form.coneHeight, form.coneSegments);
  // Flat-shaded and emissive so the head reads as one instrument colour whatever
  // the key light is doing, rather than as a lit object whose hue depends on
  // where the operator has orbited to.
  const coneMat = new THREE.MeshStandardMaterial({
    color: colour,
    emissive: colour,
    emissiveIntensity: 0.85,
    flatShading: true,
    roughness: 1,
    metalness: 0,
    depthTest,
    depthWrite: depthTest,
  });
  keep(coneGeo);
  keep(coneMat);
  const tip = new THREE.Mesh(coneGeo, coneMat);
  // `ConeGeometry` points along +Y; turn that onto the axis being drawn.
  tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  tip.position.copy(to);
  into.add(tip);

  const made = glyphSprite(label, `#${colour.toString(16).padStart(6, '0')}`, form.labelSize);
  for (const j of made.junk) keep(j);
  made.sprite.position.copy(dir.clone().multiplyScalar(form.labelAt));
  made.sprite.material.depthTest = depthTest;
  made.sprite.material.depthWrite = depthTest;
  into.add(made.sprite);
}

/**
 * 🔴 EXTRACTED FROM THE `useEffect` ON PURPOSE, AND THIS IS THE SECOND TIME THIS
 * FILE HAS HAD TO LEARN IT. `CadPreview` builds its scene inside an effect, and
 * `renderToStaticMarkup` runs no effects — so a colour rule written inline in
 * that effect would be a rule NOTHING IN THE HARNESS COULD REACH, on a surface
 * whose whole job is to be persuasive. Every decision about what a part looks
 * like is taken here, by a pure function over one part.
 *
 * THE TWO PLACES THE SOURCE IS OVERRULED, both deliberate:
 *
 *   1. AN UNSOUND PART IS ALWAYS THE ERROR COLOUR, FULLY OPAQUE. A model whose
 *      audit is not `closed` is meant to be the loudest thing on screen, and a
 *      `color()` in the source must not be able to turn that off — accidentally
 *      or otherwise. `overridden` carries the fact out so the overlay says it.
 *   2. ALPHA IS FLOORED AT {@link MIN_VISIBLE_OPACITY}. See its note.
 *
 * ⚠ WHAT IS NOT DECIDED HERE: transparency SORTING. three.js orders transparent
 * objects back-to-front per OBJECT, not per triangle, so a concave translucent
 * part can show its own far faces in front of its near ones. That is a real
 * artefact of drawing translucency this way and is recorded in the audit rather
 * than left for someone to discover and read as a geometry fault.
 */
export function materialFor(p: MeshPart): PartMaterial {
  const paint = paintOf(p);
  const rgb = p.colour?.rgb ?? null;

  if (paint === 'unsound') {
    return { colour: null, opacity: 1, transparent: false, overridden: rgb ? 'unsound' : null };
  }

  const base = paint === 'flat' ? FLAT_OPACITY : 1;
  const stated = p.colour?.alpha ?? null;
  const opacity =
    stated === null ? base : Math.min(base, Math.max(MIN_VISIBLE_OPACITY, Math.min(1, stated)));

  return {
    colour: rgb ? `#${hex2(rgb[0])}${hex2(rgb[1])}${hex2(rgb[2])}` : null,
    opacity,
    transparent: opacity < 1,
    overridden: null,
  };
}

/**
 * Parse whatever `getComputedStyle` hands back into a THREE.Color.
 *
 * 🔴 `THREE.Color.setStyle` does NOT parse `color(srgb …)`, and its failure mode
 * is a console warning plus an UNCHANGED colour — a silently wrong scene that no
 * error-watching test would catch. Two of this app's semantic tokens (`--warn`,
 * `--bad`) are `color-mix()` of a brand token, and a browser serialises those in
 * exactly that form. `Viewport.tsx` routes around it by only ever asking for
 * tokens that compute to `rgb()`; this file needs the status colours, so it
 * parses the other form instead of avoiding it.
 */
function cssToColor(text: string): THREE.Color | null {
  const s = text.trim();
  if (!s) return null;
  const nums = (from: string): number[] =>
    (from.match(/-?\d*\.?\d+(?:e[-+]?\d+)?%?/gi) ?? []).map((t) =>
      t.endsWith('%') ? parseFloat(t) / 100 : parseFloat(t),
    );
  if (s.startsWith('color(')) {
    // color(<space> r g b / a). srgb and display-p3 are close enough for a
    // viewport tint; srgb-linear is not, so it is converted rather than assumed.
    const v = nums(s.slice(s.indexOf('(') + 1));
    if (v.length < 3) return null;
    const linear = s.includes('srgb-linear');
    const enc = (x: number) => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
    const [r, g, b] = [v[0], v[1], v[2]].map((x) => Math.min(1, Math.max(0, linear ? enc(x) : x)));
    return new THREE.Color(r, g, b);
  }
  if (s.startsWith('rgb') || s.startsWith('#') || /^[a-z]+$/i.test(s)) {
    try {
      return new THREE.Color(s);
    } catch {
      return null;
    }
  }
  return null;
}

/** What a click on the model points at. Millimetres, model coordinates. */
export interface PartPick {
  id: string;
  /** The part's own label (`MeshPart.label`), in the source's vocabulary. */
  label: string;
  /** 1-based source line that produced the part. */
  line: number;
  point: [number, number, number];
}

/** What one drawn stroke touched: the parts under it, in stroke order, and the extent of the points ON them. */
export interface DrawMark {
  parts: { id: string; label: string; line: number }[];
  min: [number, number, number];
  max: [number, number, number];
  /** Stroke samples that landed on a part, of `samples` in all. */
  onPart: number;
  samples: number;
}

/**
 * Fold the ray-cast samples of one stroke into a {@link DrawMark}. `null` when no sample landed on a part:
 * the caller then sends nothing. Pure, so the rule that decides what reaches the model is testable
 * without WebGL.
 */
export function summariseMark(
  hits: ({ id: string; label: string; line: number; point: [number, number, number] } | null)[],
): DrawMark | null {
  const on = hits.filter((h): h is NonNullable<typeof h> => h !== null);
  if (!on.length) return null;
  const parts: DrawMark['parts'] = [];
  for (const h of on) if (!parts.some((p) => p.id === h.id)) parts.push({ id: h.id, label: h.label, line: h.line });
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const h of on)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], h.point[i]);
      max[i] = Math.max(max[i], h.point[i]);
    }
  return { parts, min, max, onPart: on.length, samples: hits.length };
}

/** The text a drawn mark puts into an AI prompt: which parts (by source line) and where, in mm. */
export function drawReference(m: DrawMark): string {
  const f = (v: number) => (Math.round(v * 10) / 10).toString();
  const axis = (i: number, n: string) => (f(m.min[i]) === f(m.max[i]) ? `${n} ${f(m.min[i])}` : `${n} ${f(m.min[i])} to ${f(m.max[i])}`);
  const on = m.parts.map((p) => `${p.label} at line ${p.line}`).join(', ');
  return `[drawn mark on ${on}; spans ${axis(0, 'x')}, ${axis(1, 'y')}, ${axis(2, 'z')} mm]`;
}

/** The text a pick puts into an AI prompt: line and point, so the model can find it in the source. */
export function pickReference(p: PartPick): string {
  const f = (v: number) => (Math.round(v * 10) / 10).toString();
  return `[${p.label} at line ${p.line}, point (${p.point.map(f).join(', ')}) mm]`;
}

export function CadPreview({
  result,
  stale,
  showAxes,
  showScaleMarkers,
  projection,
  initialCamera = null,
  onCameraChange,
  partHues = false,
  onPickPart,
  onSelectLeaves,
  onDrawMark,
}: CadPreviewProps) {
  const host = useRef<HTMLDivElement>(null);
  /* 🔴 THE CALLBACK GOES THROUGH A REF, and this is not ceremony. The setup
   * effect has `[]` deps — re-running it would tear down the renderer — so a
   * callback captured there would be whichever one the FIRST render happened to
   * pass, forever. A parent that rebuilds its handler (any `useCallback` with a
   * dependency) would then be writing through a closure over stale state, and
   * the symptom is a session that restores an old camera with no error anywhere. */
  const cameraOut = useRef(onCameraChange);
  useEffect(() => {
    cameraOut.current = onCameraChange;
  }, [onCameraChange]);
  /* Same reason as `cameraOut`: read from the `[]` setup effect's handlers. */
  const pickOut = useRef(onPickPart);
  useEffect(() => {
    pickOut.current = onPickPart;
  }, [onPickPart]);
  const partsNow = useRef(result.parts);
  partsNow.current = result.parts;
  const leavesNow = useRef<MeshLeaf[]>(result.leaves ?? []);
  leavesNow.current = result.leaves ?? [];
  const selectOut = useRef(onSelectLeaves);
  selectOut.current = onSelectLeaves;
  const drawOut = useRef(onDrawMark);
  drawOut.current = onDrawMark;
  /** Draw mode, mirrored into React only for the banner; the handlers read `drawing` in the effect. */
  const [drawUi, setDrawUi] = useState<{ on: boolean; last: 'none' | 'sent' | 'missed' }>({ on: false, last: 'none' });
  /** Indices into `leavesNow` that are selected; reset whenever the mesh is rebuilt (the indices change with it). */
  const selected = useRef<Set<number>>(new Set());
  const kit = useRef<{
    renderer?: THREE.WebGLRenderer;
    scene?: THREE.Scene;
    /** Whichever of the two the mode currently selects — see `projection.ts`. */
    camera?: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    key?: THREE.DirectionalLight;
    frame?: number;
    token?: (expr: string) => THREE.Color;
    applyPalette?: () => void;
    frameScene?: (c: THREE.Vector3, r: number) => void;
    /** Re-frame on the last scene, on request. See the note where it is set. */
    refit?: () => void;
    /** Snap the eye to a named view. Written by the setup effect. */
    setView?: (v: ViewName) => void;
    /** Move the corner gizmo's DOM to a camera. Written by the gizmo's effect. */
    paintGizmo?: (theta: number, phi: number) => void;
    /** 🔴 THE ORBIT TARGET, NOT THE BOX CENTRE — see {@link framing}. */
    lastPivot?: THREE.Vector3;
    lastSpan?: number;
    /** False until the first scene that had any geometry in it at all. */
    framedOnce?: boolean;
    /* ---- the axes, the rulers, and what decides whether they are drawn ---- */
    /** The origin cross. Built per result (it is sized to the model). */
    originAxes?: THREE.Group;
    /**
     * The ruler. 🔴 OWNED BY THE SETUP EFFECT, NOT BY `[result]`, because it is
     * a function of the CAMERA and rebuilding it at the mesh cadence would be a
     * canvas texture per number on every keystroke that settles.
     */
    rulers?: THREE.Group;
    /** Throw away the current ruler geometry and build the plan's. */
    buildRulers?: (plan: RulerPlan | null) => void;
    /**
     * The coloured triad that marks the ORBIT CENTRE. Owned by the setup effect
     * like the ruler and the gizmo, and exempted from the `[result]` sweep by
     * identity for the same reason.
     */
    pivotTriad?: THREE.Group;
    /** How far the origin cross's arms run, so ticks stop where the line does. */
    axisReach?: number;
    /** The live toggles, read by the render loop. Written by an effect. */
    view: { axes: boolean; scale: boolean; projection: Projection };
    dispose: (() => void)[];
    /* Seeded from the props on the FIRST render, not from a hard-coded `true`.
     * The `[result]` effect reads `view.axes` when it builds the origin cross,
     * and both effects run before the toggle effect below — so a hard-coded
     * default would build a visible cross for one commit on a browser where the
     * operator had turned axes off, which is a persisted preference not being
     * honoured on load. */
  }>({ dispose: [], view: { axes: showAxes, scale: showScaleMarkers, projection } });

  /* The gizmo hands its painter up through the kit, so the render loop can call
   * it without this component re-rendering. `useCallback` with no deps because
   * `kit` is a ref: an unstable identity here would re-run the gizmo's effect on
   * every parent render and re-register the same function forever. */
  const registerGizmo = useCallback((paint: ((theta: number, phi: number) => void) | undefined) => {
    kit.current.paintGizmo = paint;
  }, []);
  const pickView = useCallback((v: ViewName) => kit.current.setView?.(v), []);

  /* Whether there is a renderer, MEASURED. `null` until the setup effect has
   * run — published as an absent `data-gl`, never as a word, because "not yet
   * measured" and "measured, and there is none" are different facts. */
  const [gl, setGl] = useState<{ ok: boolean; detail?: string } | null>(null);

  // --- one-time setup -------------------------------------------------------
  useEffect(() => {
    const el = host.current;
    if (!el) return;

    /* 🔴 GUARDED — same defect, same fix, same reason as `Viewport.tsx`. This
     * line threw straight out of the effect on any machine without working
     * WebGL and unmounted the entire application: the editor, the console, the
     * audit and the source the user had typed, all of it, replaced by an empty
     * body. Everything below needs a renderer, so the effect stops here; the
     * scene effect already returns on `!scene`, so nothing is built and no
     * animation frame is scheduled. */
    const attempt = tryRenderer({ antialias: true, preserveDrawingBuffer: true });
    if (!attempt.ok) {
      setGl({ ok: false, detail: attempt.detail });
      return;
    }
    const renderer = attempt.renderer;
    setGl({ ok: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // Real shadows, because the house style asks for `castShadow` and a
    // castShadow flag with no shadow map enabled is a setting that does nothing.
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    /* 🔴 THE CANVAS'S CSS SIZE IS SET HERE, ONCE. `resize` calls `setSize(w, h, false)`, which sets
     * the drawing buffer (w·h × devicePixelRatio) and leaves the CSS size alone, so with no CSS
     * size the canvas laid out at its BUFFER size: on any DPR-2 screen (the founder's Mac, every
     * iPhone and iPad) the preview drew at twice its pane and showed only the top-left quarter of
     * the scene (journey test, 2026-10-15). Following the pane by percentage keeps `false`'s point:
     * the canvas never sizes its own container, so the ResizeObserver cannot loop. */
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    el.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('data-testid', 'cad-preview-canvas');

    const scene = new THREE.Scene();
    /* ══════════════════════════════════════════════════════════════════════
       TWO CAMERAS, ONE ORBIT (founder, 2026-08-11: *"add perspective /
       orthogonal view change capability in all 3d canvas"*)
       ══════════════════════════════════════════════════════════════════════

       🔴 BOTH ARE BUILT ONCE AND ONE IS SELECTED. Rebuilding a camera on the
       toggle would be a new object every switch, and every closure below that
       captured the old one — the raycaster, the framing, the gizmo's `up` —
       would go on describing a camera that is no longer being rendered. `camera`
       is a `let` in this scope, so reassigning it moves all of them together.

       🔴 THE ORBIT STATE IS NOT DUPLICATED. `theta`, `phi`, `radius` and
       `target` are the camera's, not a projection's; `place()` positions
       whichever camera is selected and `applyProjection()` builds the matrix.
       Switching mode therefore cannot move the view — the whole reason there is
       one `radius` and not two. See `projection.ts` for the OpenSCAD source this
       is transcribed from.

       ⚠ THE ORTHO FRUSTUM IS A PLACEHOLDER HERE and is overwritten by the first
       `applyProjection()` below, which runs before the first frame. Six zeroes
       would have been an unbuildable matrix; six ones is a valid camera that is
       simply never rendered with these numbers. */
    const perspectiveCamera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, 1, 0.5, 100000);
    const orthographicCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
    let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = perspectiveCamera;

    scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 1.1);
    key.position.set(300, -420, 620);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    scene.add(key);
    scene.add(key.target);
    const fill = new THREE.DirectionalLight(0xffffff, 0.35);
    fill.position.set(-400, 350, 200);
    scene.add(fill);

    // Colour probe. Resolved THROUGH the browser rather than by reading the
    // custom property text, because the token is a var() chain today and could
    // be anything tomorrow, whereas a computed `color` is always a colour.
    const probe = document.createElement('span');
    probe.style.display = 'none';
    el.appendChild(probe);
    const token = (expr: string): THREE.Color => {
      probe.style.color = '';
      probe.style.color = expr;
      return cssToColor(getComputedStyle(probe).color) ?? new THREE.Color(0.5, 0.5, 0.5);
    };
    kit.current.token = token;

    /* ══════════════════════════════════════════════════════════════════════
       THE CORNER GIZMO (founder, 2026-08-11: *"move the xyz arrow to the
       corner (check how is it positioned in openscad)"*)
       ══════════════════════════════════════════════════════════════════════

       ── WHAT OPENSCAD ACTUALLY DOES, read rather than assumed ───────────────
       `/home/gbacs/apps/openscad`, `src/glview/GLView.cc`. **It has BOTH, and
       one flag draws them both** (`showaxes`, at `GLView.cc:196` and `:225`):

         · `showSmallaxes()` — its own comment reads *"Small axis cross in the
           lower left corner"*. It is drawn LAST, with `glDepthFunc(GL_ALWAYS)`
           so nothing occludes it, in its OWN orthographic projection translated
           to `(-0.8, -0.8)` in NDC, at a FIXED scale (`glOrtho(±90·dpi)` against
           a 10·dpi axis ⇒ ~1/9 of half the viewport, whatever the zoom), rotated
           only by `cam.object_rot`. **Red X, green Y, blue Z**, with the letters
           drawn as screen-space glyphs.
         · `showAxes()` — a separate, uncoloured, unlabelled cross through the
           WORLD ORIGIN, drawn with `w = 0` vertices so the positive half runs to
           infinity, the negative half `glLineStipple`d, plus `showScalemarkers`
           ticks and numbers.

       ⇒ **The founder's request IS OpenSCAD's arrangement.** The coloured,
       labelled triad belongs in the corner; what stays at the origin is a
       different and deliberately duller instrument. Keeping both is matching the
       reference he pointed at, not scope creep — and this file's own note said
       the opposite until today, that `showAxes` was *"not taken"*.

       🔴 THE TWO QUESTIONS ARE NOT THE SAME QUESTION, which is why moving the
       triad without replacing it would have LOST something:
         · a corner gizmo answers *"which way is the camera pointing?"*
         · origin axes answer *"where is [0,0,0] relative to my model?"* — the
           question `translate()` is the answer to, and the stated reason this
           tab's triad was rooted at a literal zero yesterday.
       The origin cross built in the `[result]` effect below is what keeps the
       second question answered.

       ── HOW IT IS SCREEN-FIXED, AND WHAT THAT COSTS ─────────────────────────
       A SECOND SCENE and a SECOND (orthographic) CAMERA, rendered into a scissor
       box in the lower-left after the main pass with the depth buffer cleared
       inside that box. So:
         · it cannot scale with zoom — the ortho frustum is a constant and the
           box is sized from the CANVAS, never from `radius` or from `span`;
         · it cannot be occluded — nothing from the main scene is in this scene,
           and the depth cleared under it is the main pass's;
         · it rotates with the camera, because the only per-frame work is
           pointing `gizmoCamera` along the main camera's view direction.

       🔴 IT IS BUILT ONCE, IN THIS EFFECT, AND NEVER REBUILT. The `[result]`
       effect empties `scene` and the dispose list on every mesh — which is every
       250 ms while someone types — and this scene is not `scene`, so nothing it
       holds is touched. An object recreated per frame is exactly the thrash
       `Viewport.tsx` had before its scene was keyed by value; the render loop
       below allocates NOTHING, it copies into two vectors that already exist. */
    /* Corner gizmo removed — the pivot triad (below) serves as the orientation
     * indicator and uses axisArrow() directly.  The gizmo scene, its lights and
     * its arrows are no longer allocated. */

    /* ══════════════════════════════════════════════════════════════════════
       THE ORBIT-CENTRE TRIAD (founder, 2026-08-11: *"put back the xyz arrows
       to the cad where the zoom/mouse rotation is centered"*)
       ══════════════════════════════════════════════════════════════════════

       🔴 IT MARKS THE ORBIT CENTRE, WHICH IS NOT THE ORIGIN, AND THAT IS THE
       WHOLE HAZARD. Coloured, lettered XYZ arrows are read as `[0,0,0]` by
       everyone who has ever used a CAD tool — and an operator who writes a
       `translate()` against them gets a part in the wrong place. Three things
       keep the two apart, and none of them is a colour:

         · the ORIGIN cross (built in the `[result]` effect) is uncoloured,
           unlettered, has a dashed negative half and runs to a multiple of the
           model span. It is world-sized: zoom in and it grows off screen.
         · THIS one is coloured, lettered, POSITIVE-ONLY, and screen-sized — a
           constant apparent size at every zoom, so it never reads as geometry.
         · and it is SAID, twice, in the two places a hand is already going: the
           viewport's own `title` and the `Fit` button's.

       🔴 IT TRACKS `target`, THE ORBIT STATE ITSELF — not `framing()`'s pivot,
       and not the bounds. That is what makes it honest AND what keeps it off
       the per-keystroke path: `target` is the variable `place()` orbits about,
       so the arrows cannot disagree with where rotation is centred, and it is
       written by exactly two things — `frameScene` (the first model, and `Fit`)
       and a pan. A triad positioned from `lastPivot` would move on every parse,
       250 ms after every keystroke, while the camera did not — arrows that
       twitch away from the centre they claim to mark.

       🔴 NO `z` LIFT, and this is the fourth time the reason has been written
       down. This tab has no sheet, no datum and no workpiece, so there is
       nothing for a triad to be raised clear OF; {@link CNC_TRIAD_FORM} carries
       the shape and deliberately carries no position, so there is nothing to
       inherit either.

       ⚠ PREMISE CORRECTED 2026-08-11. This paragraph said `Viewport.tsx` raises
       its triad clear of the sheet's top face and that the founder had reported
       that lift — *"the xyz arros center seems on top of the workpeace"*. The
       lift is gone (`37bdb0bc6d`) and it was never the thing reported: measured
       at the view the complaint came from it is 0.23px. The complaint was about
       the geometry, and `ZDatum` is where that fix went. The ban stands on this
       tab's own facts.

       ⚠ IT IS NOT OCCLUDED BY THE MODEL (`depthTest: false`), and that is a
       judgement rather than an oversight. The orbit centre is usually the XY
       centre of the footprint at z = 0 — i.e. INSIDE the solid — so a
       depth-tested triad would be invisible on most models, which is a feature
       that renders and cannot be seen. The rule this file already states is the
       one being applied: an instrument that describes the CAMERA is never
       occluded (the corner gizmo), and an instrument that describes the WORLD
       is (the ruler, the origin cross). This one describes the camera.

       ⚠ ONE SCALE DECISION, STATED: it DOES scale with zoom, to stay the same
       size on screen. The clamp is `1 … 200000`, so a world-sized triad would
       swamp a 10 mm part at one end and vanish on a 2 m assembly at the other —
       both reachable, and arrows that are useless at either extreme are worse
       than none. `worldPerPixel` is the same helper the pan step uses and is
       projection-blind, so this holds in orthographic too. */
    const pivotTriad = new THREE.Group();
    pivotTriad.name = 'orbit-centre';
    /* Drawn after the model, so the depth-test exemption above is not fighting
     * draw order as well. */
    pivotTriad.renderOrder = 999;
    scene.add(pivotTriad);
    kit.current.pivotTriad = pivotTriad;
    const pivotJunk: { dispose(): void }[] = [];
    {
      const keepPivot = (x: { dispose(): void }) => {
        pivotJunk.push(x);
      };
      for (const [dir, colour, label] of [
        [new THREE.Vector3(1, 0, 0), AXIS_COLOR.x, 'X'],
        [new THREE.Vector3(0, 1, 0), AXIS_COLOR.y, 'Y'],
        [new THREE.Vector3(0, 0, 1), AXIS_COLOR.z, 'Z'],
      ] as const) {
        axisArrow({
          dir,
          colour,
          label,
          form: CNC_TRIAD_FORM,
          into: pivotTriad,
          keep: keepPivot,
          depthTest: false,
        });
      }
    }

    /* ══════════════════════════════════════════════════════════════════════
       THE RULER (founder, 2026-08-11: *"like in openscad able to enable/
       disable the rulers for xyz"*)
       ══════════════════════════════════════════════════════════════════════

       🔴 IT LIVES IN THE MAIN SCENE, ON PURPOSE. It is world geometry at the
       world origin, so it must be occluded by the model exactly as the origin
       cross is — a ruler drawn through a solid is an instrument in front of
       geometry it is behind.

       ⚠ THE RULE THIS RESTS ON WAS RESTATED ON 2026-08-11, because the line here
       used to say the corner gizmo was *"the thing that is never occluded"* and
       that *"that property belongs to an orientation indicator and to nothing
       else"* — and the orbit-centre triad added that day is a second holder of
       it. The distinction that actually carries the weight is not "gizmo vs the
       rest": an instrument describing the CAMERA (the corner gizmo, the
       orbit-centre triad) is never occluded, and an instrument describing the
       WORLD (this ruler, the origin cross) is. A ruler you can read through the
       part is a measurement of something you cannot see.

       🔴 BUT IT IS OWNED BY *THIS* EFFECT, NOT BY `[result]`, and that is the
       whole engineering content of this feature. Tick geometry is a function of
       the CAMERA, and the camera changes every frame. OpenSCAD re-emits its
       ticks per frame in immediate mode (`glBegin`/`glVertex3d`) and pays
       nothing for it; here every rebuild is a `BufferGeometry`, a
       `CanvasTexture` per printed number, and a `dispose()` for each. So the
       rebuild is keyed on {@link rulerSignature}, which is a function of the
       DECADE of the zoom rather than of the zoom — a continuous wheel scroll
       inside one decade rebuilds nothing at all.

       ⚠ THE `[result]` EFFECT EMPTIES `scene` OF EVERYTHING THAT IS NOT A LIGHT.
       This group is exempted there BY IDENTITY, with a comment — if that
       exemption is ever lost, the ruler is silently deleted 250 ms after every
       keystroke and rebuilt on the next decade change, which is a defect that
       looks exactly like a flicker. */
    const rulerRoot = new THREE.Group();
    rulerRoot.name = 'rulers';
    scene.add(rulerRoot);
    kit.current.rulers = rulerRoot;

    /** Disposed by the ruler builder, never by `kit.current.dispose`. */
    let rulerJunk: { dispose(): void }[] = [];

    const buildRulers = (plan: RulerPlan | null) => {
      for (const o of [...rulerRoot.children]) rulerRoot.remove(o);
      for (const j of rulerJunk) j.dispose();
      rulerJunk = [];
      if (!plan) return;

      const tok = kit.current.token;
      const ink = tok ? tok('var(--ink)') : new THREE.Color(0.8, 0.8, 0.8);
      const muted = tok ? tok('var(--muted)') : new THREE.Color(0.5, 0.5, 0.5);
      const wire = muted.clone().lerp(ink, 0.35);

      const plus: number[] = [];
      const minus: number[] = [];
      /* The label offset clears the longest arm, so a number never sits on top
       * of a tick it is not about. OpenSCAD does the same with its
       * `baseline_offset = font_size / 5` above the axis line. */
      const labelOut = plan.majorLength + plan.labelHeight * 0.75;

      for (const axis of AXES) {
        const [ax, ay, az] = AXIS_DIRECTION[axis];
        const [tx, ty, tz] = TICK_DIRECTION[axis];
        for (const t of plan.ticks) {
          const len = t.major ? plan.majorLength : plan.minorLength;
          for (const sign of [1, -1] as const) {
            const px = ax * t.at * sign;
            const py = ay * t.at * sign;
            const pz = az * t.at * sign;
            const into = sign === 1 ? plus : minus;
            into.push(px, py, pz, px + tx * len, py + ty * len, pz + tz * len);
            if (t.label === null) continue;
            const made = glyphSprite(
              sign === 1 ? t.label : `-${t.label}`,
              `#${hex2(wire.r)}${hex2(wire.g)}${hex2(wire.b)}`,
              plan.labelHeight,
            );
            made.sprite.position.set(px + tx * labelOut, py + ty * labelOut, pz + tz * labelOut);
            rulerJunk.push(...made.junk);
            rulerRoot.add(made.sprite);
          }
        }
      }

      const segments = (points: number[], opacity: number) => {
        if (points.length === 0) return;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points), 3));
        const mat = new THREE.LineBasicMaterial({ color: wire, transparent: true, opacity });
        rulerJunk.push(geo, mat);
        rulerRoot.add(new THREE.LineSegments(geo, mat));
      };
      segments(plus, 0.85);
      /* 🔴 THE NEGATIVE SIDE IS FAINTER, WHERE OPENSCAD STIPPLES IT
       * (`glLineStipple(3, 0xAAAA)` at `GLView.cc:585`). A stipple with a 3-pixel
       * factor on a tick that is a few pixels long does not read as "dashed", it
       * reads as "missing" — the pattern would delete most of the arm. The
       * distinction OpenSCAD is drawing is *this half is the negative one*, and
       * opacity carries it on a mark this short. The long ARMS of the origin
       * cross are genuinely dashed, because they are long enough for a dash to
       * be a dash; that is in the `[result]` effect and is unchanged. */
      segments(minus, 0.45);
    };
    kit.current.buildRulers = buildRulers;

    /**
     * What the ruler was last built for. Compared every frame; equal is the
     * overwhelmingly common case and costs one string compare.
     *
     * ⚠ The THEME is in here because the printed numbers are pixels in a canvas
     * texture, not a tintable material — a theme flip has to redraw them or the
     * ruler keeps the old palette's contrast. It is the one input that is not
     * about the camera, and it changes at most when somebody presses a toggle.
     */
    let rulerBuiltFor: string | null = null;

    /* 🔴 FOUR CONVENTIONS, AND THEY ARE DELIBERATELY THE CNC VIEWPORT'S.
     * Orbit azimuth, orbit elevation, pan and wheel-zoom are four independent
     * sign choices that can disagree independently, so they are named here
     * rather than left to be re-derived from the arithmetic:
     *
     *   orbit azimuth   drag RIGHT → the near face of the model goes RIGHT
     *                   (`theta -= dx`)
     *   orbit elevation drag DOWN  → the camera rises, more of the TOP shows
     *                   (`phi   -= dy`)
     *   pan             the scene FOLLOWS the mouse
     *   wheel           deltaY > 0 (scroll toward you) → zoom OUT
     *
     * All four are byte-identical to `Viewport.tsx` (its `place`, `move` and
     * `wheel`), which is the surface operators judge a cutting job on and is
     * therefore the one that wins any disagreement.
     *
     * ⚠ AND THEY INDEPENDENTLY MATCH OPENSCAD, checked at its source rather
     * than assumed — OpenSCAD 2026.08.07, `src/core/MouseConfig.h`
     * (`presetSettings[OPEN_SCAD]` maps LEFT_CLICK to ROTATE_ALT_AZ, whose
     * matrix is `rot.x += dy`, `rot.z += dx`; RIGHT_CLICK to PAN_LR_UD, whose
     * matrix is `+dx` screen-right and `-dy` screen-up) with the render signs
     * in `src/glview/GLView.cc:147-149` and the eye at `(0, -dist, 0)`, up +Z.
     * A `theta`/`phi` camera and an object-rotation camera express the same
     * gesture differently; the OBSERVABLE direction is the same in all three.
     *
     * 🔴 So do not "fix" a sign here in isolation. Changing one of these makes
     * this tab disagree with the other tab in the same app AND with the tool
     * this tab imitates, and only one of the three can be right at a time.
     * `tests/cad-camera-parity.test.ts` asserts the parity at the source text
     * and goes red if either file drifts. */
    let theta = -Math.PI / 4;
    let phi = Math.PI / 3.2;
    let radius = 200;
    let target = new THREE.Vector3(0, 0, 0);
    let dragging = false;
    let panning = false;
    let lx = 0;
    let ly = 0;
    let viewW = 1;
    let viewH = 1;
    let lastTheme: string | null = null;
    /** What the corner gizmo was last painted for. See the paint call in `tick`. */
    let paintedTheta = Number.NaN;
    let paintedPhi = Number.NaN;
    /** What `applyProjection` last built for. Compared once per frame. */
    let builtProjection: Projection | null = null;

    /* ══════════════════════════════════════════════════════════════════════
       THE CAMERA THE LAST SESSION LEFT (founder, 2026-08-11: *"when I refresh
       the browser the 2bee.cad should come back what has been changed (zoom,
       FOV, edited code)"*)
       ══════════════════════════════════════════════════════════════════════

       🔴 IT SETS `framedOnce`, AND WITHOUT THAT LINE THE WHOLE FEATURE IS
       INVISIBLE. The `[result]` effect frames the first non-empty scene, which
       arrives ~250 ms after this effect runs — so a restored camera would be
       overwritten by an automatic `Fit` before anybody saw it, and the code
       would read as correct while the founder reported the same thing again.

       ⚠ IT DOES NOT CALL `frameScene`. Assigning the four values is exactly
       what a restore is; going through the framing path would re-derive a
       radius from the model and throw the stored zoom away.

       ⚠ AND "FOV" IS THE ZOOM, NOT A SECOND NUMBER. There is one scalar,
       `radius`; the orthographic half-height is derived from it. See
       {@link CadCamera}. */
    /* 🔴 RESET FIRST. `kit` is a ref, so it outlives this effect: under React
       StrictMode (the dev server) this effect runs, is torn down and runs again,
       and the second run starts the orbit at its defaults while a `framedOnce`
       left `true` by the first run stops the `[result]` effect from framing.
       The model then opened zoomed into a corner on every dev load, while `Fit`
       framed it correctly (measured 2026-10-15: radius 288 → 200, target
       [60,52.5,0] → origin, between the two runs). */
    kit.current.framedOnce = false;
    const seed = readCamera(initialCamera);
    if (seed) {
      theta = seed.theta;
      phi = seed.phi;
      radius = seed.radius;
      target = new THREE.Vector3(seed.target[0], seed.target[1], seed.target[2]);
      kit.current.framedOnce = true;
    }

    /**
     * Tell the caller where the camera ended up, once the hand stops.
     *
     * 🔴 DEBOUNCED HERE RATHER THAN AT THE CALLER, because the caller cannot
     * see the events: one wheel spin is ~40 notches and one orbit drag is a
     * `pointermove` per frame. An un-debounced write is a synchronous
     * `localStorage.setItem` of the whole session — the source included — inside
     * a pointer handler, on the one surface whose entire interaction is
     * dragging. That is a stutter with a cause nobody would find.
     */
    let cameraTimer: ReturnType<typeof setTimeout> | null = null;
    /* The draw overlay is declared further down with the pointer handlers; this forwards to it once it exists. */
    let clearDrawn = () => {};
    const cameraMoved = () => {
      clearDrawn();
      if (cameraTimer !== null) clearTimeout(cameraTimer);
      cameraTimer = setTimeout(() => {
        cameraTimer = null;
        cameraOut.current?.({
          theta,
          phi,
          radius,
          target: [target.x, target.y, target.z],
        });
      }, CAMERA_SAVE_MS);
    };

    /* 🔴 THE ONE BRANCH IN THE WHOLE FEATURE. Everything else — the wheel, the
     * clamps, the pan, `Fit`, the ruler's decade — is projection-blind, because
     * `orthoHalfHeight(radius)` IS the perspective half-height at `radius`. See
     * the invariants in `projection.ts`.
     *
     * ⚠ IT MUST RUN WHENEVER `radius` MOVES, not only on a mode change: in ortho
     * the frustum IS the zoom, so a wheel notch that did not reach here would be
     * the "wheel dead in ortho" defect exactly. `place()` calls it, and `place()`
     * is what every gesture already ends with. */
    const applyProjection = () => {
      /* 🔴 THE WANTED MODE IS READ FROM THE REF, NEVER PASSED IN. The first cut
       * of this took a parameter and every caller passed `builtProjection ??
       * want`, which re-applies the mode that is ALREADY built — so a toggle
       * would have rebuilt the old frustum forever and the control would have
       * been dead. One reader, one source. */
      const want = kit.current.view.projection;
      const aspect = viewW / Math.max(1, viewH);
      if (want === 'orthographic') {
        const f = orthoFrustum(radius, aspect);
        orthographicCamera.left = f.left;
        orthographicCamera.right = f.right;
        orthographicCamera.top = f.top;
        orthographicCamera.bottom = f.bottom;
        orthographicCamera.near = f.near;
        orthographicCamera.far = f.far;
        orthographicCamera.updateProjectionMatrix();
        camera = orthographicCamera;
      } else {
        perspectiveCamera.aspect = aspect;
        perspectiveCamera.updateProjectionMatrix();
        camera = perspectiveCamera;
      }
      builtProjection = want;
      kit.current.camera = camera;
    };

    const place = () => {
      camera.position.set(
        target.x + radius * Math.sin(phi) * Math.cos(theta),
        target.y + radius * Math.sin(phi) * Math.sin(theta),
        target.z + radius * Math.cos(phi),
      );
      camera.up.set(0, 0, 1);
      camera.lookAt(target);
      /* The eye moves in BOTH projections — `gluLookAt` sits outside OpenSCAD's
       * own projection switch (`GLView.cc:141`) — so this is unconditional, and
       * the frustum is rebuilt from the radius the move just used. */
      applyProjection();
    };

    const dom = renderer.domElement;
    /* A CLICK is a press and release that moved under 4 px in total, left button
     * only. Anything more is a pan or orbit and must not also pick. */
    let pressX = 0;
    let pressY = 0;
    let pressMoved = 0;
    let pressButton = -1;
    let pickMarker: THREE.Mesh | null = null;

    /* ── DRAW MODE (founder 2026-12-16; see `onDrawMark`). The stroke is drawn on a 2D overlay in screen
     * space, exactly where the hand went, and cleared when the camera moves: after an orbit the pixels no
     * longer lie over what they marked. What the stroke MEANT was already captured as parts and mm when it
     * ended, so clearing the picture loses nothing that was sent. */
    let drawing = false;
    let stroke: [number, number][] | null = null;
    const overlay = document.createElement('canvas');
    overlay.setAttribute('data-testid', 'cad-draw-overlay');
    overlay.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1';
    el.appendChild(overlay);
    const sizeOverlay = (w: number, h: number) => {
      const dpr = window.devicePixelRatio || 1;
      overlay.width = Math.max(1, Math.round(w * dpr));
      overlay.height = Math.max(1, Math.round(h * dpr));
      overlay.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const clearOverlay = () => overlay.getContext('2d')?.clearRect(0, 0, overlay.width, overlay.height);
    const setDrawing = (on: boolean) => {
      drawing = on;
      stroke = null;
      dom.setAttribute('data-draw', on ? 'on' : 'off');
      dom.style.cursor = on ? 'crosshair' : '';
      if (!on) clearOverlay();
      setDrawUi({ on, last: 'none' });
    };
    dom.setAttribute('data-draw', 'off');
    /** The part under a point in canvas pixels, and where on it; `null` over empty space. */
    const partAt = (x: number, y: number, r: DOMRect) => {
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((x / r.width) * 2 - 1, -(y / r.height) * 2 + 1), camera);
      const hit = ray.intersectObjects(
        scene.children.filter((o) => o.name.startsWith('part:')),
        false,
      )[0];
      const part = hit ? partsNow.current.find((p) => `part:${p.id}` === hit.object.name) : undefined;
      return hit && part
        ? { id: part.id, label: part.label, line: part.line, point: [hit.point.x, hit.point.y, hit.point.z] as [number, number, number] }
        : null;
    };
    const strokeTo = (x: number, y: number) => {
      const c = overlay.getContext('2d');
      const prev = stroke?.[stroke.length - 1];
      stroke?.push([x, y]);
      if (!c || !prev) return;
      c.strokeStyle = '#e5484d';
      c.lineWidth = 3;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(prev[0], prev[1]);
      c.lineTo(x, y);
      c.stroke();
    };
    const endStroke = () => {
      const pts = stroke;
      stroke = null;
      if (!pts) return;
      const r = dom.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      /* At most 200 samples: a long stroke is thousands of pointer events, and the extent and the parts
       * crossed do not need every one of them. */
      const step = Math.max(1, Math.ceil(pts.length / 200));
      const hits = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map(([x, y]) => partAt(x, y, r));
      const mark = summariseMark(hits);
      dom.setAttribute('data-draw-last', mark ? `sent:${mark.parts.length}` : 'missed');
      if (mark) drawOut.current?.(mark);
      setDrawUi({ on: drawing, last: mark ? 'sent' : 'missed' });
    };
    const drawKey = (e: KeyboardEvent) => {
      if (drawing && e.key === 'Escape') setDrawing(false);
    };
    window.addEventListener('keydown', drawKey);
    clearDrawn = clearOverlay;

    const pick = (e: PointerEvent) => {
      if (!pickOut.current) return;
      const r = dom.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      const ray = new THREE.Raycaster();
      ray.setFromCamera(
        new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1),
        camera,
      );
      const hit = ray.intersectObjects(
        scene.children.filter((o) => o.name.startsWith('part:')),
        false,
      )[0];
      const part = hit ? partsNow.current.find((p) => `part:${p.id}` === hit.object.name) : undefined;
      dom.setAttribute('data-pick', part ? part.id : 'none');
      const add = e.ctrlKey || e.metaKey;
      if (selectOut.current) {
        const leaves = leavesNow.current;
        const idx = hit && part ? pickLeaf(leaves, [hit.point.x, hit.point.y, hit.point.z]) : -1;
        const sel = selected.current;
        if (idx >= 0 || !add) {
          if (idx < 0) sel.clear();
          else if (add) { if (sel.has(idx)) sel.delete(idx); else sel.add(idx); }
          else { sel.clear(); sel.add(idx); }
          for (const o of scene.children.filter((c) => c.name.startsWith('sel:'))) {
            scene.remove(o);
            (o as THREE.Mesh).geometry.dispose();
            ((o as THREE.Mesh).material as THREE.Material).dispose();
          }
          for (const i of sel) {
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(leaves[i].positions, 3));
            const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x2f8cff, transparent: true, opacity: 0.45, depthTest: false, side: THREE.DoubleSide }));
            m.name = `sel:${i}`;
            m.renderOrder = 998;
            scene.add(m);
          }
          dom.setAttribute('data-selected', String(sel.size));
          selectOut.current([...sel].map((i) => leaves[i]));
          if (idx >= 0) return;
        }
      }
      if (!hit || !part) return;
      /* A dot where the click landed. It is not a part, so it is never picked or
       * re-centred on, and the mesh rebuild removes it: after a change the old
       * point may no longer be on the object. */
      if (pickMarker) {
        scene.remove(pickMarker);
        pickMarker.geometry.dispose();
        (pickMarker.material as THREE.Material).dispose();
      }
      pickMarker = new THREE.Mesh(
        new THREE.SphereGeometry(worldPerPixel(radius, viewH) * 5, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0xe5484d, depthTest: false }),
      );
      pickMarker.name = 'pick-marker';
      pickMarker.renderOrder = 999;
      pickMarker.position.copy(hit.point);
      scene.add(pickMarker);
      pickOut.current({ id: part.id, label: part.label, line: part.line, point: [hit.point.x, hit.point.y, hit.point.z] });
    };
    const down = (e: PointerEvent) => {
      if (drawing && e.button === 0 && !e.altKey) {
        const r = dom.getBoundingClientRect();
        stroke = [[e.clientX - r.left, e.clientY - r.top]];
        (e.target as Element).setPointerCapture?.(e.pointerId);
        return;
      }
      pressX = e.clientX;
      pressY = e.clientY;
      pressMoved = 0;
      pressButton = e.button;
      dragging = true;
      /* Founder 2026-10-16, every 3D: left-drag MOVES (pans; shift too), right-drag (or alt+left) ROTATES. */
      panning = dragMode(e) === 'pan';
      lx = e.clientX;
      ly = e.clientY;
      (e.target as Element).setPointerCapture?.(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (stroke) {
        const r = dom.getBoundingClientRect();
        strokeTo(e.clientX - r.left, e.clientY - r.top);
        return;
      }
      if (!dragging) return;
      pressMoved = Math.max(pressMoved, Math.hypot(e.clientX - pressX, e.clientY - pressY));
      const dx = e.clientX - lx;
      const dy = e.clientY - ly;
      lx = e.clientX;
      ly = e.clientY;
      if (panning) {
        // Same derivation as the CAM viewport: screen-right and screen-up
        // projected onto the model plane, from the lookAt basis rather than by
        // flipping signs until it felt right.
        const rightX = -Math.sin(theta);
        const rightY = Math.cos(theta);
        const cz = Math.cos(phi);
        const upX = -Math.sign(cz) * Math.cos(theta);
        const upY = -Math.sign(cz) * Math.sin(theta);
        /* 🔴 `worldPerPixel(radius, viewH)`, NOT `camera.fov`. An
         * `OrthographicCamera` has no `fov`, so the old expression became `NaN`
         * the moment the mode changed — and a `NaN` pan corrupts `target` with
         * nothing on screen to say why. It is the SAME number in both modes (see
         * `projection.ts`), so this changes no behaviour in perspective. */
        const k = worldPerPixel(radius, viewH);
        const fore = 1 / Math.max(0.2, Math.abs(cz));
        target.x -= dx * k * rightX - dy * k * fore * upX;
        target.y -= dx * k * rightY - dy * k * fore * upY;
      } else {
        theta -= dx * 0.006;
        phi = Math.min(Math.PI - 0.05, Math.max(0.05, phi - dy * 0.006));
      }
      place();
      cameraMoved();
    };
    const up = (e: PointerEvent) => {
      if (stroke) {
        endStroke();
        return;
      }
      const wasClick = dragging && e.type === 'pointerup' && pressButton === 0 && pressMoved < 4 && !e.altKey && !e.shiftKey;
      /* A right CLICK (no drag) toggles draw mode; a right DRAG is still an orbit. Only when the host
       * listens for marks: otherwise draw mode would be a state with nowhere to send its result. */
      const wasRightClick = dragging && e.type === 'pointerup' && pressButton === 2 && pressMoved < 4;
      dragging = false;
      panning = false;
      if (wasRightClick && drawOut.current) setDrawing(!drawing);
      else if (wasClick && !drawing) pick(e);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const before = radius;
      radius = Math.min(200000, Math.max(1, radius * (e.deltaY > 0 ? 1.12 : 0.9)));
      /* 🔴 ZOOM TOWARD THE POINTER. The line above is untouched — same factor,
       * same direction, still byte-identical to the other viewport and still
       * matching OpenSCAD. What this adds is the LATERAL shift that keeps the
       * thing you are pointing at under the pointer; zooming toward the middle
       * of the screen while the part you are looking at sits in a corner is what
       * makes a 3D view feel like it is fighting you. See `zoomTowardCursor`.
       *
       * ⚠ ONE DEFINITION, NOT A COPY. Both viewports call the same function in
       * `projection.ts`, which they already both import, so there is no second
       * copy for the parity test to have to police. */
      {
        const r = dom.getBoundingClientRect();
        const z = zoomTowardCursor({
          offsetX: e.clientX - r.left - r.width / 2,
          offsetY: e.clientY - r.top - r.height / 2,
          viewH,
          before,
          after: radius,
          theta,
          phi,
        });
        target.x += z.x;
        target.y += z.y;
      }
      place();
      cameraMoved();
    };
    /**
     * DOUBLE-CLICK TO RE-CENTRE THE VIEW ON WHAT IS UNDER THE POINTER.
     *
     * 🔴 THIS IS THE "CENTRE OF VIEW" HALF OF THE FOUNDER'S ASK (2026-09-09,
     * *"2bee.cad mouse interaction, mouse, center of view"*). Orbit turns about
     * `target`, and `target` was only ever set by `Fit` or by a pan — so
     * inspecting a corner of a big part meant orbiting about a point somewhere
     * off in the middle of the model and chasing the view with pans. Choosing
     * the pivot is what makes orbit feel like it is about the thing you are
     * looking at.
     *
     * ⚠ IT MOVES ONLY `target`. Angles and radius are untouched: the view does
     * not jump, it re-anchors. A re-centre that also re-framed would be `Fit`
     * wearing a different gesture, and this lane already keeps those apart.
     *
     * 🔴 AND A MISS IS NOT A NO-OP. Raycasting the part meshes answers "what
     * solid is under the cursor"; when the answer is nothing — background, a
     * gap, a 2D plate seen edge-on — falling through to the horizontal plane
     * through the CURRENT pivot gives a defensible answer in the same units
     * rather than a click that silently does nothing. A control that sometimes
     * does nothing and never says so teaches that the app is unreliable.
     * `data-pivot-from` publishes which of the two happened, so a test can tell
     * a hit from a fallback and so can anyone reading the DOM.
     */
    const recentre = (e: MouseEvent) => {
      e.preventDefault();
      const r = dom.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      const ndc = new THREE.Vector2(
        ((e.clientX - r.left) / r.width) * 2 - 1,
        -((e.clientY - r.top) / r.height) * 2 + 1,
      );
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, camera);
      /* Only the PART meshes. The ground plane, the grid, the rulers and the
       * pivot triad are instruments; re-centring on the instrument that marks
       * the centre would be a gesture that reports success and does nothing. */
      const parts = scene.children.filter((o) => o.name.startsWith('part:'));
      const hit = ray.intersectObjects(parts, false)[0];
      let from: 'part' | 'plane' | 'none' = 'none';
      if (hit) {
        target.copy(hit.point);
        from = 'part';
      } else {
        /* The horizontal plane through the current pivot. `intersectPlane`
         * returns null when the ray is parallel to it — edge-on views — and
         * that is the one case where nothing sensible exists to pick. */
        const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -target.z);
        const at = new THREE.Vector3();
        if (ray.ray.intersectPlane(plane, at)) {
          target.copy(at);
          from = 'plane';
        }
      }
      dom.setAttribute('data-pivot-from', from);
      if (from === 'none') return;
      place();
      cameraMoved();
    };

    const ctx = (e: Event) => e.preventDefault();
    dom.addEventListener('dblclick', recentre);
    dom.addEventListener('pointerdown', down);
    dom.addEventListener('pointermove', move);
    dom.addEventListener('pointerup', up);
    dom.addEventListener('pointerleave', up);
    dom.addEventListener('wheel', wheel, { passive: false });
    dom.addEventListener('contextmenu', ctx);

    const resize = () => {
      const w = el.clientWidth || 640;
      const h = el.clientHeight || 360;
      viewW = w;
      viewH = h;
      renderer.setSize(w, h, false);
      sizeOverlay(w, h);
      /* Both cameras take the aspect from here — the perspective one as
       * `.aspect`, the orthographic one as the width of its frustum. One call
       * site, so a resize cannot leave one of them stretched. */
      applyProjection();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    place();

    kit.current.frameScene = (c: THREE.Vector3, r: number) => {
      target = c.clone();
      radius = Math.max(r * 2.4, 1);
      place();
      /* A `Fit` is a camera move like any other and is remembered like one —
       * including the automatic first framing, so a browser that has never seen
       * this tab still stores something rather than storing nothing until the
       * operator happens to touch the mouse. */
      cameraMoved();
    };
    /* 🔴 THE CAMERA IS NOT A FUNCTION OF THE MESH. Framing on every result
     * looked like a courtesy and was a defect: the mesh recomputes 250 ms after
     * every keystroke, so a user who had zoomed in on a corner and then typed
     * one character was thrown back to the whole-model view — repeatedly, and
     * with no control that caused it. Orbit survived (θ/φ are not touched) while
     * pan and zoom did not, which is a worse failure than resetting all three:
     * it looks like the viewport is fighting you rather than resetting.
     *
     * OpenSCAD does not move the camera on re-render either, so the behaviour
     * matches the tool this tab mirrors as well as being the right one. The
     * first non-empty scene still frames itself — otherwise the model opens off
     * screen — and after that framing is a control the user presses. */
    kit.current.refit = () => {
      /* 🔴 THE PIVOT, NOT THE BOX CENTRE, AND THE SPAN THAT GOES WITH IT. Both
       * come from {@link framing} and neither is written while the scene is
       * empty, so `Fit` in the middle of a refusal cascade re-frames the last
       * model that actually existed rather than a point at the origin. */
      const c = kit.current.lastPivot;
      const s = kit.current.lastSpan;
      if (!c || !s) return;
      kit.current.frameScene?.(c, s);
    };

    /**
     * Snap to a named view. The corner gizmo and the bottom bar are its only
     * callers.
     *
     * 🔴 IT MOVES THE EYE AND NOTHING ELSE — `target` and `radius` are
     * untouched. A "Top" that also re-framed would silently throw away a zoom
     * the operator had set, which is the same defect `refit` exists to make
     * DELIBERATE rather than automatic. Looking from above and looking at the
     * whole model are two requests, and the bar offers both separately.
     *
     * ⚠ `cameraMoved()` is called for the same reason `frameScene` calls it: a
     * view the operator chose is part of the camera the next session restores.
     */
    kit.current.setView = (v: ViewName) => {
      const want = NAMED_VIEWS[v];
      theta = want.theta;
      phi = want.phi;
      place();
      cameraMoved();
      /* Paint immediately rather than waiting for the next frame: on a hidden
       * or zero-sized pane the tick returns early, and a gizmo that lagged a
       * click would read as a dead control. */
      kit.current.paintGizmo?.(theta, phi);
    };

    const tick = () => {
      kit.current.frame = requestAnimationFrame(tick);
      /* 🔴 A BOX WITH NO SIZE IS A CANVAS NOBODY CAN SEE — stop drawing into it.
       *
       * Added 2026-08-11 with the tab bar. The CAD tab is HIDDEN rather than
       * unmounted when another tab is showing (`Tabs.tsx`), so that the source
       * being typed survives a switch — and `display: none` stops neither this
       * loop nor `resize()`, which falls back to 640x360 when the container
       * measures nothing. Without this, opening the CNC tab would leave a full
       * 3D scene rendering at 60 Hz behind it, forever.
       *
       * ⚠ IT MEASURES ITS OWN BOX RATHER THAN BEING TOLD, which is the weaker of
       * the two mechanisms and is used here for a structural reason, not a
       * preference: `App` knows which tab is showing and tells `Viewport`
       * directly (`paused`), but `CadTab` sits between `App` and this component
       * and is not this change's to modify. Its own geometry is the only fact
       * this component has, and it is a sound one — a zero-sized canvas is
       * exactly the case worth skipping, however it got that way.
       *
       * The frame stays SCHEDULED, so the picture returns on the first frame
       * after the box has a size again, with no restart. */
      if (!el.clientWidth || !el.clientHeight) return;

      /* ── the palette, and then the ruler that is baked out of it ────────
       * Re-resolve the palette when the THEME changes, keyed on the attribute
       * that drives it rather than on a React prop — `App` writes `data-theme`
       * in an effect, and a child's effects run before its parent's, so a prop
       * read here would leave the 3D scene one toggle behind the panels.
       *
       * ⚠ IT MOVED ABOVE THE RENDER, from the bottom of this function. It was
       * below `renderer.render`, which cost one frame of the old palette and was
       * invisible; it is now the input to the ruler's rebuild key, and a rebuild
       * that ran before the palette was re-resolved would bake the OLD colour
       * into the new numbers and then never rebuild again. */
      const theme = document.documentElement.dataset.theme ?? '';
      if (theme !== lastTheme) {
        lastTheme = theme;
        kit.current.applyPalette?.();
      }

      /* ── the projection, on the same idiom as the theme above ────────────
       * 🔴 ONE ENUM COMPARE PER FRAME. The setup effect has `[]` deps and cannot
       * see a prop change, so the mode arrives the way `view.axes` and the theme
       * do: written into the ref by an effect, read here. `place()` is called on
       * the change rather than `applyProjection()` alone, so the frustum is
       * rebuilt from the CURRENT radius — the two are one operation and calling
       * only half of it is how a mode switch ends up showing a stale frustum. */
      if (kit.current.view.projection !== builtProjection) place();

      /* 🔴 ONE STRING COMPARE PER FRAME, AND A REBUILD ONLY WHEN THE DECADE
       * MOVES. See {@link rulerSignature}. `view.scale` is ANDed with
       * `view.axes` here as well as in the props, because `GLView.cc:198` does
       * exactly that and because ticks with no axis line to sit on are an
       * instrument annotating nothing. */
      /* ── the orbit-centre triad, before the pass that draws it ───────────
       * 🔴 TWO COPIES AND A MULTIPLY, AND NOTHING ELSE. No allocation, no
       * rebuild, no lookup: the group exists from setup and this only moves and
       * resizes it. It sits with the axes because every other instrument in
       * this viewport does (`GLView.cc:196`, `:198`, `:225` are one flag), and
       * a fourth toggle is not what the founder asked for.
       *
       * ⚠ `target` AND `radius` ARE THE LIVE ORBIT STATE, read here rather than
       * pushed in from an effect — which is what makes the arrows incapable of
       * disagreeing with where the mouse actually rotates. */
      pivotTriad.visible = kit.current.view.axes;
      if (pivotTriad.visible) {
        pivotTriad.position.copy(target);
        pivotTriad.scale.setScalar(worldPerPixel(radius, viewH) * PIVOT_TRIAD_PX);
      }

      const rulersOn = rulersDrawn(kit.current.view.axes, kit.current.view.scale);
      const reach = kit.current.axisReach ?? 0;
      const want = `${rulerSignature(radius, reach, rulersOn)}|${theme}`;
      if (want !== rulerBuiltFor) {
        rulerBuiltFor = want;
        buildRulers(rulersOn ? rulerPlan(radius, reach) : null);
      }

      renderer.render(scene, camera);

      /* ── the corner gizmo's DOM, repainted only when the eye has moved ──
       * 🔴 OUTSIDE THE `view.axes` GATE BELOW, and deliberately so. The removed
       * WebGL gizmo shared OpenSCAD's single `showaxes` flag with the origin
       * cross and the rulers. This one is a DOM control with click targets —
       * hiding it with the axes would take away the only way to snap the view,
       * on the same keystroke that hides a decoration. The bar and the gizmo are
       * CONTROLS; the cross and the rulers are INSTRUMENTS.
       *
       * ⚠ TWO FLOAT COMPARES PER FRAME, and the paint runs only on a change. */
      if (theta !== paintedTheta || phi !== paintedPhi) {
        paintedTheta = theta;
        paintedPhi = phi;
        kit.current.paintGizmo?.(theta, phi);
      }

      /* 🔴 THE CORNER GIZMO GOES WITH THE AXES, BECAUSE IT DOES IN OPENSCAD.
       * `GLView.cc:225` is `if (showaxes) GLView::showSmallaxes(axescolor)` —
       * the same flag that draws the origin cross at `:196` and gates the scale
       * markers at `:198`. One flag, three instruments. Giving the gizmo its own
       * life here would be a fourth toggle the founder did not ask for and a
       * divergence from the tool he pointed at. */
      if (!kit.current.view.axes) return;

      /* ── the corner gizmo, second pass ──────────────────────────────────
       * 🔴 SIZED FROM THE CANVAS AND FROM NOTHING ELSE. Not `radius`, not
       * `span`, not the model bounds — the whole point of a gizmo is that it
       * is the one thing on screen whose size never moves. The clamp keeps it
       * legible in a small pane and stops it swallowing a large one.
       *
       * ⚠ `setViewport`/`setScissor` take CSS pixels here, the same units
       * `setSize(w, h, false)` was given; three.js applies the pixel ratio.
       *
       * 🔴 THE WEBGL CORNER GIZMO IS GONE, AND A DOM ONE IS BACK. Both halves
       * of that are founder rulings and the second does not erase the first:
       *
       *   2026-08-x  "move the xyz arrow to the corner" — built here, scissored.
       *   later      the arrows were wanted NEAR THE OBJECT instead, like the
       *              CNC tab's triad; this pass was disabled and the pivot triad
       *              at the orbit centre became the orientation indicator.
       *   2026-09-09 "I like the top right corner xyz, and menu structure on the
       *              bottom" — pointing at a product-page 3D viewer.
       *
       * ⚠ THE TWO INDICATORS ANSWER DIFFERENT QUESTIONS, which is why both now
       * stand: the pivot triad is in the WORLD and says what the view turns
       * about (a pan moves it); the corner widget is on the SCREEN and says
       * which way the camera points (nothing moves it). The old corner gizmo was
       * removed for being read as the first.
       *
       * 🔴 AND THE REPLACEMENT IS DOM, NOT A SECOND SCISSORED PASS — see
       * `CornerGizmo` at the foot of this file. The ask is click-to-orient, and
       * a WebGL widget cannot be clicked without a raycaster and a second
       * camera; the DOM one is computed from the SAME `theta`/`phi` this loop
       * orbits with, so it cannot disagree with the picture.
       *
       * ⚠ CORRECTED 2026-09-11: this comment used to end *"The gizmo scene/camera
       * are still built (for the pivot triad's shared axisArrow helper) but not
       * rendered into a scissor box."* **They are not built — `gizmoScene` and
       * `gizmoCamera` do not exist in this file.** `axisArrow` is shared, the
       * scene is not, and a reader looking for a disabled render pass would have
       * gone hunting for code that had already been deleted. */
    };
    tick();

    kit.current.renderer = renderer;
    kit.current.scene = scene;
    kit.current.camera = camera;
    kit.current.key = key;

    return () => {
      if (kit.current.frame) cancelAnimationFrame(kit.current.frame);
      /* A pending camera write must not fire into an unmounted tree — and more
       * to the point, must not fire AFTER the next mount has already restored
       * and moved the camera, which would overwrite the new position with the
       * old one. */
      if (cameraTimer !== null) clearTimeout(cameraTimer);
      ro.disconnect();
      dom.removeEventListener('dblclick', recentre);
      dom.removeEventListener('pointerdown', down);
      dom.removeEventListener('pointermove', move);
      dom.removeEventListener('pointerup', up);
      dom.removeEventListener('pointerleave', up);
      dom.removeEventListener('wheel', wheel);
      dom.removeEventListener('contextmenu', ctx);
      window.removeEventListener('keydown', drawKey);
      overlay.remove();
      /* Built once here, so freed once here. `kit.current.dispose` is emptied
       * on every mesh and would take it. */
      for (const j of pivotJunk) j.dispose();
      /* The ruler is this effect's, not `[result]`'s, so it is freed here.
       * `buildRulers(null)` is the same path an axes-off toggle takes — one
       * teardown, exercised in the ordinary case rather than only on unmount. */
      buildRulers(null);
      renderer.dispose();
      el.removeChild(dom);
      el.removeChild(probe);
    };
  }, []);

  // --- scene contents -------------------------------------------------------
  useEffect(() => {
    const scene = kit.current.scene;
    const key = kit.current.key;
    if (!scene || !key) return;

    for (const d of kit.current.dispose) d();
    kit.current.dispose = [];
    if (selected.current.size) {
      selected.current.clear();
      selectOut.current?.([]);
    }
    for (const o of [...scene.children]) {
      if ((o as THREE.Object3D & { isLight?: boolean }).isLight) continue;
      if (o === key.target) continue;
      /* 🔴 THE RULER IS NOT THIS EFFECT'S TO DELETE. It belongs to the setup
       * effect and is rebuilt on a DECADE change, not on a mesh — removing it
       * here would delete it 250 ms after every keystroke and leave it gone
       * until the next time somebody crossed a power of ten while zooming. That
       * failure looks like a flicker, which is the kind nobody files. */
      if (o === kit.current.rulers) continue;
      /* 🔴 NOR IS THE ORBIT-CENTRE TRIAD. Same ownership, same failure if it is
       * ever lost: it would be deleted 250 ms after every keystroke and never
       * come back, because nothing rebuilds it. That reads as a flicker, which
       * is the kind of defect nobody files. */
      if (o === kit.current.pivotTriad) continue;
      scene.remove(o);
    }

    const track = <T extends { dispose(): void }>(x: T): T => {
      kit.current.dispose.push(() => x.dispose());
      return x;
    };

    // Overall bounds, for the ground plane, the shadow camera and the framing.
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const p of result.parts) {
      if (!p.bounds) continue;
      min.min(new THREE.Vector3(...p.bounds.min));
      max.max(new THREE.Vector3(...p.bounds.max));
    }
    const has = Number.isFinite(min.x);
    const centre = has ? min.clone().add(max).multiplyScalar(0.5) : new THREE.Vector3();
    const span = has ? Math.max(max.x - min.x, max.y - min.y, max.z - min.z, 1) : 100;

    /* Tinted by `applyPalette` on every theme change, like every other
     * theme-driven material in this scene. */
    const originArmMats: THREE.LineBasicMaterial[] = [];

    /* ══════════════════════════════════════════════════════════════════════
       THE ORIGIN CROSS — what stays at [0,0,0] now the triad has moved
       ══════════════════════════════════════════════════════════════════════

       🔴 THE COLOURED TRIAD USED TO BE HERE AND IS NOW A CORNER GIZMO (founder,
       2026-08-11: *"move the xyz arrow to the corner (check how is it positioned
       in openscad)"*). See the gizmo's own note in the setup effect for what
       OpenSCAD does, read at its source.

       🔴 THIS EXISTS BECAUSE MOVING THE TRIAD WOULD OTHERWISE HAVE DELETED AN
       ANSWER. Yesterday's note on the triad said, correctly, that an operator
       reads it to answer *"where does my model sit relative to [0,0,0]"* — the
       question `translate()` is the answer to — and a corner gizmo CANNOT answer
       that: it is screen-fixed and orientation-only. So the origin keeps a
       marker, and it is OpenSCAD's own marker rather than a second coloured
       triad competing with the one in the corner.

       ⚠ FAITHFUL TO `showAxes()` IN EVERYTHING BUT LENGTH. OpenSCAD emits the
       positive half with `w = 0` homogeneous vertices, i.e. literally to
       infinity, and stipples the negative half. `THREE.Line` has no
       to-infinity vertex, so the arms are cut at a multiple of the model span —
       a FINITE APPROXIMATION, said here rather than left to be mistaken for a
       measured extent. It is one muted colour, uncoloured and unlabelled by
       axis, exactly as OpenSCAD draws it: colour and letters are the gizmo's
       job now, and two coloured instruments disagreeing about which one to read
       is worse than one of each.

       ⚠ `showScalemarkers` — the ticks WITH NUMBERS along each axis — is still
       NOT BUILT. It is the half of OpenSCAD's origin axes that carries
       information, and it stays recorded as a gap in `menu.tsx` rather than
       becoming a silent difference.

       🔴 AND IT IS AT A LITERAL `[0,0,0]`, WITH NO LIFT OF ANY KIND — the third
       time this reason has had to be written down. This tab has no sheet, no
       datum and no workpiece; `[0,0,0]` is OpenSCAD's world origin and nothing
       else, so there is nothing here for a cross to be raised clear OF. Lifting
       it would look like an obvious tidy-up and would put the origin marker
       somewhere the origin is not.

       ⚠ PREMISE CORRECTED 2026-08-11, CONCLUSION UNCHANGED — and this is the
       exact reason the sentence was not simply deleted. It used to read
       *"`Viewport.tsx` lifts ITS triad to `aZ = 0.4` … and that lift is
       precisely what the founder complained about"*. Both halves are now false:
       `37bdb0bc6d` removed the lift, having measured that at the view the
       complaint was made from it is **0.23px** — so it cannot have been what
       was seen, and what was seen was the geometry (the CNC tab's z = 0 is the
       declared work zero, `ZDatum`, which is where the fix went). The ban here
       survives its own former justification, which is why it now stands on this
       tab's own facts instead of on the other tab's history.

       ⚠ DEPTH TESTING STAYS ON, unchanged. A model built up from the origin
       hides the first part of each arm inside itself; drawing the cross THROUGH
       the solid would make it legible and would also draw an instrument in front
       of geometry it is behind, which is a different lie from the one it fixes.
       This cross is a statement about the WORLD — where `[0,0,0]` is relative to
       the part — so it is subject to the part. The two instruments that are
       never occluded (the corner gizmo, the orbit-centre triad) are statements
       about the CAMERA, and a camera is not behind anything.

       ⚠ IT IS BUILT IN THE `[result]` EFFECT, NOT PER FRAME, because it is sized
       to the model. The gizmo is not, and is built once. */
    {
      const axes = new THREE.Group();
      axes.name = 'axes';
      const from = new THREE.Vector3(0, 0, 0);
      const reach = Math.max(6, span * 0.75);
      const armMat = track(new THREE.LineBasicMaterial({ transparent: true, opacity: 0.85 }));
      const dashMat = track(
        /* `scale` and `gapSize` are in world units, so the dash is sized to the
         * model like the arm it belongs to — a fixed 1 mm dash on a 2 m assembly
         * is a solid line. */
        new THREE.LineDashedMaterial({
          transparent: true,
          opacity: 0.55,
          dashSize: reach * 0.04,
          gapSize: reach * 0.04,
        }),
      );
      originArmMats.push(armMat, dashMat);

      const arm = (dir: THREE.Vector3) => {
        const plus = new THREE.Line(
          track(new THREE.BufferGeometry().setFromPoints([from, dir.clone().multiplyScalar(reach)])),
          armMat,
        );
        axes.add(plus);
        const minus = new THREE.Line(
          track(new THREE.BufferGeometry().setFromPoints([from, dir.clone().multiplyScalar(-reach)])),
          dashMat,
        );
        /* Without this the dashed material draws a solid line — the shader
         * needs the per-vertex distance attribute and nothing computes it for
         * you. A dash that silently renders solid is the negative half becoming
         * indistinguishable from the positive one. */
        minus.computeLineDistances();
        axes.add(minus);
      };

      arm(new THREE.Vector3(1, 0, 0));
      arm(new THREE.Vector3(0, 1, 0));
      arm(new THREE.Vector3(0, 0, 1));
      /* 🔴 THE TOGGLE IS APPLIED AT BUILD TIME AS WELL AS ON CHANGE. This group
       * is rebuilt on every mesh, so a group built while the axes are off and
       * left `visible` would come back on its own at the next keystroke — the
       * toggle would read as intermittent rather than broken, which is worse. */
      axes.visible = kit.current.view.axes;
      kit.current.originAxes = axes;
      scene.add(axes);
      /* Published for the ruler, whose ticks stop where this line stops. It is
       * the ONE thing the camera-owned ruler needs from the mesh-owned scene. */
      kit.current.axisReach = reach;
    }

    const solidMats: THREE.MeshStandardMaterial[] = [];
    const unsoundMats: THREE.MeshStandardMaterial[] = [];
    const flatMats: THREE.MeshStandardMaterial[] = [];
    const wireMats: THREE.LineBasicMaterial[] = [];
    let groundMat: THREE.MeshStandardMaterial | null = null;
    let grid: THREE.Group | null = null;

    if (has) {
      // Ground, one span below the model, purely to receive the shadow. It is
      // NOT a machine bed and is not labelled as one — this tab has no machine.
      const g = track(new THREE.PlaneGeometry(span * 6, span * 6));
      groundMat = track(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }));
      const ground = new THREE.Mesh(g, groundMat);
      ground.position.set(centre.x, centre.y, min.z - span * 0.08);
      ground.receiveShadow = true;
      ground.name = 'ground';
      scene.add(ground);

      /* 10 mm squares (founder 2026-12-01, `view3d/grid10.ts`), over the same
       * span-x-6 floor as the ground. Lines sit on whole multiples of 10 mm of
       * the MODEL's own X and Y (the grid is not moved in XY), so one runs
       * through the origin cross. It was 24 divisions of span x 6, i.e. a cell
       * size that changed with every model. Colours are set by `applyPalette`. */
      grid = makeGrid10(
        snapOut({ x0: centre.x - span * 3, y0: centre.y - span * 3, x1: centre.x + span * 3, y1: centre.y + span * 3 }),
        0x808080,
        0x808080,
      );
      grid.position.set(0, 0, min.z - span * 0.079);
      scene.add(grid);
      kit.current.dispose.push(() => disposeGrid10(grid));

      // Frame the shadow camera on the model. Left at its default it covers a
      // 10mm box, so anything bigger casts no shadow at all — a low-poly look
      // with no shadows reads as "flat shading is broken", not as a setting.
      const s = span * 1.6;
      key.shadow.camera.left = -s;
      key.shadow.camera.right = s;
      key.shadow.camera.top = s;
      key.shadow.camera.bottom = -s;
      key.shadow.camera.near = 0.1;
      key.shadow.camera.far = span * 12;
      key.position.set(centre.x + span * 1.2, centre.y - span * 1.6, centre.z + span * 2.4);
      key.target.position.copy(centre);
      key.target.updateMatrixWorld();
      key.shadow.camera.updateProjectionMatrix();
    }

    let hueIndex = 0;
    for (const p of result.parts) {
      const geo = track(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.BufferAttribute(p.positions, 3));
      // No normal attribute on purpose: `flatShading` derives the face normal in
      // the shader, and a computed vertex normal would be averaged across faces
      // and fight it.
      const paint = paintOf(p);
      const plan = materialFor(p);
      const mat = track(
        new THREE.MeshStandardMaterial({
          flatShading: true,
          roughness: paint === 'flat' ? 0.95 : 0.78,
          metalness: 0,
          side: paint === 'flat' ? THREE.DoubleSide : THREE.FrontSide,
          transparent: plan.transparent,
          opacity: plan.opacity,
          /* A translucent solid that still wrote depth would hide whatever is
           * behind it while showing through — the worst of both. */
          depthWrite: !plan.transparent,
        }),
      );
      if (plan.colour === null && partHues && paint === 'solid') {
        /* Golden-angle hue per solid: neighbours never share a colour. */
        mat.color = new THREE.Color().setHSL(((hueIndex++ * 137.508) % 360) / 360, 0.55, 0.55);
      } else if (plan.colour === null) {
        /* Only the theme-driven materials go in these lists. A material whose
         * colour the SOURCE chose must not be re-tinted by `applyPalette` on
         * the next theme change — that is how a red part quietly becomes amber
         * when someone flips to dark mode. */
        (paint === 'solid' ? solidMats : paint === 'unsound' ? unsoundMats : flatMats).push(mat);
      } else {
        mat.color = new THREE.Color(plan.colour);
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `part:${p.id}`;
      mesh.userData.verdict = p.audit?.verdict ?? 'flat';
      // A 2D plate has no volume and casts no shadow, because a shadow is the
      // one cue that reads as "this is a solid".
      mesh.castShadow = paint !== 'flat';
      mesh.receiveShadow = paint !== 'flat';
      scene.add(mesh);

      if (paint !== 'solid') {
        // Wireframe over anything not proven closed. The point is that it CANNOT
        // be mistaken for a finished solid at a glance — the overlay text is the
        // authority, and this is the part of the warning that survives someone
        // looking only at the picture.
        const wg = track(new THREE.WireframeGeometry(geo));
        const wm = track(new THREE.LineBasicMaterial({ transparent: true, opacity: 0.5 }));
        wireMats.push(wm);
        const wire = new THREE.LineSegments(wg, wm);
        wire.name = `wire:${p.id}`;
        scene.add(wire);
      }
    }

    const applyPalette = () => {
      const token = kit.current.token;
      if (!token) return;
      const bg = token('var(--bg)');
      const panel = token('var(--panel)');
      const line = token('var(--line)');
      const ink = token('var(--ink)');
      const accent = token('var(--accent)');
      const bad = token('var(--color-status-error)');
      const muted = token('var(--muted)');

      scene.background = bg;
      if (groundMat) groundMat.color = panel.clone().lerp(bg, 0.5);
      // The grid's colours are materials, so a theme change tints them in place.
      // The 10 mm lines are fainter than the 100 mm ones: there are ten times as many.
      if (grid) paintGrid10(grid, line, line.clone().lerp(panel, 0.6));
      // A trustworthy solid is brand amber pulled toward the surface it sits on.
      for (const m of solidMats) m.color = accent.clone().lerp(panel, 0.35);
      // An unsound one is the status-error colour, undiluted. It is meant to be
      // the loudest thing on screen.
      for (const m of unsoundMats) m.color = bad;
      for (const m of wireMats) m.color = bad.clone().lerp(ink, 0.35);
      // 2D reads as annotation, not as material.
      for (const m of flatMats) m.color = muted.clone().lerp(panel, 0.25);
      /* The origin cross is an INSTRUMENT and reads as one: a single muted
       * colour, no per-axis hue. OpenSCAD draws its own origin axes in one grey
       * for the same reason — the coloured, labelled triad is the corner gizmo,
       * and two coloured instruments in one viewport is a question about which
       * to read. */
      for (const m of originArmMats) m.color = muted.clone().lerp(ink, 0.2);
    };
    kit.current.applyPalette = applyPalette;
    applyPalette();

    /* ══════════════════════════════════════════════════════════════════════
       WHAT THE CAMERA ORBITS (founder, 2026-08-11: *"the center (mouse
       rotation) should be in the middle of the base area"*)
       ══════════════════════════════════════════════════════════════════════

       🔴 WHAT IT WAS BEFORE THIS CHANGE, MEASURED RATHER THAN REMEMBERED: the
       target was `centre`, the full three-axis midpoint of the bounds, captured
       here and handed to `frameScene`. A 40 mm box standing on z = 0 therefore
       orbited about a point 20 mm in the air. It is now {@link framing}'s pivot
       — the XY centre at z = 0 — with the framing radius re-derived about that
       pivot so `Fit` still contains the model.

       🔴 AND THIS IS THE ONLY PLACE IT IS COMPUTED, WHICH IS WHAT KEEPS IT OFF
       THE PER-KEYSTROKE PATH. This effect runs on `[result]` — the DEBOUNCED
       mesh — and it does not move the camera: it only records where the camera
       WOULD go. Only `frameScene` moves it, and `frameScene` has exactly two
       callers, both explicit: the first non-empty scene, and the `Fit` button.
       A pivot recomputed into the live camera on every parse would make the view
       lurch under the operator's hands as they type, and it would read as a
       rendering fault rather than as a camera policy.

       ⚠ AN EMPTY SCENE LEAVES ALL OF IT ALONE. `framing(null)` is `null`, so
       `lastPivot`/`lastSpan` keep their previous values and `framedOnce` stays
       false until something has actually been drawn. A refusal cascade mid-edit
       — a half-typed `difference(` renders the tree minus every subtree — must
       not be able to fling the camera anywhere, and `Fit` pressed in that state
       re-frames the last real model rather than a point at the origin. */
    const frame = framing(
      has ? { min: [min.x, min.y, min.z], max: [max.x, max.y, max.z] } : null,
    );
    if (frame) {
      kit.current.lastPivot = new THREE.Vector3(...frame.pivot);
      kit.current.lastSpan = frame.span;
      // ONCE. See the note on `refit` — after the first framing the camera
      // belongs to the user, and the "Fit" control is how they hand it back.
      if (!kit.current.framedOnce) {
        kit.current.framedOnce = true;
        kit.current.frameScene?.(kit.current.lastPivot, frame.span);
      }
    }
  }, [result, partHues]);

  /**
   * 🔴 THE TOGGLES, PUSHED INTO THE RENDER LOOP RATHER THAN CLOSED OVER.
   *
   * The setup effect has `[]` deps deliberately — re-running it would tear down
   * the renderer and the canvas — so it cannot see a prop that changed. It reads
   * `kit.current.view` on each frame instead, and this is the one writer.
   *
   * ⚠ THE ORIGIN CROSS IS SET HERE **AND** AT BUILD TIME IN THE `[result]`
   * EFFECT. Neither alone is enough: this one misses a group built after the
   * toggle changed, and that one misses a toggle changed after the group was
   * built. The ruler needs no equivalent because its rebuild key already
   * contains the toggle.
   */
  useEffect(() => {
    kit.current.view = { axes: showAxes, scale: showScaleMarkers, projection };
    if (kit.current.originAxes) kit.current.originAxes.visible = showAxes;
  }, [showAxes, showScaleMarkers, projection]);

  const solids = result.parts.filter((p) => p.dim === 3);
  const unsound = solids.filter((p) => p.audit && p.audit.verdict !== 'closed');
  const colourOverridden = useMemo(
    () => result.parts.filter((p) => materialFor(p).overridden !== null),
    [result],
  );

  /**
   * 🔴 A GREEN THAT FIRES ON EVERY SUCCESSFUL PARSE IS NOT A SIGNAL.
   *
   * This box used to open with `MESH AUDITED — watertight` in the OK colour on
   * every clean model, which is nearly every model — and a banner that is almost
   * always present is one the eye stops reading, including on the day it says
   * something else in the same slot (founder, 2026-08-11: *"remove MESH
   * AUDITED"*).
   *
   * 🔴 THE AUDIT'S ANSWER DID NOT GO WITH THE LABEL. `preview.tsx` refuses to
   * draw what the audit cannot stand behind, `record.ts` refuses to save it and
   * `Export as STL` refuses on the same terms — so a verdict that is anything
   * other than `trusted` is stated here as loudly as before, and MORE
   * conspicuously now that nothing occupies the slot when it is fine.
   *
   * ⚠ `suspect` IS NOT FINE. It is what a model with a refused construct
   * reports: sound geometry that is MISSING a feature the source asked for. It
   * is the state most likely to be mis-read as clean once the green is gone, so
   * it is on the loud side of this line, in the warn colour, by name.
   */
  const quiet = result.trust === 'trusted';
  /**
   * 🔴 WHETHER THERE IS ANYTHING TO SAY AT ALL — the gate the whole overlay
   * hangs on, and it is deliberately NOT `!quiet` alone.
   *
   * The unsound list and the colour-override sentence are both reachable only
   * from a part whose audit is not `closed`, and `mesh.ts` returns `untrusted`
   * for exactly that — so `!quiet` would in fact cover them today. That is an
   * argument about somebody ELSE's function, made here, about a fact that could
   * change in `mesh.ts` without anything going red. So each statement gates on
   * its own content: this box appears when there is something in it, and a
   * future verdict rule cannot silently take a statement off the picture.
   */
  const speak = !quiet || unsound.length > 0 || colourOverridden.length > 0;
  const tone =
    result.trust === 'trusted'
      ? 'var(--line)'
      : result.trust === 'untrusted'
        ? 'var(--bad)'
        : result.trust === 'nothing'
          ? 'var(--muted)'
          : 'var(--warn)';

  return (
    <div
      data-testid="cad-preview"
      data-trust={result.trust}
      data-stale={stale ? 'yes' : 'no'}
      /* Absent until measured — see the state's note. */
      data-gl={gl ? (gl.ok ? 'ok' : 'unavailable') : undefined}
      style={{ position: 'relative', width: '100%', height: '100%', minHeight: 260 }}
    >
      {/* 🔴 NOT RENDERED WITHOUT A RENDERER. With no WebGL there is no camera
          to orient, so every end of this widget would be a dead control — the
          same rule the `Fit` button follows two blocks down, and the reason that
          slot swaps in a sentence instead of a disabled button. */}
      {gl?.ok ? <CornerGizmo onPick={pickView} register={registerGizmo} /> : null}

      {gl && !gl.ok ? (
        /* 🔴 THE ALARM BLOCK AND THE STALE BANNER STAY. They are ordinary markup
         * and they carry the two facts that matter most when there is no
         * picture: what the mesher concluded, and whether it concluded it about
         * the source currently in the editor. The absence panel is inset to
         * clear both rather than covering them — losing the audit because the
         * canvas failed would be exactly the trade this whole change exists to
         * refuse.
         *
         * ⚠ IT MOVED TO THE LOWER HALF ON 2026-08-11, because the overlays it
         * has to clear moved to the top with the verdict box's removal. A panel
         * inset to dodge a banner that is no longer under it would have covered
         * the banner that now is. */
        <GlUnavailable
          testid="cad-preview-gl-unavailable"
          detail={gl.detail ?? 'no message'}
          unaffected="The parse, the mesh audit and the diagnostics"
          stillWorks={
            'Everything else on this tab still works: the editor and the source in it, the ' +
            'console with every refusal and warning on its own line, and the audit verdict ' +
            'above — which is the mesher’s answer, not the picture’s.'
          }
          style={{
            position: 'absolute',
            top: '45%',
            left: 0,
            right: 0,
            bottom: 0,
            borderRadius: 'var(--radius)',
            border: '1px solid var(--line)',
          }}
        />
      ) : (
        <div
          ref={host}
          /* 🔴 THE DRAG DIRECTIONS LIVE ON THE THING THEY DESCRIBE. They used to
           * be the first sentence of a three-sentence footer under the picture,
           * which the founder removed (2026-08-11). A tooltip on the viewport
           * itself is where a hand that is already on it will look, and it costs
           * no vertical space on every model forever. The directions themselves
           * were measured against OpenSCAD's convention (2026-08-10 audit, F3) —
           * see the note above `pointerdown`, which is the authority for them. */
          /* 🔴 AND THE SECOND SENTENCE IS THE ONE THAT STOPS A `translate()`
           * GOING TO THE WRONG PLACE. Coloured, lettered XYZ arrows are read as
           * the origin by everybody; these ones sit at the point the view
           * rotates and zooms about, which is only the origin by coincidence.
           * The picture cannot say that for itself, so it is said here and on
           * the `Fit` control — the two places a hand is already going. */
          title={
            'Left-drag (or shift-drag) to move · right-drag (or alt-drag) to rotate · wheel to zoom toward the pointer · ' +
            'DOUBLE-CLICK to re-centre the view on what is under the cursor — the same on every 3D view in this app. ' +
            (onDrawMark ? 'RIGHT-CLICK (no drag) to draw a mark for the AI; right-click again or Esc to stop. ' : '') +
            'The coloured X/Y/Z arrows mark the point all three turn about, NOT [0,0,0] — the plain ' +
            'grey cross with the dashed negative arms is the origin.'
          }
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: 'var(--radius)',
            overflow: 'hidden',
            border: '1px solid var(--line)',
            // Dimmed while the mesh is behind the source. The picture is still
            // there — hiding it would lose the last known-good shape — but it is
            // visibly not current.
            opacity: stale ? 0.35 : 1,
            transition: 'opacity 120ms linear',
          }}
        />
      )}

      {/* ══════════════════════════════════════════════════════════════════
          THE OVERLAY COLUMN — and it is TOP-ANCHORED ON PURPOSE
          ══════════════════════════════════════════════════════════════════

          🔴 `cad-preview-verdict` IS GONE (founder, 2026-08-11: *"remove
          cad-preview-verdict"*), AND IT WAS NOT A RESTATEMENT OF ANYTHING —
          checked before deleting, because four of the six things in it had no
          second home:

            · the verdict WORD and the mesher's `trustDetail` — nowhere else on
              screen. `Design → Check Validity` prints them behind a menu.
            · the UNSOUND SOLIDS list — the ONLY statement of mesh soundness
              anywhere in this tab since `MESH AUDITED` was removed the same
              morning. `consoleLines()` reads `mesh.issues`; a part's `audit`
              is not an issue and never reaches the console.
            · the COLOUR-OVERRIDE sentence — the only place the operator is told
              that the colour they wrote is not the colour they are looking at.
            · the `Fit` control — the only caller of `refit`, and the only route
              back to a framed view now that the camera is not reset per mesh.

          So all four MOVED, into the block below, and only the sixth was
          genuinely a duplicate: the `N refused · N flagged · see the console`
          line. Its refusal half is inside `trustDetail` verbatim (*"…are
          missing from this picture entirely. What you see is a subset of the
          model"*), and its warning half is the console pane's rows plus the
          dock tab's badge — which `112d2e34b9` ruled must stay visible whatever
          pane is showing, precisely so this surface does not have to repeat it.

          🔴 WHAT ACTUALLY CHANGED, THEN, IS THE THING THE FOUNDER WAS LOOKING
          AT: the box rendered on EVERY model, bordered and padded, taking up to
          38% of the picture, because the `Fit` row in it was unconditional. It
          now says nothing when there is nothing to say — the same rule that
          removed `MESH AUDITED`, the counts strip and the export receipt.

          🔴 AND THE POSITION IS A GUARANTEE, NOT A NUMBER. The old box spanned
          `left: 8 … right: 8, bottom: 8` and therefore covered the corner gizmo,
          which was answered with a shared `GIZMO_CLEARANCE` and a test asserting
          the two could not drift. **Everything here is anchored to the TOP**, so
          no overlay can reach the bottom-left corner at any pane size, and the
          constant and its test are removed as the orphans they became. */}
      <div
        style={{
          position: 'absolute',
          top: 8,
          left: 8,
          right: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          /* The column is only as tall as its content, but it still spans the
           * full width — so it is transparent to the pointer and each child
           * opts back in. A dead band across a viewport is indistinguishable
           * from a broken viewport. */
          pointerEvents: 'none',
        }}
      >
        {drawUi.on || drawUi.last === 'missed' ? (
          <div
            data-testid="cad-draw-banner"
            role="status"
            style={{
              padding: '6px 8px',
              borderRadius: 'var(--radius)',
              background: 'var(--panel)',
              border: `1px solid ${drawUi.last === 'missed' ? 'var(--warn)' : 'var(--line)'}`,
              fontSize: 12,
            }}
          >
            {drawUi.last === 'missed'
              ? 'That mark touched no part, so nothing was sent to the AI. Draw over the part you mean.'
              : drawUi.last === 'sent'
                ? 'Mark added to your AI request. Draw another, or right-click or Esc to stop drawing.'
                : 'Drawing: left-drag over a part to mark it for the AI. Right-click or Esc to stop.'}
          </div>
        ) : null}
        {stale && (
          <div
            data-testid="cad-preview-stale"
            style={{
              padding: '6px 8px',
              borderRadius: 'var(--radius)',
              border: '1px solid var(--warn)',
              background: 'var(--panel)',
              color: 'var(--warn)',
              fontWeight: 600,
              /* 🔴 IT MUST NOT EAT THE DRAG. This banner spans the full width of
               * the viewport across the top, and it is pure information — there
               * is nothing in it to click, scroll or select. Left interactive it
               * swallowed every pointerdown that started in that strip, so an
               * orbit begun at the top of the picture simply did not happen, on
               * a surface whose only interaction IS dragging. Stated on the
               * element itself and not inherited from the column: this is the
               * property a test reads, and a child that opted back in would be
               * the same defect with the same symptom. */
              pointerEvents: 'none',
            }}
          >
            STALE — the source has changed and this is the previous mesh. Not a picture of what is in the editor.
          </div>
        )}

        {/* Everything the audit has to say, and nothing when it has nothing.
            It sits ON the picture rather than in a panel elsewhere, because the
            picture is the thing being believed. */}
        {speak && (
          <div
            data-testid="cad-preview-alarm"
            style={{
              /* ⚠ INTERACTIVE, AND THEREFORE IT COSTS DRAG AREA. It has to be:
               * it scrolls, and its text is meant to be selectable and quoted.
               * The mitigation is to keep it SMALL and to keep it rare — it is
               * absent on a clean model, which is most of them. */
              pointerEvents: 'auto',
              /* A fixed pixel cap rather than a percentage: this is a flex child
               * of an auto-height column, and a percentage max-height against an
               * auto-height parent computes to `none` — a silent no-op that
               * would let a model with forty unsound parts cover the picture. */
              maxHeight: 220,
              overflow: 'auto',
              padding: '8px 10px',
              borderRadius: 'var(--radius)',
              border: `1px solid ${tone}`,
              background: 'var(--panel)',
              fontSize: 12,
              lineHeight: 1.45,
            }}
          >
            {/* The verdict WORD, and only when there is one to give. */}
            {quiet ? null : (
              <div style={{ color: tone, fontWeight: 700, marginBottom: 4 }}>
                {result.trust === 'untrusted'
                  ? 'DO NOT TRUST THIS PICTURE'
                  : result.trust === 'nothing'
                    ? 'NOTHING DRAWN'
                    : 'PARTLY TRUSTED — this picture is missing something your source asked for'}
              </div>
            )}

            {/* 🔴 `trustDetail` IS THE MESHER'S OWN SENTENCE AND IT IS THE ONE
                THING THAT SURVIVES SOMEBODY READING ONLY THIS BOX — it is where
                "N construct(s) were REFUSED" reaches the picture, because a
                construct refused by the PARSER is not a `MeshIssue` and so
                never becomes a console row about the mesh. It is printed
                whenever the verdict is not clean; when it IS clean the sentence
                says so, which is the thing that was removed. */}
            {quiet ? null : <div style={{ color: 'var(--muted)' }}>{result.trustDetail}</div>}

            {/* 🔴 THE MESH AUDIT'S OWN ANSWER, PER PART, AND THIS IS ITS ONLY
                HOME. The console lists diagnostics; an audit verdict is not a
                diagnostic and `consoleLines()` cannot see it. Deleting this with
                the box would have left the tab with no statement at all that a
                solid is open or non-manifold — on the morning the green banner
                that used to say the opposite was also removed. */}
            {unsound.length > 0 && (
              <ul data-testid="cad-preview-unsound" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {unsound.map((p) => (
                  <li key={p.id} style={{ marginBottom: 3 }}>
                    <span style={{ color: 'var(--bad)' }}>
                      line {p.line} · {p.label} · {p.audit!.verdict}
                    </span>{' '}
                    <span style={{ color: 'var(--muted)' }}>{p.audit!.detail}</span>
                  </li>
                ))}
              </ul>
            )}

            {/* 🔴 A COLOUR THE SOURCE ASKED FOR AND THE PICTURE REFUSED HAS TO
                SAY SO. `materialFor` overrules a `color()` on any part whose
                audit is not `closed`, so the loudest thing on screen cannot be
                switched off from the source. That is the right rule and it makes
                the viewport disagree with a line the operator wrote — silently,
                unless this sentence is here. It appears ONLY when it actually
                happened. */}
            {colourOverridden.length > 0 && (
              <div data-testid="cad-preview-colour-overridden" style={{ color: 'var(--warn)', marginTop: 6 }}>
                {colourOverridden.length} part(s) carry a color() this picture is NOT using — they failed the
                mesh audit and are drawn in the error colour instead, because a part that cannot be trusted
                must not be paintable. Lines {colourOverridden.map((p) => p.line).join(', ')}.
              </div>
            )}
          </div>
        )}

      </div>

      {/* ══════════════════════════════════════════════════════════════════
          THE BOTTOM STRIP — its own container, and it was inside the column
          for exactly one test run
          ══════════════════════════════════════════════════════════════════

          🔴 THE OVERLAY COLUMN IS `top: 8` AND CONTENT-HEIGHT. A bar placed in
          it renders at the TOP of the pane — so the "bottom bar" the founder
          asked for appeared under the corner gizmo and, being 72 px of SVG
          away, the gizmo INTERCEPTED THE CLICK ON `Fit`. Playwright's log named
          it exactly: *"<svg data-testid="cad-gizmo"> intercepts pointer
          events"*.

          ⚠ IT LOOKED RIGHT IN EVERY OTHER RESPECT — painted, styled, buttons
          live — and only a real click found it. That is twice in one change
          that a control was visibly perfect and functionally dead, once by
          z-order and once by anchoring.

          ⚠ AND THE COLUMN'S OWN COMMENT SAYS *"Everything here is anchored to
          the TOP, so no overlay can reach the bottom-left corner at any pane
          size"* — written when the gizmo lived in the bottom LEFT of the canvas.
          The gizmo is now top-RIGHT and this strip is bottom-right, so that
          guarantee is not the one that matters any more; what matters is that
          the two are at opposite ends of the pane. Stated here rather than
          deleted there, because the sentence was true when written. */}
      <div
        style={{
          position: 'absolute',
          left: 8,
          right: 8,
          bottom: 8,
          display: 'flex',
          justifyContent: 'flex-end',
          /* Same rule as the column: transparent to the pointer, children opt
           * back in. A dead band across the foot of a viewport is a viewport
           * that has stopped orbiting near the bottom edge. */
          pointerEvents: 'none',
        }}
      >
        {/* The words for the 10 mm floor grid (founder 2026-12-01), at the left
            end of the strip, away from the bar. Only when the grid is drawn:
            a renderer, and something to stand the grid under. */}
        {gl?.ok && result.parts.some((p) => p.positions.length > 0) ? (
          <Grid10Note testid="cad-grid10-note" style={{ marginRight: 'auto', alignSelf: 'flex-end' }} />
        ) : null}
        {/* 🔴 NO DEAD CONTROLS IN THE DEGRADED STATE. With no renderer there is
            no orbit, no pan, no zoom and nothing for `Fit` to fit — `refit` is
            never assigned, so the button would render, look live, and do NOTHING
            when pressed. A dead control is worse than a missing one: it teaches
            that the tab is broken rather than that the picture is absent, and
            the absence panel has already said which it is. The one sentence in
            this slot that is NOT about the camera — that nothing this lane has
            produced has ever been cut — is what takes its place, because it is
            true whether or not anything is drawn. */}
        {gl && !gl.ok ? (
          <div style={{ color: 'var(--muted)', fontSize: 12, pointerEvents: 'none' }}>
            Nothing this app has produced has ever been cut.
          </div>
        ) : (
          /* ══════════════════════════════════════════════════════════════
             THE BOTTOM BAR (founder, 2026-09-09: *"menu structure on the
             bottom"*, pointing at a product-page 3D viewer)
             ══════════════════════════════════════════════════════════════

             🔴 IT CARRIES THE VIEWPORT'S OWN CAMERA ACTIONS AND NOTHING ELSE.
             Axes, scale markers and the projection mode are `CadTab`'s menu
             items, bound to the persisted layout; copying them here would give
             every one of those settings TWO controls and one of them would
             eventually stop matching. **A duplicated control is a drift source,
             not a convenience.** What is here is what did not exist before —
             named views — plus `Fit`, which moved rather than being copied.

             ⚠ AND `Fit` IS NOT A VIEW. The seven named views move the EYE and
             leave the zoom and the pan alone; `Fit` re-frames. They are separate
             requests and the bar keeps them visibly apart, because a "Top" that
             silently re-framed is the defect `refit` was made explicit to
             avoid. */
          <div
            data-testid="cad-preview-bar"
            style={{
              alignSelf: 'stretch',
              display: 'flex',
              gap: 6,
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'flex-end',
              pointerEvents: 'auto',
            }}
          >
            {(['iso', 'top', 'front', 'right'] as ViewName[]).map((v) => (
              <button
                key={v}
                type="button"
                data-testid={`cad-view-${v}`}
                onClick={() => kit.current.setView?.(v)}
                title={viewTitle(v)}
              >
                {v === 'iso' ? 'Iso' : v[0].toUpperCase() + v.slice(1)}
              </button>
            ))}
            {/* The other three — back, left, bottom — are on the gizmo's
                unlabelled ends rather than here. Seven buttons in a bar over a
                400-pixel pane is a wall; the gizmo already offers all six
                directions and says which is which by pointing. */}
            <span aria-hidden style={{ width: 1, alignSelf: 'stretch', background: 'var(--line)', margin: '0 2px' }} />
            <button
              type="button"
              data-testid="cad-preview-fit"
              onClick={() => kit.current.refit?.()}
              title={
                'Frames the whole model again, about the point the view orbits and zooms about — the ' +
                'point the coloured X/Y/Z arrows sit on. That point is the XY centre of the model at ' +
                'z = 0, and a pan moves it; it is NOT [0,0,0], which is marked by the plain grey cross. ' +
                'The camera is no longer reset when the mesh recomputes, so this is what gives the ' +
                'whole model back.'
              }
            >
              Fit
            </button>
          </div>
        )}
      </div>
    </div>
  );
}


/**
 * THE CORNER GIZMO — six clickable axis ends, painted from `theta`/`phi`.
 *
 * 🔴 IT IS PAINTED IMPERATIVELY AND HOLDS NO REACT STATE. The camera moves on
 * every frame of a drag; a `setState` per frame on the one surface whose entire
 * interaction is dragging is the stutter, not the storage — the same reasoning
 * that made `onCameraChange` a debounced ref rather than a state setter. So the
 * render loop calls `paintGizmo`, which writes attributes on nodes it already
 * holds.
 *
 * ⚠ THE NEGATIVE ENDS ARE NOT REORDERED BY DEPTH. In SVG, "behind" means
 * "earlier in the document", and reordering would mean React and this painter
 * both owning child order. Depth is carried by OPACITY and RADIUS instead, which
 * is enough to tell a near end from a far one and cannot fight the reconciler.
 */
function CornerGizmo({
  onPick,
  register,
}: {
  onPick: (v: ViewName) => void;
  register: (paint: ((theta: number, phi: number) => void) | undefined) => void;
}) {
  const ends = useRef(new Map<string, { g: SVGGElement; line: SVGLineElement; dot: SVGCircleElement; text: SVGTextElement | null }>());

  useEffect(() => {
    const paint = (theta: number, phi: number) => {
      const R = 26;
      for (const a of gizmoAxes({ theta, phi })) {
        const node = ends.current.get(`${a.axis}${a.sign}`);
        if (!node) continue;
        const x = a.x * R;
        /* ⚠ SVG's y runs DOWN and the gizmo's runs UP. One negation, here, at
         * the single point where the two coordinate systems meet. */
        const y = -a.y * R;
        node.line.setAttribute('x2', String(x));
        node.line.setAttribute('y2', String(y));
        node.dot.setAttribute('cx', String(x));
        node.dot.setAttribute('cy', String(y));
        /* Nearer ends are bigger and more solid. The floor is not 0: an end
         * pointing straight away still has to be CLICKABLE, and an invisible
         * control is a dead one. */
        const near = (a.depth + 1) / 2;
        node.dot.setAttribute('r', String(a.sign === 1 ? 4 + near * 2 : 3 + near * 1.5));
        node.g.setAttribute('opacity', String(0.35 + near * 0.65));
        if (node.text) {
          node.text.setAttribute('x', String(x));
          node.text.setAttribute('y', String(y + 3.5));
        }
      }
    };
    register(paint);
    return () => register(undefined);
  }, [register]);

  const put = (key: string) => (g: SVGGElement | null) => {
    if (!g) {
      ends.current.delete(key);
      return;
    }
    const line = g.querySelector('line');
    const dot = g.querySelector('circle');
    if (line && dot) ends.current.set(key, { g, line, dot, text: g.querySelector('text') });
  };

  const COLOUR: Record<'x' | 'y' | 'z', string> = { x: '#e5484d', y: '#46a758', z: '#3b82f6' };

  return (
    <svg
      data-testid="cad-gizmo"
      width={72}
      height={72}
      viewBox="-36 -36 72 72"
      role="group"
      aria-label="View orientation — click an axis to look down it"
      style={{
        position: 'absolute',
        top: 8,
        right: 8,
        pointerEvents: 'auto',
        /* 🔴 ABOVE THE CANVAS, AND THIS WAS A REAL DEFECT FOR ONE RUN. The
         * gizmo is mounted BEFORE the canvas host in the tree, so without a
         * stacking context the canvas — `position: absolute; inset: 0` — sits on
         * top and swallows every click. It looked perfect: painted, tracking the
         * camera, six coloured ends, and not one of them pressable.
         *
         * ⚠ IT PAINTED CORRECTLY THROUGHOUT, which is why only a browser test
         * could find it. `e2e` caught it on the click and the unit tests could
         * not have: the geometry was right, the markup was right, and the widget
         * was six dead controls — the exact failure the degraded-state gate in
         * `gl-absent.test.ts` exists to prevent, arriving through z-order
         * instead of through a missing renderer.
         *
         * `2` clears the canvas (unstacked) and stays under the overlay column
         * below, which carries the audit text and must not be covered. */
        zIndex: 2,
        /* The canvas behind is dark or light with the theme; the gizmo's own
         * ground is a token so it stays legible in both without a second
         * palette. */
        background: 'color-mix(in srgb, var(--bg) 55%, transparent)',
        borderRadius: '50%',
      }}
    >
      {(['x', 'y', 'z'] as const).flatMap((axis) =>
        ([1, -1] as const).map((sign) => {
          const view = viewForAxis(axis, sign);
          const key = `${axis}${sign}`;
          return (
            <g key={key} ref={put(key)} style={{ cursor: 'pointer' }} onClick={() => onPick(view)}>
              <title>{viewTitle(view)}</title>
              {/* Only the positive ends draw a shaft: six lines through one
                  point is a star, not an orientation. */}
              <line
                x1={0}
                y1={0}
                x2={0}
                y2={0}
                stroke={COLOUR[axis]}
                strokeWidth={sign === 1 ? 1.6 : 0}
                strokeLinecap="round"
              />
              <circle
                cx={0}
                cy={0}
                r={4}
                fill={sign === 1 ? COLOUR[axis] : 'var(--bg)'}
                stroke={COLOUR[axis]}
                strokeWidth={1.2}
                data-testid={`cad-gizmo-${view}`}
              />
              {sign === 1 ? (
                <text
                  x={0}
                  y={0}
                  textAnchor="middle"
                  fontSize={8}
                  fontWeight={700}
                  fill="var(--bg)"
                  style={{ pointerEvents: 'none' }}
                >
                  {axis.toUpperCase()}
                </text>
              ) : null}
            </g>
          );
        }),
      )}
    </svg>
  );
}

export default CadPreview;
