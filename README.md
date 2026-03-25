# 🎬 Auto Short Local

Pipeline local pour transformer une vidéo longue en plusieurs shorts automatiquement, avec une UI React, une API FastAPI et un moteur de découpe piloté par transcription + scoring IA.

## ✨ Ce que fait le projet

- 📥 importe une vidéo locale ou une URL YouTube
- 🎧 extrait l'audio avec `ffmpeg`
- 📝 transcrit la vidéo avec OpenAI Whisper
- 🧠 choisit les meilleurs moments avec un moteur highlights
- ✂️ exporte des clips courts en MP4
- 📚 conserve tous les artefacts par job dans `backend/data/jobs/`

## 🖼️ Comment ça marche

![Schéma du pipeline](docs/how-it-works.svg)

## 🧱 Stack technique

- Frontend: `React 19` + `Vite` + `TypeScript`
- Backend: `FastAPI` + `Uvicorn`
- Outils locaux: `ffmpeg`, `codex` (optionnel), `python3`, `npm`

## 🚀 Lancement en un clic

Le projet inclut maintenant un lanceur macOS:

- `start.command`

Il fait automatiquement:

- la création du venv backend si nécessaire
- l'installation des dépendances Python si besoin
- l'installation des dépendances frontend si besoin
- la copie des fichiers `.env` depuis les exemples si absents
- le démarrage du backend sur `http://127.0.0.1:8000`
- le démarrage du frontend sur `http://127.0.0.1:5173`

### Depuis Finder

Double-clique sur `start.command`.

### Depuis le terminal

```bash
cd /Users/anisayari/Desktop/01_Projets/projects/auto-short-local
./start.command
```

Logs runtime:

- backend: `.run/backend.log`
- frontend: `.run/frontend.log`

Pour arrêter les deux services: `Ctrl+C` dans la fenêtre ouverte par le lanceur.

## 🛠️ Lancement manuel

### Backend

```bash
cd /Users/anisayari/Desktop/01_Projets/projects/auto-short-local/backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Backend:

- API: `http://127.0.0.1:8000`
- Healthcheck: `http://127.0.0.1:8000/health`
- Docs Swagger: `http://127.0.0.1:8000/docs`

### Frontend

```bash
cd /Users/anisayari/Desktop/01_Projets/projects/auto-short-local/frontend
npm install
cp .env.example .env.local
npm run dev -- --host 127.0.0.1 --port 5173
```

Frontend:

- UI: `http://127.0.0.1:5173`

## ✅ Prérequis

### Obligatoires

- `python3`
- `npm`
- `ffmpeg`

### Recommandés / conditionnels

- `codex` pour le provider highlights `codex_cli`

Vérification rapide:

```bash
python3 --version
npm --version
ffmpeg -version
codex --version
```

## ⚙️ Configuration

### Backend

Fichier: `backend/.env`

Basé sur: `backend/.env.example`

Variables importantes:

| Variable | Usage |
| --- | --- |
| `APP_HOST` | Host du backend |
| `APP_PORT` | Port du backend |
| `CORS_ORIGINS` | Origins autorisées pour le front |
| `OPENAI_API_KEY` | Transcription `whisper-1` |
| `OPENROUTER_API_KEY` | Provider highlights via OpenRouter |
| `DEEPGRAM_API_KEY` | Provider STT Deepgram |
| `ASSEMBLYAI_API_KEY` | Provider STT AssemblyAI |
| `YOUTUBE_TRANSCRIPT_LANGS` | Langues à tenter pour YouTube |
| `SOURCE_MAX_SECONDS` | Limite optionnelle de durée source pour les tests |
| `DEFAULT_CLIP_COUNT` | Nombre de clips par défaut |
| `DEFAULT_MIN_CLIP_SECONDS` | Durée mini d'un clip |
| `DEFAULT_MAX_CLIP_SECONDS` | Durée maxi d'un clip |

### Frontend

Fichier: `frontend/.env.local`

Basé sur: `frontend/.env.example`

| Variable | Usage |
| --- | --- |
| `VITE_API_BASE_URL` | URL du backend FastAPI |

## 🧠 Providers disponibles

### Transcription

- `openai`: transcription via OpenAI Whisper

### Highlights

- `heuristic`: scoring local simple
- `openrouter`: classement via endpoint compatible OpenAI
- `codex_cli`: analyse via `codex` installé localement

## 🔄 Workflow utilisateur

1. Ouvrir l'interface web.
2. Choisir une source YouTube ou uploader une vidéo.
3. Sélectionner un ou plusieurs providers de transcription.
4. Choisir le moteur de sélection des highlights.
5. Définir le nombre de clips et les durées min/max.
6. Lancer le job.
7. Laisser le backend télécharger, transcrire, analyser puis découper.
8. Récupérer les clips générés depuis l'UI ou les artefacts du job.

## 🧪 Pipeline interne

1. `download_video` ou `ingest_upload`
2. `extract_audio`
3. `transcription`
4. `highlight_analysis`
5. `cut_clips`

Le backend expose ces étapes au frontend pour afficher l'avancement du job.

## 📁 Structure du projet

```text
auto-short-local/
├── backend/
│   ├── app/
│   │   ├── core/
│   │   ├── models/
│   │   ├── providers/
│   │   ├── routers/
│   │   ├── services/
│   │   └── utils/
│   └── data/jobs/
├── docs/
├── frontend/
│   ├── public/
│   └── src/
├── scripts/
├── start.command
└── README.md
```

## 📦 Où sont stockés les fichiers

Chaque job écrit ses artefacts dans:

```text
backend/data/jobs/<job_id>/
```

On y retrouve généralement:

- la vidéo source
- l'audio extrait
- les transcripts générés
- les JSON intermédiaires
- les clips MP4 exportés

## ⚠️ Notes importantes

- Le pipeline utilise OpenAI Whisper comme moteur de transcription unique.
- Le provider `openrouter` nécessite une clé API valide.
- Le provider `codex_cli` suppose une installation locale de `codex` déjà authentifiée.
- Le pipeline coupe des segments pertinents, mais ne fait pas encore de recadrage vertical automatique.

## 🧯 Dépannage

### Le backend ne démarre pas

- Vérifie que `backend/.env` existe.
- Vérifie que le port `8000` n'est pas déjà utilisé.
- Vérifie que les dépendances Python sont installées dans `backend/.venv`.

### Le frontend ne démarre pas

- Vérifie que `frontend/.env.local` existe.
- Vérifie que le port `5173` n'est pas déjà utilisé.
- Relance `npm install` dans `frontend/`.

### Les jobs YouTube échouent

- Vérifie que l'URL YouTube est accessible.
- Relance `./start.command` pour forcer l'installation du `yt-dlp` embarqué dans le backend.

### Les clips ne sont pas exportés

- Vérifie que `ffmpeg` est installé.
- Consulte `.run/backend.log` ou les artefacts du job concerné.

## 🗺️ Roadmap possible

- recadrage vertical automatique
- export sous-titres incrustés
- file d'attente de jobs plus robuste
- presets TikTok / Reels / Shorts
- comparaison qualitative plus fine entre providers STT
