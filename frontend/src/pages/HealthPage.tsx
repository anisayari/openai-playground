import { useEffect, useState } from 'react';
import {
  artifactUrl,
  enqueueClipRender,
  fetchBackendHealth,
  fetchHealthReport,
  fetchJob,
  fetchJobs,
  fetchProviders,
  fetchTranscript,
  patchJobClips,
  submitUpload,
  submitYoutube,
} from '../api';
import { useAppOutlet } from '../context/AppOutletContext';
import type { HealthCheck, HealthReport, HealthStatus } from '../types';
import { formatShortDate } from '../utils/format';

type RouteTestResult = {
  id: string;
  label: string;
  status: HealthStatus;
  detail: string;
};

function tone(status: HealthStatus | HealthReport['status']) {
  switch (status) {
    case 'ok':
      return 'border-emerald-400/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
    case 'ready':
      return 'border-sky-400/30 bg-sky-500/10 text-sky-700 dark:text-sky-300';
    case 'warn':
      return 'border-amber-400/30 bg-amber-500/10 text-amber-700 dark:text-amber-300';
    case 'error':
      return 'border-error/30 bg-error/10 text-error';
    default:
      return 'border-outline-variant/20 bg-surface-container-low text-on-surface-variant';
  }
}

function statusLabel(status: HealthStatus | HealthReport['status']) {
  switch (status) {
    case 'ok':
      return 'OK';
    case 'ready':
      return 'PRÊT';
    case 'warn':
      return 'WARN';
    case 'error':
      return 'ERREUR';
    default:
      return 'SKIP';
  }
}

async function runSafeRouteChecks(report: HealthReport): Promise<RouteTestResult[]> {
  const results: RouteTestResult[] = [];

  try {
    const backend = await fetchBackendHealth();
    results.push({
      id: 'route_health',
      label: 'GET /health',
      status: backend.status === 'ok' ? 'ok' : 'warn',
      detail: `Réponse: ${backend.status}`,
    });
  } catch (err: unknown) {
    results.push({
      id: 'route_health',
      label: 'GET /health',
      status: 'error',
      detail: err instanceof Error ? err.message : 'Échec du health backend.',
    });
  }

  try {
    const providers = await fetchProviders();
    results.push({
      id: 'route_providers',
      label: 'GET /api/providers',
      status: 'ok',
      detail: `${providers.length} provider(s) remonté(s).`,
    });
  } catch (err: unknown) {
    results.push({
      id: 'route_providers',
      label: 'GET /api/providers',
      status: 'error',
      detail: err instanceof Error ? err.message : 'Échec providers.',
    });
  }

  try {
    const jobs = await fetchJobs();
    results.push({
      id: 'route_jobs',
      label: 'GET /api/jobs',
      status: 'ok',
      detail: `${jobs.length} job(s) listé(s).`,
    });
  } catch (err: unknown) {
    results.push({
      id: 'route_jobs',
      label: 'GET /api/jobs',
      status: 'error',
      detail: err instanceof Error ? err.message : 'Échec liste jobs.',
    });
  }

  if (report.samples.job_id) {
    try {
      const job = await fetchJob(report.samples.job_id);
      results.push({
        id: 'route_job_detail',
        label: 'GET /api/jobs/{job_id}',
        status: 'ok',
        detail: `${job.id} · ${job.status}`,
      });
    } catch (err: unknown) {
      results.push({
        id: 'route_job_detail',
        label: 'GET /api/jobs/{job_id}',
        status: 'error',
        detail: err instanceof Error ? err.message : 'Échec détail job.',
      });
    }
  } else {
    results.push({
      id: 'route_job_detail',
      label: 'GET /api/jobs/{job_id}',
      status: 'skipped',
      detail: 'Aucun job disponible pour un test réel.',
    });
  }

  if (report.samples.transcript_job_id) {
    try {
      const transcript = await fetchTranscript(report.samples.transcript_job_id);
      results.push({
        id: 'route_transcript',
        label: 'GET /api/jobs/{job_id}/transcript',
        status: 'ok',
        detail: `${transcript.segments.length} segment(s) chargés.`,
      });
    } catch (err: unknown) {
      results.push({
        id: 'route_transcript',
        label: 'GET /api/jobs/{job_id}/transcript',
        status: 'error',
        detail: err instanceof Error ? err.message : 'Échec transcript.',
      });
    }
  } else {
    results.push({
      id: 'route_transcript',
      label: 'GET /api/jobs/{job_id}/transcript',
      status: 'skipped',
      detail: 'Aucun transcript disponible.',
    });
  }

  return results;
}

async function runFullRouteChecks(report: HealthReport): Promise<RouteTestResult[]> {
  const results: RouteTestResult[] = [];

  if (report.samples.job_id && report.samples.clip_index != null) {
    try {
      const job = await fetchJob(report.samples.job_id);
      const clip = job.clips.find((item) => item.clip_index === report.samples.clip_index);
      if (!clip) {
        results.push({
          id: 'route_patch_job',
          label: 'PATCH /api/jobs/{job_id}',
          status: 'skipped',
          detail: 'Clip de test introuvable.',
        });
      } else {
        await patchJobClips(job.id, [
          {
            clip_index: clip.clip_index,
            start: clip.start,
            end: clip.end,
            crop_center_x: clip.crop_center_x,
            crop_center_y: clip.crop_center_y,
          },
        ]);
        results.push({
          id: 'route_patch_job',
          label: 'PATCH /api/jobs/{job_id}',
          status: 'ok',
          detail: `Patch no-op validé sur le clip ${clip.clip_index}.`,
        });
      }
    } catch (err: unknown) {
      results.push({
        id: 'route_patch_job',
        label: 'PATCH /api/jobs/{job_id}',
        status: 'error',
        detail: err instanceof Error ? err.message : 'Échec patch job.',
      });
    }

    try {
      await enqueueClipRender(report.samples.job_id, report.samples.clip_index);
      results.push({
        id: 'route_render_clip',
        label: 'POST /api/jobs/{job_id}/clips/{clip_index}/render',
        status: 'ok',
        detail: `Rendu déclenché pour le clip ${report.samples.clip_index}.`,
      });
    } catch (err: unknown) {
      results.push({
        id: 'route_render_clip',
        label: 'POST /api/jobs/{job_id}/clips/{clip_index}/render',
        status: 'error',
        detail: err instanceof Error ? err.message : 'Échec rendu clip.',
      });
    }
  } else {
    results.push({
      id: 'route_patch_job',
      label: 'PATCH /api/jobs/{job_id}',
      status: 'skipped',
      detail: 'Aucun clip disponible pour un patch réel.',
    });
    results.push({
      id: 'route_render_clip',
      label: 'POST /api/jobs/{job_id}/clips/{clip_index}/render',
      status: 'skipped',
      detail: 'Aucun clip disponible pour un rendu réel.',
    });
  }

  if (report.samples.source_video_url) {
    try {
      const sourceResponse = await fetch(artifactUrl(report.samples.source_video_url));
      if (!sourceResponse.ok) throw new Error(`Téléchargement source impossible (${sourceResponse.status}).`);
      const blob = await sourceResponse.blob();
      const form = new FormData();
      form.append('file', new File([blob], 'health-sample.mp4', { type: blob.type || 'video/mp4' }));
      form.append('transcript_providers', 'openai');
      form.append('highlight_provider', 'heuristic');
      form.append('highlight_model', '');
      form.append('clip_count', '1');
      form.append('min_clip_seconds', '10');
      form.append('max_clip_seconds', '20');
      const created = await submitUpload(form);
      results.push({
        id: 'route_upload_job',
        label: 'POST /api/jobs/upload',
        status: 'ok',
        detail: `Job upload créé: ${created.job_id}`,
      });
    } catch (err: unknown) {
      results.push({
        id: 'route_upload_job',
        label: 'POST /api/jobs/upload',
        status: 'error',
        detail: err instanceof Error ? err.message : "Échec création job d'upload.",
      });
    }
  } else {
    results.push({
      id: 'route_upload_job',
      label: 'POST /api/jobs/upload',
      status: 'skipped',
      detail: 'Aucune source locale réutilisable.',
    });
  }

  if (report.samples.youtube_url) {
    try {
      const created = await submitYoutube({
        url: report.samples.youtube_url,
        transcript_providers: ['openai'],
        highlight_provider: 'heuristic',
        highlight_model: null,
        clip_count: 1,
        min_clip_seconds: 10,
        max_clip_seconds: 20,
      });
      results.push({
        id: 'route_youtube_job',
        label: 'POST /api/jobs/youtube',
        status: 'ok',
        detail: `Job YouTube créé: ${created.job_id}`,
      });
    } catch (err: unknown) {
      results.push({
        id: 'route_youtube_job',
        label: 'POST /api/jobs/youtube',
        status: 'error',
        detail: err instanceof Error ? err.message : 'Échec création job YouTube.',
      });
    }
  } else {
    results.push({
      id: 'route_youtube_job',
      label: 'POST /api/jobs/youtube',
      status: 'skipped',
      detail: 'Aucune URL YouTube réutilisable.',
    });
  }

  return results;
}

function CheckCard({ check }: { check: HealthCheck }) {
  return (
    <div className="rounded-lg border border-outline-variant/15 bg-surface-container-lowest p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[12px] font-bold text-on-surface">{check.label}</h3>
          <p className="mt-1 text-[11px] leading-snug text-on-surface-variant">{check.detail}</p>
        </div>
        <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${tone(check.status)}`}>
          {statusLabel(check.status)}
        </span>
      </div>
    </div>
  );
}

export function HealthPage() {
  const { refreshJobs } = useAppOutlet();
  const [report, setReport] = useState<HealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloading, setReloading] = useState(false);
  const [safeTests, setSafeTests] = useState<RouteTestResult[]>([]);
  const [safeBusy, setSafeBusy] = useState(false);
  const [fullBusy, setFullBusy] = useState(false);
  const [fullTests, setFullTests] = useState<RouteTestResult[]>([]);
  const [error, setError] = useState('');

  const load = async () => {
    setError('');
    try {
      const nextReport = await fetchHealthReport();
      setReport(nextReport);
      setSafeBusy(true);
      setSafeTests(await runSafeRouteChecks(nextReport));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Impossible de charger le rapport health.');
    } finally {
      setLoading(false);
      setSafeBusy(false);
      setReloading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const rerun = async () => {
    setReloading(true);
    await load();
  };

  const runFull = async () => {
    if (!report) return;
    setFullBusy(true);
    try {
      const results = await runFullRouteChecks(report);
      setFullTests(results);
      await refreshJobs();
      const nextReport = await fetchHealthReport();
      setReport(nextReport);
      setSafeTests(await runSafeRouteChecks(nextReport));
    } catch (err: unknown) {
      setFullTests([
        {
          id: 'full_tests_error',
          label: 'Tests complets',
          status: 'error',
          detail: err instanceof Error ? err.message : 'Échec des tests complets.',
        },
      ]);
    } finally {
      setFullBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-outline-variant/10 px-3 py-2 md:px-4">
        <div>
          <h1 className="font-headline text-[15px] font-extrabold text-on-surface md:text-[16px]">Health</h1>
          <p className="text-[11px] text-on-surface-variant">
            Vérification locale des routes, services et dépendances.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={rerun}
            disabled={reloading || loading}
            className="flex items-center gap-1.5 rounded-md border border-outline-variant/15 bg-surface-container-lowest px-2.5 py-1.5 text-[12px] font-semibold text-on-surface transition-colors hover:bg-surface-container disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[18px]">refresh</span>
            {reloading || loading ? '…' : 'Recharger'}
          </button>
          <button
            type="button"
            onClick={runFull}
            disabled={fullBusy || loading || !report}
            className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[12px] font-bold text-on-primary transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[18px]">fact_check</span>
            {fullBusy ? 'Tests…' : 'Tests complets'}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-3 py-3 md:px-4 md:py-3">
        {error ? (
          <div className="mb-3 rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-[12px] text-error">{error}</div>
        ) : null}

        {loading && !report ? (
          <div className="rounded-lg border border-outline-variant/15 bg-surface-container-lowest p-4 text-[12px] text-on-surface-variant">
            Chargement du rapport health…
          </div>
        ) : null}

        {report ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-4">
              <div className="rounded-lg border border-outline-variant/15 bg-surface-container-lowest p-3 shadow-sm lg:col-span-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-[13px] font-bold text-on-surface">État global</h2>
                    <p className="mt-1 text-[11px] text-on-surface-variant">
                      Généré le {formatShortDate(report.generated_at)}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded border px-2 py-1 text-[10px] font-bold uppercase ${tone(report.status)}`}>
                    {statusLabel(report.status)}
                  </span>
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-2 text-[11px]">
                  <div>
                    <dt className="text-on-surface-variant">Jobs</dt>
                    <dd className="font-bold text-on-surface">{report.summary.jobs_total}</dd>
                  </div>
                  <div>
                    <dt className="text-on-surface-variant">Avec clips</dt>
                    <dd className="font-bold text-on-surface">{report.summary.jobs_with_clips}</dd>
                  </div>
                  <div>
                    <dt className="text-on-surface-variant">Avec transcript</dt>
                    <dd className="font-bold text-on-surface">{report.summary.jobs_with_transcript}</dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-lg border border-outline-variant/15 bg-surface-container-lowest p-3 shadow-sm">
                <h2 className="text-[13px] font-bold text-on-surface">Échantillon</h2>
                <div className="mt-2 space-y-1 text-[11px] text-on-surface-variant">
                  <p>job: <span className="font-mono text-on-surface">{report.samples.job_id ?? '—'}</span></p>
                  <p>clip: <span className="font-mono text-on-surface">{report.samples.clip_index ?? '—'}</span></p>
                  <p>transcript: <span className="font-mono text-on-surface">{report.samples.transcript_job_id ?? '—'}</span></p>
                </div>
              </div>

              <div className="rounded-lg border border-outline-variant/15 bg-surface-container-lowest p-3 shadow-sm">
                <h2 className="text-[13px] font-bold text-on-surface">Tests complets</h2>
                <p className="mt-2 text-[11px] leading-snug text-on-surface-variant">
                  Déclenche de vrais appels `POST` et `PATCH`, crée des jobs et peut relancer un rendu clip.
                </p>
              </div>
            </div>

            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-bold text-on-surface">Services</h2>
                <span className="text-[11px] text-on-surface-variant">{report.checks.length} check(s)</span>
              </div>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {report.checks.map((check) => (
                  <CheckCard key={check.id} check={check} />
                ))}
              </div>
            </section>

            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-bold text-on-surface">Routes prêtes à tester</h2>
                <span className="text-[11px] text-on-surface-variant">{report.routes.length} route(s)</span>
              </div>
              <div className="overflow-hidden rounded-lg border border-outline-variant/15 bg-surface-container-lowest shadow-sm">
                <div className="grid grid-cols-[72px_1fr_88px] gap-2 border-b border-outline-variant/10 px-3 py-2 text-[10px] font-bold uppercase tracking-wide text-on-surface-variant">
                  <span>Méthode</span>
                  <span>Route</span>
                  <span>État</span>
                </div>
                <div className="divide-y divide-outline-variant/10">
                  {report.routes.map((route) => (
                    <div key={`${route.method}-${route.path}`} className="grid grid-cols-[72px_1fr_88px] gap-2 px-3 py-2 text-[11px]">
                      <span className="font-mono font-bold text-on-surface">{route.method}</span>
                      <div>
                        <p className="font-mono text-on-surface">{route.path}</p>
                        <p className="mt-0.5 text-on-surface-variant">{route.detail}</p>
                      </div>
                      <div className="flex justify-end">
                        <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${tone(route.status)}`}>
                          {statusLabel(route.status)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <div className="rounded-lg border border-outline-variant/15 bg-surface-container-lowest p-3 shadow-sm">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="text-[13px] font-bold text-on-surface">Smoke tests</h2>
                  {safeBusy ? <span className="text-[11px] text-on-surface-variant">…</span> : null}
                </div>
                <div className="space-y-2">
                  {safeTests.map((item) => (
                    <div key={item.id} className="rounded-md border border-outline-variant/10 bg-surface px-2.5 py-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-[11px] font-bold text-on-surface">{item.label}</p>
                          <p className="mt-0.5 text-[11px] text-on-surface-variant">{item.detail}</p>
                        </div>
                        <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${tone(item.status)}`}>
                          {statusLabel(item.status)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-outline-variant/15 bg-surface-container-lowest p-3 shadow-sm">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="text-[13px] font-bold text-on-surface">Résultats tests complets</h2>
                  {fullBusy ? <span className="text-[11px] text-on-surface-variant">En cours…</span> : null}
                </div>
                <div className="space-y-2">
                  {!fullTests.length ? (
                    <p className="text-[11px] text-on-surface-variant">Aucun test complet lancé pour le moment.</p>
                  ) : null}
                  {fullTests.map((item) => (
                    <div key={item.id} className="rounded-md border border-outline-variant/10 bg-surface px-2.5 py-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-[11px] font-bold text-on-surface">{item.label}</p>
                          <p className="mt-0.5 text-[11px] text-on-surface-variant">{item.detail}</p>
                        </div>
                        <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${tone(item.status)}`}>
                          {statusLabel(item.status)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}
