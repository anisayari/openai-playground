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

function railButton(active: boolean) {
  return active
    ? 'flex h-10 w-10 items-center justify-center rounded-xl bg-[#ff6b4a] text-[#070b14] transition'
    : 'flex h-10 w-10 items-center justify-center rounded-xl text-white/45 transition hover:bg-[#62e6ff]/10 hover:text-[#62e6ff]';
}

export function ShellLayout(props: ShellLayoutProps) {
  const { pathname, onEditorNavigate, onNewProject, topBar, children, showSeparator = true } = props;
  const navigate = useNavigate();
  const isCreate = pathname === '/create' || pathname === '/pipeline' || pathname === '/';
  const isProjects = pathname.startsWith('/projects');
  const isEditor = pathname.startsWith('/editor');

  return (
    <div className="flex min-h-screen min-h-[100dvh] flex-col bg-[#070b14] text-white">
      <aside className="fixed left-0 top-0 z-50 hidden h-screen w-16 flex-col items-center border-r border-[#62e6ff]/10 bg-[#09111e] py-3 md:flex">
        <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-xl bg-[#62e6ff] text-[#070b14]">
          <span className="material-symbols-outlined text-[22px]">content_cut</span>
        </div>
        <nav className="flex flex-1 flex-col items-center gap-1.5">
          <NavLink to="/create" end className={({ isActive }) => railButton(isActive)} title="Home">
            <span className="material-symbols-outlined text-[20px]">home</span>
          </NavLink>
          <NavLink to="/projects" className={({ isActive }) => railButton(isActive)} title="Projects">
            <span className="material-symbols-outlined text-[20px]">folder_open</span>
          </NavLink>
          <span className="my-3 h-px w-7 bg-white/[0.08]" />
          <button type="button" onClick={onEditorNavigate} className={railButton(isEditor)} title="Editor">
            <span className="material-symbols-outlined text-[20px]">movie_edit</span>
          </button>
          <NavLink to="/health" className={({ isActive }) => railButton(isActive)} title="System status">
            <span className="material-symbols-outlined text-[20px]">health_and_safety</span>
          </NavLink>
        </nav>
        <div className="mt-auto h-2 w-2 rounded-full bg-[#62e6ff]" title="Services locaux actifs" />
      </aside>

      <main className="flex min-h-0 flex-1 flex-col pb-16 md:ml-16 md:pb-0">
        {topBar}
        {showSeparator ? <div className="h-px w-full bg-white/[0.04]" /> : null}
        {children}
      </main>

      <nav className="fixed bottom-0 left-0 right-0 z-50 flex h-16 items-center justify-around border-t border-[#62e6ff]/10 bg-[#09111e] md:hidden">
        <button type="button" onClick={() => navigate('/create')} className={isCreate ? 'text-[#ff6b4a]' : 'text-white/45'}>
          <span className="material-symbols-outlined">home</span>
        </button>
        <button type="button" onClick={() => navigate('/projects')} className={isProjects ? 'text-[#ff6b4a]' : 'text-white/45'}>
          <span className="material-symbols-outlined">folder_open</span>
        </button>
        <button type="button" onClick={onNewProject} className="flex h-11 w-11 -translate-y-3 items-center justify-center rounded-full bg-[#ff6b4a] text-[#070b14]">
          <span className="material-symbols-outlined">add</span>
        </button>
        <button type="button" onClick={onEditorNavigate} className={isEditor ? 'text-[#ff6b4a]' : 'text-white/45'}>
          <span className="material-symbols-outlined">movie_edit</span>
        </button>
        <button type="button" onClick={() => navigate('/health')} className={pathname.startsWith('/health') ? 'text-[#ff6b4a]' : 'text-white/45'}>
          <span className="material-symbols-outlined">health_and_safety</span>
        </button>
      </nav>
    </div>
  );
}
