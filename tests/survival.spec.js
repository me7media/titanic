import { test, expect } from '@playwright/test';

test('🌡️ characters freeze slowly on the open deck', async ({ page }) => {
    await page.goto('http://127.0.0.1:3000');
    const drop = await page.evaluate(async () => {
        const { updateGameplay } = await import('/js/main.js');
        const { game } = await import('/js/state.js');
        game.time = 100; // survival stats change every 2 s of game time
        const before = game.players.jack.warmth;
        updateGameplay();
        return before - game.players.jack.warmth;
    });
    expect(drop).toBeCloseTo(0.25, 5);
});
