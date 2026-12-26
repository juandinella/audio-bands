import { createAudioContext, resumeIfNeeded } from './context';
import { AudioBandsError } from './errors';
import type { ExternalAudioSource } from './types';

// Web Audio can capture an element once, and from then on the element is only
// heard through that context. Both outlive every AudioBands instance: closing the
// context would silence the application's player, and a new instance reuses the node.
let elementContext: AudioContext | null = null;
const capturedElements = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();

// Property checks instead of instanceof, so sources from another window also work.
export function isMediaElement(source: ExternalAudioSource): source is HTMLMediaElement {
  return has(source, 'currentSrc');
}

export function isMediaStream(source: ExternalAudioSource): source is MediaStream {
  return has(source, 'getAudioTracks');
}

function has(source: ExternalAudioSource, property: string): boolean {
  if (source && typeof source === 'object') return property in source;
  throw new AudioBandsError(
    'source',
    'source_error',
    'connect() needs a media element, a MediaStream or an AudioNode',
  );
}

function alreadyCaptured(cause?: unknown): AudioBandsError {
  return new AudioBandsError(
    'source',
    'source_error',
    'This element already feeds another audio node. Pass that node to connect() instead',
    cause,
  );
}

function assertCapturable(element: HTMLMediaElement): void {
  if (capturedElements.has(element)) return;

  // Firefox accepts a second capture, which would play the audio twice.
  if ((element as { mozAudioCaptured?: boolean }).mozAudioCaptured) throw alreadyCaptured();

  // Capturing media loaded without CORS mutes it for good, so refuse before touching it.
  const src = element.currentSrc || element.src;
  if (
    element.crossOrigin === null &&
    /^https?:/i.test(src) &&
    new URL(src).origin !== window.location.origin
  ) {
    throw new AudioBandsError(
      'source',
      'source_error',
      'Cross-origin media needs a crossorigin attribute and CORS headers to be analysed',
    );
  }
}

/** Checks the element and returns the context that will capture it, without capturing yet. */
export function prepareElement(element: HTMLMediaElement): AudioContext {
  assertCapturable(element);
  return (elementContext ??= createAudioContext());
}

/** Call only while the context runs. A suspended one would stall the element's playback. */
export function captureElement(element: HTMLMediaElement): MediaElementAudioSourceNode {
  const existing = capturedElements.get(element);
  if (existing) return existing;

  // The source can change while waiting for the context.
  assertCapturable(element);
  const ctx = elementContext!;
  let node: MediaElementAudioSourceNode;
  try {
    node = ctx.createMediaElementSource(element);
  } catch (error) {
    throw alreadyCaptured(error);
  }
  node.connect(ctx.destination);
  capturedElements.set(element, node);
  // The application cannot reach this context, so keep resuming it on its behalf,
  // even after disconnect().
  element.addEventListener('play', () => {
    resumeIfNeeded(ctx)?.catch(() => {});
  });
  return node;
}
