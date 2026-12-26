// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioBands as AudioBandsClass } from '../src/core';

class FakeNode extends EventTarget {
  outputs = new Set<unknown>();
  constructor(readonly context: FakeContext) {
    super();
  }
  connect(target: unknown) {
    this.outputs.add(target);
  }
  disconnect(target?: unknown) {
    if (target === undefined) this.outputs.clear();
    else if (!this.outputs.delete(target)) throw new DOMException('', 'InvalidAccessError');
  }
}

class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  smoothingTimeConstant = 0.8;
  minDecibels = -100;
  maxDecibels = -30;
  get frequencyBinCount() {
    return this.fftSize / 2;
  }
  getByteFrequencyData(target: Uint8Array) {
    target.fill(255);
  }
  getByteTimeDomainData(target: Uint8Array) {
    target.fill(128);
  }
}

class FakeContext extends EventTarget {
  static all: FakeContext[] = [];
  static initialState: AudioContextState = 'running';
  state = FakeContext.initialState;
  sampleRate = 48000;
  destination = {};
  captures = 0;
  streamNodes: FakeNode[] = [];
  /** Whether the browser currently lets resume() start the context. */
  allowed = false;
  constructor() {
    super();
    FakeContext.all.push(this);
  }
  resume = vi.fn(() => {
    if (!this.allowed) return new Promise<void>(() => {});
    this.state = 'running';
    this.dispatchEvent(new Event('statechange'));
    return Promise.resolve();
  });
  close = vi.fn(async () => { this.state = 'closed'; });
  createAnalyser() {
    return new FakeAnalyser(this);
  }
  createMediaElementSource(element: HTMLMediaElement) {
    if (element.dataset.captured) throw new DOMException('', 'InvalidStateError');
    element.dataset.captured = 'true';
    this.captures++;
    return new FakeNode(this);
  }
  createMediaStreamSource(stream: { getAudioTracks(): unknown[] }) {
    if (!stream.getAudioTracks().length) throw new DOMException('', 'InvalidStateError');
    const node = new FakeNode(this);
    this.streamNodes.push(node);
    return node;
  }
}

const node = (context = new FakeContext()) => new FakeNode(context) as FakeNode & AudioNode;
const stream = (tracks = [{ stop: vi.fn() }]) =>
  ({ getAudioTracks: () => tracks, getTracks: () => tracks }) as unknown as MediaStream;
const sourceError = expect.objectContaining({ name: 'AudioBandsError', kind: 'source', code: 'source_error' });

let AudioBands: typeof AudioBandsClass;

beforeEach(async () => {
  FakeContext.all = [];
  FakeContext.initialState = 'running';
  vi.stubGlobal('AudioContext', FakeContext);
  // The context that captures elements lives in the module, so start each test fresh.
  vi.resetModules();
  ({ AudioBands } = await import('../src/core'));
});

describe('external sources', () => {
  it('taps a node in its own context and removes only that connection', async () => {
    const source = node();
    const speakers = {};
    source.connect(speakers as AudioNode);
    const audio = new AudioBands({ external: { fftSize: 256 } });
    await audio.connect(source);

    expect(FakeContext.all).toHaveLength(1);
    expect(audio.snapshot('external').fft).toHaveLength(128);
    expect(audio.getBands('external').bass).toBe(1);
    expect(audio.getFftData()).toBeNull();
    audio.setAnalyserConfig('external', { fftSize: 512 });
    expect(audio.getFftData('external')).toHaveLength(256);

    audio.destroy();
    expect(source.outputs).toEqual(new Set([speakers]));
    expect(FakeContext.all[0].close).not.toHaveBeenCalled();
    expect(audio.getFftData('external')).toBeNull();
  });

  it('resolves default bands against the sample rate of the external context', async () => {
    const source = node();
    source.context.sampleRate = 96000;
    const audio = new AudioBands();
    expect(audio.getSampleRate('external')).toBeNull();
    await audio.connect(source);
    expect(audio.getSampleRate('external')).toBe(96000);
    expect(audio.getSampleRate()).toBeNull();
    expect(audio.getBandRanges('external').bass.to).toBe(250 / 48000);
    expect(audio.getBandRanges().bass.to).toBe(250 / 24000);
    audio.destroy();
  });

  it('reconnects without duplicates, and tolerates the app removing the connection first', async () => {
    const source = node();
    const audio = new AudioBands();
    await audio.connect(source);
    await audio.connect(source);
    expect(source.outputs.size).toBe(1);

    source.disconnect();
    expect(() => audio.disconnect()).not.toThrow();
    expect(() => audio.disconnect()).not.toThrow();
    await audio.connect(source);
    expect(source.outputs.size).toBe(1);
    audio.destroy();
  });

  it('keeps the current source when the replacement fails', async () => {
    const source = node();
    const audio = new AudioBands();
    await audio.connect(source);
    await expect(audio.connect(stream([]))).rejects.toEqual(sourceError);
    await expect(audio.connect(null as never)).rejects.toEqual(sourceError);
    expect(source.outputs.size).toBe(1);
    expect(audio.getFftData('external')).not.toBeNull();
    audio.destroy();
  });

  it('reads a borrowed stream without stopping its tracks', async () => {
    const track = { stop: vi.fn() };
    const audio = new AudioBands();
    await audio.connect(stream([track]));
    expect(audio.getFftData('external')).not.toBeNull();
    audio.destroy();
    expect(track.stop).not.toHaveBeenCalled();
    expect(FakeContext.all[0].streamNodes[0].outputs.size).toBe(0);
    expect(FakeContext.all[0].close).toHaveBeenCalledTimes(1);
  });

  it('captures an element once for every instance and keeps it audible after destroy', async () => {
    const element = document.createElement('audio');
    const connect = vi.spyOn(FakeNode.prototype, 'connect');
    const first = new AudioBands();
    const second = new AudioBands();
    await Promise.all([first.connect(element), second.connect(element)]);
    const [ctx] = FakeContext.all;
    const captured = connect.mock.contexts[0] as FakeNode;
    expect(FakeContext.all).toHaveLength(1);
    expect(ctx.captures).toBe(1);
    expect(captured.outputs.size).toBe(3);

    first.destroy();
    expect(second.getFftData('external')).not.toBeNull();
    second.destroy();
    expect(captured.outputs).toEqual(new Set([ctx.destination]));
    expect(ctx.close).not.toHaveBeenCalled();

    // The application has no handle on this context, so its next play must revive it.
    ctx.state = 'interrupted';
    ctx.allowed = true;
    element.dispatchEvent(new Event('play'));
    expect(ctx.state).toBe('running');
    connect.mockRestore();
  });

  it('leaves the element alone until the browser lets the context run', async () => {
    FakeContext.initialState = 'suspended';
    const element = document.createElement('audio');
    const audio = new AudioBands();
    const connecting = audio.connect(element);
    await Promise.resolve();
    const [ctx] = FakeContext.all;
    expect(ctx.captures).toBe(0);

    ctx.allowed = true;
    element.dispatchEvent(new Event('play'));
    await connecting;
    expect(ctx.captures).toBe(1);
    expect(audio.getFftData('external')).not.toBeNull();
    audio.destroy();
  });

  it.each(['disconnect', 'destroy'] as const)('%s settles a pending connection without capturing', async (cancel) => {
    FakeContext.initialState = 'suspended';
    const element = document.createElement('audio');
    const audio = new AudioBands();
    const connecting = audio.connect(element);
    audio[cancel]();
    await connecting;

    const [ctx] = FakeContext.all;
    ctx.allowed = true;
    element.dispatchEvent(new Event('play'));
    await Promise.resolve();
    expect(ctx.captures).toBe(0);
    expect(audio.getFftData('external')).toBeNull();
    audio.destroy();
  });

  it('lets the newest connection win over a pending one', async () => {
    FakeContext.initialState = 'suspended';
    const audio = new AudioBands();
    const connecting = audio.connect(document.createElement('audio'));
    const source = node();
    await audio.connect(source);
    await connecting;
    expect(source.outputs.size).toBe(1);
    expect(FakeContext.all[0].captures).toBe(0);
    audio.destroy();
  });

  it('refuses elements it would mute or duplicate, without capturing them', async () => {
    const audio = new AudioBands();
    const remote = document.createElement('audio');
    remote.src = 'https://cdn.example.com/track.mp3';
    await expect(audio.connect(remote)).rejects.toEqual(sourceError);
    expect(FakeContext.all).toHaveLength(0);

    const firefox = Object.assign(document.createElement('audio'), { mozAudioCaptured: true });
    await expect(audio.connect(firefox)).rejects.toEqual(sourceError);
    const captured = document.createElement('audio');
    captured.dataset.captured = 'true';
    await expect(audio.connect(captured)).rejects.toMatchObject({ message: expect.stringContaining('Pass that node') });

    remote.crossOrigin = 'anonymous';
    await audio.connect(remote);
    expect(audio.getFftData('external')).not.toBeNull();
    audio.destroy();
  });

  it('checks the media again after waiting for the context', async () => {
    FakeContext.initialState = 'suspended';
    const element = document.createElement('audio');
    const audio = new AudioBands();
    const connecting = audio.connect(element);
    element.src = 'https://cdn.example.com/track.mp3';
    FakeContext.all[0].allowed = true;
    element.dispatchEvent(new Event('play'));
    await expect(connecting).rejects.toEqual(sourceError);
    expect(FakeContext.all[0].captures).toBe(0);
    audio.destroy();
  });

  it('rejects after destroy', async () => {
    const audio = new AudioBands();
    audio.destroy();
    await expect(audio.connect(node())).rejects.toMatchObject({ code: 'destroyed' });
    expect(() => audio.disconnect()).not.toThrow();
  });
});
