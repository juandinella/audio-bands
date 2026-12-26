# audio-bands

**Audio in. Numbers out.** Read bass, mid and high levels from a song, a microphone or audio your app already plays in the browser. One `snapshot()` gives you the levels, your own named bands, the FFT bins and the waveform for the same frame. You choose what to draw.

[Try the AB-1](https://audio-bands.juandinella.com/) · [Documentation](https://audio-bands.juandinella.com/docs/) · [Live examples](https://audio-bands.juandinella.com/examples/) · [npm](https://www.npmjs.com/package/@juandinella/audio-bands) · [Changelog](https://github.com/juandinella/audio-bands/blob/main/CHANGELOG.md)

[![The AB-1 playing a track, with a spectrum, three band meters, a waveform and a level needle](https://audio-bands.juandinella.com/ab-1.webp)](https://audio-bands.juandinella.com/)

```sh
npm install @juandinella/audio-bands
```

The core has no runtime dependencies. Both `@juandinella/audio-bands` and `@juandinella/audio-bands/core` work without React. The optional `/react` hook needs React 18 or newer. All three entry points include TypeScript declarations and support ESM and CommonJS.

## Quick start

Paste this into `index.html` in a Vite app and choose an audio file. The browser reads it locally. Click Play to watch the bass meter.

```html
<input type="file" accept="audio/*" aria-label="Track">
<button disabled>Play</button>
<label>Bass <meter min="0" max="1" value="0"></meter></label>
<p role="alert"></p>

<script type="module">
  import { AudioBands } from '@juandinella/audio-bands';

  const input = document.querySelector('input');
  const button = document.querySelector('button');
  const meter = document.querySelector('meter');
  const error = document.querySelector('[role="alert"]');
  let url;
  let raf;

  const audio = new AudioBands({
    onStateChange({ hasTrack, isPlaying }) {
      button.disabled = !hasTrack;
      button.textContent = isPlaying ? 'Pause' : 'Play';
      cancelAnimationFrame(raf);
      if (isPlaying) raf = requestAnimationFrame(draw);
      else meter.value = 0;
    },
  });

  function draw() {
    meter.value = audio.getBands().bass;
    raf = requestAnimationFrame(draw);
  }

  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    error.textContent = '';
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(file);
    try { await audio.load(url); }
    catch (e) { if (file === input.files[0]) error.textContent = e.message; }
  };

  button.onclick = () => {
    error.textContent = '';
    audio.togglePlayPause().catch(e => { error.textContent = e.message; });
  };

  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    cancelAnimationFrame(raf);
    audio.destroy();
    if (url) URL.revokeObjectURL(url);
  });
</script>
```

For a hosted track, pass its URL to `audio.load('/track.mp3')`. Loading prepares the track. Start playback from a separate click or tap so the browser has a fresh user gesture.

## Reading a frame

```js
const { bands, customBands, fft, waveform } = audio.snapshot();
```

Each band averages the frequency bytes in its range and divides by 255. The result runs from 0 to 1. Here are the default ranges and their bins at 48 kHz with `fftSize: 1024`:

| Reading | Frequency range | FFT bins | Example use |
| --- | --- | --- | --- |
| `bands.bass` | 0–250 Hz | 0–4 | Scale a circle with the kick |
| `bands.mid` | 250 Hz–4 kHz | 5–84 | Rotate a shape with the melody |
| `bands.high` | 4–16 kHz | 85–340 | Light up particles on cymbal hits |
| `fft` above the high band | 16–24 kHz | 341–511 | Draw the rest of the spectrum |

`bands.overall` is `0.5 * bass + 0.3 * mid + 0.2 * high`. Use it to drive a level meter. It measures relative activity and has no calibrated loudness units.

The default edges follow the device sample rate and round down to whole bins. At 48 kHz each bin spans 46.875 Hz. You can see the effective edges change on the [AB-1](https://audio-bands.juandinella.com/) when you move the Resolution switch.

`fft` and `waveform` are `Uint8Array` buffers with values from 0 to 255, or `null` before the analyser exists. By default you get 512 frequency bins and 1024 waveform samples. Later reads overwrite these buffers. To keep a frame, copy them with `fft?.slice()` and `waveform?.slice()`. The band objects are fresh on each snapshot.

## React and microphone input

This component reads the microphone directly into a meter. Stop also works while the permission prompt is open.

```jsx
import { useEffect, useRef } from 'react';
import { useAudioBands } from '@juandinella/audio-bands/react';

export function MicMeter() {
  const { enableMic, disableMic, micActive, micError, getBands } = useAudioBands();
  const meter = useRef(null);

  useEffect(() => {
    if (!micActive) return;
    const node = meter.current;
    let raf;
    function draw() {
      node.value = getBands('mic').overall;
      raf = requestAnimationFrame(draw);
    }
    draw();
    return () => {
      cancelAnimationFrame(raf);
      node.value = 0;
    };
  }, [micActive, getBands]);

  return <>
    <button disabled={micActive} onClick={() => enableMic().catch(console.error)}>Start mic</button>
    <button onClick={disableMic}>Stop</button>
    <label>Level <meter ref={meter} min="0" max="1" /></label>
    {micError && <p role="alert">{micError.message}</p>}
  </>;
}
```

In vanilla JS, call `audio.enableMic()` from a user gesture, catch its rejection and read `audio.snapshot('mic')` in your loop. Call `audio.disableMic()` when switching away, even if `micActive` is still false. Concurrent requests share one prompt. The browser owns the dialog; if permission arrives after cancellation, the library stops the stream immediately.

Music and microphone have separate analysers. The microphone never feeds the speakers. If the browser ends an active track, `micActive` goes back to `false` and `onMicStop` runs once. You can call `enableMic()` again.

## Audio your app already has

If your app has its own player, call or synth, pass that audio to `connect()` and read the `'external'` source. Your app keeps control of playback and capture.

```js
const player = document.querySelector('audio');
const audio = new AudioBands();

playButton.onclick = async () => {
  await Promise.all([player.play(), audio.connect(player)]);
  draw(); // reads audio.snapshot('external') in your loop
};

// Later: the visualizer goes away and the player keeps going.
audio.destroy();
```

| Source | What Audio Bands does | What stays yours |
| --- | --- | --- |
| `<audio>` or `<video>` element | Routes it through a shared audio context, once per element | Playback, volume and the element itself |
| `MediaStream` | Reads its first audio track. It is not played through the speakers. | The tracks. They are never stopped. |
| `AudioNode` | Adds one connection to an analyser in the node's own context | The context and every other connection |

`disconnect()` stops the analysis. `destroy()` does too. You can connect the same source again, from the same instance or a new one, without doubling the sound. Connecting a different source replaces the current one once the new one is ready. If it fails, the current one stays.

The promise resolves when readings are live. For elements and streams the browser may first ask for a user gesture, so call `connect()` from a click or tap. An element connected earlier keeps its normal output and is connected on its next `play`. A call cancelled by `disconnect()`, `destroy()` or a newer `connect()` resolves without connecting. For an `AudioNode`, resuming the context is up to your app.

In React, connect in an effect:

```jsx
const { connect, disconnect, getBands } = useAudioBands();

useEffect(() => {
  connect(player.current).catch(console.error);
  return disconnect;
}, [connect, disconnect]);
```

`connect()` rejects with code `source_error`, and leaves the audio alone, in these cases:

- **The element already feeds a `MediaElementAudioSourceNode`.** Web Audio allows one per element. Pass that node instead.
- **The media comes from another origin and the element has no `crossorigin` attribute.** Web Audio would mute it. Add the attribute and allow CORS on the server. If you change `src` after connecting, the new media needs CORS too.
- **The stream has no audio track.** If you swap a stream's track later, call `connect()` again.

Connecting an element is permanent for the browser: its sound keeps going through the shared context after `disconnect()`, so your app can no longer create its own source node for it. If your app needs one, or picks an output device with `setSinkId()`, create the node yourself and pass it.

## Adjusting the analysis

Both `new AudioBands(options)` and `useAudioBands(options)` accept the same settings:

```js
const audio = new AudioBands({
  music: { fftSize: 2048, smoothingTimeConstant: 0.6 },
  mic: { minDecibels: -90, maxDecibels: -20 },
  customBands: { air: { from: 0.5, to: 0.75 } },
});

// Adjust a running analyser without interrupting playback.
audio.setAnalyserConfig('music', { maxDecibels: -20 });
```

| Setting | Music, external | Mic | Valid values |
| --- | ---: | ---: | --- |
| `fftSize` | 1024 | 1024 | Power of two, 32–32768 |
| `smoothingTimeConstant` | 0.7 | 0.8 | 0–1. Higher values follow changes more slowly. |
| `minDecibels` | −100 | −100 | Finite dB level mapped to byte 0 |
| `maxDecibels` | −30 | −30 | Finite dB level mapped to byte 255, above `minDecibels` |

If the bass meter spends most of a song near 1, raise `maxDecibels` to give louder peaks more room. Raising `minDecibels` hides quieter bins. These limits affect FFT bytes and band readings only. Playback volume and waveform samples stay the same.

`bandRanges` overrides any of `bass`, `mid` and `high`. `customBands` adds named ranges to `snapshot().customBands`. Both use fractions of half the sample rate, with `0 ≤ from < to ≤ 1`. To set a crossover in Hz after loading:

```js
const edge = 120 / (audio.getSampleRate() / 2);
audio.setBandRanges({
  bass: { from: 0, to: edge },
  mid: { from: edge, to: audio.getBandRanges().mid.to },
});
```

Live setters keep omitted fields. Invalid settings throw `AudioBandsError` with code `invalid_config` and leave the previous settings in place. Changing `fftSize` replaces both buffers. Changing `music`, `mic`, `external`, `bandRanges` or `customBands` in the hook options recreates the instance, which stops its playback and drops the external connection. Use the setters for live controls.

## API reference

| `AudioBands` method | Result |
| --- | --- |
| `load(url)` | `Promise<void>` that resolves when track metadata is ready |
| `play()`, `togglePlayPause()` | `Promise<void>`; catch playback failures |
| `pause()`, `seek(seconds)`, `setLoop(boolean)` | Pause, seek or set looping for current and future tracks |
| `getDuration()`, `getCurrentTime()` | Seconds, or `null` when unavailable |
| `enableMic()`, `disableMic()` | Request access (`Promise<void>`) or stop capture synchronously |
| `connect(source)`, `disconnect()` | Start (`Promise<void>`) or stop analysing an element, stream or node your app owns |
| `snapshot(source?)` | One frequency read and one waveform read for the frame |
| `getBands(source?)`, `getCustomBands(source?)` | Read just the standard or named bands |
| `getFftData(source?)`, `getWaveform(source?)` | Read just the frequency or time-domain buffer |
| `setBandRanges(ranges)`, `getBandRanges(source?)` | Update or read the three ranges as fractions. Defaults follow the source's sample rate, or 48 kHz until it exists. |
| `setAnalyserConfig(source, settings)`, `getAnalyserConfig(source?)` | Update or read FFT size, smoothing and dB limits |
| `getSampleRate(source?)` | Hz, or `null` before the first load, mic request or connection |
| `getState()` | `isPlaying`, `hasTrack`, `micActive`, `loadError`, `playbackError`, `micError` |
| `destroy()` | Release the track, stop the microphone, disconnect the external source and close the instance's own context |

`source` is `'music'` (default), `'mic'` or `'external'`. The hook exposes the track loader as `loadTrack()`. It returns `state` and each state field, adds `audioError` (any error) and `toggleMic()`, and calls `destroy()` on unmount. Your code owns its animation loop.

Callbacks include `onStateChange(state)`, `onPlay`, `onPause`, `onMicStart`, `onMicStop`, `onError(error)`, `onLoadError(error)`, `onPlaybackError(error)` and `onMicError(error)`. `connect()` reports failures only through its promise. Catch rejected promises even when using callbacks. A superseded `play()` can reject without updating `playbackError`, firing error callbacks or stopping a later play.

## Compatibility

- **Upgrading from 0.9.0 to 0.10.0:** music and mic behave the same. `AudioSource` adds `'external'`, and `AudioBandsError` adds kind `'source'` and code `'source_error'`. Update exhaustive TypeScript `switch` statements.
- **Upgrading from 0.8.0 to 0.9.0:** the analyser defaults and `toggleMic()` stay the same. `getAnalyserConfig()` now includes both dB limits. Include them in exact object comparisons or `Required<AudioAnalyserConfig>` fixtures.
- **Browser:** Web Audio runs on the client. Imports work during server rendering. Call `play()` and `enableMic()` from a user gesture. The browser decides which codecs it can decode.
- **Remote tracks:** the audio server must allow anonymous CORS requests from your origin.
- **Microphone:** use HTTPS or localhost. Access depends on browser permission and device availability.

## Development

Use Node.js 22 and run `npm ci`, then `npx playwright install chromium firefox webkit`.

- `npm test` builds the package and runs the unit suite. Then `npm run typecheck` checks the library and tests.
- `npm run test:browser` tests the bundles and Web Audio in Chromium, Firefox and WebKit. Chromium also covers autoplay policy and microphone access with a simulated device.
- `npm run test:release` packs the library, checks TypeScript, ESM and CommonJS from an isolated consumer, and reports minified and gzip sizes per entry with React excluded.
- [Website development and tests](https://github.com/juandinella/audio-bands/blob/main/examples/README.md) cover the AB-1, docs and five examples.

The manual npm publish workflow requires a `vX.Y.Z` tag on `main` matching `package.json` and approval in the `npm-publish` environment.

## License

[MIT](https://github.com/juandinella/audio-bands/blob/main/LICENSE)
