# Changelog

All notable changes to this project will be documented in this file.

This changelog was reconstructed from release commits and tags for the early versions of the package.

## 0.10.0 - 2026-12-26

### Upgrading from 0.9.0

Music and mic behave the same. `AudioSource` now includes `'external'`, `AudioBandsErrorKind` includes `'source'` and `AudioBandsErrorCode` includes `'source_error'`. Update exhaustive `switch` statements or `Record<AudioSource, …>` objects.

### Added

- `connect(source)` analyses audio your app already plays or captures: an `HTMLMediaElement`, a `MediaStream` or an `AudioNode` in its own context. Read it with the `'external'` source, alongside music and mic. The hook exposes it too.
- `disconnect()` and `destroy()` remove only the analysis. Elements keep playing, stream tracks stay live, and your contexts and connections are left alone. The same source can be connected again without doubling its sound.
- `connect()` rejects with `source_error` instead of muting cross-origin media without CORS or duplicating an element that already feeds another node. Before the browser allows audio, an element keeps its normal output and is connected on its next `play`.
- The `external` option and `setAnalyserConfig('external', …)` configure its analyser. Defaults match music.
- `getSampleRate(source)` and `getBandRanges(source)` accept a source, since an external context can run at a different sample rate.

### Verification

- Browser tests in Chromium, Firefox and WebKit measure the audio reaching the output before and after disconnecting, reconnecting and destroying. They do not cover Safari on a real iPhone or iPad.

## 0.9.0 - 2026-12-23

### Upgrading from 0.8.0

The existing analyser defaults and `toggleMic()` behavior stay the same. `getAnalyserConfig()` now returns `minDecibels` and `maxDecibels` too. Update exact comparisons and fixtures typed as `Required<AudioAnalyserConfig>` to include `-100` and `-30` respectively.

### Added

- `useAudioBands()` now exposes `enableMic()` and `disableMic()` alongside `toggleMic()`. Use `disableMic()` to cancel a pending microphone request before `micActive` becomes true.
- Set `minDecibels` and `maxDecibels` independently for `music` and `mic`, at setup or with `setAnalyserConfig()`. For example, `audio.setAnalyserConfig('music', { maxDecibels: -20 })` gives loud peaks more room on the meter without changing playback volume.

### Fixed

- When the browser ends a microphone track, Audio Bands releases the stream, clears `micActive` and allows another request.
- A late `play()` result can no longer pause a newer play or overwrite its error state. An interrupted call still reports rejection to its caller.
- Playback and mic activation resume interrupted audio contexts. On WebKit a preloaded track could play while the analyser kept returning zeros.

### Website

- Switching the AB-1 back to Line cancels pending microphone access. Switching to Mic stops a loading track from starting automatically.
- The spectrum example now colors FFT bins using the actual band ranges and sample rate, including the upper limit of the high band.

### Verification

- The browser suite now runs playback and analysis tests in Chromium, Firefox and WebKit. The release check also runs the website tests.
- The packed consumer checks TypeScript, ESM and CommonJS, loads the core without React, and reports the minified and compressed size of each entry point.

## 0.8.0 - 2026-11-15

### Changed

- The default `bass` / `mid` / `high` ranges are now defined in Hz: 0–250, 250–4000 and 4000–16000. They used to be shares of the whole spectrum (`0–0.08`, `0.08–0.4`, `0.4–1`), which at 48 kHz meant `bass` covered 0–1.9 kHz and `high` 9.6–24 kHz, a region compressed audio barely uses. The new ranges are resolved against the context's sample rate.
- Default `fftSize` is now `1024` for music and mic (was `256`), so `bass` spans several bins instead of one or two. Default music `smoothingTimeConstant` is now `0.7` (was `0.85`); mic stays at `0.8`.
- Measured on four music tracks, `high` averages about twice as high as before (0.32 instead of 0.17), and all three bands move about twice as much from frame to frame. Visuals tuned to the old values will react differently. To keep the previous behaviour, pass `bandRanges: { bass: { from: 0, to: 0.08 }, mid: { from: 0.08, to: 0.4 }, high: { from: 0.4, to: 1 } }` and `music: { fftSize: 256, smoothingTimeConstant: 0.85 }, mic: { fftSize: 256 }`.
- `getBandRanges()` returns the default ranges at the current sample rate, or at 48 kHz before an `AudioContext` exists.

## 0.7.0 - 2026-11-15

### Added

- `setBandRanges()` and `setAnalyserConfig()` change band ranges, `fftSize` and `smoothingTimeConstant` on a running instance, without recreating it or interrupting playback. Invalid input throws `invalid_config` and keeps the previous settings.
- `getBandRanges()`, `getAnalyserConfig()` and `getSampleRate()` read the current settings, so a UI can show ranges in Hz.
- The React hook exposes all five methods.

### Fixed

- `useAudioBands` no longer creates a new instance when its functions are called after the component unmounts. Those calls now fail with the `lifecycle`/`destroyed` error, so a late `toggleMic()` can no longer open the microphone with nothing left to close it.

### Changed

- The publish workflow only publishes a `vX.Y.Z` tag that matches `package.json` and is on `main`, and runs in the `npm-publish` environment.

## 0.6.4 - 2026-09-25

### Fixed

- Stop microphone streams received after `disableMic()` or `destroy()`, share concurrent activation requests, and clean up streams when audio setup fails.
- Release the current React hook instance on unmount after structural options change, including Strict Mode cleanup cycles.
- Resume suspended audio contexts during playback and microphone activation. Report resume failures through the existing error contract.
- Reject non-finite analyser settings and band range endpoints.
- Preserve the `use client` directive in the published React entrypoints.
- Make the release checker handle npm 11 and npm 12 pack metadata without mixing build logs into JSON or leaving tarballs in the repository.

### Changed

- Add regression tests for microphone cancellation, concurrent activation, context resumption, and hook reconfiguration cleanup.
- Exercise native Web Audio playback and microphone cleanup in Chromium using a generated WAV tone and a browser-provided test input device.
- Run release checks on pull requests and pushes to `main`, and typecheck source before publishing.
- Update development and demo dependencies to resolve reported npm audit vulnerabilities, including Vitest 4.1.11.
- Document shared snapshot buffers, CORS, autoplay restrictions, and microphone permissions. Update reference examples with error handling and animation-loop cleanup.
- Include the MIT license text in the repository and published package.

## 0.6.3 - 2026-06-25

### Changed

- Updated development tooling and example app dependencies to resolve npm audit advisories.
- Aligned the example app with the current Vite and React tooling used by the repository.

### Fixed

- Ensured the example app resolves React from its own install when building the aliased local package source.

## 0.6.2 - 2026-04-05

### Fixed

- Pinned the publish workflow to `npm@11.5.1`, the minimum version npm documents for trusted publishing, instead of relying on the runner's bundled npm.
- Removed the explicit `--provenance` flag from `npm publish` because provenance is generated automatically for trusted publishing on GitHub Actions.

## 0.6.1 - 2026-04-05

### Fixed

- Removed the npm self-update step from the publish workflow so GitHub Actions can publish reliably with the npm version bundled by `actions/setup-node`.

## 0.6.0 - 2026-04-05

### Added

- Browser smoke coverage with Playwright to validate the built core and React bundles in a real Chromium runtime.

### Changed

- `isPlaying` now follows real media-element events, including pause and natural track end.
- README and package metadata were polished for public consumption, including valid repository links and explicit development/release notes.

### Fixed

- `load()` now resolves when the media is actually ready instead of resolving immediately after wiring the element.
- Real track loading failures now surface through `loadError` with state that reflects whether a usable track is present.
- Playwright test artifacts are now ignored in git so local browser runs do not dirty the worktree.

## 0.5.0 - 2026-03-28

### Added

- `snapshot(source?)` as the preferred one-call analysis read for bands, custom bands, FFT data, and waveform data.
- Basic track transport helpers: `play()`, `pause()`, `setLoop()`, `seek()`, `getDuration()`, and `getCurrentTime()`.
- Hook test coverage for structural option changes, latest callback closures, state synchronization, error forwarding, and unmount cleanup.

### Changed

- `load()` now prepares a track without starting playback.
- `togglePlayPause()` now follows the same async contract as `play()` and rejects when playback fails.
- React hook instances are recreated when structural analyser options change.
- Documentation now centers the package around headless analysis, with `snapshot()` as the primary read path.
- Clarified the semantics of `bass`, `mid`, `high`, and `overall` as analyser/UI signals rather than physical loudness metrics.

### Fixed

- Split track load failures from playback failures in state with separate `loadError` and `playbackError` fields.
- Playback failures now surface consistently as `kind: 'playback'` / `code: 'playback_error'`.
- Expanded core tests around empty analysis reads, playback error reset behavior, and async toggle playback behavior.

## 0.4.0 - 2026-03-27

### Added

- `getWaveform(source?)` now supports both `'music'` and `'mic'`, with `'music'` as the default source.

### Changed

- Updated the React hook types so `getWaveform(source?)` matches the core API.
- Updated the example app to call `getWaveform('mic')` when rendering mic-driven waveform visuals.
- Updated the README and `llms.txt` docs to describe waveform support for both sources.
- Expanded test coverage for waveform reads from music and mic analysers.

## 0.3.0 - 2026-03-23

### Added

- Configurable analyser settings for music and mic inputs.
- Configurable classic band ranges and named custom band ranges.
- Structured `AudioBandsError` handling for load, playback, mic, lifecycle, and config failures.
- Test coverage for the core package and published package entrypoints.

### Changed

- Refined the core API and React wrapper around explicit state and error callbacks.
- Updated documentation and examples to reflect configuration and error-handling support.

## 0.2.0 - 2026-03-23

### Added

- Explicit package entrypoints for the framework-agnostic core and React hook.
- `react-entry` / `core-entry` exports to support package splitting cleanly.
- `llms.txt` in the example app for machine-readable package guidance.

### Changed

- Reworked packaging so consumers can import the core and React APIs separately.
- Updated the example app and docs to match the split package structure.

## 0.1.1 - 2026-03-22

### Changed

- Updated the example app to consume the published npm package instead of local source imports.
- Bumped the package version for the first post-release distribution update.

## 0.1.0 - 2026-03-22

### Added

- Initial release of `@juandinella/audio-bands`.
- Framework-agnostic audio analysis for browser music playback and microphone input.
- React hook wrapper for the core analyser.
- Normalized `bass`, `mid`, `high`, and `overall` band outputs.
- `getFftData(source?)` for raw FFT bins.
- Demo/example visualizer app with multiple visualizations and sample tracks.
- README package documentation and published build artifacts.
