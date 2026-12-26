import type { ReactNode } from 'react';
import { install, react as reactExample, vanilla as vanillaExample } from '../content';

export { install, reactExample, vanillaExample };

export const framesCode = `const frame = audio.snapshot();
const { bass, mid, high, overall } = frame.bands;
const fft = frame.fft;           // frequency bytes, 0–255
const waveform = frame.waveform; // time-domain bytes, 0–255`;

export const micCode = `// Connect these handlers to the Start and Stop buttons.
async function startMic() {
  try {
    await audio.enableMic();
  } catch (error) {
    // Show the error beside your microphone button.
    output.textContent = error.message;
  }
}

function stopMic() {
  audio.disableMic(); // Also cancels pending access.
}

// In your animation loop:
const frame = audio.snapshot('mic');`;

export const externalCode = `const player = document.querySelector('audio');

playButton.onclick = async () => {
  try {
    await Promise.all([player.play(), audio.connect(player)]);
  } catch (error) {
    output.textContent = error.message;
  }
};

// In your animation loop:
const frame = audio.snapshot('external');

// When the visualizer goes away. The player keeps going.
audio.disconnect();`;

export const externalReactCode = `const { connect, disconnect, getBands } = useAudioBands();

useEffect(() => {
  connect(player.current).catch(console.error);
  return disconnect;
}, [connect, disconnect]);`;

export const liveCode = `// Move the bass/mid edge to ~120 Hz without stopping playback.
const nyquist = audio.getSampleRate() / 2;
audio.setBandRanges({
  bass: { from: 0, to: 120 / nyquist },
  mid: { from: 120 / nyquist, to: 4000 / nyquist },
});

// Slower, finer analysis for the music source.
audio.setAnalyserConfig('music', { fftSize: 2048, smoothingTimeConstant: 0.95 });

// Give loud peaks more room on the meter.
audio.setAnalyserConfig('music', { minDecibels: -90, maxDecibels: -20 });`;

export const optionsCode = `const audio = new AudioBands({
  music: { fftSize: 2048, smoothingTimeConstant: 0.6 },
  mic: { fftSize: 512, smoothingTimeConstant: 0.8 },
  customBands: {
    presence: { from: 0.25, to: 0.5 },
    air: { from: 0.5, to: 1 },
  },
  onLoadError: (error) => console.error(error),
  onMicError: (error) => console.error(error),
});`;

export type Method = { name: string; returns: string; does: string; group: string; since?: string };

export const methods: Method[] = [
  { group: 'Playback', name: 'load(url)', returns: 'Promise<void>', does: 'Load a CORS-enabled track. Resolves when ready; does not play.' },
  { group: 'Playback', name: 'play() · pause()', returns: 'Promise<void> · void', does: 'Start or pause the current track. Call play() from a click.' },
  { group: 'Playback', name: 'togglePlayPause()', returns: 'Promise<void>', does: 'Toggle playback. Catch the returned promise.' },
  { group: 'Playback', name: 'setLoop(loop)', returns: 'void', does: 'Loop the current and future tracks.' },
  { group: 'Playback', name: 'seek(seconds)', returns: 'void', does: 'Move the playback position.' },
  { group: 'Playback', name: 'getDuration() · getCurrentTime()', returns: 'number | null', does: 'Read seconds, or null when unavailable.' },
  { group: 'Microphone', name: 'enableMic() · disableMic()', returns: 'Promise<void> · void', does: 'Request microphone access; stop every microphone track.' },
  { group: 'Your app’s audio', name: 'connect(source)', returns: 'Promise<void>', does: 'Analyse a media element, MediaStream or AudioNode your app owns. Resolves when readings are live.', since: '0.10' },
  { group: 'Your app’s audio', name: 'disconnect()', returns: 'void', does: 'Stop analysing it. Its playback or capture continues.', since: '0.10' },
  { group: 'Reading', name: 'snapshot(source?)', returns: '{ bands, customBands, fft, waveform }', does: 'One coherent frame: one frequency read and one time-domain read.' },
  { group: 'Reading', name: 'getBands(source?)', returns: '{ bass, mid, high, overall }', does: 'Each from 0 to 1.' },
  { group: 'Reading', name: 'getCustomBands(source?)', returns: 'Record<string, number>', does: 'Your named spectrum regions, each from 0 to 1.' },
  { group: 'Reading', name: 'getFftData(source?)', returns: 'Uint8Array | null', does: 'fftSize / 2 frequency bins, 0–255. Reused buffer.' },
  { group: 'Reading', name: 'getWaveform(source?)', returns: 'Uint8Array | null', does: 'fftSize time-domain samples, 0–255. Reused buffer.' },
  { group: 'Live settings', name: 'setBandRanges(ranges)', returns: 'void', does: 'Change bass/mid/high regions while playing. Omitted bands keep theirs.', since: '0.7' },
  { group: 'Live settings', name: 'getBandRanges(source?)', returns: '{ bass, mid, high }', does: 'Copies of the current regions, at the source’s sample rate.', since: '0.7' },
  { group: 'Live settings', name: 'setAnalyserConfig(source, config)', returns: 'void', does: 'Change FFT size, smoothing or dB limits for one source while playing.', since: '0.7' },
  { group: 'Live settings', name: 'getAnalyserConfig(source?)', returns: 'Required<AudioAnalyserConfig>', does: 'The current FFT size, smoothing and both dB limits.', since: '0.7' },
  { group: 'Live settings', name: 'getSampleRate(source?)', returns: 'number | null', does: 'The source’s sample rate; null before the first load, mic or connection.', since: '0.7' },
  { group: 'Lifecycle', name: 'getState()', returns: 'AudioBandsState', does: 'isPlaying, hasTrack, micActive and separate load, playback and mic errors.' },
  { group: 'Lifecycle', name: 'destroy()', returns: 'void', does: 'Release the audio context, the track and the microphone stream. Audio your app owns keeps going.' },
];

export type Option = { name: string; type: string; fallback: string; range: string };

export const options: Option[] = [
  { name: 'music.fftSize', type: 'number', fallback: '1024', range: 'power of two, 32–32768' },
  { name: 'music.smoothingTimeConstant', type: 'number', fallback: '0.7', range: '0–1' },
  { name: 'music.minDecibels', type: 'number', fallback: '−100', range: 'finite, below maxDecibels' },
  { name: 'music.maxDecibels', type: 'number', fallback: '−30', range: 'finite, above minDecibels' },
  { name: 'mic.fftSize', type: 'number', fallback: '1024', range: 'power of two, 32–32768' },
  { name: 'mic.smoothingTimeConstant', type: 'number', fallback: '0.8', range: '0–1' },
  { name: 'mic.minDecibels', type: 'number', fallback: '−100', range: 'finite, below maxDecibels' },
  { name: 'mic.maxDecibels', type: 'number', fallback: '−30', range: 'finite, above minDecibels' },
  { name: 'external.…', type: 'same as music', fallback: 'same as music', range: 'same as music' },
  { name: 'bandRanges.bass', type: '{ from, to }', fallback: '0 – 250 Hz', range: '0 ≤ from < to ≤ 1' },
  { name: 'bandRanges.mid', type: '{ from, to }', fallback: '250 – 4000 Hz', range: '0 ≤ from < to ≤ 1' },
  { name: 'bandRanges.high', type: '{ from, to }', fallback: '4000 – 16000 Hz', range: '0 ≤ from < to ≤ 1' },
  { name: 'customBands', type: 'Record<string, { from, to }>', fallback: '{}', range: '0 ≤ from < to ≤ 1' },
  { name: 'on…', type: 'callbacks', fallback: '—', range: 'Error, LoadError, PlaybackError, MicError, StateChange, Play, Pause, MicStart, MicStop' },
];

export const questions: [string, ReactNode][] = [
  ['Why does playback fail?', <>Browsers require a user gesture. Load the track first, then call <code>play()</code> directly from a click or tap. Awaiting a network load before playing can lose user activation.</>],
  ['Why is my remote track silent?', <>The audio server must allow cross-origin access with CORS headers. A URL that plays in a browser tab may still be unavailable to Web Audio. Test with a same-origin file first.</>],
  ['Why does connect() reject my player?', <>The element may already feed a <code>MediaElementAudioSourceNode</code>; pass that node to <code>connect()</code>. Media from another origin also needs a <code>crossorigin</code> attribute and CORS headers. The player keeps working either way.</>],
  ['Why is the microphone unavailable?', <>Use HTTPS or localhost, grant permission, and check that no other application holds the device. Show microphone errors apart from track errors.</>],
  ['Why are my saved FFT frames changing?', <>The typed-array buffers are reused on every read, and replaced when <code>fftSize</code> changes. Copy with <code>.slice()</code> before storing a frame.</>],
  ['Why is high always low?', <>Ranges are shares of the spectrum up to half the sample rate. Compressed audio is nearly empty above ~16 kHz, which pulls the average of a wide high band down. Narrow it with <code>setBandRanges()</code> or add a custom band.</>],
  ['Can this run on the server?', <>Analysis needs the browser’s Web Audio API. Render the page on the server, but load tracks and start audio from effects or event handlers.</>],
];

export const sections = [
  { id: 'start', n: '01', title: 'Quick start' },
  { id: 'react', n: '02', title: 'React' },
  { id: 'reading', n: '03', title: 'Reading audio' },
  { id: 'microphone', n: '04', title: 'Microphone' },
  { id: 'external', n: '05', title: 'Your app’s audio' },
  { id: 'live', n: '06', title: 'Live settings' },
  { id: 'api', n: '07', title: 'API reference' },
  { id: 'options', n: '08', title: 'Configuration' },
  { id: 'troubleshooting', n: '09', title: 'Troubleshooting' },
];
