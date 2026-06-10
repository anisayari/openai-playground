import type { CaptionSettings, CaptionTemplate } from './types';

export const DEFAULT_CAPTIONS: CaptionSettings = {
  enabled: true,
  template: 'impact',
  x: 0.07,
  y: 0.72,
  width: 0.86,
  height: 0.16,
  font_size: 72,
  color: '#ffffff',
  accent_color: '#ff6b4a',
  background_color: '#070b14',
};

export const CAPTION_TEMPLATES: {
  id: CaptionTemplate;
  label: string;
  sample: string;
  description: string;
}[] = [
  { id: 'impact', label: 'Impact', sample: 'KEY MOMENT', description: 'Uppercase with a strong outline' },
  { id: 'karaoke', label: 'Karaoke', sample: 'Word by word', description: 'Colored emphasis on the ending' },
  { id: 'box', label: 'Box', sample: 'REMEMBER THIS', description: 'Highly readable label' },
  { id: 'minimal', label: 'Minimal', sample: 'Simple and clean', description: 'Subtle caption' },
];

export function normalizeCaptions(captions?: Partial<CaptionSettings> | null): CaptionSettings {
  return { ...DEFAULT_CAPTIONS, ...(captions ?? {}) };
}

export function captionAtTime(
  segments: { start: number; end: number; text: string }[],
  globalTime: number,
) {
  return segments.find((segment) => segment.start <= globalTime && segment.end >= globalTime)?.text.trim() ?? '';
}
