import { AudioBandsError } from './errors';

export function createAudioContext(): AudioContext {
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!Ctx) {
    throw new AudioBandsError(
      'lifecycle',
      'unsupported_audio_context',
      'AudioContext is not supported in this environment',
    );
  }

  return new Ctx();
}

export function resumeIfNeeded(ctx: AudioContext): Promise<void> | undefined {
  // WebKit can start in "interrupted" even before the first user gesture.
  if (ctx.state === 'suspended' || ctx.state === 'interrupted') return ctx.resume();
}

/**
 * Resolves once the context runs or the signal aborts. Browsers leave `resume()`
 * pending without a user gesture, so an element's `play` event tries again.
 */
export function whenRunning(
  ctx: AudioContext,
  signal: AbortSignal,
  element?: HTMLMediaElement,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      ctx.removeEventListener('statechange', check);
      signal.removeEventListener('abort', check);
      element?.removeEventListener('play', resume);
    };
    const check = () => {
      if (ctx.state !== 'running' && !signal.aborted) return;
      cleanup();
      resolve();
    };
    const resume = () => {
      resumeIfNeeded(ctx)?.then(check, (error) => {
        cleanup();
        reject(error);
      });
    };

    ctx.addEventListener('statechange', check);
    signal.addEventListener('abort', check);
    element?.addEventListener('play', resume);
    resume();
    check();
  });
}
