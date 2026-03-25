import { useState } from 'react';
import { artifactUrl } from '../api';
import type { JobRecord } from '../types';
import { formatSeconds, formatShortDate } from '../utils/format';

export function ClipsList(props: { job: JobRecord; onOpenEditor: (jobId: string, clipIndex: number) => void }) {
  const { job, onOpenEditor } = props;
  const clips = job.clips ?? [];
  const [activeClip, setActiveClip] = useState(0);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 md:col-span-4">
      <div className="flex items-center justify-between border-b border-outline-variant/10 pb-2">
        <h4 className="text-[11px] font-bold uppercase tracking-wide text-on-surface-variant">Clips ({clips.length})</h4>
      </div>
      <div className="custom-scrollbar flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
        {clips.map((c, idx) => {
          const active = idx === activeClip;
          return (
            <button
              key={c.clip_index}
              type="button"
              onClick={() => {
                setActiveClip(idx);
                onOpenEditor(job.id, c.clip_index);
              }}
              className={`rounded-md border p-2 text-left transition-colors ${
                active
                  ? 'border-primary bg-surface-container-lowest'
                  : 'border border-transparent bg-surface-container-low hover:border-outline-variant/30'
              }`}
            >
              <div className="flex gap-2">
                <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded bg-black">
                  <video
                    className="h-full w-full object-cover grayscale transition-all hover:grayscale-0"
                    src={artifactUrl(c.output_url)}
                    muted
                    playsInline
                  />
                  <div className="absolute bottom-1 right-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {formatSeconds(c.duration)}
                  </div>
                </div>
                <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
                  <div>
                    <h5 className="line-clamp-1 text-[12px] font-bold text-on-surface">{c.title}</h5>
                    <span className="line-clamp-1 text-[10px] text-on-surface-variant">{c.reason}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="rounded-full bg-primary-container/20 px-1.5 py-0.5 text-[9px] font-bold text-primary">OK</span>
                    <span className="text-[9px] text-on-surface-variant">{formatShortDate(job.updated_at)}</span>
                  </div>
                </div>
              </div>
            </button>
          );
        })}
        {!clips.length && job.status === 'running' ? (
          <div className="rounded-md border border-dashed border-surface-variant bg-surface-container-low p-2 opacity-90">
            <div className="flex gap-2">
              <div className="flex aspect-video w-24 shrink-0 items-center justify-center rounded bg-surface-container-highest">
                <span className="material-symbols-outlined animate-spin text-on-surface-variant">sync</span>
              </div>
              <div className="flex flex-col justify-center py-1">
                <h5 className="text-sm font-bold text-on-surface">Découpe en cours</h5>
                <span className="text-[11px] text-on-surface-variant">Les clips apparaîtront ici.</span>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
