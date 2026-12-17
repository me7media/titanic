import { test, expect } from '@playwright/test';

/** Records the audio context and counts created sound sources. */
async function openGame(page) {
    await page.addInitScript(() => {
        window.__audio = { engines: 0, notes: 0, session: { type: 'auto' } };
        Object.defineProperty(navigator, 'audioSession', { value: window.__audio.session });
        const Native = window.AudioContext;
        window.AudioContext = class extends Native {
            constructor() { super(); window.__audio.ctx = this; }
            createBufferSource() { window.__audio.engines++; return super.createBufferSource(); }
            createOscillator() { window.__audio.notes++; return super.createOscillator(); }
        };
    });
    await page.goto('http://127.0.0.1:3000');
    await page.click('#start-btn');
}

const read = page => page.evaluate(() => {
    const { ctx, engines, notes, session } = window.__audio;
    return { state: ctx.state, engines, notes, session: session.type };
});

test.describe('🔊 Audio', () => {
    test('plays in iPhone silent mode', async ({ page }) => {
        await openGame(page);
        await expect.poll(async () => (await read(page)).notes).toBeGreaterThan(0);
        expect((await read(page)).session).toBe('playback');
    });

    test('a tap resumes interrupted sound without doubling it', async ({ page }) => {
        await openGame(page);
        await expect.poll(async () => (await read(page)).notes).toBeGreaterThan(0);

        await page.evaluate(() => window.__audio.ctx.suspend());
        await page.mouse.click(5, 5);
        await page.mouse.click(5, 5);

        await expect.poll(async () => (await read(page)).state).toBe('running');
        expect((await read(page)).engines).toBe(1);
    });
});
