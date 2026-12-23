import { expect, test } from './test';
import type {} from './fixture/real';

test('revoking microphone access clears micActive and allows a new request', { tag: '@chromium' }, async ({ page }) => {
  await page.goto('/real.html');
  const toggle = page.getByRole('button', { name: 'Toggle microphone' });
  const active = page.getByTestId('mic-active');
  await toggle.click();
  await expect(active).toHaveText('true');

  // Revoke permission in this Chromium context so the browser ends the track.
  // Calling track.stop() ourselves would skip the ended event.
  const session = await page.context().newCDPSession(page);
  const { targetInfo } = await session.send('Target.getTargetInfo');
  const permission = (setting: 'denied' | 'granted') =>
    session.send('Browser.setPermission', {
      permission: { name: 'microphone' },
      setting,
      origin: new URL(page.url()).origin,
      browserContextId: targetInfo.browserContextId,
    });

  await permission('denied');
  await expect.poll(() => page.evaluate(() =>
    window.audioTest.streams[0].getAudioTracks()[0].readyState,
  )).toBe('ended');
  await expect(active).toHaveText('false');

  await permission('granted');
  await toggle.click();
  await expect(active).toHaveText('true');
  expect(await page.evaluate(() => window.audioTest.streams[1].getAudioTracks()[0].readyState)).toBe('live');
});

test('an interrupted play cannot pause a later play on the same track', async ({ page }) => {
  await page.goto('/real.html');
  await expect.poll(() => page.evaluate(() => window.audioTest.loaded)).toBe(true);
  await page.mouse.click(1, 1);
  const result = await page.evaluate(async () => {
    const { core, contexts, tone } = window.audioTest;
    await contexts[0].resume();
    const url = tone(440);
    try {
      // Start at loadedmetadata, while the first play is still interruptible.
      await core.load(url);
      const first = core.play();
      core.pause();
      const last = core.play();
      const [, latest] = await Promise.allSettled([first, last]);
      return latest.status;
    } finally {
      URL.revokeObjectURL(url);
    }
  });
  expect(result).toBe('fulfilled');
  await expect.poll(() => page.evaluate(() => {
    const { core } = window.audioTest;
    return core.getState().isPlaying && (core.getCurrentTime() ?? 0) > 0;
  })).toBe(true);
});
