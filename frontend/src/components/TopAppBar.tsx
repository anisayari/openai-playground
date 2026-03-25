type TopAppBarProps = {
  variant: 'library' | 'pipeline' | 'editor' | 'health';
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (v: string) => void;
};

export function TopAppBar(props: TopAppBarProps) {
  const { variant, searchPlaceholder = 'Rechercher...', searchValue, onSearchChange } = props;
  const title =
    variant === 'library' ? 'Projets' : variant === 'editor' ? 'Éditeur' : variant === 'health' ? 'Health' : 'Créer';
  const showSearch = variant !== 'health';

  return (
    <header className="sticky top-0 z-40 flex h-12 w-full shrink-0 items-center justify-between border-b border-outline-variant/10 bg-white px-3 dark:border-[#3e4243] dark:bg-[#2c2f30] md:px-4">
      <div className="flex min-w-0 items-center gap-3 md:gap-6">
        <div className="min-w-0">
          <p className="hidden text-[10px] font-bold uppercase tracking-[0.22em] text-on-surface-variant sm:block">Auto Short</p>
          <h1 className="font-headline text-[15px] font-bold tracking-tight text-[#2c2f30] dark:text-white">{title}</h1>
        </div>
        {showSearch ? (
          <div className="relative hidden min-w-0 flex-1 sm:block sm:max-w-xs">
            <span className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[16px] text-on-surface-variant">
              search
            </span>
            <input
              className="w-full rounded-md border border-transparent bg-surface-container-low py-1 pl-8 pr-2.5 text-[12px] focus:border-primary/30 focus:ring-0 dark:bg-[#3e4243]"
              placeholder={searchPlaceholder}
              value={searchValue}
              onChange={(e) => onSearchChange?.(e.target.value)}
              type="search"
            />
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5 md:gap-2">
        <span className="rounded border border-outline-variant/20 bg-surface-container-low px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-on-surface-variant">
          Local
        </span>
      </div>
    </header>
  );
}
