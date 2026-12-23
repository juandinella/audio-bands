import { expect, test } from './test';
import type {} from './fixture/real';

test('resumes a preloaded real AudioContext on click and reads a decoded tone', { tag: '@chromium' }, async ({ page }) => {
  await page.goto('/real.html');
  await expect.poll(() => page.evaluate(() => window.audioTest.loaded)).toBe(true);
  expect(await page.evaluate(() => window.audioTest.contexts[0].state)).toBe('suspended');

  await page.getByRole('button', { name: 'Play track', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const { core, contexts } = window.audioTest;
    const frame = core.snapshot();
    return contexts[0].state === 'running' && core.getState().isPlaying &&
      frame.fft?.some((value) => value > 0) && frame.waveform?.some((value) => value !== 128);
  })).toBe(true);
  await expect(page.getByTestId('core-error')).toBeEmpty();

  await page.getByRole('button', { name: 'Pause track' }).click();
  await expect.poll(() => page.evaluate(() => window.audioTest.core.getState().isPlaying)).toBe(false);
  await page.getByRole('button', { name: 'Destroy core' }).click();
  await expect.poll(() => page.evaluate(() => window.audioTest.contexts[0].state)).toBe('closed');
});

test('releases real microphone tracks and contexts after hook reconfiguration and unmount', { tag: '@chromium' }, async ({ page }) => {
  await page.goto('/real.html');
  await expect.poll(() => page.evaluate(() => window.audioTest.loaded)).toBe(true);
  await page.getByRole('button', { name: 'Toggle microphone' }).click();
  await expect.poll(() => page.evaluate(() => ({
    active: window.audioTest.hook?.micActive,
    error: String(window.audioTest.hook?.micError?.cause ?? ''),
  }))).toEqual({ active: true, error: '' });
  await expect(page.getByTestId('mic-active')).toHaveText('true');
  expect(await page.evaluate(() => window.audioTest.streams[0].getTracks()[0].readyState)).toBe('live');
  expect(await page.evaluate(() => window.audioTest.contexts[1].state)).toBe('running');

  await page.getByRole('button', { name: 'Reconfigure microphone' }).click();
  await expect(page.getByTestId('mic-active')).toHaveText('false');
  await expect.poll(() => page.evaluate(() => window.audioTest.contexts[1].state)).toBe('closed');
  expect(await page.evaluate(() => window.audioTest.streams[0].getTracks()[0].readyState)).toBe('ended');

  await page.getByRole('button', { name: 'Toggle microphone' }).click();
  await expect(page.getByTestId('mic-active')).toHaveText('true');
  expect(await page.evaluate(() => window.audioTest.hook?.snapshot('mic').fft?.length)).toBe(256);
  await expect(page.getByTestId('mic-error')).toBeEmpty();
  await page.getByRole('button', { name: 'Unmount microphone' }).click();
  await expect.poll(() => page.evaluate(() => window.audioTest.contexts.slice(1).every((ctx) => ctx.state === 'closed'))).toBe(true);
  expect(await page.evaluate(() => window.audioTest.streams.every((stream) => stream.getTracks().every((track) => track.readyState === 'ended')))).toBe(true);
  const late = await page.evaluate(async () => {
    const { hook, contexts } = window.audioTest;
    const before = contexts.length;
    let requests = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      requests++;
      throw new Error('Unexpected microphone request after unmount');
    };
    const code = await hook!.enableMic().catch(error => error.code);
    return { code, newContexts: contexts.length - before, requests };
  });
  expect(late).toEqual({ code: 'destroyed', newContexts: 0, requests: 0 });
});

test('changes a real analyser live without interrupting playback', async ({ page }) => {
  await page.goto('/real.html');
  await expect.poll(() => page.evaluate(() => window.audioTest.loaded)).toBe(true);
  await page.getByRole('button', { name: 'Play track', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.audioTest.core.getState().isPlaying)).toBe(true);
  const hasSignal = () => page.evaluate(() => window.audioTest.core.getFftData()?.some(value => value > 0));
  await expect.poll(hasSignal).toBe(true);

  const result = await page.evaluate(() => {
    const { core } = window.audioTest;
    const sampleRate = core.getSampleRate();
    core.setAnalyserConfig('music', { fftSize: 2048, smoothingTimeConstant: 0.3 });
    core.setBandRanges({ bass: { from: 0, to: 0.02 }, mid: { from: 0.02, to: 0.2 } });
    const frame = core.snapshot();
    return {
      sampleRate,
      playing: core.getState().isPlaying,
      fft: frame.fft?.length,
      waveform: frame.waveform?.length,
      config: core.getAnalyserConfig('music'),
      bass: core.getBandRanges().bass,
    };
  });

  expect(result.sampleRate).toBeGreaterThan(0);
  expect(result).toMatchObject({
    playing: true,
    fft: 1024,
    waveform: 2048,
    config: { fftSize: 2048, smoothingTimeConstant: 0.3 },
    bass: { from: 0, to: 0.02 },
  });
  await expect.poll(hasSignal).toBe(true);
  // Both bounds cross the old range. Native setters validate one at a time.
  await page.evaluate(() => window.audioTest.core.setAnalyserConfig('music', { minDecibels: 0, maxDecibels: 10 }));
  await expect.poll(hasSignal).toBe(false);
  await page.evaluate(() => window.audioTest.core.setAnalyserConfig('music', { minDecibels: -90, maxDecibels: -20 }));
  await expect.poll(hasSignal).toBe(true);
  expect(await page.evaluate(() => window.audioTest.core.getState().isPlaying)).toBe(true);
  await page.getByRole('button', { name: 'Destroy core' }).click();
});

test('default bands put real tones in bass, mid and high by frequency', async ({ page }) => {
  await page.goto('/real.html');
  await expect.poll(() => page.evaluate(() => window.audioTest.loaded)).toBe(true);
  // A click gives the page user activation, so later play() calls are allowed.
  await page.getByRole('button', { name: 'Play track', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.audioTest.core.getState().isPlaying)).toBe(true);

  const loudest = await page.evaluate(async () => {
    const { core, tone } = window.audioTest;
    const result: Record<number, string> = {};
    for (const frequency of [100, 1000, 8000]) {
      const url = tone(frequency);
      await core.load(url);
      await core.play();
      try {
        // Playback can start while the analyser still contains the previous tone.
        // Wait for the FFT peak independently of the band assignment under test.
        const binHz = core.getSampleRate()! / core.getAnalyserConfig().fftSize;
        const until = performance.now() + 5000;
        let consecutive = 0;
        let peak = 0;
        while (performance.now() < until) {
          await new Promise(requestAnimationFrame);
          const { fft, bands: { bass, mid, high } } = core.snapshot();
          if (!fft) throw new Error('Missing FFT');
          peak = fft.indexOf(Math.max(...fft)) * binHz;
          consecutive = Math.abs(peak - frequency) <= 2 * binHz && peak > 0 ? consecutive + 1 : 0;
          // With default smoothing, 0.7 ** 34 is below the -100 dB floor.
          if (consecutive < 34) continue;
          const bands = { bass, mid, high };
          result[frequency] = (Object.keys(bands) as (keyof typeof bands)[])
            .reduce((a, b) => (bands[a] >= bands[b] ? a : b));
          break;
        }
        if (!result[frequency]) throw new Error(`Expected ${frequency} Hz, last FFT peak: ${peak} Hz`);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    return result;
  });

  expect(loudest).toEqual({ 100: 'bass', 1000: 'mid', 8000: 'high' });
  await page.getByRole('button', { name: 'Destroy core' }).click();
});
