import { expect, test } from '@playwright/test';

// 20 valid plies (10 full moves) that produce 10 rows in the move list.
const TWENTY_MOVES: readonly string[] = [
  'e4', 'e5',
  'Nf3', 'Nc6',
  'Bb5', 'a6',
  'Ba4', 'Nf6',
  'O-O', 'Be7',
  'Re1', 'b5',
  'Bb3', 'd6',
  'c3', 'O-O',
  'h3', 'Na5',
  'Bc2', 'c5',
];

const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844 },
  { name: '360x740', width: 360, height: 740 },
] as const;

for (const vp of VIEWPORTS) {
  test(`mobile board stays fixed and window never scrolls over 20 plies (${vp.name})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');

    // Enable a clock preset so clock visibility is also verified.
    await page.getByRole('button', { name: '5+0' }).click();
    await page.getByRole('button', { name: 'Start Standard Game' }).click();

    const board = page.locator('.board-wrapper');
    await expect(board).toBeVisible();

    const initialBox = await board.boundingBox();
    expect(initialBox).not.toBeNull();
    if (initialBox === null) {
      throw new Error('Board bounding box unavailable');
    }
    expect(Math.abs(initialBox.width - initialBox.height)).toBeLessThanOrEqual(1.5);
    const initialScrollY = await page.evaluate(() => window.scrollY);
    expect(initialScrollY).toBe(0);

    // No horizontal overflow on the document.
    const docOverflowX = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(docOverflowX).toBeLessThanOrEqual(0);

    // Verify touch handling CSS.
    const boardTouchAction = await board.evaluate(
      (el) => getComputedStyle(el).touchAction,
    );
    expect(boardTouchAction).toBe('none');
    const btnTouchAction = await page
      .getByRole('button', { name: 'Flip board' })
      .evaluate((el) => getComputedStyle(el).touchAction);
    expect(btnTouchAction).toBe('manipulation');

    // Verify clocks, captured pieces, and key controls are reachable without scrolling.
    for (const loc of [
      page.getByLabel(/White clock/),
      page.getByLabel(/Black clock/),
      page.locator('.captured-row').first(),
      page.locator('.captured-row').nth(1),
      page.getByRole('button', { name: 'Flip board' }),
      page.getByRole('button', { name: 'Offer draw' }),
      page.getByRole('button', { name: 'Resign' }),
      page.getByRole('button', { name: 'Moves' }),
    ]) {
      const box = await loc.boundingBox();
      expect(box).not.toBeNull();
      if (box === null) continue;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 1);
    }

    // Verify minimum 44px tap targets on mobile controls.
    for (const name of ['Flip board', 'Offer draw', 'New game', 'Modes', 'Resign', 'Moves']) {
      const box = await page.getByRole('button', { name }).boundingBox();
      expect(box).not.toBeNull();
      if (box !== null) {
        expect(box.height, `${name} tap height`).toBeGreaterThanOrEqual(44);
      }
    }

    const sanInput = page.getByLabel('Enter move in standard algebraic notation');
    const playBtn = page.getByRole('button', { name: 'Play' });

    const scrollEvents: string[] = [];

    for (const [i, san] of TWENTY_MOVES.entries()) {
      await sanInput.fill(san);
      await playBtn.click();

      const afterBox = await board.boundingBox();
      expect(afterBox).not.toBeNull();
      if (afterBox === null) {
        throw new Error(`Board box lost after ply ${i + 1}`);
      }
      const scrollY = await page.evaluate(() => window.scrollY);

      if (
        Math.abs(afterBox.y - initialBox.y) > 0.5 ||
        Math.abs(afterBox.width - initialBox.width) > 0.5 ||
        Math.abs(afterBox.height - initialBox.height) > 0.5 ||
        scrollY !== initialScrollY
      ) {
        scrollEvents.push(
          `ply ${i + 1} (${san}): y=${afterBox.y.toFixed(1)} (init ${initialBox.y.toFixed(1)}), ` +
            `w=${afterBox.width.toFixed(1)} (init ${initialBox.width.toFixed(1)}), ` +
            `h=${afterBox.height.toFixed(1)} (init ${initialBox.height.toFixed(1)}), ` +
            `scrollY=${scrollY} (init ${initialScrollY})`,
        );
      }
    }

    expect(
      scrollEvents,
      `Board moved or page scrolled during 20 plies at ${vp.name}:\n${scrollEvents.join('\n')}`,
    ).toEqual([]);

    // Live announcer remains active with the latest move.
    await expect(page.locator('[aria-live="polite"]').first()).toContainText(/c5/);

    // Horizontal single-line move strip scrolled right to latest move.
    const stripMetrics = await page.locator('.mobile-move-strip').evaluate((el) => ({
      scrollLeft: el.scrollLeft,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      clientHeight: el.clientHeight,
    }));
    expect(stripMetrics.clientHeight).toBeLessThanOrEqual(48);
    expect(stripMetrics.scrollWidth).toBeGreaterThan(stripMetrics.clientWidth);
    expect(stripMetrics.scrollLeft).toBeGreaterThan(0);

    // Full two-column move list opens in a bottom sheet without moving the board.
    await page.getByRole('button', { name: 'Moves' }).click();
    const sheet = page.locator('#move-sheet-panel');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('cell', { name: 'e4' })).toBeVisible();
    await expect(sheet.getByRole('cell', { name: 'c5' })).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(sheet).toBeHidden();

    const finalBox = await board.boundingBox();
    expect(finalBox).not.toBeNull();
    if (finalBox !== null) {
      expect(Math.abs(finalBox.y - initialBox.y)).toBeLessThanOrEqual(0.5);
    }
  });

  test(`mobile board stays fixed on click moves too (${vp.name})`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');

    await page.getByRole('button', { name: '5+0' }).click();
    await page.getByRole('button', { name: 'Start Standard Game' }).click();

    const board = page.locator('.board-wrapper');
    await expect(board).toBeVisible();

    const initialBox = await board.boundingBox();
    expect(initialBox).not.toBeNull();
    if (initialBox === null) {
      throw new Error('Board bounding box unavailable');
    }

    const clickMoves: readonly [string, string][] = [
      ['e2', 'e4'], ['e7', 'e5'],
      ['g1', 'f3'], ['b8', 'c6'],
      ['f1', 'b5'], ['a7', 'a6'],
      ['b5', 'a4'], ['g8', 'f6'],
      ['e1', 'g1'], ['f8', 'e7'],
      ['f1', 'e1'], ['b7', 'b5'],
      ['a4', 'b3'], ['d7', 'd6'],
      ['c2', 'c3'], ['e8', 'g8'],
      ['h2', 'h3'], ['c6', 'a5'],
      ['b3', 'c2'], ['c7', 'c5'],
    ];

    const drift: string[] = [];
    for (const [i, [from, to]] of clickMoves.entries()) {
      await page.locator(`[data-square="${from}"]`).click();
      await page.locator(`[data-square="${to}"]`).click();

      const afterBox = await board.boundingBox();
      const scrollY = await page.evaluate(() => window.scrollY);
      if (
        afterBox === null ||
        Math.abs(afterBox.y - initialBox.y) > 0.5 ||
        Math.abs(afterBox.width - initialBox.width) > 0.5 ||
        Math.abs(afterBox.height - initialBox.height) > 0.5 ||
        scrollY !== 0
      ) {
        drift.push(
          `ply ${i + 1} (${from}-${to}): y=${afterBox?.y.toFixed(1) ?? 'null'} (init ${initialBox.y.toFixed(1)}), ` +
            `w=${afterBox?.width.toFixed(1) ?? 'null'}, h=${afterBox?.height.toFixed(1) ?? 'null'}, scrollY=${scrollY}`,
        );
      }
    }

    expect(
      drift,
      `Board moved or page scrolled on click moves at ${vp.name}:\n${drift.join('\n')}`,
    ).toEqual([]);
  });
}

test('desktop layout keeps inline two-column move list and hides mobile strip (1280x800)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Start Standard Game' }).click();

  await expect(page.locator('.mobile-move-strip-bar')).toBeHidden();
  await expect(page.locator('#move-sheet-panel')).toBeVisible();
});
