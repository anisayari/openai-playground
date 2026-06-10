import type { CaptionSettings } from '../types';

export function CaptionOverlay({
  text,
  settings,
  className = '',
}: {
  text: string;
  settings: CaptionSettings;
  className?: string;
}) {
  if (!settings.enabled || !text) return null;

  const words = text.split(/\s+/).filter(Boolean);
  const accentFrom = Math.max(0, words.length - (settings.template === 'karaoke' ? 2 : 1));
  const fontSize = `${settings.font_size / 19.2}cqh`;
  const commonStyle = {
    color: settings.color,
    fontSize,
  };

  if (settings.template === 'box') {
    return (
      <div className={`flex h-full w-full items-center justify-center text-center ${className}`} style={commonStyle}>
        <span
          className="max-w-full rounded-[0.18em] px-[0.42em] py-[0.22em] font-black uppercase leading-[1.04]"
          style={{ backgroundColor: settings.accent_color, color: settings.background_color }}
        >
          {text}
        </span>
      </div>
    );
  }

  if (settings.template === 'minimal') {
    return (
      <div className={`flex h-full w-full items-center justify-center text-center ${className}`} style={commonStyle}>
        <span
          className="max-w-full rounded-[0.3em] px-[0.46em] py-[0.24em] font-bold leading-[1.14]"
          style={{
            backgroundColor: `${settings.background_color}cc`,
            boxShadow: '0 0.18em 0.7em rgba(0,0,0,.28)',
          }}
        >
          {text}
        </span>
      </div>
    );
  }

  return (
    <div
      className={`flex h-full w-full items-center justify-center text-center font-black uppercase leading-[1.02] ${className}`}
      style={{
        ...commonStyle,
        WebkitTextStroke: settings.template === 'impact' ? '0.055em rgba(0,0,0,.92)' : '0.035em rgba(0,0,0,.82)',
        paintOrder: 'stroke fill',
        textShadow: '0 0.12em 0.24em rgba(0,0,0,.85)',
      }}
    >
      <span className="max-w-full">
        {words.map((word, index) => (
          <span key={`${word}-${index}`} style={index >= accentFrom ? { color: settings.accent_color } : undefined}>
            {word}{index < words.length - 1 ? ' ' : ''}
          </span>
        ))}
      </span>
    </div>
  );
}
