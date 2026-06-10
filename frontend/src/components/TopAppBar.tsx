type TopAppBarProps = {
  variant: 'library' | 'pipeline' | 'editor' | 'health';
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (v: string) => void;
};

export function TopAppBar(props: TopAppBarProps) {
  const { variant, searchPlaceholder = 'Rechercher...', searchValue, onSearchChange } = props;
  const title =
    variant === 'library'
      ? 'Projets'
      : variant === 'editor'
        ? 'Éditeur'
        : variant === 'health'
          ? 'État du système'
          : 'Atelier';
  const showSearch = variant === 'library';

  return (
    <header className="sticky top-0 z-40 flex h-14 w-full shrink-0 items-center justify-between border-b border-[#62e6ff]/10 bg-[#070b14]/95 px-4 backdrop-blur md:px-6">
      <div className="flex min-w-0 items-center gap-3 md:gap-6">
        <div className="min-w-0">
          <p className="hidden text-[9px] font-bold uppercase tracking-[0.24em] text-[#62e6ff]/55 sm:block">Cutline local</p>
          <h1 className="font-headline text-[14px] font-bold tracking-tight text-white">{title}</h1>
        </div>
        {showSearch ? (
          <div className="relative hidden min-w-0 flex-1 sm:block sm:max-w-xs">
            <span className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[16px] text-on-surface-variant">
              search
            </span>
            <input
              className="w-full rounded-lg border border-white/[0.08] bg-white/[0.05] py-2 pl-8 pr-2.5 text-[12px] text-white outline-none placeholder:text-white/30 focus:border-white/20"
              placeholder={searchPlaceholder}
              value={searchValue}
              onChange={(e) => onSearchChange?.(e.target.value)}
              type="search"
            />
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2 text-[11px] text-white/45">
        <span className="h-2 w-2 rounded-full bg-[#62e6ff]" />
        Traitement local
      </div>
    </header>
  );
}
