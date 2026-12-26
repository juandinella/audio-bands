// @vitest-environment jsdom

import { StrictMode, createElement } from 'react';
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AudioBandsError } from '../src/errors';
import type { AudioBandsState } from '../src/types';

vi.mock('../src/core', () => {
  class MockAudioBands {
    static instances: MockAudioBands[] = [];
    static nextPlayError: AudioBandsError | null = null;

    readonly options: any;
    destroyed = false;
    readonly state: AudioBandsState = {
      isPlaying: false,
      micActive: false,
      hasTrack: false,
      loadError: null,
      playbackError: null,
      micError: null,
    };

    constructor(options: any = {}) {
      this.options = options;
      MockAudioBands.instances.push(this);
    }

    private ensureNotDestroyed() {
      if (this.destroyed) {
        throw new AudioBandsError(
          'lifecycle',
          'destroyed',
          'This AudioBands instance was destroyed',
        );
      }
    }

    getState = vi.fn(() => {
      this.ensureNotDestroyed();
      return { ...this.state };
    });
    load = vi.fn(async () => {
      this.ensureNotDestroyed();
    });
    play = vi.fn(async () => {
      this.ensureNotDestroyed();
      if (MockAudioBands.nextPlayError) {
        const error = MockAudioBands.nextPlayError;
        MockAudioBands.nextPlayError = null;
        this.state.playbackError = error;
        this.options.onPlaybackError?.(error);
        this.options.onError?.(error);
        this.options.onStateChange?.({ ...this.state });
        throw error;
      }

      this.state.isPlaying = true;
      this.state.playbackError = null;
      this.options.onPlay?.();
      this.options.onStateChange?.({ ...this.state });
    });
    pause = vi.fn(() => {
      this.ensureNotDestroyed();
      this.state.isPlaying = false;
      this.options.onPause?.();
      this.options.onStateChange?.({ ...this.state });
    });
    togglePlayPause = vi.fn(async () => {
      this.ensureNotDestroyed();
    });
    enableMic = vi.fn(async () => {
      this.ensureNotDestroyed();
    });
    disableMic = vi.fn(() => {
      this.ensureNotDestroyed();
    });
    connect = vi.fn(async () => {
      this.ensureNotDestroyed();
    });
    disconnect = vi.fn();
    setLoop = vi.fn(() => {
      this.ensureNotDestroyed();
    });
    seek = vi.fn(() => {
      this.ensureNotDestroyed();
    });
    getDuration = vi.fn(() => {
      this.ensureNotDestroyed();
      return 123;
    });
    getCurrentTime = vi.fn(() => {
      this.ensureNotDestroyed();
      return 45;
    });
    snapshot = vi.fn(() => {
      this.ensureNotDestroyed();
      return {
        bands: { bass: 0, mid: 0, high: 0, overall: 0 },
        customBands: {},
        fft: null,
        waveform: null,
      };
    });
    getBands = vi.fn(() => {
      this.ensureNotDestroyed();
      return { bass: 0, mid: 0, high: 0, overall: 0 };
    });
    getCustomBands = vi.fn(() => {
      this.ensureNotDestroyed();
      return {};
    });
    getFftData = vi.fn(() => {
      this.ensureNotDestroyed();
      return null;
    });
    getWaveform = vi.fn(() => {
      this.ensureNotDestroyed();
      return null;
    });
    setBandRanges = vi.fn(() => {
      this.ensureNotDestroyed();
    });
    getBandRanges = vi.fn(() => {
      this.ensureNotDestroyed();
      return { bass: { from: 0, to: 0.1 }, mid: { from: 0.1, to: 0.4 }, high: { from: 0.4, to: 1 } };
    });
    setAnalyserConfig = vi.fn(() => {
      this.ensureNotDestroyed();
    });
    getAnalyserConfig = vi.fn(() => {
      this.ensureNotDestroyed();
      return { fftSize: 1024, smoothingTimeConstant: 0.5, minDecibels: -100, maxDecibels: -20 };
    });
    getSampleRate = vi.fn(() => {
      this.ensureNotDestroyed();
      return 48000;
    });
    destroy = vi.fn(() => {
      this.destroyed = true;
    });
  }

  return { AudioBands: MockAudioBands };
});

import { AudioBands } from '../src/core';
import { useAudioBands } from '../src/react';

const MockAudioBands = AudioBands as unknown as {
  nextPlayError: AudioBandsError | null;
  instances: Array<{
    destroyed: boolean;
    destroy: ReturnType<typeof vi.fn>;
    load: ReturnType<typeof vi.fn>;
    enableMic: ReturnType<typeof vi.fn>;
    disableMic: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    play: ReturnType<typeof vi.fn>;
    togglePlayPause: ReturnType<typeof vi.fn>;
    setLoop: ReturnType<typeof vi.fn>;
    seek: ReturnType<typeof vi.fn>;
    getDuration: ReturnType<typeof vi.fn>;
    getCurrentTime: ReturnType<typeof vi.fn>;
    setBandRanges: ReturnType<typeof vi.fn>;
    getBandRanges: ReturnType<typeof vi.fn>;
    setAnalyserConfig: ReturnType<typeof vi.fn>;
    getAnalyserConfig: ReturnType<typeof vi.fn>;
    getSampleRate: ReturnType<typeof vi.fn>;
  }>;
};

describe('useAudioBands', () => {
  it.each([false, true])('destroys every replacement instance on unmount (StrictMode: %s)', (strict) => {
    MockAudioBands.instances.length = 0;
    const wrapper = ({ children }: { children: ReactNode }) => (
      strict ? createElement(StrictMode, null, children) : children
    );
    const { rerender, unmount } = renderHook(
      ({ fftSize }) => useAudioBands({ music: { fftSize } }),
      { initialProps: { fftSize: 256 }, wrapper },
    );

    rerender({ fftSize: 512 });
    rerender({ fftSize: 1024 });
    unmount();

    for (const instance of MockAudioBands.instances) {
      expect(instance.destroy).toHaveBeenCalledTimes(1);
    }
  });

  it.each([false, true])('never creates an instance or opens the mic after unmount (StrictMode: %s)', async (strict) => {
    MockAudioBands.instances.length = 0;
    const wrapper = ({ children }: { children: ReactNode }) => (
      strict ? createElement(StrictMode, null, children) : children
    );
    const { result, unmount } = renderHook(() => useAudioBands(), { wrapper });
    const created = MockAudioBands.instances.length;

    unmount();

    await expect(result.current.toggleMic()).rejects.toMatchObject({ code: 'destroyed' });
    await expect(result.current.loadTrack('/audio.ogg')).rejects.toMatchObject({ code: 'destroyed' });
    expect(MockAudioBands.instances).toHaveLength(created);
    for (const instance of MockAudioBands.instances) {
      expect(instance.enableMic).not.toHaveBeenCalled();
      expect(instance.destroy).toHaveBeenCalledTimes(1);
    }
  });

  it('recreates the instance when structural options change', () => {
    MockAudioBands.instances.length = 0;
    MockAudioBands.nextPlayError = null;

    const { rerender } = renderHook(
      ({ fftSize }) => useAudioBands({ music: { fftSize } }),
      { initialProps: { fftSize: 256 } },
    );

    expect(MockAudioBands.instances).toHaveLength(1);

    rerender({ fftSize: 512 });

    expect(MockAudioBands.instances).toHaveLength(2);
    expect(MockAudioBands.instances[0].destroy).toHaveBeenCalledTimes(1);
    expect(MockAudioBands.instances[1].destroy).not.toHaveBeenCalled();
  });

  it('forwards explicit mic controls to the current instance even before micActive changes', async () => {
    const { result, rerender, unmount } = renderHook(
      ({ fftSize }) => useAudioBands({ mic: { fftSize } }),
      { initialProps: { fftSize: 256 } },
    );
    const { enableMic, disableMic } = result.current;
    rerender({ fftSize: 512 });
    const current = MockAudioBands.instances.at(-1)!;
    const request = enableMic();
    disableMic();
    await request;
    expect(current.enableMic).toHaveBeenCalledTimes(1);
    expect(current.disableMic).toHaveBeenCalledTimes(1);
    unmount();
    await expect(enableMic()).rejects.toMatchObject({ code: 'destroyed' });
  });

  it('forwards external sources to the current instance and recreates it when their settings change', async () => {
    const { result, rerender, unmount } = renderHook(
      ({ fftSize }) => useAudioBands({ external: { fftSize } }),
      { initialProps: { fftSize: 256 } },
    );
    const { connect, disconnect } = result.current;
    const previous = MockAudioBands.instances.at(-1)!;
    rerender({ fftSize: 512 });
    const current = MockAudioBands.instances.at(-1)!;
    expect(current).not.toBe(previous);
    expect(result.current.connect).toBe(connect);

    const source = {} as MediaStream;
    await connect(source);
    disconnect();
    expect(current.connect).toHaveBeenCalledExactlyOnceWith(source);
    expect(current.disconnect).toHaveBeenCalledTimes(1);
    unmount();
    await expect(connect(source)).rejects.toMatchObject({ code: 'destroyed' });
  });

  it('uses the latest callback closures without recreating the instance', async () => {
    MockAudioBands.instances.length = 0;
    MockAudioBands.nextPlayError = null;
    const firstOnPlay = vi.fn();
    const secondOnPlay = vi.fn();

    const { result, rerender } = renderHook(
      ({ onPlay }) => useAudioBands({ onPlay }),
      { initialProps: { onPlay: firstOnPlay } },
    );

    expect(MockAudioBands.instances).toHaveLength(1);

    rerender({ onPlay: secondOnPlay });

    expect(MockAudioBands.instances).toHaveLength(1);

    await act(async () => {
      await result.current.play();
    });

    expect(firstOnPlay).not.toHaveBeenCalled();
    expect(secondOnPlay).toHaveBeenCalledTimes(1);
  });

  it('forwards transport helpers and destroys the instance on unmount', () => {
    MockAudioBands.instances.length = 0;
    MockAudioBands.nextPlayError = null;

    const { result, unmount } = renderHook(() => useAudioBands());
    const instance = MockAudioBands.instances[0];

    result.current.setLoop(true);
    result.current.seek(10);
    expect(result.current.getDuration()).toBe(123);
    expect(result.current.getCurrentTime()).toBe(45);

    expect(instance.setLoop).toHaveBeenCalledWith(true);
    expect(instance.seek).toHaveBeenCalledWith(10);
    expect(instance.getDuration).toHaveBeenCalledTimes(1);
    expect(instance.getCurrentTime).toHaveBeenCalledTimes(1);

    unmount();

    expect(instance.destroy).toHaveBeenCalledTimes(1);
  });

  it('forwards live analysis settings to the current instance without recreating it', () => {
    MockAudioBands.instances.length = 0;
    MockAudioBands.nextPlayError = null;

    const { result, rerender } = renderHook(() => useAudioBands());
    const instance = MockAudioBands.instances[0];

    result.current.setBandRanges({ bass: { from: 0, to: 0.1 } });
    result.current.setAnalyserConfig('mic', { smoothingTimeConstant: 0.5, maxDecibels: -20 });
    expect(result.current.getBandRanges().bass).toEqual({ from: 0, to: 0.1 });
    expect(result.current.getAnalyserConfig('mic')).toEqual({
      fftSize: 1024, smoothingTimeConstant: 0.5, minDecibels: -100, maxDecibels: -20,
    });
    expect(result.current.getSampleRate()).toBe(48000);
    rerender();

    expect(instance.setBandRanges).toHaveBeenCalledWith({ bass: { from: 0, to: 0.1 } });
    expect(instance.setAnalyserConfig).toHaveBeenCalledWith('mic', { smoothingTimeConstant: 0.5, maxDecibels: -20 });
    expect(instance.getAnalyserConfig).toHaveBeenCalledWith('mic');
    expect(MockAudioBands.instances).toHaveLength(1);
  });

  it('keeps hook state synchronized with play lifecycle', async () => {
    MockAudioBands.instances.length = 0;
    MockAudioBands.nextPlayError = null;
    const onPlay = vi.fn();

    const { result } = renderHook(() => useAudioBands({ onPlay }));

    expect(result.current.isPlaying).toBe(false);
    expect(result.current.audioError).toBe(false);

    await act(async () => {
      await result.current.play();
    });

    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(result.current.isPlaying).toBe(true);
    expect(result.current.state.isPlaying).toBe(true);
    expect(result.current.playbackError).toBeNull();
  });

  it('surfaces playback errors to hook consumers', async () => {
    MockAudioBands.instances.length = 0;
    const onError = vi.fn();
    const onPlaybackError = vi.fn();
    const playbackError = new AudioBandsError(
      'playback',
      'playback_error',
      'Playback blocked',
    );
    MockAudioBands.nextPlayError = playbackError;

    const { result } = renderHook(() =>
      useAudioBands({ onError, onPlaybackError }),
    );

    await act(async () => {
      await expect(result.current.play()).rejects.toBe(playbackError);
    });

    expect(onPlaybackError).toHaveBeenCalledWith(playbackError);
    expect(onError).toHaveBeenCalledWith(playbackError);
    expect(result.current.audioError).toBe(true);
    expect(result.current.playbackError).toBe(playbackError);
    expect(result.current.state.playbackError).toBe(playbackError);
  });

  it('forwards togglePlayPause as an async contract', async () => {
    MockAudioBands.instances.length = 0;
    MockAudioBands.nextPlayError = null;

    const { result } = renderHook(() => useAudioBands());
    const instance = MockAudioBands.instances[0];
    instance.togglePlayPause.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.togglePlayPause();
    });

    expect(instance.togglePlayPause).toHaveBeenCalledTimes(1);
  });

  it('recreates a usable instance after StrictMode cleanup cycles', async () => {
    MockAudioBands.instances.length = 0;
    MockAudioBands.nextPlayError = null;

    const wrapper = ({ children }: { children: ReactNode }) => (
      createElement(StrictMode, null, children)
    );

    const { result } = renderHook(() => useAudioBands(), { wrapper });

    await act(async () => {
      await expect(result.current.loadTrack('/track.mp3')).resolves.toBeUndefined();
    });

    expect(
      MockAudioBands.instances.some(
        (instance) => !instance.destroyed && instance.load.mock.calls.length > 0,
      ),
    ).toBe(true);
  });
});
