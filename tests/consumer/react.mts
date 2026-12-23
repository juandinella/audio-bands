import { useAudioBands, type UseAudioBandsReturn } from '@juandinella/audio-bands/react';

const hook: () => UseAudioBandsReturn = useAudioBands;
const controls: () => {
  enableMic(): Promise<void>;
  disableMic(): void;
  toggleMic(): Promise<void>;
  setAnalyserConfig(source: 'mic', options: { maxDecibels: number }): void;
} = hook;
if (typeof controls !== 'function') throw new Error('Missing React hook');
