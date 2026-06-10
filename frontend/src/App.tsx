import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ShellLayout } from './components/ShellLayout';
import { TopAppBar } from './components/TopAppBar';
import { AppOutletContext } from './context/AppOutletContext';
import { topVariantForPath } from './navigation';
import { EditorPage } from './pages/EditorPage';
import { HealthPage } from './pages/HealthPage';
import { PipelinePage } from './pages/PipelinePage';
import { ProjectDetailPage } from './pages/ProjectDetailPage';
import { ProjectsGridPage } from './pages/ProjectsGridPage';
import { LandingPage } from './pages/LandingPage';
import { fetchJobs } from './api';
import type { JobRecord } from './types';

function AppLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);

  const refreshJobs = useCallback(async () => {
    setJobsLoading(true);
    try {
      const list = await fetchJobs();
      setJobs(list);
    } catch {
      /* ignore */
    } finally {
      setJobsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshJobs();
  }, [refreshJobs]);

  const variant = topVariantForPath(location.pathname);
  const editorMode = location.pathname.startsWith('/editor');

  const onEditorNavigate = () => {
    const first = jobs.find((j) => j.clips?.length);
    if (first?.clips?.[0]) {
      navigate(`/editor/${first.id}/${first.clips[0].clip_index}`);
    } else {
      navigate('/projets');
    }
  };

  const onNewProject = () => {
    navigate('/creer');
  };

  if (editorMode) {
    return (
      <AppOutletContext.Provider value={{ search, setSearch, refreshJobs, jobs, jobsLoading }}>
        <Outlet />
      </AppOutletContext.Provider>
    );
  }

  return (
    <AppOutletContext.Provider value={{ search, setSearch, refreshJobs, jobs, jobsLoading }}>
      <ShellLayout
        pathname={location.pathname}
        onEditorNavigate={onEditorNavigate}
        onNewProject={onNewProject}
        showSeparator
        topBar={
          <TopAppBar
            variant={variant}
            searchPlaceholder={location.pathname.startsWith('/projets') ? 'Rechercher un projet…' : 'Rechercher…'}
            searchValue={search}
            onSearchChange={setSearch}
          />
        }
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <Outlet />
        </div>
      </ShellLayout>
    </AppOutletContext.Provider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route element={<AppLayout />}>
          <Route path="creer" element={<PipelinePage />} />
          <Route path="pipeline" element={<Navigate to="/creer" replace />} />
          <Route path="projets" element={<ProjectsGridPage />} />
          <Route path="projets/:jobId" element={<ProjectDetailPage />} />
          <Route path="editor/:jobId/:clipIndex" element={<EditorPage />} />
          <Route path="health" element={<HealthPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/creer" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
