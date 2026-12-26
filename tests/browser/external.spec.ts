import type { Page } from '@playwright/test';
import { expect, test } from './test';
import type {} from './fixture/real';

declare global {
  interface Window {
    app: {
      audio: InstanceType<Window['audioTest']['AudioBands']>;
      element: HTMLAudioElement;
      /** Peak reaching ctx.destination over a few frames, 0–1. */
      output: (ctx: AudioContext) => Promise<number>;
      peak: () => number;
    };
  }
}

/** An application with its own audio, plus an AudioBands instance that only listens. */
async function setup(page: Page) {
  await page.goto('/real.html');
  await expect.poll(() => page.evaluate(() => window.audioTest?.loaded)).toBe(true);
  await page.mouse.click(1, 1);
  await page.evaluate(async () => {
    const { AudioBands, tone } = window.audioTest;
    const element = new Audio(tone(440));
    element.loop = true;
    const taps = new Map<AudioContext, AnalyserNode>();
    window.app = {
      audio: new AudioBands(),
      element,
      peak: () => Math.max(0, ...(window.app.audio.getFftData('external') ?? [])),
      async output(ctx) {
        let tap = taps.get(ctx);
        if (!tap) {
          tap = ctx.createAnalyser();
          ctx.destination.connect(tap);
          taps.set(ctx, tap);
        }
        // Skip what the analyser buffered before this call.
        await new Promise((resolve) => setTimeout(resolve, 200));
        const samples = new Float32Array(tap.fftSize);
        tap.getFloatTimeDomainData(samples);
        return Math.max(...samples.map(Math.abs));
      },
    };
    await element.play();
  });
}

const signal = (page: Page) => page.evaluate(() => window.app.peak());

// The tone peaks at 16000 / 32768. Twice that would mean duplicated audio.
const TONE = 16000 / 32768;

test('an element stays audible, once, through disconnect, reconnect and destroy', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => window.app.audio.connect(window.app.element));
  await expect.poll(() => signal(page)).toBeGreaterThan(100);
  const output = () => page.evaluate(() => window.app.output(window.audioTest.contexts.at(-1)!));
  await expect.poll(output).toBeCloseTo(TONE, 1);

  await page.evaluate(() => window.app.audio.disconnect());
  expect(await page.evaluate(() => window.app.audio.getFftData('external'))).toBeNull();
  expect(await output()).toBeCloseTo(TONE, 1);

  await page.evaluate(() => window.app.audio.connect(window.app.element));
  await expect.poll(() => signal(page)).toBeGreaterThan(100);
  expect(await output()).toBeCloseTo(TONE, 1);

  await page.evaluate(() => window.app.audio.destroy());
  expect(await output()).toBeCloseTo(TONE, 1);
  const time = await page.evaluate(() => window.app.element.currentTime);
  await expect.poll(() => page.evaluate(() => window.app.element.currentTime)).not.toBe(time);
  expect(await page.evaluate(() => window.app.element.paused)).toBe(false);

  // A new visualizer can read the same element again.
  await page.evaluate(() => {
    window.app.audio = new window.audioTest.AudioBands();
    return window.app.audio.connect(window.app.element);
  });
  await expect.poll(() => signal(page)).toBeGreaterThan(100);
  expect(await output()).toBeCloseTo(TONE, 1);
});

test('an element the application already captured is refused, and its node works', async ({ page }) => {
  await setup(page);
  const code = await page.evaluate(async () => {
    const { audio, element } = window.app;
    const ctx = new AudioContext();
    await ctx.resume();
    const node = ctx.createMediaElementSource(element);
    node.connect(ctx.destination);
    Object.assign(window.app, { ctx, node });
    return audio.connect(element).then(() => 'connected', (error) => error.code);
  });
  expect(code).toBe('source_error');

  const output = () => page.evaluate(() => window.app.output((window.app as unknown as { ctx: AudioContext }).ctx));
  await expect.poll(output).toBeCloseTo(TONE, 1);
  await page.evaluate(() => window.app.audio.connect((window.app as unknown as { node: AudioNode }).node));
  await expect.poll(() => signal(page)).toBeGreaterThan(100);
  await page.evaluate(() => window.app.audio.destroy());
  expect(await output()).toBeCloseTo(TONE, 1);
  expect(await page.evaluate(() => (window.app as unknown as { ctx: AudioContext }).ctx.state)).toBe('running');
});

test('a borrowed stream keeps its tracks live after destroy', async ({ page }) => {
  await setup(page);
  await page.evaluate(async () => {
    const ctx = new AudioContext();
    await ctx.resume();
    const oscillator = ctx.createOscillator();
    const destination = ctx.createMediaStreamDestination();
    oscillator.connect(destination);
    oscillator.start();
    Object.assign(window.app, { stream: destination.stream });
    await window.app.audio.connect(destination.stream);
  });
  await expect.poll(() => signal(page)).toBeGreaterThan(100);

  const state = () => page.evaluate(() =>
    (window.app as unknown as { stream: MediaStream }).stream.getTracks().map((track) => track.readyState));
  await page.evaluate(() => window.app.audio.destroy());
  expect(await state()).toEqual(['live']);
  await page.evaluate(() => {
    window.app.audio = new window.audioTest.AudioBands();
    return window.app.audio.connect((window.app as unknown as { stream: MediaStream }).stream);
  });
  await expect.poll(() => signal(page)).toBeGreaterThan(100);
});

test('the hook reads an element through StrictMode, lets it keep playing and stays closed after unmount', async ({ page }) => {
  await page.goto('/real.html');
  await page.getByRole('button', { name: 'Toggle player' }).click();
  await page.evaluate(() => window.audioTest.player!.element.play());
  const bands = () => page.evaluate(() => window.audioTest.player!.hook.getBands('external').mid);
  await expect.poll(bands).toBeGreaterThan(0);

  const playing = await page.evaluate(async () => {
    const { element, hook } = window.audioTest.player!;
    hook.disconnect();
    const before = element.currentTime;
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { moved: element.currentTime !== before, fft: hook.getFftData('external') };
  });
  expect(playing).toEqual({ moved: true, fft: null });
  await page.getByRole('button', { name: 'Toggle player' }).click();
  expect(await page.evaluate(() => window.audioTest.player!.hook.connect(window.audioTest.player!.element).catch((error) => error.code))).toBe('destroyed');
});

test('connecting before any gesture waits without stalling the element', { tag: '@chromium' }, async ({ page }) => {
  await page.goto('/real.html');
  // page.evaluate and page.title count as user gestures, so go through CDP.
  const session = await page.context().newCDPSession(page);
  const run = async (expression: string) => {
    const { result, exceptionDetails } = await session.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true, userGesture: false,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description);
    return result.value;
  };
  await expect.poll(() => run('window.audioTest?.loaded')).toBe(true);
  expect(await run(`(async () => {
    const { AudioBands, tone } = window.audioTest;
    // Chromium lets a muted video, but not a muted audio element, play without a gesture.
    const element = document.createElement('video');
    element.src = tone(440);
    element.loop = true;
    element.muted = true;
    const audio = new AudioBands();
    window.app = { audio, element, connected: false };
    await element.play();
    audio.connect(element).then(() => { window.app.connected = true; });
    const before = element.currentTime;
    await new Promise((resolve) => setTimeout(resolve, 500));
    return [window.app.connected, element.currentTime > before];
  })()`)).toEqual([false, true]);

  await run(`document.addEventListener('click', () => {
    const { element } = window.app;
    element.pause();
    element.muted = false;
    element.play();
  })`);
  await page.mouse.click(1, 1);
  await expect.poll(() => run('window.app.connected')).toBe(true);
  await expect.poll(() => run(`Math.max(...window.app.audio.getFftData('external'))`)).toBeGreaterThan(100);
});
