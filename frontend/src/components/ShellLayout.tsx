import type { ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';

type ShellLayoutProps = {
  pathname: string;
  onEditorNavigate: () => void;
  onNewProject: () => void;
  topBar: ReactNode;
  children: ReactNode;
  showSeparator?: boolean;
};

function navClassName(active: boolean) {
  return active
    ? 'flex w-full items-center gap-2.5 rounded-md bg-[#59f3c5] px-3 py-2 text-left text-[13px] font-semibold text-[#005843] transition-colors dark:bg-[#006851] dark:text-[#c5ffe8]'
    : 'flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-[13px] font-semibold text-[#595c5d] transition-colors hover:bg-[#dadddf] dark:text-[#abadae] dark:hover:bg-[#2c2f30]';
}

export function ShellLayout(props: ShellLayoutProps) {
  const { pathname, onEditorNavigate, onNewProject, topBar, children, showSeparator = true } = props;
  const navigate = useNavigate();

  const isCreate = pathname === '/creer' || pathname === '/pipeline' || pathname === '/';
  const isProjects = pathname.startsWith('/projets');
  const isEditor = pathname.startsWith('/editor');
  const isHealth = pathname.startsWith('/health');

  return (
    <div className="flex min-h-screen min-h-[100dvh] flex-col bg-surface text-on-surface">
      <aside className="fixed left-0 top-0 z-50 hidden h-screen w-[13.5rem] flex-col gap-0.5 border-r border-outline-variant/15 bg-[#eff1f2] py-3 dark:border-[#2c2f30] dark:bg-[#1a1c1d] md:flex">
        <div className="mb-4 px-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary text-on-primary">
              <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: "'FILL' 1" }}>
                movie_filter
              </span>
            </div>
            <div className="min-w-0">
              <h2 className="font-headline text-[15px] font-black leading-tight tracking-tight text-[#2c2f30] dark:text-white">Auto Short</h2>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-on-surface-variant">Console</p>
            </div>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 px-1">
          <NavLink to="/creer" end className={({ isActive }) => navClassName(isActive)}>
            <span className="material-symbols-outlined shrink-0 text-[18px]">account_tree</span>
            <span className="font-body truncate">Créer</span>
          </NavLink>
          <NavLink to="/projets" className={({ isActive }) => navClassName(isActive)}>
            <span className="material-symbols-outlined shrink-0 text-[18px]">folder_open</span>
            <span className="font-body truncate">Projets</span>
          </NavLink>
          <button type="button" onClick={onEditorNavigate} className={navClassName(isEditor)}>
            <span className="material-symbols-outlined shrink-0 text-[18px]">movie_edit</span>
            <span className="font-body truncate">Éditeur</span>
          </button>
          <NavLink to="/health" className={({ isActive }) => navClassName(isActive)}>
            <span className="material-symbols-outlined shrink-0 text-[18px]">health_and_safety</span>
            <span className="font-body truncate">Health</span>
          </NavLink>
        </nav>
        <div className="px-2 pb-2">
          <button
            type="button"
            onClick={onNewProject}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-primary py-2 text-[13px] font-bold text-on-primary transition-opacity hover:opacity-90 active:scale-[0.98]"
          >
            <span className="material-symbols-outlined text-sm">add</span>
            Nouveau projet
          </button>
        </div>
        <div className="mt-auto border-t border-outline-variant/10 px-1 pt-2">
          <a
            className="flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] font-semibold text-[#595c5d] transition-colors hover:bg-[#dadddf] dark:text-[#abadae] dark:hover:bg-[#2c2f30]"
            href="#help"
            onClick={(e) => e.preventDefault()}
          >
            <span className="material-symbols-outlined">help_outline</span>
            <span className="font-body">Help</span>
          </a>
        </div>
      </aside>

      <main className="flex min-h-0 flex-1 flex-col pb-16 md:ml-[13.5rem] md:pb-0">
        {topBar}
        {showSeparator ? <div className="h-px w-full bg-[#eff1f2] dark:bg-[#1a1c1d]" /> : null}
        {children}
      </main>

      <nav className="fixed bottom-0 left-0 right-0 z-50 flex h-16 items-center justify-around bg-white shadow-[0_-4px_12px_rgba(0,0,0,0.05)] md:hidden dark:bg-[#2c2f30]">
        <button
          type="button"
          onClick={() => navigate('/projets')}
          className={`flex flex-col items-center gap-1 ${isProjects ? 'text-primary' : 'text-on-surface-variant'}`}
        >
          <span
            className="material-symbols-outlined"
            style={isProjects ? { fontVariationSettings: "'FILL' 1" } : undefined}
          >
            folder_open
          </span>
          <span className={`text-[10px] ${isProjects ? 'font-bold' : 'font-medium'}`}>Projets</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/creer')}
          className={`flex flex-col items-center gap-1 ${isCreate ? 'text-primary' : 'text-on-surface-variant'}`}
        >
          <span className="material-symbols-outlined">account_tree</span>
          <span className={`text-[10px] ${isCreate ? 'font-bold' : 'font-medium'}`}>Créer</span>
        </button>
        <button
          type="button"
          onClick={onNewProject}
          className="flex h-12 w-12 -translate-y-4 items-center justify-center rounded-full bg-primary text-on-primary shadow-lg transition-transform active:scale-90"
          aria-label="Nouveau projet"
        >
          <span className="material-symbols-outlined">add</span>
        </button>
        <button
          type="button"
          onClick={onEditorNavigate}
          className={`flex flex-col items-center gap-1 ${isEditor ? 'text-primary' : 'text-on-surface-variant'}`}
        >
          <span className="material-symbols-outlined">movie_edit</span>
          <span className={`text-[10px] ${isEditor ? 'font-bold' : 'font-medium'}`}>Éditeur</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/health')}
          className={`flex flex-col items-center gap-1 ${isHealth ? 'text-primary' : 'text-on-surface-variant'}`}
        >
          <span className="material-symbols-outlined">health_and_safety</span>
          <span className={`text-[10px] ${isHealth ? 'font-bold' : 'font-medium'}`}>Health</span>
        </button>
      </nav>
    </div>
  );
}
