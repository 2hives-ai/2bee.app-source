/*
 * 2bee.cad: draw a mark on the 3D view for the AI (founder 2026-12-16: "able to draw on cad 2bee_app to
 * reference for the ai specific element (using mouse, right click and draw)"), driven through the REAL
 * WebGL canvas.
 *
 * Asserted on what the AI receives (the chat prompt) and what the user sees (red pixels under the stroke,
 * the banner). `data-draw` on the canvas is read only to wait.
 * Covered: right-click turns draw mode on; a drag across both solids names both by line; a drag over empty
 * space sends nothing and says so; right-click turns it off and a left-drag pans again (no mark).
 */
import { test, expect, type Page } from '@playwright/test';
import { seedTab } from './tab';

/* Two separate solids, one per line, so each reference names its own line. */
const SRC = 'cube([20, 20, 10]);\ntranslate([40, 0, 0]) cylinder(d = 16, h = 10, $fn = 48);\n';
const CUBE = '[cube at line 1';
const CYL = '[cylinder at line 2';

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


test('right-click, drag across two solids: both named in the prompt and drawn red; empty stroke sends nothing; right-click ends', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-cad').click();
  const canvas = page.getByTestId('cad-preview-canvas');
  const prompt = page.getByTestId('cad-chat-prompt');
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  const empty: Pt = { x: box.x + 6, y: box.y + 6 };
  const selected = () => canvas.getAttribute('data-selected');

  /* Find one point on each solid by clicking (same scan as cad-select), then clear the selection. */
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
  await page.mouse.click(empty.x, empty.y);
  await expect.poll(selected).toBe('0');
  /* The prompt is disabled with no AI configured, so it is read, never typed into: clearing the selection
   * took the click references out, and nothing drawn is in it yet. */
  await expect(prompt).not.toHaveValue(/\[(cube|cylinder) at line|drawn mark/);

  /* Right-click (no drag) turns draw mode on. */
  await expect.poll(() => canvas.getAttribute('data-draw')).toBe('off');
  await page.mouse.click(empty.x, empty.y, { button: 'right' });
  await expect.poll(() => canvas.getAttribute('data-draw')).toBe('on');
  await expect(page.getByTestId('cad-draw-banner')).toContainText('Drawing');

  /* Left-drag from the cube to the cylinder: one mark naming both, by line. */
  const mid: Pt = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
  const before = await patch(page, mid);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(c.x, c.y, { steps: 25 });
  await page.mouse.up();
  await expect.poll(() => canvas.getAttribute('data-draw-last')).toBe('sent:2');
  const t = await prompt.inputValue();
  expect(t).toMatch(/\[drawn mark on (cube at line 1, cylinder at line 2|cylinder at line 2, cube at line 1); spans x .* mm\]/);
  await expect(page.getByTestId('cad-draw-banner')).toContainText('Mark added');
  const after = await patch(page, mid);
  const redGain = after[0] - after[2] - (before[0] - before[2]);
  expect(redGain, `stroke not drawn: before ${before.map(Math.round)} after ${after.map(Math.round)}`).toBeGreaterThan(25);

  /* A stroke over empty space sends nothing and says so. */
  await page.mouse.move(box.x + 4, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 8, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => canvas.getAttribute('data-draw-last')).toBe('missed');
  await expect(page.getByTestId('cad-draw-banner')).toContainText('touched no part');
  expect(await prompt.inputValue()).toBe(t);

  /* Right-click again ends draw mode; a left-drag is a pan again and adds no mark. */
  await page.mouse.click(empty.x, empty.y, { button: 'right' });
  await expect.poll(() => canvas.getAttribute('data-draw')).toBe('off');
  await expect(page.getByTestId('cad-draw-banner')).toHaveCount(0);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(c.x, c.y, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await prompt.inputValue()).toBe(t);
});
