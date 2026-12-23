import { AudioBands, type AudioBandsSnapshot } from '@juandinella/audio-bands';
import { AudioBands as Core } from '@juandinella/audio-bands/core';

for (const Entry of [AudioBands, Core]) {
  const audio = new Entry({ music: { fftSize: 1024, minDecibels: -90, maxDecibels: -20 } });
  const frame: AudioBandsSnapshot = audio.snapshot();
  if (frame.bands.bass !== 0) throw new Error('Unexpected initial reading');
  audio.destroy();
}
