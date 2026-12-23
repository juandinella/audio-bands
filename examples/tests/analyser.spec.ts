import { expect, test } from '../../tests/browser/test';

type MicWindow = Window & { grantMic?: () => void; track?: MediaStreamTrack };

test('returning to Line releases a microphone granted after the switch', async ({ page, context }) => {
  await context.grantPermissions(['microphone']);
  await page.addInitScript(() => {
    const mic = window as MicWindow;
    const request = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      await new Promise<void>((resolve) => { mic.grantMic = resolve; });
      const stream = await request(constraints);
      mic.track = stream.getAudioTracks()[0];
      return stream;
    };
  });
  await page.goto('/');
  const input = page.getByRole('region', { name: 'Input' });
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await expect(play).toBeEnabled();
  await input.getByText('Mic', { exact: true }).click();
  await page.waitForFunction(() => Boolean((window as MicWindow).grantMic));
  await input.getByText('Line', { exact: true }).click();
  await expect(play).toBeEnabled();
  await page.evaluate(() => (window as MicWindow).grantMic!());
  await expect.poll(() => page.evaluate(() => (window as MicWindow).track?.readyState)).toBe('ended');
  await expect(page.getByRole('region', { name: 'Deck' }).getByRole('status')).toHaveText('Stopped');
});

test('switching to Mic cancels playback queued for a loading track', async ({ page, context }) => {
  await context.grantPermissions(['microphone']);
  await page.goto('/');
  const status = page.getByRole('region', { name: 'Deck' }).getByRole('status');
  const input = page.getByRole('region', { name: 'Input' });
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await play.click();
  await expect(status).toContainText('Playing');

  // Hold the next track until the microphone is active.
  const url = '**/audio/drive.m4a';
  await page.route(url, async route => {
    await expect(status).toHaveText('Mic in');
    await route.continue();
  }, { times: 1 });
  const request = page.waitForRequest(url);
  await page.getByRole('button', { name: 'Next track' }).click();
  await request;
  const response = page.waitForResponse(url);
  await input.getByText('Mic', { exact: true }).click();
  await response;
  await input.getByText('Line', { exact: true }).click();
  await expect(play).toBeEnabled();
  await expect(status).toHaveText('Stopped');
});

for (const sampleRate of [44100, 48000]) {
  test(`spectrum colors follow the default band edges at ${sampleRate} Hz`, async ({ page }) => {
    await page.addInitScript((rate) => {
      const NativeContext = window.AudioContext;
      window.AudioContext = class extends NativeContext {
        constructor(options?: AudioContextOptions) {
          super({ ...options, sampleRate: rate });
        }
      };
      const colors: string[] = [];
      Object.assign(window, { spectrumColors: colors });
      const paint = CanvasRenderingContext2D.prototype.fillRect;
      CanvasRenderingContext2D.prototype.fillRect = function (x, y, width, height) {
        if (this.canvas.matches('.x-mode-spectrum canvas')) {
          if (x === 0) colors.length = 0;
          colors.push(String(this.fillStyle));
        }
        paint.call(this, x, y, width, height);
      };
    }, sampleRate);
    await page.goto('/examples/spectrum/');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => page.evaluate(() => {
      const colors = (window as Window & { spectrumColors?: string[] }).spectrumColors ?? [];
      if (colors.length !== 512) return [];
      return colors.flatMap((color, i) => i && color !== colors[i - 1] ? [i] : []);
    })).toEqual([250, 4000, 16000].map(hz => Math.floor(hz * 1024 / sampleRate)));
  });
}
