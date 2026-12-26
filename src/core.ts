import { createAudioContext, resumeIfNeeded, whenRunning } from './context';
import { AudioBandsError } from './errors';
import { captureElement, isMediaElement, isMediaStream, prepareElement } from './external';
import type {
  AudioAnalyserConfig,
  AudioBandsOptions,
  AudioBandsSnapshot,
  AudioBandsState,
  AudioSource,
  BandRange,
  Bands,
  ClassicBandRanges,
  CustomBandRanges,
  ExternalAudioSource,
} from './types';

const DEFAULT_MUSIC_ANALYSER: Required<AudioAnalyserConfig> = {
  fftSize: 1024,
  smoothingTimeConstant: 0.7,
  minDecibels: -100,
  maxDecibels: -30,
};

const DEFAULT_MIC_ANALYSER: Required<AudioAnalyserConfig> = {
  ...DEFAULT_MUSIC_ANALYSER,
  smoothingTimeConstant: 0.8,
};

type ClassicBand = keyof Omit<Bands, 'overall'>;

/**
 * Default bass/mid/high split, in Hz. Resolved against the context's sample
 * rate, so a 96 kHz device covers the same frequencies as a 44.1 kHz one.
 * `high` stops at 16 kHz: compressed audio carries little above it.
 */
const DEFAULT_CLASSIC_HZ: Record<ClassicBand, [number, number]> = {
  bass: [0, 250],
  mid: [250, 4000],
  high: [4000, 16000],
};

/** Sample rate assumed for the default ranges until an AudioContext exists. */
const ASSUMED_SAMPLE_RATE = 48000;

function defaultRange(name: ClassicBand, sampleRate: number): BandRange {
  const nyquist = sampleRate / 2;
  const [fromHz, toHz] = DEFAULT_CLASSIC_HZ[name];
  const to = Math.min(1, toHz / nyquist);
  const from = Math.min(fromHz / nyquist, to * (1 - Number.EPSILON));
  return { from, to };
}

const ZERO: Bands = { bass: 0, mid: 0, high: 0, overall: 0 };

function avg(arr: Uint8Array<ArrayBuffer>, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += arr[i];
  return sum / (to - from);
}

function isPowerOfTwo(value: number): boolean {
  return (value & (value - 1)) === 0;
}

function normalizeAnalyserConfig(
  config: AudioAnalyserConfig | undefined,
  fallback: Required<AudioAnalyserConfig>,
): Required<AudioAnalyserConfig> {
  const fftSize = config?.fftSize ?? fallback.fftSize;
  const smoothingTimeConstant =
    config?.smoothingTimeConstant ?? fallback.smoothingTimeConstant;

  if (
    !Number.isInteger(fftSize) ||
    fftSize < 32 ||
    fftSize > 32768 ||
    !isPowerOfTwo(fftSize)
  ) {
    throw new AudioBandsError(
      'config',
      'invalid_config',
      'fftSize must be a power of two between 32 and 32768',
    );
  }

  if (
    !Number.isFinite(smoothingTimeConstant) ||
    smoothingTimeConstant < 0 ||
    smoothingTimeConstant > 1
  ) {
    throw new AudioBandsError(
      'config',
      'invalid_config',
      'smoothingTimeConstant must be between 0 and 1',
    );
  }

  // AnalyserNode compares float32 values. Two distinct JS numbers can round to the same limit.
  const min = config?.minDecibels ?? fallback.minDecibels;
  const max = config?.maxDecibels ?? fallback.maxDecibels;
  const minDecibels = typeof min === 'number' ? Math.fround(min) : NaN;
  const maxDecibels = typeof max === 'number' ? Math.fround(max) : NaN;
  if (!Number.isFinite(minDecibels) || !Number.isFinite(maxDecibels) || minDecibels >= maxDecibels) {
    throw new AudioBandsError(
      'config',
      'invalid_config',
      'Decibel limits must be finite and satisfy minDecibels < maxDecibels',
    );
  }
  return { fftSize, smoothingTimeConstant, minDecibels, maxDecibels };
}

function applyDecibels(analyser: AnalyserNode, { minDecibels, maxDecibels }: Required<AudioAnalyserConfig>) {
  // Each setter validates against the other bound, even when replacing both.
  if (minDecibels >= analyser.maxDecibels) {
    analyser.maxDecibels = maxDecibels;
    analyser.minDecibels = minDecibels;
  } else {
    analyser.minDecibels = minDecibels;
    analyser.maxDecibels = maxDecibels;
  }
}

function normalizeRange(name: string, normalized: BandRange): BandRange {
  if (
    typeof normalized?.from !== 'number' ||
    typeof normalized?.to !== 'number' ||
    !Number.isFinite(normalized.from) ||
    !Number.isFinite(normalized.to) ||
    normalized.from < 0 ||
    normalized.to > 1 ||
    normalized.from >= normalized.to
  ) {
    throw new AudioBandsError(
      'config',
      'invalid_config',
      `Band range "${name}" must satisfy 0 <= from < to <= 1`,
    );
  }

  return normalized;
}

/** `null` keeps a band on its default range in Hz. */
type ClassicRanges = Record<ClassicBand, BandRange | null>;

function normalizeClassicRanges(
  ranges: ClassicBandRanges | undefined,
  current: ClassicRanges = { bass: null, mid: null, high: null },
): ClassicRanges {
  const pick = (name: ClassicBand) => {
    const range = ranges?.[name];
    return range == null ? current[name] : normalizeRange(name, range);
  };
  return { bass: pick('bass'), mid: pick('mid'), high: pick('high') };
}

function resolveClassicRanges(
  ranges: ClassicRanges,
  sampleRate: number,
): Record<ClassicBand, BandRange> {
  const resolve = (name: ClassicBand) => ranges[name] ?? defaultRange(name, sampleRate);
  return { bass: resolve('bass'), mid: resolve('mid'), high: resolve('high') };
}

function normalizeCustomBands(customBands: CustomBandRanges | undefined): CustomBandRanges {
  if (!customBands) return {};

  return Object.fromEntries(
    Object.entries(customBands).map(([name, range]) => [name, normalizeRange(name, range)]),
  );
}

function getIndexes(len: number, range: BandRange): [number, number] {
  const from = Math.max(0, Math.min(len - 1, Math.floor(len * range.from)));
  const to = Math.max(from + 1, Math.min(len, Math.floor(len * range.to)));
  return [from, to];
}

function getRangeValue(data: Uint8Array<ArrayBuffer>, range: BandRange): number {
  const [from, to] = getIndexes(data.length, range);
  return avg(data, from, to) / 255;
}

/** An analyser and the buffers its reads reuse. */
type Tap = {
  analyser: AnalyserNode;
  fft: Uint8Array<ArrayBuffer>;
  waveform: Uint8Array<ArrayBuffer>;
};

function createBuffers({ frequencyBinCount, fftSize }: AnalyserNode): Omit<Tap, 'analyser'> {
  return { fft: new Uint8Array(frequencyBinCount), waveform: new Uint8Array(fftSize) };
}

function createTap(ctx: BaseAudioContext, config: Required<AudioAnalyserConfig>): Tap {
  const analyser = ctx.createAnalyser();
  analyser.fftSize = config.fftSize;
  analyser.smoothingTimeConstant = config.smoothingTimeConstant;
  applyDecibels(analyser, config);
  return { analyser, ...createBuffers(analyser) };
}

function computeBands(
  data: Uint8Array<ArrayBuffer>,
  ranges: Record<ClassicBand, BandRange>,
): Bands {
  const bass = getRangeValue(data, ranges.bass);
  const mid = getRangeValue(data, ranges.mid);
  const high = getRangeValue(data, ranges.high);

  return {
    bass,
    mid,
    high,
    overall: bass * 0.5 + mid * 0.3 + high * 0.2,
  };
}

function computeCustomBands(
  data: Uint8Array<ArrayBuffer>,
  ranges: CustomBandRanges,
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(ranges).map(([name, range]) => [name, getRangeValue(data, range)]),
  );
}

function cloneState(state: AudioBandsState): AudioBandsState {
  return { ...state };
}

/**
 * Vanilla JS class — no framework dependency.
 * Works in React, Vue, Svelte, or plain HTML.
 */
export class AudioBands {
  private options: AudioBandsOptions;
  private readonly configs: Record<AudioSource, Required<AudioAnalyserConfig>>;
  private readonly taps: Partial<Record<AudioSource, Tap>> = {};
  private classicRanges: ClassicRanges;
  private resolvedRanges: { sampleRate: number; ranges: Record<ClassicBand, BandRange> } | null =
    null;
  private readonly customBandRanges: CustomBandRanges;

  private readonly state: AudioBandsState = {
    isPlaying: false,
    micActive: false,
    hasTrack: false,
    loadError: null,
    playbackError: null,
    micError: null,
  };

  private ctx: AudioContext | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private musicSource: MediaElementAudioSourceNode | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micStream: MediaStream | null = null;
  private pendingMic: Promise<void> | null = null;
  private micRequestId = 0;
  private playRequestId = 0;
  private externalNode: AudioNode | null = null;
  private pendingConnect: AbortController | null = null;
  private musicEventCleanup: (() => void) | null = null;
  private pendingLoadCleanup: (() => void) | null = null;
  private pendingLoadReject: ((error: AudioBandsError) => void) | null = null;
  private trackLoop = false;
  private destroyed = false;

  constructor(options: AudioBandsOptions = {}) {
    this.options = options;
    this.configs = {
      music: normalizeAnalyserConfig(options.music, DEFAULT_MUSIC_ANALYSER),
      mic: normalizeAnalyserConfig(options.mic, DEFAULT_MIC_ANALYSER),
      external: normalizeAnalyserConfig(options.external, DEFAULT_MUSIC_ANALYSER),
    };
    this.classicRanges = normalizeClassicRanges(options.bandRanges);
    this.customBandRanges = normalizeCustomBands(options.customBands);
  }

  getState(): AudioBandsState {
    return cloneState(this.state);
  }

  /**
   * Change the bass/mid/high ranges without recreating the instance. Bands left
   * out keep their current range. Invalid input throws and changes nothing.
   */
  setBandRanges(ranges: ClassicBandRanges): void {
    this.classicRanges = normalizeClassicRanges(ranges, this.classicRanges);
    this.resolvedRanges = null;
  }

  /**
   * Returns a copy of the current ranges. Bands on their default range are
   * resolved against the source's sample rate, or 48 kHz before it exists.
   */
  getBandRanges(source: AudioSource = 'music'): Required<ClassicBandRanges> {
    const { bass, mid, high } = this.currentRanges(source);
    return { bass: { ...bass }, mid: { ...mid }, high: { ...high } };
  }

  private currentRanges(source: AudioSource): Record<ClassicBand, BandRange> {
    const sampleRate = this.getSampleRate(source) ?? ASSUMED_SAMPLE_RATE;
    if (this.resolvedRanges?.sampleRate !== sampleRate) {
      this.resolvedRanges = {
        sampleRate,
        ranges: resolveClassicRanges(this.classicRanges, sampleRate),
      };
    }
    return this.resolvedRanges.ranges;
  }

  /**
   * Change a source's analyser settings live. Fields left out keep their
   * current value. Invalid input throws and changes nothing. A new `fftSize`
   * replaces the buffers that `snapshot()`, `getFftData()` and `getWaveform()`
   * return.
   */
  setAnalyserConfig(source: AudioSource, config: AudioAnalyserConfig): void {
    const next = normalizeAnalyserConfig(config, this.configs[source]);
    const tap = this.taps[source];
    if (tap) applyDecibels(tap.analyser, next);
    this.configs[source] = next;

    if (!tap) return;

    tap.analyser.smoothingTimeConstant = next.smoothingTimeConstant;
    if (tap.analyser.fftSize === next.fftSize) return;

    tap.analyser.fftSize = next.fftSize;
    Object.assign(tap, createBuffers(tap.analyser));
  }

  getAnalyserConfig(source: AudioSource = 'music'): Required<AudioAnalyserConfig> {
    return { ...this.configs[source] };
  }

  /**
   * The sample rate of the source's context, or `null` before it exists. An
   * external source can run at a different rate than music and mic.
   */
  getSampleRate(source: AudioSource = 'music'): number | null {
    const ctx = source === 'external' ? this.externalNode?.context : this.ctx;
    return ctx?.sampleRate ?? null;
  }

  /**
   * Analyse audio the application already plays or captures. Read it with the
   * `'external'` source. Connecting another source replaces the current one once
   * the new one is ready.
   *
   * Resolves when analysis is live, which for elements and streams needs a
   * context the browser lets run. Until then an element keeps its normal output.
   * A call cancelled by `disconnect()`, `destroy()` or a newer `connect()`
   * resolves without connecting.
   */
  async connect(source: ExternalAudioSource): Promise<void> {
    this.assertAlive();
    this.pendingConnect?.abort();
    const request = new AbortController();
    this.pendingConnect = request;

    try {
      let node: AudioNode;
      if (isMediaElement(source)) {
        await whenRunning(prepareElement(source), request.signal, source);
        if (request.signal.aborted) return;
        node = captureElement(source);
      } else if (isMediaStream(source)) {
        const ctx = this.ensureCtx();
        await whenRunning(ctx, request.signal);
        if (request.signal.aborted) return;
        node = ctx.createMediaStreamSource(source);
      } else {
        // The application owns this context, including when it runs.
        node = source;
      }

      const tap = createTap(node.context, this.configs.external);
      node.connect(tap.analyser);
      this.releaseExternal();
      this.externalNode = node;
      this.taps.external = tap;
    } catch (error) {
      if (request.signal.aborted) return;
      throw error instanceof AudioBandsError
        ? error
        : new AudioBandsError('source', 'source_error', 'Failed to connect the audio source', error);
    } finally {
      if (this.pendingConnect === request) this.pendingConnect = null;
    }
  }

  /** Stop analysing the external source. Its playback or capture continues. */
  disconnect(): void {
    this.pendingConnect?.abort();
    this.pendingConnect = null;
    this.releaseExternal();
  }

  private releaseExternal(): void {
    try {
      // Remove only our edge. The node's other connections belong to the application.
      if (this.taps.external) this.externalNode?.disconnect(this.taps.external.analyser);
    } catch {
      /* the application already disconnected it */
    }
    this.externalNode = null;
    delete this.taps.external;
  }

  getCustomBands(source: AudioSource = 'music'): Record<string, number> {
    const data = this.readFrequencyData(source);
    if (!data) return computeCustomBands(new Uint8Array(1) as Uint8Array<ArrayBuffer>, this.customBandRanges);
    return computeCustomBands(data, this.customBandRanges);
  }

  async load(url: string): Promise<void> {
    let ctx: AudioContext;
    try {
      ctx = this.ensureCtx();
    } catch (error) {
      throw this.handleError('load', error, 'load_error');
    }

    this.teardownMusic();

    const audio = new Audio();
    audio.crossOrigin = 'anonymous';
    audio.preload = 'auto';
    audio.src = url;
    audio.loop = this.trackLoop;
    this.bindMusicElementEvents(audio);
    this.audioEl = audio;
    this.setState({ hasTrack: false, loadError: null, playbackError: null });

    const source = ctx.createMediaElementSource(audio);
    source.connect(this.taps.music!.analyser);
    this.musicSource = source;

    await new Promise<void>((resolve, reject) => {
      const finalize = () => {
        cleanup();
        this.pendingLoadCleanup = null;
        this.pendingLoadReject = null;
      };

      const handleReady = () => {
        finalize();
        this.setState({ hasTrack: true, loadError: null });
        resolve();
      };

      const handleFailure = (event?: Event) => {
        finalize();
        const mediaError =
          (event?.target as HTMLMediaElement | null)?.error ??
          audio.error ??
          event;
        reject(this.handleLoadFailure(mediaError));
      };

      const cleanup = () => {
        audio.removeEventListener('loadedmetadata', handleReady);
        audio.removeEventListener('canplay', handleReady);
        audio.removeEventListener('error', handleFailure);
      };

      this.pendingLoadCleanup = cleanup;
      this.pendingLoadReject = reject;

      audio.addEventListener('loadedmetadata', handleReady, { once: true });
      audio.addEventListener('canplay', handleReady, { once: true });
      audio.addEventListener('error', handleFailure, { once: true });
      audio.load();
    });
  }

  async play(): Promise<void> {
    const audio = this.audioEl;
    if (!audio) return;

    // A pause or another play can supersede this request on the same element.
    const requestId = ++this.playRequestId;
    try {
      const ctx = this.ensureCtx();
      await Promise.all([
        audio.play(),
        resumeIfNeeded(ctx),
      ]);
      if (requestId !== this.playRequestId) return;
      this.setState({ playbackError: null });
    } catch (error) {
      if (requestId !== this.playRequestId) {
        throw error instanceof AudioBandsError
          ? error
          : new AudioBandsError('playback', 'playback_error', 'Failed to play audio track', error);
      }
      audio.pause();
      throw this.handleError('playback', error, 'playback_error');
    }
  }

  pause(): void {
    ++this.playRequestId;
    const audio = this.audioEl;
    if (!audio || audio.paused) return;

    audio.pause();
  }

  async togglePlayPause(): Promise<void> {
    const audio = this.audioEl;
    if (!audio) return;

    if (audio.paused) {
      await this.play();
      return;
    }

    this.pause();
  }

  setLoop(loop: boolean): void {
    this.trackLoop = loop;
    if (this.audioEl) this.audioEl.loop = loop;
  }

  seek(seconds: number): void {
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw new AudioBandsError(
        'config',
        'invalid_config',
        'seek time must be a finite number greater than or equal to 0',
      );
    }

    if (!this.audioEl) return;

    const duration = Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : null;
    this.audioEl.currentTime = duration === null ? seconds : Math.min(seconds, duration);
  }

  getDuration(): number | null {
    if (!this.audioEl) return null;
    return Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : null;
  }

  getCurrentTime(): number | null {
    if (!this.audioEl) return null;
    return Number.isFinite(this.audioEl.currentTime) ? this.audioEl.currentTime : null;
  }

  async enableMic(): Promise<void> {
    let ctx: AudioContext;
    try {
      ctx = this.ensureCtx();
    } catch (error) {
      throw this.handleError('mic', error);
    }

    if (this.pendingMic) return this.pendingMic;
    if (this.micStream) return;

    const requestId = ++this.micRequestId;
    const pending = this.startMic(ctx, requestId);
    this.pendingMic = pending;

    try {
      await pending;
    } finally {
      if (this.pendingMic === pending) this.pendingMic = null;
    }
  }

  private async startMic(ctx: AudioContext, requestId: number): Promise<void> {
    try {
      const [stream] = await Promise.all([
        navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then((stream) => {
          if (requestId !== this.micRequestId || this.destroyed) {
            stream.getTracks().forEach((track) => track.stop());
          } else {
            this.micStream = stream;
            // Permission can be revoked while resume() is still pending.
            for (const track of stream.getTracks()) {
              if (track.readyState === 'ended') throw new Error('Microphone track already ended');
              track.addEventListener('ended', this.handleMicEnded);
            }
          }
          return stream;
        }),
        resumeIfNeeded(ctx),
      ]);

      if (requestId !== this.micRequestId || this.destroyed) return;

      const tap = createTap(ctx, this.configs.mic);
      this.taps.mic = tap;

      const source = ctx.createMediaStreamSource(stream);
      this.micSource = source;
      source.connect(tap.analyser);

      this.setState({ micActive: true, micError: null });
      this.options.onMicStart?.();
    } catch (error) {
      if (requestId !== this.micRequestId || this.destroyed) return;
      this.disableMic();
      throw this.handleError('mic', error, 'mic_error');
    }
  }

  private readonly handleMicEnded = () => this.disableMic();

  disableMic(): void {
    ++this.micRequestId;
    this.pendingMic = null;
    const hadMic = this.state.micActive;
    this.micStream?.getTracks().forEach((track) => {
      track.removeEventListener('ended', this.handleMicEnded);
      track.stop();
    });
    this.micStream = null;

    try {
      this.micSource?.disconnect();
      this.taps.mic?.analyser.disconnect();
    } catch {
      /* already disconnected */
    }

    this.micSource = null;
    delete this.taps.mic;
    this.setState({ micActive: false });

    if (hadMic) this.options.onMicStop?.();
  }

  getBands(source: AudioSource = 'music'): Bands {
    const data = this.readFrequencyData(source);
    if (!data) return { ...ZERO };
    return computeBands(data, this.currentRanges(source));
  }

  getFftData(source: AudioSource = 'music'): Uint8Array<ArrayBuffer> | null {
    return this.readFrequencyData(source);
  }

  getWaveform(source: AudioSource = 'music'): Uint8Array<ArrayBuffer> | null {
    return this.readWaveformData(source);
  }

  snapshot(source: AudioSource = 'music'): AudioBandsSnapshot {
    const fft = this.readFrequencyData(source);
    const waveform = this.readWaveformData(source);

    return {
      bands: fft ? computeBands(fft, this.currentRanges(source)) : { ...ZERO },
      customBands: fft
        ? computeCustomBands(fft, this.customBandRanges)
        : computeCustomBands(new Uint8Array(1) as Uint8Array<ArrayBuffer>, this.customBandRanges),
      fft,
      waveform,
    };
  }

  destroy(): void {
    if (this.destroyed) return;

    this.destroyed = true;
    this.teardownMusic();
    this.disableMic();
    this.disconnect();
    void this.ctx?.close();
    this.ctx = null;
    delete this.taps.music;
    this.setState({ isPlaying: false, micActive: false, hasTrack: false });
    this.options = {};
  }

  private readFrequencyData(source: AudioSource): Uint8Array<ArrayBuffer> | null {
    const tap = this.taps[source];
    if (!tap) return null;
    tap.analyser.getByteFrequencyData(tap.fft);
    return tap.fft;
  }

  private readWaveformData(source: AudioSource): Uint8Array<ArrayBuffer> | null {
    const tap = this.taps[source];
    if (!tap) return null;
    tap.analyser.getByteTimeDomainData(tap.waveform);
    return tap.waveform;
  }

  private assertAlive(): void {
    if (this.destroyed) {
      throw new AudioBandsError(
        'lifecycle',
        'destroyed',
        'This AudioBands instance was destroyed',
      );
    }
  }

  private ensureCtx(): AudioContext {
    this.assertAlive();
    if (this.ctx) return this.ctx;

    const ctx = createAudioContext();
    const tap = createTap(ctx, this.configs.music);
    tap.analyser.connect(ctx.destination);

    this.ctx = ctx;
    this.taps.music = tap;
    return ctx;
  }

  private handleError(
    kind: 'load' | 'playback' | 'mic',
    error: unknown,
    fallbackCode: 'load_error' | 'playback_error' | 'mic_error' = kind === 'mic'
      ? 'mic_error'
      : kind === 'playback'
        ? 'playback_error'
        : 'load_error',
  ): AudioBandsError {
    const wrapped =
      error instanceof AudioBandsError
        ? error
        : new AudioBandsError(
            kind,
            fallbackCode,
            kind === 'mic'
              ? 'Failed to access microphone input'
              : kind === 'playback'
                ? 'Failed to play audio track'
                : 'Failed to load audio track',
            error,
          );

    if (kind === 'load') {
      this.setState({ isPlaying: false, loadError: wrapped });
      this.options.onLoadError?.(wrapped);
    } else if (kind === 'playback') {
      this.setState({ isPlaying: false, playbackError: wrapped });
      this.options.onPlaybackError?.(wrapped);
    } else {
      this.setState({ micActive: false, micError: wrapped });
      this.options.onMicError?.(wrapped);
    }

    this.options.onError?.(wrapped);
    return wrapped;
  }

  private bindMusicElementEvents(audio: HTMLAudioElement): void {
    this.musicEventCleanup?.();

    const handlePlay = () => {
      if (this.audioEl !== audio) return;
      this.setState({ isPlaying: true, playbackError: null });
      this.options.onPlay?.();
    };

    const handlePause = () => {
      if (this.audioEl !== audio) return;
      this.setState({ isPlaying: false });
      this.options.onPause?.();
    };

    const handleEnded = () => {
      if (this.audioEl !== audio) return;
      this.setState({ isPlaying: false });
    };

    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('ended', handleEnded);

    this.musicEventCleanup = () => {
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('ended', handleEnded);
      if (this.musicEventCleanup) this.musicEventCleanup = null;
    };
  }

  private handleLoadFailure(error: unknown): AudioBandsError {
    this.teardownMusic();
    return this.handleError('load', error, 'load_error');
  }

  private setState(patch: Partial<AudioBandsState>): void {
    let changed = false;

    for (const [key, value] of Object.entries(patch) as Array<
      [keyof AudioBandsState, AudioBandsState[keyof AudioBandsState]]
    >) {
      if (this.state[key] !== value) {
        this.state[key] = value as never;
        changed = true;
      }
    }

    if (changed) this.options.onStateChange?.(this.getState());
  }

  private teardownMusic(): void {
    ++this.playRequestId;
    this.musicEventCleanup?.();
    if (this.pendingLoadReject) {
      const reject = this.pendingLoadReject;
      this.pendingLoadReject = null;
      this.pendingLoadCleanup?.();
      this.pendingLoadCleanup = null;
      reject(
        new AudioBandsError(
          'load',
          'load_error',
          'Audio track loading was interrupted before completion',
        ),
      );
    } else if (this.pendingLoadCleanup) {
      this.pendingLoadCleanup();
      this.pendingLoadCleanup = null;
    }
    this.audioEl?.pause();
    if (this.audioEl) {
      this.audioEl.src = '';
      this.audioEl.load();
    }
    this.audioEl = null;

    try {
      this.musicSource?.disconnect();
    } catch {
      /* already disconnected */
    }

    this.musicSource = null;
    if (this.taps.music) {
      this.taps.music.waveform = new Uint8Array(this.taps.music.analyser.fftSize);
    }
    this.setState({
      isPlaying: false,
      hasTrack: false,
      playbackError: null,
    });
  }
}
