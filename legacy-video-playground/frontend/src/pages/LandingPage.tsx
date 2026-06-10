import { Link } from 'react-router-dom';

const CAPABILITIES = [
  ['content_cut', 'Sélection de moments', 'Analyse du transcript et découpe automatique.'],
  ['crop_portrait', 'Format vertical', 'Recadrage 9:16 prêt pour les shorts.'],
  ['layers', 'Montage par calques', 'Images, vidéos et textes superposables.'],
  ['download', 'Export local', 'Rendu MP4 sur la machine avec FFmpeg.'],
] as const;

export function LandingPage() {
  return (
    <div className="min-h-screen overflow-hidden bg-[#070b14] text-[#f5f0e8]">
      <header className="mx-auto flex h-20 max-w-[1500px] items-center justify-between px-6 md:px-10">
        <Link to="/" className="flex items-center gap-3 font-headline text-[17px] font-extrabold tracking-tight">
          <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-[#ff6b4a] text-[#070b14]">
            <span className="material-symbols-outlined text-[21px]">content_cut</span>
            <span className="absolute -bottom-1 -right-1 h-3 w-3 rounded-full border-2 border-[#070b14] bg-[#62e6ff]" />
          </span>
          Cutline
        </Link>
        <Link to="/creer" className="rounded-full border border-[#f5f0e8]/18 px-5 py-2.5 text-[12px] font-semibold transition hover:border-[#ff6b4a] hover:text-[#ff9a82]">
          Ouvrir l’atelier
        </Link>
      </header>

      <main>
        <section className="mx-auto grid min-h-[calc(100svh-80px)] max-w-[1500px] items-center gap-12 px-6 pb-20 pt-10 md:grid-cols-[0.88fr_1.12fr] md:px-10">
          <div className="relative z-10">
            <p className="mb-6 flex items-center gap-3 text-[11px] font-bold uppercase tracking-[0.24em] text-[#62e6ff]">
              <span className="h-px w-10 bg-[#62e6ff]" />
              Studio vidéo local
            </p>
            <h1 className="max-w-[680px] font-headline text-[clamp(52px,6.5vw,104px)] font-extrabold leading-[0.9] tracking-[-0.04em] md:tracking-[-0.065em]">
              Gardez le bon moment.
              <span className="block text-[#ff6b4a]">Montez le reste.</span>
            </h1>
            <p className="mt-8 max-w-[530px] text-[16px] leading-7 text-[#f5f0e8]/58">
              Importez une vidéo longue, détectez ses meilleurs passages, puis composez vos formats verticaux avec vos propres images, vidéos et textes.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-4">
              <Link to="/creer" className="rounded-full bg-[#f5f0e8] px-7 py-3.5 text-[13px] font-extrabold text-[#070b14] transition hover:bg-[#ff9a82]">
                Créer un projet
              </Link>
              <span className="text-[11px] text-[#f5f0e8]/36">YouTube ou fichier local · export MP4</span>
            </div>
          </div>

          <div className="relative min-h-[600px]">
            <div className="absolute inset-x-[8%] top-[5%] h-[82%] rotate-[-3deg] rounded-[42px] border border-[#62e6ff]/20 bg-[#0d1625] shadow-[0_40px_140px_rgba(0,0,0,.55)]" />
            <div className="absolute left-[18%] top-0 h-[78%] w-[46%] overflow-hidden rounded-[34px] border border-white/10 bg-[linear-gradient(160deg,#1d3246,#15233a_45%,#0a0f19)] shadow-[0_30px_100px_rgba(0,0,0,.5)]">
              <div className="absolute inset-x-0 top-0 h-[34%] bg-[radial-gradient(circle_at_65%_40%,#62e6ff55,transparent_58%)]" />
              <div className="absolute inset-x-[12%] top-[22%] aspect-video rounded-xl bg-[linear-gradient(135deg,#d2b28a,#203f4f_55%,#ff6b4a)]" />
              <div className="absolute bottom-[17%] left-[9%] right-[9%] text-center font-headline text-[clamp(17px,2vw,30px)] font-extrabold uppercase leading-[0.95]">
                Une idée forte<br /><span className="text-[#62e6ff]">en quelques secondes</span>
              </div>
              <div className="absolute bottom-[6%] left-[10%] right-[10%] flex h-1.5 gap-1">
                <span className="w-[34%] rounded-full bg-[#ff6b4a]" />
                <span className="flex-1 rounded-full bg-white/14" />
              </div>
            </div>
            <div className="absolute right-[4%] top-[18%] w-[40%] rounded-3xl border border-white/10 bg-[#111b2c]/95 p-5 shadow-2xl backdrop-blur">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-[0.18em] text-white/40">Sélection</span>
                <span className="rounded-full bg-[#62e6ff]/12 px-2.5 py-1 text-[10px] font-bold text-[#62e6ff]">Prêt</span>
              </div>
              <div className="mt-5 space-y-3">
                {[['00:12', 'Le contexte'], ['00:38', 'Le déclic'], ['01:04', 'La conclusion']].map(([time, title], index) => (
                  <div key={time} className={`flex items-center gap-3 rounded-xl p-3 ${index === 1 ? 'bg-[#ff6b4a] text-[#070b14]' : 'bg-white/[0.045]'}`}>
                    <span className="font-mono text-[10px] opacity-60">{time}</span>
                    <span className="text-[12px] font-bold">{title}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="absolute bottom-[2%] left-[3%] right-[3%] rounded-2xl border border-white/10 bg-[#0b1220]/92 p-4 shadow-2xl">
              <div className="mb-3 flex justify-between text-[9px] uppercase tracking-[0.15em] text-white/35"><span>Timeline</span><span>00:46</span></div>
              <div className="flex h-12 items-end gap-[3px]">
                {Array.from({ length: 52 }, (_, index) => <span key={index} className="flex-1 rounded-t bg-[#62e6ff]/40" style={{ height: `${20 + ((index * 23) % 75)}%` }} />)}
              </div>
              <div className="mt-2 h-2 rounded-full bg-white/[0.06]"><div className="h-full w-[58%] rounded-full bg-[#ff6b4a]" /></div>
            </div>
          </div>
        </section>

        <section className="border-t border-white/[0.07] bg-[#0a101c] px-6 py-20 md:px-10">
          <div className="mx-auto max-w-[1350px]">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[#ff9a82]">Ce qui fonctionne aujourd’hui</p>
            <div className="mt-9 grid gap-px overflow-hidden rounded-3xl border border-white/[0.08] bg-white/[0.08] md:grid-cols-4">
              {CAPABILITIES.map(([icon, title, detail]) => (
                <article key={title} className="bg-[#0a101c] p-7">
                  <span className="material-symbols-outlined text-[28px] text-[#62e6ff]">{icon}</span>
                  <h2 className="mt-12 text-[16px] font-bold">{title}</h2>
                  <p className="mt-2 text-[12px] leading-5 text-white/42">{detail}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
