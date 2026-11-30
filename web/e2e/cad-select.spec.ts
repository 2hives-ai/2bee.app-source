/*
 * 2bee.cad — click-to-select in the 3D view, driven through the REAL WebGL canvas
 * (founder 2026-11-30: "highlights the whole cylinder, rectangle ... etc even I
 * should able to add/remove selection with ctrl?").
 *
 * `tests/cad-select.test.ts` proves `pickLeaf` / `leafReference` on numbers. It
 * cannot see the raycaster, the pointer handlers, the modifier key, the overlay
 * or the prompt — this file is the check that does (open item (4) of 2026-11-30:
 * "no browser test clicks the WebGL view").
 *
 * Asserted on what the user sees and what the AI receives:
 *   - the chat prompt text (the reference the model gets), and
 *   - the pixels under the click (the blue overlay is actually drawn).
 * `data-selected` on the canvas is read only to wait; it is set by the same code
 * that builds the overlay, so it is the handler's claim about itself, never the
 * proof.
 *
 * Screen positions are FOUND, not assumed: the camera's first framing is the
 * app's business, so the test scans a grid with plain clicks and keeps the first
 * point whose reference names each solid. A scan that finds neither is a red,
 * because clicking the model then does not select it.
 */
import { test, expect, type Page } from '@playwright/test';
import { seedTab } from './tab';

/* Two separate solids, one per line, so each reference names its own line. */
const SRC = 'cube([20, 20, 10]);\ntranslate([40, 0, 0]) cylinder(d = 16, h = 10, $fn = 48);\n';
const CUBE = '[cube at line 1';
const CYL = '[cylinder at line 2';
const MOD = 'ControlOrMeta' as const;

test.beforeEach(async ({ page }) => {
  await seedTab(page, 'cad');
  await page.addInitScript(
    ([src]) => {
      window.localStorage.setItem('2bee.app.cad.view', 'chat');
      window.localStorage.setItem(
        '2bee.app.cad.session',
        JSON.stringify({ v: 1, src, baseline: '', savedName: null, undoStep: null, camera: null }),
      );
    },
    [SRC],
  );
});

type Pt = { x: number; y: number };

/** Mean RGB of a 5×5 patch of the page at `p` (page coordinates). */
async function patch(page: Page, p: Pt): Promise<[number, number, number]> {
  const png = await page.screenshot({ clip: { x: p.x - 2, y: p.y - 2, width: 5, height: 5 } });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let r = 0, gr = 0, b = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
    return [r / n, gr / n, b / n] as [number, number, number];
  }, png.toString('base64'));
}

test('click selects a whole solid, Ctrl/Cmd+click adds and removes, empty space clears; prompt and pixels follow', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-cad').click();
  const canvas = page.getByTestId('cad-preview-canvas');
  const prompt = page.getByTestId('cad-chat-prompt');
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  const empty: Pt = { x: box.x + 6, y: box.y + 6 };
  const selected = () => canvas.getAttribute('data-selected');

  /* Find one point on each solid. The mesh arrives after the page does, so the scan repeats until it sees one. */
  let onCube: Pt | null = null;
  let onCyl: Pt | null = null;
  await expect
    .poll(
      async () => {
        for (let j = 1; j < 12 && !(onCube && onCyl); j++) {
          for (let i = 1; i < 16 && !(onCube && onCyl); i++) {
            const p = { x: box.x + (box.width * i) / 16, y: box.y + (box.height * j) / 12 };
            await page.mouse.click(p.x, p.y);
            if ((await selected()) !== '1') continue;
            const t = await prompt.inputValue();
            if (!onCube && t.includes(CUBE) && !t.includes(CYL)) onCube = p;
            if (!onCyl && t.includes(CYL) && !t.includes(CUBE)) onCyl = p;
          }
        }
        return Boolean(onCube && onCyl);
      },
      { timeout: 30_000, message: 'no click on the canvas selected the cube AND the cylinder' },
    )
    .toBe(true);
  const a = onCube as unknown as Pt;
  const c = onCyl as unknown as Pt;

  /* Empty space clears, and the reference leaves the prompt. */
  await page.mouse.click(empty.x, empty.y);
  await expect.poll(selected).toBe('0');
  await expect(prompt).not.toHaveValue(/\[(cube|cylinder) at line/);
  await page.waitForTimeout(300);
  const before = await patch(page, a);

  /* Plain click: the cube alone, named with its line, and drawn blue. */
  await page.mouse.click(a.x, a.y);
  await expect.poll(selected).toBe('1');
  await expect(prompt).toHaveValue(/\[cube at line 1/);
  await expect(prompt).not.toHaveValue(/\[cylinder at line 2/);
  await page.waitForTimeout(300);
  const after = await patch(page, a);
  const blueGain = after[2] - after[0] - (before[2] - before[0]);
  expect(blueGain, `overlay not drawn: before ${before.map(Math.round)} after ${after.map(Math.round)}`).toBeGreaterThan(25);

  /* Ctrl/Cmd+click adds the cylinder: both named, the cube once (a selection REPLACES its old text). */
  await page.keyboard.down(MOD);
  await page.mouse.click(c.x, c.y);
  await page.keyboard.up(MOD);
  await expect.poll(selected).toBe('2');
  const both = await prompt.inputValue();
  expect(both).toContain(CUBE);
  expect(both).toContain(CYL);
  expect(both.split(CUBE).length - 1).toBe(1);

  /* Ctrl/Cmd+click on the cube again removes it, and only it. */
  await page.keyboard.down(MOD);
  await page.mouse.click(a.x, a.y);
  await page.keyboard.up(MOD);
  await expect.poll(selected).toBe('1');
  await expect(prompt).not.toHaveValue(/\[cube at line 1/);
  await expect(prompt).toHaveValue(/\[cylinder at line 2/);
  await page.waitForTimeout(300);
  const removed = await patch(page, a);
  expect(Math.abs(removed[2] - before[2]) + Math.abs(removed[0] - before[0]), `cube still highlighted: ${removed.map(Math.round)} vs ${before.map(Math.round)}`).toBeLessThan(12);

  /* Ctrl/Cmd+click on empty space keeps the selection (a slipped Ctrl-click must not wipe it). */
  await page.keyboard.down(MOD);
  await page.mouse.click(empty.x, empty.y);
  await page.keyboard.up(MOD);
  await page.waitForTimeout(200);
  expect(await selected()).toBe('1');

  /* Plain click on empty space clears everything. */
  await page.mouse.click(empty.x, empty.y);
  await expect.poll(selected).toBe('0');
  await expect(prompt).not.toHaveValue(/\[(cube|cylinder) at line/);
});
