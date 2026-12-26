// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioBands } from '../src/core';
import { AudioBandsError } from '../src/errors';

class MockAnalyser {
  private _fftSize = 256;

  smoothingTimeConstant = 0.8;
  minDecibels = -100;
  maxDecibels = -30;
  frequencyBinCount = 128;
  frequencyData = new Uint8Array(128) as Uint8Array<ArrayBuffer>;
  waveformData = new Uint8Array(256) as Uint8Array<ArrayBuffer>;
  connect = vi.fn();
  disconnect = vi.fn();

  get fftSize(): number {
    return this._fftSize;
  }

  set fftSize(value: number) {
    this._fftSize = value;
    this.frequencyBinCount = value / 2;
    this.frequencyData = new Uint8Array(value / 2) as Uint8Array<ArrayBuffer>;
    this.waveformData = new Uint8Array(value) as Uint8Array<ArrayBuffer>;
  }

  getByteFrequencyData(target: Uint8Array): void {
    target.set(this.frequencyData.subarray(0, target.length));
  }

  getByteTimeDomainData(target: Uint8Array): void {
    target.set(this.waveformData.subarray(0, target.length));
  }
}

class MockSourceNode {
  constructor(readonly context: unknown = null) {}

  connect = vi.fn();
  disconnect = vi.fn();
}

class MockTrack extends EventTarget {
  readyState: MediaStreamTrackState = 'live';
  stop = vi.fn();
}

class MockMediaStream {
  readonly tracks = [new MockTrack()];

  getTracks(): MediaStreamTrack[] {
    return this.tracks as unknown as MediaStreamTrack[];
  }

  getAudioTracks(): MediaStreamTrack[] {
    return this.getTracks();
  }
}

class MockAudioContext extends EventTarget {
  static instances: MockAudioContext[] = [];

  destination = {};
  sampleRate = 48000;
  analysers: MockAnalyser[] = [];
  close = vi.fn(async () => undefined);
  state: AudioContextState = 'running';
  resume = vi.fn(async () => { this.state = 'running'; });

  constructor() {
    super();
    MockAudioContext.instances.push(this);
  }

  createAnalyser(): AnalyserNode {
    const analyser = new MockAnalyser();
    this.analysers.push(analyser);
    return analyser as unknown as AnalyserNode;
  }

  createMediaElementSource(): MediaElementAudioSourceNode {
    return new MockSourceNode(this) as unknown as MediaElementAudioSourceNode;
  }

  createMediaStreamSource(): MediaStreamAudioSourceNode {
    return new MockSourceNode(this) as unknown as MediaStreamAudioSourceNode;
  }
}

class MockAudioElement extends EventTarget {
  static instances: MockAudioElement[] = [];
  static nextPlayError: unknown = null;
  static nextLoadError: unknown = null;

  src = '';
  crossOrigin: string | null = null;
  preload = '';
  loop = false;
  duration = 180;
  currentTime = 0;
  paused = true;
  error: unknown = null;
  play = vi.fn(async () => {
    if (MockAudioElement.nextPlayError) {
      const error = MockAudioElement.nextPlayError;
      MockAudioElement.nextPlayError = null;
      throw error;
    }
    this.paused = false;
    this.emit('play');
  });
  pause = vi.fn(() => {
    this.paused = true;
    this.emit('pause');
  });
  load = vi.fn(() => {
    queueMicrotask(() => {
      if (this.src === '') return;

      if (MockAudioElement.nextLoadError) {
        const error = MockAudioElement.nextLoadError;
        MockAudioElement.nextLoadError = null;
        this.error = error;
        this.emit('error');
        return;
      }

      this.emit('loadedmetadata');
      this.emit('canplay');
    });
  });

  constructor() {
    super();
    MockAudioElement.instances.push(this);
  }

  emit(type: string): void {
    this.dispatchEvent(new Event(type));
  }
}

const mediaDevices = {
  getUserMedia: vi.fn(),
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  MockAudioContext.instances = [];
  MockAudioElement.instances = [];
  MockAudioElement.nextPlayError = null;
  MockAudioElement.nextLoadError = null;
  mediaDevices.getUserMedia.mockReset();

  vi.stubGlobal('Audio', MockAudioElement);
  vi.stubGlobal('AudioContext', MockAudioContext);
  Object.defineProperty(window, 'AudioContext', {
    configurable: true,
    value: MockAudioContext,
  });
  Object.defineProperty(window, 'webkitAudioContext', {
    configurable: true,
    value: undefined,
  });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: mediaDevices,
  });
});

describe('AudioBands', () => {
  it.each(['disableMic', 'destroy'] as const)('stops a late microphone stream after %s', async (cancel) => {
    const permission = deferred<MockMediaStream>();
    const stream = new MockMediaStream();
    const onMicStart = vi.fn();
    mediaDevices.getUserMedia.mockReturnValue(permission.promise);
    const audio = new AudioBands({ onMicStart });

    const enabling = audio.enableMic();
    audio[cancel]();
    permission.resolve(stream);
    await enabling;

    expect(stream.tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(audio.getState().micActive).toBe(false);
    expect(audio.getFftData('mic')).toBeNull();
    expect(onMicStart).not.toHaveBeenCalled();
    audio.destroy();
  });

  it('shares concurrent microphone requests and stops the resulting stream', async () => {
    const permission = deferred<MockMediaStream>();
    const stream = new MockMediaStream();
    const onMicStart = vi.fn();
    mediaDevices.getUserMedia.mockReturnValue(permission.promise);
    const audio = new AudioBands({ onMicStart });

    const first = audio.enableMic();
    const second = audio.enableMic();
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    permission.resolve(stream);
    await Promise.all([first, second]);

    expect(onMicStart).toHaveBeenCalledTimes(1);
    expect(audio.getState().micActive).toBe(true);
    audio.disableMic();
    expect(stream.tracks[0].stop).toHaveBeenCalledTimes(1);
    audio.destroy();
  });

  it('releases an ended mic once and ignores its events after a retry', async () => {
    const first = new MockMediaStream();
    const second = new MockMediaStream();
    mediaDevices.getUserMedia.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const onMicStop = vi.fn();
    const audio = new AudioBands({ onMicStop });
    await audio.enableMic();
    first.tracks[0].dispatchEvent(new Event('ended'));
    expect(audio.getState()).toMatchObject({ micActive: false, micError: null });
    expect(audio.snapshot('mic')).toMatchObject({ fft: null, waveform: null });
    expect(onMicStop).toHaveBeenCalledTimes(1);

    await audio.enableMic();
    first.tracks[0].dispatchEvent(new Event('ended'));
    expect(audio.getState().micActive).toBe(true);
    expect(second.tracks[0].stop).not.toHaveBeenCalled();
    audio.disableMic();
    second.tracks[0].dispatchEvent(new Event('ended'));
    expect(onMicStop).toHaveBeenCalledTimes(2);
    audio.destroy();
  });

  it('does not activate a mic that ended while the context was resuming', async () => {
    const stream = new MockMediaStream();
    const onMicStart = vi.fn();
    const audio = new AudioBands({ onMicStart });
    await audio.load('/track.mp3');
    const ctx = MockAudioContext.instances[0];
    const resumption = deferred<void>();
    ctx.state = 'suspended';
    ctx.resume.mockReturnValueOnce(resumption.promise);
    mediaDevices.getUserMedia.mockResolvedValue(stream);

    const enabling = audio.enableMic();
    await Promise.resolve();
    stream.tracks[0].dispatchEvent(new Event('ended'));
    resumption.resolve();
    await enabling;
    expect(onMicStart).not.toHaveBeenCalled();
    expect(audio.getState().micActive).toBe(false);
    expect(audio.getState().hasTrack).toBe(true);
    audio.destroy();
  });

  it('rejects a microphone that ended before it was delivered', async () => {
    const stream = new MockMediaStream();
    stream.tracks[0].readyState = 'ended';
    mediaDevices.getUserMedia.mockResolvedValueOnce(stream).mockResolvedValueOnce(new MockMediaStream());
    const audio = new AudioBands();
    await expect(audio.enableMic()).rejects.toMatchObject({ code: 'mic_error' });
    expect(audio.getState().micActive).toBe(false);
    await audio.enableMic();
    expect(audio.getState()).toMatchObject({ micActive: true, micError: null });
    audio.destroy();
  });

  it.each(['resolve', 'reject'] as const)('ignores a cancelled request that later %ss while a new mic is active', async (settle) => {
    const oldPermission = deferred<MockMediaStream>();
    const oldStream = new MockMediaStream();
    const newStream = new MockMediaStream();
    const onMicError = vi.fn();
    mediaDevices.getUserMedia
      .mockReturnValueOnce(oldPermission.promise)
      .mockResolvedValueOnce(newStream);
    const audio = new AudioBands({ onMicError });

    const oldRequest = audio.enableMic();
    audio.disableMic();
    await audio.enableMic();
    if (settle === 'resolve') oldPermission.resolve(oldStream);
    else oldPermission.reject(new Error('old permission denied'));
    await oldRequest;

    expect(audio.getState().micActive).toBe(true);
    expect(newStream.tracks[0].stop).not.toHaveBeenCalled();
    expect(onMicError).not.toHaveBeenCalled();
    if (settle === 'resolve') expect(oldStream.tracks[0].stop).toHaveBeenCalledTimes(1);
    audio.destroy();
    expect(newStream.tracks[0].stop).toHaveBeenCalledTimes(1);
  });

  it('cleans up an acquired stream when connecting the microphone fails and can retry', async () => {
    const stream = new MockMediaStream();
    const audio = new AudioBands();
    await audio.load('/track.mp3');
    const ctx = MockAudioContext.instances[0];
    const source = new MockSourceNode();
    source.connect.mockImplementationOnce(() => { throw new Error('connect failed'); });
    vi.spyOn(ctx, 'createMediaStreamSource').mockReturnValueOnce(source as unknown as MediaStreamAudioSourceNode);
    mediaDevices.getUserMedia.mockResolvedValueOnce(stream);

    await expect(audio.enableMic()).rejects.toMatchObject({ code: 'mic_error' });
    expect(stream.tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(source.disconnect).toHaveBeenCalledTimes(1);
    expect(audio.getState().micActive).toBe(false);
    expect(audio.getFftData('mic')).toBeNull();

    mediaDevices.getUserMedia.mockResolvedValueOnce(new MockMediaStream());
    await audio.enableMic();
    expect(audio.getState().micActive).toBe(true);
    expect(audio.getState().micError).toBeNull();
    audio.destroy();
  });

  it.each(['suspended', 'interrupted'] as const)('resumes a %s context for playback', async (state) => {
    const audio = new AudioBands();
    await audio.load('/track.mp3');
    const ctx = MockAudioContext.instances[0];
    ctx.state = state;

    await audio.play();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(audio.getState().isPlaying).toBe(true);
    audio.destroy();
  });

  it('pauses playback and reports a failed context resume', async () => {
    const audio = new AudioBands();
    await audio.load('/track.mp3');
    const ctx = MockAudioContext.instances[0];
    ctx.state = 'suspended';
    ctx.resume.mockRejectedValueOnce(new Error('resume blocked'));

    await expect(audio.play()).rejects.toMatchObject({ code: 'playback_error' });
    expect(MockAudioElement.instances[0].paused).toBe(true);
    expect(audio.getState().isPlaying).toBe(false);
    audio.destroy();
  });

  it('rejects interrupted playback without overwriting a replacement track state', async () => {
    const audio = new AudioBands();
    await audio.load('/first.mp3');
    const playback = deferred<void>();
    MockAudioElement.instances[0].play.mockReturnValueOnce(playback.promise);
    const playing = audio.play();
    const rejection = expect(playing).rejects.toMatchObject({ code: 'playback_error' });
    await audio.load('/second.mp3');
    await audio.play();
    playback.reject(new Error('old playback interrupted'));
    await rejection;

    expect(audio.getState().playbackError).toBeNull();
    expect(audio.getState().isPlaying).toBe(true);
    audio.destroy();
  });

  it('rejects a stale play without pausing the new play or reporting a current error', async () => {
    const onPlaybackError = vi.fn();
    const onError = vi.fn();
    const audio = new AudioBands({ onPlaybackError, onError });
    await audio.load('/track.mp3');
    const element = MockAudioElement.instances[0];
    const pending = deferred<void>();
    element.play.mockReturnValueOnce(pending.promise);
    const first = audio.play();
    await audio.play();
    const cause = new DOMException('Interrupted', 'AbortError');
    pending.reject(cause);
    await expect(first).rejects.toMatchObject({ code: 'playback_error', cause });
    expect(element.paused).toBe(false);
    expect(audio.getState()).toMatchObject({ isPlaying: true, playbackError: null });
    expect(onPlaybackError).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    audio.destroy();
  });

  it('keeps the latest playback failure when an earlier play resolves late', async () => {
    const audio = new AudioBands();
    await audio.load('/track.mp3');
    const pending = deferred<void>();
    MockAudioElement.instances[0].play.mockReturnValueOnce(pending.promise);
    const first = audio.play();
    const cause = new Error('blocked');
    MockAudioElement.nextPlayError = cause;
    await expect(audio.play()).rejects.toMatchObject({ cause });
    pending.resolve();
    await first;
    expect(audio.getState().playbackError?.cause).toBe(cause);
    audio.destroy();
  });

  it('does not report a playback failure when pause interrupts a pending play', async () => {
    const onPlaybackError = vi.fn();
    const audio = new AudioBands({ onPlaybackError });
    await audio.load('/track.mp3');
    const pending = deferred<void>();
    const element = MockAudioElement.instances[0];
    element.play.mockImplementationOnce(() => {
      element.paused = false;
      return pending.promise;
    });
    const playing = audio.play();
    audio.pause();
    pending.reject(new DOMException('Interrupted', 'AbortError'));
    await expect(playing).rejects.toMatchObject({ code: 'playback_error' });
    expect(element.pause).toHaveBeenCalledTimes(1);
    expect(audio.getState()).toMatchObject({ isPlaying: false, playbackError: null });
    expect(onPlaybackError).not.toHaveBeenCalled();
    audio.destroy();
  });

  it.each(['suspended', 'interrupted'] as const)('resumes a %s context for microphone analysis', async (state) => {
    const audio = new AudioBands();
    await audio.load('/track.mp3');
    const ctx = MockAudioContext.instances[0];
    ctx.state = state;
    mediaDevices.getUserMedia.mockResolvedValue(new MockMediaStream());

    await audio.enableMic();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(audio.getState().micActive).toBe(true);
    audio.destroy();
  });

  it('stops a stream received after context resume has failed', async () => {
    const audio = new AudioBands();
    await audio.load('/track.mp3');
    const ctx = MockAudioContext.instances[0];
    ctx.state = 'suspended';
    ctx.resume.mockRejectedValueOnce(new Error('resume failed'));
    const permission = deferred<MockMediaStream>();
    const stream = new MockMediaStream();
    mediaDevices.getUserMedia.mockReturnValue(permission.promise);

    await expect(audio.enableMic()).rejects.toMatchObject({ code: 'mic_error' });
    permission.resolve(stream);
    await permission.promise;
    expect(stream.tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(audio.getState().micActive).toBe(false);
    audio.destroy();
  });

  it('stops an acquired stream while context resumption is still pending', async () => {
    const audio = new AudioBands();
    await audio.load('/track.mp3');
    const ctx = MockAudioContext.instances[0];
    const resumption = deferred<void>();
    ctx.state = 'suspended';
    ctx.resume.mockReturnValueOnce(resumption.promise);
    const stream = new MockMediaStream();
    mediaDevices.getUserMedia.mockResolvedValue(stream);

    const enabling = audio.enableMic();
    await Promise.resolve();
    audio.disableMic();
    expect(stream.tracks[0].stop).toHaveBeenCalledTimes(1);
    resumption.resolve();
    await enabling;
    expect(audio.getState().micActive).toBe(false);
    expect(audio.getFftData('mic')).toBeNull();
    audio.destroy();
  });

  it.each([NaN, Infinity, -Infinity])('rejects non-finite analyser settings and range endpoints: %s', (value) => {
    expect(() => new AudioBands({ music: { smoothingTimeConstant: value } })).toThrow(AudioBandsError);
    expect(() => new AudioBands({ mic: { smoothingTimeConstant: value } })).toThrow(AudioBandsError);
    expect(() => new AudioBands({ bandRanges: { bass: { from: value, to: 1 } } })).toThrow(AudioBandsError);
    expect(() => new AudioBands({ customBands: { test: { from: 0, to: value } } })).toThrow(AudioBandsError);
  });

  it('changes band ranges live, keeping omitted bands and rejecting invalid input whole', async () => {
    const audio = new AudioBands();
    await audio.load('/track.mp3');
    const analyser = MockAudioContext.instances[0].analysers[0];
    const data = new Uint8Array(512);
    data.fill(255, 0, 128);
    analyser.frequencyData = data as Uint8Array<ArrayBuffer>;

    // Default mid at 48 kHz, 512 bins of 46.875 Hz: 250–4000 Hz is bins 5–85.
    expect(audio.getBands().mid).toBeCloseTo(1, 4);

    audio.setBandRanges({ bass: { from: 0, to: 0.25 }, mid: { from: 0.25, to: 0.5 } });
    expect(audio.getBandRanges()).toEqual({
      bass: { from: 0, to: 0.25 },
      mid: { from: 0.25, to: 0.5 },
      high: { from: 4000 / 24000, to: 16000 / 24000 },
    });
    expect(audio.getBands().bass).toBeCloseTo(1, 4);
    expect(audio.getBands().mid).toBeCloseTo(0, 4);
    expect(audio.snapshot().bands.bass).toBeCloseTo(1, 4);

    expect(() =>
      audio.setBandRanges({ bass: { from: 0, to: 0.1 }, high: { from: 0.9, to: 0.5 } }),
    ).toThrow(AudioBandsError);
    expect(audio.getBandRanges().bass).toEqual({ from: 0, to: 0.25 });

    const copy = audio.getBandRanges();
    copy.bass!.to = 0.9;
    expect(audio.getBandRanges().bass).toEqual({ from: 0, to: 0.25 });
    audio.destroy();
  });

  it('uses music-friendly analyser defaults', async () => {
    mediaDevices.getUserMedia.mockResolvedValue(new MockMediaStream());
    const audio = new AudioBands();
    const defaults = { fftSize: 1024, minDecibels: -100, maxDecibels: -30 };
    expect(audio.getAnalyserConfig()).toEqual({ ...defaults, smoothingTimeConstant: 0.7 });
    expect(audio.getAnalyserConfig('mic')).toEqual({ ...defaults, smoothingTimeConstant: 0.8 });
    audio.destroy();
  });

  it('resolves the default band ranges in Hz against the sample rate', async () => {
    const audio = new AudioBands({ bandRanges: { bass: { from: 0, to: 0.1 } } });
    // Before a context exists the defaults assume 48 kHz.
    expect(audio.getBandRanges()).toEqual({
      bass: { from: 0, to: 0.1 },
      mid: { from: 250 / 24000, to: 4000 / 24000 },
      high: { from: 4000 / 24000, to: 16000 / 24000 },
    });

    await audio.load('/track.mp3');
    const ctx = MockAudioContext.instances[0];
    const analyser = ctx.analysers[0];
    const data = new Uint8Array(512);
    // 48 kHz: 4000–16000 Hz is bins 85–341.
    data.fill(255, 85, 341);
    analyser.frequencyData = data as Uint8Array<ArrayBuffer>;
    expect(audio.getBands().high).toBeCloseTo(1, 4);
    expect(audio.getBands().mid).toBeCloseTo(0, 4);

    // At 96 kHz the same Hz land on half as many bins; a user range stays a fraction.
    ctx.sampleRate = 96000;
    expect(audio.getBandRanges().high).toEqual({ from: 4000 / 48000, to: 16000 / 48000 });
    expect(audio.getBandRanges().bass).toEqual({ from: 0, to: 0.1 });
    // High is now bins 42–170, and only 85–170 are lit.
    expect(audio.getBands().high).toBeCloseTo((170 - 85) / (170 - 42), 4);
    audio.destroy();
  });

  it('changes analyser settings live and replaces buffers when fftSize changes', async () => {
    mediaDevices.getUserMedia.mockResolvedValue(new MockMediaStream());
    const audio = new AudioBands();
    expect(audio.getSampleRate()).toBeNull();

    audio.setAnalyserConfig('music', { smoothingTimeConstant: 0.2 });
    await audio.load('/track.mp3');
    expect(audio.getSampleRate()).toBe(48000);

    const ctx = MockAudioContext.instances[0];
    const music = ctx.analysers[0];
    expect(music.smoothingTimeConstant).toBe(0.2);
    expect(music.fftSize).toBe(1024);

    const before = audio.snapshot().fft;
    expect(before).toHaveLength(512);

    audio.setAnalyserConfig('music', { fftSize: 2048 });
    expect(music.fftSize).toBe(2048);
    expect(music.smoothingTimeConstant).toBe(0.2);
    expect(audio.getAnalyserConfig()).toMatchObject({ fftSize: 2048, smoothingTimeConstant: 0.2 });
    const after = audio.snapshot();
    expect(after.fft).toHaveLength(1024);
    expect(after.waveform).toHaveLength(2048);
    expect(after.fft).not.toBe(before);

    expect(() => audio.setAnalyserConfig('music', { fftSize: 1000, smoothingTimeConstant: 0.5 })).toThrow(
      AudioBandsError,
    );
    expect(audio.getAnalyserConfig('music')).toMatchObject({ fftSize: 2048, smoothingTimeConstant: 0.2 });
    expect(music.smoothingTimeConstant).toBe(0.2);

    audio.setAnalyserConfig('mic', { fftSize: 64, smoothingTimeConstant: 0.1 });
    await audio.enableMic();
    const mic = ctx.analysers[1];
    expect(mic.fftSize).toBe(64);
    expect(mic.smoothingTimeConstant).toBe(0.1);
    expect(audio.getFftData('mic')).toHaveLength(32);

    audio.setAnalyserConfig('mic', { smoothingTimeConstant: 0.9 });
    expect(mic.smoothingTimeConstant).toBe(0.9);
    expect(music.smoothingTimeConstant).toBe(0.2);
    audio.destroy();
  });

  it('keeps independent dB ranges when sources start, change and reconnect', async () => {
    mediaDevices.getUserMedia.mockImplementation(async () => new MockMediaStream());
    const audio = new AudioBands({ music: { minDecibels: -90, maxDecibels: -20 } });
    audio.setAnalyserConfig('mic', { minDecibels: -80 });
    await audio.load('/track.mp3');
    await audio.enableMic();
    const analysers = MockAudioContext.instances[0].analysers;
    expect(analysers[0]).toMatchObject({ minDecibels: -90, maxDecibels: -20 });
    expect(analysers[1]).toMatchObject({ minDecibels: -80, maxDecibels: -30 });
    const { fft, waveform } = audio.snapshot('mic');
    audio.setAnalyserConfig('mic', { maxDecibels: -10 });
    expect(analysers[1]).toMatchObject({ minDecibels: -80, maxDecibels: -10 });
    expect(audio.snapshot('mic').fft).toBe(fft);
    expect(audio.snapshot('mic').waveform).toBe(waveform);
    audio.disableMic();
    await audio.enableMic();
    expect(analysers[2]).toMatchObject({ minDecibels: -80, maxDecibels: -10 });
    expect(audio.getAnalyserConfig()).toMatchObject({ minDecibels: -90, maxDecibels: -20 });
    audio.destroy();
  });

  it.each([
    { minDecibels: -30 }, { maxDecibels: -101 }, { minDecibels: NaN },
    { maxDecibels: Infinity }, { minDecibels: -Number.MAX_VALUE },
    { minDecibels: -40.00000001, maxDecibels: -40 },
  ])('rejects invalid Web Audio dB limits without changing other settings: %o', async (config) => {
    expect(() => new AudioBands({ mic: config })).toThrow(AudioBandsError);
    const audio = new AudioBands();
    await audio.load('/track.mp3');
    const before = audio.getAnalyserConfig();
    expect(() => audio.setAnalyserConfig('music', { fftSize: 512, ...config }))
      .toThrow(expect.objectContaining({ code: 'invalid_config' }));
    expect(audio.getAnalyserConfig()).toEqual(before);
    expect(MockAudioContext.instances[0].analysers[0]).toMatchObject(before);
    audio.destroy();
  });

  it('supports configurable analysers and custom band ranges after load readiness', async () => {
    mediaDevices.getUserMedia.mockResolvedValue(new MockMediaStream());

    const audio = new AudioBands({
      music: { fftSize: 512, smoothingTimeConstant: 0.6 },
      mic: { fftSize: 1024, smoothingTimeConstant: 0.3 },
      bandRanges: {
        bass: { from: 0, to: 0.25 },
        mid: { from: 0.25, to: 0.5 },
        high: { from: 0.5, to: 1 },
      },
      customBands: {
        presence: { from: 0.25, to: 0.5 },
        air: { from: 0.5, to: 1 },
      },
    });

    await audio.load('/track.mp3');
    await audio.play();

    const ctx = MockAudioContext.instances[0];
    const musicAnalyser = ctx.analysers[0];
    expect(musicAnalyser.fftSize).toBe(512);
    expect(musicAnalyser.smoothingTimeConstant).toBe(0.6);

    const musicData = new Uint8Array(256);
    musicData.fill(255, 0, 64);
    musicData.fill(128, 64, 128);
    musicAnalyser.frequencyData = musicData as Uint8Array<ArrayBuffer>;

    const bands = audio.getBands();
    expect(bands.bass).toBeCloseTo(1, 4);
    expect(bands.mid).toBeCloseTo(128 / 255, 4);
    expect(bands.high).toBeCloseTo(0, 4);

    const customBands = audio.getCustomBands();
    expect(customBands.presence).toBeCloseTo(128 / 255, 4);
    expect(customBands.air).toBeCloseTo(0, 4);

    const snapshot = audio.snapshot();
    expect(snapshot.fft).toEqual(musicData);
    expect(snapshot.bands).toEqual(bands);
    expect(snapshot.customBands).toEqual(customBands);

    expect(audio.getDuration()).toBe(180);
    expect(audio.getCurrentTime()).toBe(0);
    audio.seek(12.5);
    expect(audio.getCurrentTime()).toBe(12.5);
    audio.seek(999);
    expect(audio.getCurrentTime()).toBe(180);
    audio.setLoop(true);
    expect(MockAudioElement.instances[0].loop).toBe(true);

    const musicWaveform = new Uint8Array(512);
    musicWaveform.fill(127);
    musicWaveform[0] = 10;
    musicWaveform[1] = 240;
    musicAnalyser.waveformData = musicWaveform as Uint8Array<ArrayBuffer>;

    expect(audio.getWaveform()).toEqual(musicWaveform);
    expect(audio.getWaveform('music')).toEqual(musicWaveform);
    expect(audio.getWaveform('mic')).toBeNull();
    expect(audio.snapshot().waveform).toEqual(musicWaveform);

    await audio.enableMic();

    const micAnalyser = ctx.analysers[1];
    expect(micAnalyser.fftSize).toBe(1024);
    expect(micAnalyser.smoothingTimeConstant).toBe(0.3);

    const micWaveform = new Uint8Array(1024);
    micWaveform.fill(127);
    micWaveform[0] = 20;
    micWaveform[1] = 220;
    micAnalyser.waveformData = micWaveform as Uint8Array<ArrayBuffer>;

    expect(audio.getWaveform('mic')).toEqual(micWaveform);
    expect(audio.snapshot('mic').waveform).toEqual(micWaveform);
  });

  it('tracks separate load and mic errors and cleans up lifecycle resources', async () => {
    const onError = vi.fn();
    const onLoadError = vi.fn();
    const onPlaybackError = vi.fn();
    const onMicError = vi.fn();
    const onStateChange = vi.fn();

    const audio = new AudioBands({
      onError,
      onLoadError,
      onPlaybackError,
      onMicError,
      onStateChange,
    });

    MockAudioElement.nextPlayError = new Error('blocked');
    await audio.load('/blocked.mp3');
    await expect(audio.play()).rejects.toBeInstanceOf(AudioBandsError);

    expect(onLoadError).not.toHaveBeenCalled();
    expect(onPlaybackError).toHaveBeenCalledTimes(1);
    expect(onMicError).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(audio.getState().loadError).toBeNull();
    expect(audio.getState().playbackError?.kind).toBe('playback');
    expect(audio.getState().playbackError?.code).toBe('playback_error');
    expect(audio.getState().hasTrack).toBe(true);
    expect(audio.getState().isPlaying).toBe(false);

    MockAudioElement.nextLoadError = new Error('network');
    await expect(audio.load('/missing.mp3')).rejects.toBeInstanceOf(AudioBandsError);
    expect(onLoadError).toHaveBeenCalledTimes(1);
    expect(audio.getState().loadError?.kind).toBe('load');
    expect(audio.getState().loadError?.code).toBe('load_error');
    expect(audio.getState().hasTrack).toBe(false);

    mediaDevices.getUserMedia.mockRejectedValue(new Error('denied'));
    await expect(audio.enableMic()).rejects.toBeInstanceOf(AudioBandsError);

    expect(onMicError).toHaveBeenCalledTimes(1);
    expect(audio.getState().micError?.kind).toBe('mic');

    const stream = new MockMediaStream();
    mediaDevices.getUserMedia.mockResolvedValue(stream);
    await audio.enableMic();

    expect(audio.getState().micActive).toBe(true);

    audio.disableMic();
    expect(stream.tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(audio.getState().micActive).toBe(false);

    const ctx = MockAudioContext.instances[0];
    audio.destroy();

    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(audio.getState().hasTrack).toBe(false);
    await expect(audio.load('/after-destroy.mp3')).rejects.toMatchObject({
      code: 'destroyed',
    });
    expect(() => audio.seek(-1)).toThrowError(AudioBandsError);
    expect(onStateChange).toHaveBeenCalled();
  });

  it('returns empty analysis before sources are ready and resets playback errors on new load', async () => {
    const audio = new AudioBands({
      customBands: {
        presence: { from: 0.25, to: 0.5 },
      },
    });

    expect(audio.getBands()).toEqual({ bass: 0, mid: 0, high: 0, overall: 0 });
    expect(audio.getCustomBands()).toEqual({ presence: 0 });
    expect(audio.getFftData()).toBeNull();
    expect(audio.getWaveform()).toBeNull();
    expect(audio.snapshot()).toEqual({
      bands: { bass: 0, mid: 0, high: 0, overall: 0 },
      customBands: { presence: 0 },
      fft: null,
      waveform: null,
    });

    MockAudioElement.nextPlayError = new Error('blocked');
    await audio.load('/blocked.mp3');
    await expect(audio.play()).rejects.toBeInstanceOf(AudioBandsError);
    expect(audio.getState().playbackError?.code).toBe('playback_error');

    await audio.load('/fresh.mp3');
    expect(audio.getState().playbackError).toBeNull();
    expect(audio.getState().loadError).toBeNull();
    expect(audio.getState().hasTrack).toBe(true);
  });

  it('keeps playback state synchronized with media element events', async () => {
    const onPlay = vi.fn();
    const onPause = vi.fn();
    const audio = new AudioBands({ onPlay, onPause });

    await audio.load('/track.mp3');
    const element = MockAudioElement.instances[0];

    await audio.play();
    expect(audio.getState().isPlaying).toBe(true);
    expect(onPlay).toHaveBeenCalledTimes(1);

    element.emit('ended');
    expect(audio.getState().isPlaying).toBe(false);

    element.paused = false;
    audio.pause();
    expect(audio.getState().isPlaying).toBe(false);
    expect(onPause).toHaveBeenCalledTimes(1);
  });

  it('detaches old media listeners when loading a replacement track', async () => {
    const audio = new AudioBands();

    await audio.load('/first.mp3');
    const first = MockAudioElement.instances[0];
    await audio.play();
    expect(audio.getState().isPlaying).toBe(true);

    await audio.load('/second.mp3');
    const second = MockAudioElement.instances[1];
    expect(audio.getState().isPlaying).toBe(false);

    first.emit('play');
    expect(audio.getState().isPlaying).toBe(false);

    second.emit('play');
    expect(audio.getState().isPlaying).toBe(true);
  });

  it('keeps hasTrack false until the track is actually ready', async () => {
    const audio = new AudioBands();

    const loading = audio.load('/track.mp3');
    expect(audio.getState().hasTrack).toBe(false);

    await loading;
    expect(audio.getState().hasTrack).toBe(true);
  });

  it('makes togglePlayPause follow the same async playback contract as play', async () => {
    const audio = new AudioBands();

    await audio.load('/blocked.mp3');
    MockAudioElement.nextPlayError = new Error('blocked');

    await expect(audio.togglePlayPause()).rejects.toBeInstanceOf(AudioBandsError);
    expect(audio.getState().playbackError?.code).toBe('playback_error');
  });
});
