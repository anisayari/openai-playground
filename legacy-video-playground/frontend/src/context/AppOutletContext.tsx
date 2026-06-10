import { createContext, useContext } from 'react';
import type { JobRecord } from '../types';

export type AppOutletContextValue = {
  search: string;
  setSearch: (v: string) => void;
  refreshJobs: () => Promise<void>;
  jobs: JobRecord[];
  jobsLoading: boolean;
};

export const AppOutletContext = createContext<AppOutletContextValue | null>(null);

export function useAppOutlet() {
  const ctx = useContext(AppOutletContext);
  if (!ctx) throw new Error('useAppOutlet must be used within AppOutletContext.Provider');
  return ctx;
}
