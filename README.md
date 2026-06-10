# Open Studio

Open Studio est un playground OpenAI local entièrement en TypeScript. Il réunit
le chat, la conversation vocale, la génération d’images et l’édition au masque
dans une seule interface responsive.

## Fonctionnalités

### Chat

- réponses progressives avec la Responses API ;
- conversations multi-tours avec conservation du contexte ;
- rendu Markdown et GitHub Flavored Markdown ;
- modèle et instructions personnalisables.

### Voix

- enregistrement push-to-talk depuis le navigateur ;
- transcription avec `gpt-4o-transcribe` ;
- réponse conversationnelle avec le modèle configuré ;
- synthèse avec `gpt-4o-mini-tts` ;
- plusieurs voix intégrées, dont `marin`, `cedar` et `coral`.

La voix entendue dans l’application est générée par intelligence artificielle.

### GPT Image 2

- génération et édition avec `gpt-image-2` ;
- masque au pinceau pour modifier une zone précise ;
- qualité `auto`, `low`, `medium` ou `high` ;
- sortie PNG, JPEG ou WebP ;
- compression réglable pour JPEG et WebP ;
- fond automatique ou opaque ;
- téléchargement du résultat dans le format sélectionné.

Résolutions proposées :

- 1024 x 1024, 1536 x 1024 et 1024 x 1536 ;
- formats 16:9 et 9:16 ;
- carré, paysage et portrait 2K ;
- QHD paysage et vertical ;
- 3840 x 2160 et 2160 x 3840 ;
- dimensions personnalisées.

Les dimensions personnalisées suivent les contraintes actuelles de GPT Image 2 :

- largeur et hauteur multiples de 16 ;
- côté maximal de 3840 px ;
- ratio compris entre 1:3 et 3:1 ;
- entre 655 360 et 8 294 400 pixels au total.

Les images dépassant 2560 x 1440 sont considérées comme expérimentales par
l’API. Consultez la
[documentation OpenAI sur la génération d’images](https://developers.openai.com/api/docs/guides/image-generation)
pour les limites à jour.

## Architecture

```text
src/              Interface React et éditeur d’image
server/           API Express et intégration OpenAI
vite.config.ts    Développement local et proxy API
legacy-video-playground/
                  Ancien workflow local de création vidéo
```

Le front est construit avec React, Vite, Framer Motion et Lucide. Le serveur
Express utilise le SDK officiel `openai`.

L’application vidéo qui se trouvait auparavant à la racine du dépôt est
conservée dans `legacy-video-playground/` avec son historique Git.

## Prérequis

- Node.js 22 ou plus récent ;
- npm ;
- une clé API OpenAI avec accès aux modèles utilisés.

L’utilisation des API OpenAI peut entraîner des frais sur votre compte.

## Installation

```powershell
git clone https://github.com/anisayari/openai-playground.git
cd openai-playground
npm install
npm run dev
```

Ouvrez ensuite [http://localhost:5173](http://localhost:5173).

## Configuration de la clé API

Deux méthodes sont disponibles.

### Depuis l’interface

Ouvrez **Réglages**, saisissez la clé puis cliquez sur **Tester et activer**.

La clé est envoyée au serveur local, testée auprès d’OpenAI puis conservée
uniquement en mémoire. Elle n’est ni écrite dans le dépôt, ni renvoyée au
navigateur pendant les requêtes. Elle disparaît au redémarrage du serveur.

### Depuis un fichier `.env`

```powershell
Copy-Item .env.example .env
```

Puis définissez :

```dotenv
OPENAI_API_KEY=sk-proj-...
PORT=8787
```

Les fichiers `.env` sont ignorés par Git.

## Commandes

```powershell
npm run dev      # front Vite + API Express
npm run build    # vérification TypeScript + build du front
npm start        # serveur de production locale
npm audit        # audit des dépendances
```

Après `npm run build` puis `npm start`, l’application est disponible sur
[http://127.0.0.1:8787](http://127.0.0.1:8787).

## Sécurité

Cette application est conçue pour un usage local :

- le serveur écoute uniquement sur `127.0.0.1` ;
- la clé saisie dans l’interface reste en mémoire serveur ;
- le cookie de session est HTTP-only et `SameSite=Strict` ;
- les fichiers audio et image sont traités en mémoire ;
- aucun secret ne doit être commité.
