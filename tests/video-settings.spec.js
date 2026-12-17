import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 480, height: 270 } });
test.describe.configure({ mode: 'default' });
test.setTimeout(300_000);

/** Opens the game with a synthetic 120 Hz display and renderer and scene exposed as window.__perf. */
async function openGame(page) {
    await page.addInitScript(() => {
        let now = 0;
        window.__ticks = 0;
        window.requestAnimationFrame = callback => setTimeout(() => {
            now += 1000 / 120;
            window.__ticks++;
            callback(now);
        }, 0);
    });
    await page.route('**/js/main.js', async route => {
        const source = await (await route.fetch()).text();
        const loop = 'renderer.setAnimationLoop(limitedLoop);';
        await route.fulfill({ contentType: 'text/javascript', body: source.replace(loop, `window.__perf = { renderer, scene }; ${loop}`) });
    });
    await page.goto('http://127.0.0.1:3000');
    await page.waitForFunction(() => window.__perf, null, { polling: 100 });
    // Clicks are dispatched directly: Playwright's actionability checks would use the synthetic clock
    await page.locator('#start-btn').dispatchEvent('click');
    // Not waitForFunction: an async predicate returns a promise, which counts as true at once
    await expect.poll(() => page.evaluate(async () => (await import('/js/state.js')).game.running)).toBe(true);
}

const choose = (page, setting, value) => page.locator(`[data-setting="${setting}"][data-value="${value}"]`).dispatchEvent('click');

/** Rendered frames and game time per display refresh. */
async function rates(page) {
    const read = () => page.evaluate(async () => {
        const { game } = await import('/js/state.js');
        return { ticks: window.__ticks, frames: window.__perf.renderer.info.render.frame, time: game.time };
    });
    const a = await read();
    await page.waitForFunction(t => window.__ticks >= t, a.ticks + 160, { polling: 100, timeout: 180_000 });
    const b = await read();
    return { frames: (b.frames - a.frames) / (b.ticks - a.ticks), time: (b.time - a.time) / (b.ticks - a.ticks) };
}

function shadowState(page) {
    return page.evaluate(() => {
        const { renderer, scene } = window.__perf;
        const moon = scene.children.find(o => o.isDirectionalLight);
        return { type: renderer.shadowMap.type, size: moon.shadow.map?.width };
    });
}

test.describe('⚙️ Video settings', () => {
    test('30 FPS halves rendering and keeps the game speed', async ({ page }) => {
        await openGame(page);
        const full = await rates(page);
        await choose(page, 'fps', '30');
        const half = await rates(page);

        expect(full.frames).toBeCloseTo(0.5, 1);
        expect(half.frames).toBeCloseTo(0.25, 1);
        expect(half.time).toBeCloseTo(full.time, 3);
    });

    test('simple shadows use a smaller shadow map and can be switched back', async ({ page }) => {
        await openGame(page);
        await expect.poll(() => shadowState(page)).toEqual({ type: 2, size: 2048 }); // PCFSoftShadowMap

        await choose(page, 'shadows', 'low');
        await expect.poll(() => shadowState(page)).toEqual({ type: 1, size: 1024 }); // PCFShadowMap

        await choose(page, 'shadows', 'high');
        await expect.poll(() => shadowState(page)).toEqual({ type: 2, size: 2048 });
    });

    for (const [name, width, height] of [['portrait', 360, 740], ['landscape', 640, 360]]) {
        test(`the menu button is not covered on a small ${name} phone`, async ({ browser }) => {
            const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
            const page = await context.newPage();
            await page.goto('http://127.0.0.1:3000');
            await page.click('#start-btn');
            await page.tap('#btn-video'); // fails if another control intercepts the tap
            await expect(page.locator('#video-menu')).toBeVisible();
            await context.close();
        });
    }

    test('panel blur can be switched off and the choices survive a reload', async ({ page }) => {
        await page.goto('http://127.0.0.1:3000');
        const blur = () => page.locator('#mode-indicator').evaluate(el => getComputedStyle(el).backdropFilter);
        expect(await blur()).toContain('blur');

        await page.click('#start-btn');
        await page.click('#btn-video');
        await page.click('[data-setting="blur"][data-value="false"]');
        await page.click('[data-setting="fps"][data-value="30"]');
        await page.click('#close-video');
        await expect(page.locator('#video-menu')).toBeHidden();

        await page.reload();
        expect(await blur()).toBe('none');
        await expect(page.locator('[data-setting="fps"][data-value="30"]')).toHaveClass(/active/);
    });
});
