# OpenAI Playground - Auto Short Local

Application locale de création de shorts à partir d'une vidéo longue. Le projet combine OpenAI, FFmpeg, FastAPI et React pour transcrire une source, sélectionner les meilleurs passages, éditer les clips et exporter des vidéos verticales avec sous-titres.

![Vue d'ensemble du pipeline](docs/how-it-works.svg)

## Fonctionnalités

- Import d'une vidéo locale ou d'une URL YouTube.
- Transcription avec OpenAI Whisper.
- Découpage automatique des audios longs en blocs de 20 minutes.
- Sélection des passages avec OpenAI Responses API et sorties structurées.
- Alternative locale par scoring heuristique ou Codex CLI.
- Suivi détaillé de la progression, journaux par job et relance des traitements échoués.
- Aperçu vertical des clips depuis la page projet.
- Éditeur avec recadrage, timeline et calques image, vidéo et texte.
- Sous-titres sélectionnables, déplaçables et redimensionnables.
- Quatre modèles de sous-titres : Impact, Karaoké, Bloc et Minimal.
- Sous-titres visibles dans les aperçus et intégrés aux exports.
- Rendu MP4 local avec FFmpeg et vérification avec FFprobe.

## Architecture

```text
openai-playground/
|-- backend/
|   |-- app/
|   |   |-- core/
|   |   |-- models/
|   |   |-- providers/
|   |   |-- routers/
|   |   |-- services/
|   |   `-- utils/
|   `-- data/jobs/
|-- docs/
|-- frontend/
|   `-- src/
|-- scripts/
|-- start.command
|-- start.ps1
`-- README.md
```

### Backend

- FastAPI et Uvicorn.
- OpenAI Python SDK.
- FFmpeg et FFprobe.
- yt-dlp pour les sources YouTube.
- Stockage local des jobs et compositions.

### Frontend

- React 19.
- TypeScript.
- Vite.
- Tailwind CSS.
- React Router.
- React Icons.

## Prérequis

- Python 3.10 ou plus récent.
- Node.js et npm.
- Une clé API OpenAI.
- FFmpeg et FFprobe.
- Codex CLI uniquement pour le provider optionnel `codex_cli`.

Sous Windows, `start.ps1` peut télécharger une version portable de FFmpeg si aucun binaire n'est trouvé.

## Configuration

Crée le fichier de configuration backend :

### PowerShell

```powershell
Copy-Item backend/.env.example backend/.env
notepad backend/.env
```

### macOS ou Linux

```bash
cp backend/.env.example backend/.env
```

Ajoute ensuite la clé :

```dotenv
OPENAI_API_KEY=sk-proj-...
OPENAI_TRANSCRIPTION_MODEL=whisper-1
OPENAI_HIGHLIGHT_MODEL=gpt-5.4-mini
```

Les fichiers `.env` sont ignorés par Git. Ne publie jamais une clé API dans le dépôt.

Variables principales :

| Variable | Description |
| --- | --- |
| `OPENAI_API_KEY` | Clé utilisée pour la transcription et la sélection des highlights |
| `OPENAI_TRANSCRIPTION_MODEL` | Modèle de transcription |
| `OPENAI_HIGHLIGHT_MODEL` | Modèle utilisé par la Responses API |
| `FFMPEG_PATH` | Chemin explicite vers FFmpeg, facultatif |
| `FFPROBE_PATH` | Chemin explicite vers FFprobe, facultatif |
| `SOURCE_MAX_SECONDS` | Limite optionnelle de durée de la source |
| `DEFAULT_CLIP_COUNT` | Nombre de clips demandé par défaut |
| `DEFAULT_MIN_CLIP_SECONDS` | Durée minimale d'un clip |
| `DEFAULT_MAX_CLIP_SECONDS` | Durée maximale d'un clip |

## Démarrage rapide

### Windows

```powershell
git clone https://github.com/anisayari/openai-playground.git
cd openai-playground
Copy-Item backend/.env.example backend/.env
# Ajouter OPENAI_API_KEY dans backend/.env
.\start.ps1
```

Le script :

1. crée l'environnement Python ;
2. installe les dépendances backend et frontend ;
3. détecte ou installe FFmpeg et FFprobe ;
4. démarre l'API sur `http://127.0.0.1:8000` ;
5. démarre l'interface sur `http://127.0.0.1:5173`.

Pour éviter de réinstaller les dépendances :

```powershell
.\start.ps1 -SkipInstall
```

### macOS

```bash
git clone https://github.com/anisayari/openai-playground.git
cd openai-playground
cp backend/.env.example backend/.env
# Ajouter OPENAI_API_KEY dans backend/.env
chmod +x start.command
./start.command
```

Le lanceur macOS utilise les ports `8000` et `5173` et écrit les journaux dans `.run/`.

## Démarrage manuel

### Backend

```bash
cd backend
python -m venv .venv
```

Activation sous Windows :

```powershell
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Activation sous macOS ou Linux :

```bash
source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### Frontend

```bash
cd frontend
npm install
npm run dev -- --host 127.0.0.1 --port 5173
```

## Utilisation

1. Ouvre `http://127.0.0.1:5173`.
2. Colle une URL YouTube ou sélectionne un fichier vidéo.
3. Choisis le nombre et la durée des clips.
4. Lance l'analyse OpenAI.
5. Ouvre un projet pour prévisualiser les passages retenus.
6. Ouvre un clip dans l'éditeur.
7. Sélectionne le calque de sous-titres pour le déplacer ou le redimensionner.
8. Choisis un modèle de sous-titres et ajoute éventuellement des médias ou du texte.
9. Lance le rendu final et télécharge le MP4.

## Pipeline

```text
Source vidéo
  -> extraction audio FFmpeg
  -> transcription OpenAI
  -> fenêtres candidates
  -> classement OpenAI structuré
  -> génération des clips
  -> composition et sous-titres
  -> export MP4
```

Les artefacts sont enregistrés dans :

```text
backend/data/jobs/<job_id>/
```

Ce dossier peut contenir la source, les morceaux audio, le transcript, les compositions JSON, les médias ajoutés et les clips exportés.

## API

Une fois le backend démarré :

- API : `http://127.0.0.1:8000`
- Swagger : `http://127.0.0.1:8000/docs`
- Santé : `http://127.0.0.1:8000/health`
- Rapport détaillé : `http://127.0.0.1:8000/api/health/report`

Routes principales :

```text
POST /api/jobs/youtube
POST /api/jobs/upload
GET  /api/jobs
GET  /api/jobs/<job_id>
POST /api/jobs/<job_id>/retry
GET  /api/jobs/<job_id>/logs
GET  /api/jobs/<job_id>/transcript
GET  /api/jobs/<job_id>/clips/<clip_index>/composition
PUT  /api/jobs/<job_id>/clips/<clip_index>/composition
POST /api/jobs/<job_id>/clips/<clip_index>/render
```

## Vérifications

```bash
cd frontend
npm run lint
npm run build
```

```bash
cd backend
python -m compileall -q app
```

Le tableau de santé de l'application contrôle également OpenAI, FFmpeg, FFprobe, yt-dlp, SQLite et les routes principales.

## Dépannage

### `Module not found: Can't resolve 'react-icons/fa6'`

```bash
cd frontend
npm install
```

### FFmpeg ou FFprobe introuvable

Sous Windows, relance `start.ps1`. Tu peux aussi configurer les chemins explicitement :

```dotenv
FFMPEG_PATH=C:\chemin\vers\ffmpeg.exe
FFPROBE_PATH=C:\chemin\vers\ffprobe.exe
```

### Le backend ne démarre pas

- vérifie `backend/.env` ;
- vérifie que le port `8000` est libre ;
- consulte `backend/data/logs/backend.stderr.log`.

### Le frontend ne démarre pas

- exécute `npm install` dans `frontend/` ;
- vérifie que le port `5173` est libre ;
- consulte `backend/data/logs/frontend.stderr.log`.

## Licence

Aucune licence n'est définie pour le moment.
