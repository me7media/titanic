// Performance regression tests. They count objects, GPU resources, lights, draw calls and frames
// instead of measuring FPS, so the results do not depend on how fast the machine is.
import { test, expect } from '@playwright/test';

const LOOP = 'renderer.setAnimationLoop(limitedLoop);';

// Headless Chromium may render in software: a small viewport and one test at a time keep it fast
test.use({ viewport: { width: 480, height: 270 } });
test.describe.configure({ mode: 'default' });
test.setTimeout(300_000);

/** Opens the game with renderer and scene exposed as window.__perf (test-only source patch). */
async function openGame(page) {
    await page.route('**/js/main.js', async route => {
        const source = await (await route.fetch()).text();
        if (!source.includes(LOOP)) throw new Error(`main.js no longer contains "${LOOP}"`);
        await route.fulfill({
            contentType: 'text/javascript',
            body: source.replace(LOOP, `window.__perf = { renderer, scene }; ${LOOP}`),
        });
    });
    await page.goto('http://127.0.0.1:3000');
    await page.waitForFunction(() => window.__perf, null, { polling: 100 });
}

async function startGame(page, icebergMode = 'off') {
    await page.click('#start-btn');
    await page.evaluate(async mode => {
        const { game } = await import('/js/state.js');
        game.icebergMode = mode;
    }, icebergMode);
    // Not waitForFunction: an async predicate returns a promise, which counts as true at once
    await expect.poll(() => page.evaluate(async () => (await import('/js/state.js')).game.running)).toBe(true);
    await waitFrames(page, 90);
}

// Polls on a timer: the default rAF polling would distort the synthetic clock of the FPS test
async function waitFrames(page, count) {
    const target = await page.evaluate(n => window.__perf.renderer.info.render.frame + n, count);
    await page.waitForFunction(t => window.__perf.renderer.info.render.frame >= t, target, { polling: 100, timeout: 180_000 });
}

function snapshot(page) {
    return page.evaluate(() => {
        const { renderer, scene } = window.__perf;
        let objects = 0;
        let pointLights = 0;
        scene.traverse(() => objects++);
        scene.traverseVisible(o => { if (o.isPointLight) pointLights++; });
        return {
            objects,
            pointLights,
            geometries: renderer.info.memory.geometries,
            calls: renderer.info.render.calls,
            pixelRatio: renderer.getPixelRatio(),
        };
    });
}

test.describe('⚡ Performance budgets', () => {
    test('smoke and wakes do not accumulate while sailing', async ({ page }) => {
        await openGame(page);
        await startGame(page);
        const before = await snapshot(page);
        await waitFrames(page, 300);
        const after = await snapshot(page);

        // Smoke and wakes are random, so allow noise; a leak adds hundreds over 300 frames
        expect(after.objects - before.objects).toBeLessThan(150);
        expect(after.geometries - before.geometries).toBeLessThan(10);
    });

    test('removed icebergs free their GPU memory', async ({ page }) => {
        await openGame(page);
        await startGame(page);
        const before = await snapshot(page);

        await page.evaluate(async () => {
            const { icebergs } = await import('/js/environment.js');
            for (let i = 0; i < 20; i++) window.spawnIceberg();
            // Upload all of them to the GPU wherever the camera looks, and keep them off the ship
            icebergs.forEach(ice => {
                ice.position.set(0, 0, 120);
                ice.traverse(part => { part.frustumCulled = false; });
            });
        });
        await waitFrames(page, 30);
        expect((await snapshot(page)).geometries).toBeGreaterThan(before.geometries + 40);

        await page.evaluate(async () => {
            const { icebergs } = await import('/js/environment.js');
            icebergs.forEach(ice => { ice.position.x = -1000; });
        });
        await waitFrames(page, 30);
        expect((await snapshot(page)).geometries).toBeLessThan(before.geometries + 10);
    });

    test('no icebergs appear when they are switched off', async ({ page }) => {
        await openGame(page);
        await startGame(page);
        await page.evaluate(() => { Math.random = () => 0.0001; }); // every spawn chance succeeds
        await waitFrames(page, 60);

        const count = await page.evaluate(async () => (await import('/js/environment.js')).icebergs.length);
        expect(count).toBe(0);
    });

    test('only lights of the current room are active', async ({ page }) => {
        await openGame(page);
        await startGame(page);
        expect((await snapshot(page)).pointLights).toBe(0);

        const expected = { DINING: 7, CABIN: 2, LOUNGE: 2, DECK: 0 };
        for (const [room, lights] of Object.entries(expected)) {
            await page.keyboard.press('k');
            await expect(page.locator('#message-display')).toContainText(room);
            await waitFrames(page, 5);
            expect((await snapshot(page)).pointLights, room).toBe(lights);
        }
    });

    test.describe('on a 3x screen', () => {
        test.use({ deviceScaleFactor: 3 });

        test('render resolution is capped at 2x', async ({ page }) => {
            await openGame(page);
            await waitFrames(page, 2);
            expect((await snapshot(page)).pixelRatio).toBe(2);
        });
    });

    test('start view stays within the draw call budget', async ({ page }) => {
        await openGame(page);
        await waitFrames(page, 10);
        const { calls } = await snapshot(page);

        expect(calls).toBeLessThan(800); // about 640 now, 1100 without porthole instancing
    });

    test('rendering is capped at 60 FPS on a 120 Hz screen', async ({ page }) => {
        // Replace the display refresh with a synthetic 120 Hz clock
        await page.addInitScript(() => {
            let now = 0;
            window.__ticks = 0;
            window.requestAnimationFrame = callback => setTimeout(() => {
                now += 1000 / 120;
                window.__ticks++;
                callback(now);
            }, 0);
        });
        await openGame(page);

        const read = () => page.evaluate(() => ({ ticks: window.__ticks, frames: window.__perf.renderer.info.render.frame }));
        const before = await read();
        await waitFrames(page, 60);
        const after = await read();

        expect((after.frames - before.frames) / (after.ticks - before.ticks)).toBeCloseTo(0.5, 1);
    });
});
