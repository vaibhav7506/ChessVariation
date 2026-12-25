import { expect, test } from '@playwright/test';

// 20 valid plies (10 full moves).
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
  test(`mobile review layout stays pinned with zero page scroll over 20 plies (${vp.name})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');

    await page.getByRole('button', { name: 'Start Standard Game' }).click();
    const sanInput = page.getByLabel('Enter move in standard algebraic notation');
    const playBtn = page.getByRole('button', { name: 'Play' });
    for (const san of TWENTY_MOVES) {
      await sanInput.fill(san);
      await playBtn.click();
    }

    await page.getByRole('button', { name: 'Resign' }).click();
    await page.getByRole('button', { name: 'Confirm resign' }).click();
    await page.getByRole('button', { name: 'Review game' }).click();
    await page.getByRole('button', { name: 'Start review' }).waitFor({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Start review' }).click();

    const board = page.locator('.board-wrapper');
    const coach = page.getByTestId('coach-card');
    const nav = page.getByRole('group', { name: 'Review navigation' });
    const firstBtn = page.getByRole('button', { name: 'First move' });
    const nextBtn = page.getByRole('button', { name: 'Next move' });

    await expect(board).toBeVisible();
    await expect(coach).toBeVisible();
    await expect(nav).toBeVisible();

    const assertInsideViewport = async (label: string) => {
      const dims = await page.evaluate(() => ({
        scrollY: window.scrollY,
        scrollH: document.documentElement.scrollHeight,
        innerH: window.innerHeight,
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
      }));
      expect(dims.scrollY, `${label} scrollY`).toBe(0);
      expect(dims.scrollH, `${label} scrollH`).toBeLessThanOrEqual(dims.innerH + 1);
      expect(dims.scrollW, `${label} scrollW`).toBeLessThanOrEqual(dims.innerW);

      for (const [name, loc] of [
        ['coach', coach],
        ['nav', nav],
        ['board', board],
      ] as const) {
        const box = await loc.boundingBox();
        expect(box, `${label} ${name} box`).not.toBeNull();
        if (box !== null) {
          expect(box.y, `${label} ${name} top`).toBeGreaterThanOrEqual(0);
          expect(
            box.y + box.height,
            `${label} ${name} bottom`,
          ).toBeLessThanOrEqual(dims.innerH + 1);
        }
      }
    };

    const initialBoardBox = await board.boundingBox();
    expect(initialBoardBox).not.toBeNull();
    await firstBtn.click();
    await assertInsideViewport('ply 1');

    // Step through all 20 plies verifying zero page scroll & rock-solid board bounding box.
    for (let ply = 2; ply <= 20; ply++) {
      await nextBtn.click();
      const box = await board.boundingBox();
      expect(box).not.toBeNull();
      if (box !== null && initialBoardBox !== null) {
        expect(Math.abs(box.y - initialBoardBox.y), `ply ${ply} board y`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(box.width - initialBoardBox.width), `ply ${ply} board w`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(box.height - initialBoardBox.height), `ply ${ply} board h`).toBeLessThanOrEqual(0.5);
      }
      if (ply === 10 || ply === 20) {
        await assertInsideViewport(`ply ${ply}`);
      }
    }

    // Simulate mobile browser address bar hiding/showing (resize height).
    const shorterH = Math.max(660, vp.height - 84);
    await page.setViewportSize({ width: vp.width, height: shorterH });
    await page.waitForTimeout(150);
    await assertInsideViewport(`resized ${shorterH}`);

    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(150);
    await assertInsideViewport(`restored ${vp.height}`);
  });
}
