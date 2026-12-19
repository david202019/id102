<div align="center">

```text
 ███████╗███████╗       ██████╗ ███████╗██╗  ██╗   ██╗
 ██╔════╝╚════██║      ██╔═══██╗██╔════╝██║  ╚██╗ ██╔╝
 ███████╗    ██╔╝█████╗██║   ██║███████╗██║   ╚████╔╝
 ╚════██║   ██╔╝ ╚════╝██║   ██║╚════██║██║    ╚██╔╝
 ███████║   ██║        ╚██████╔╝███████║███████╗██║
 ╚══════╝   ╚═╝         ╚═════╝ ╚══════╝╚══════╝╚═╝
              WhatsApp Bot
```

<img src="assets/s7_osly.png" width="420" alt="s7_osly" />

![Node](https://img.shields.io/badge/Node-%3E%3D20-e01e1e?style=flat-square&logo=node.js&logoColor=white)
![Baileys](https://img.shields.io/badge/Baileys-7.2.1-e01e1e?style=flat-square)
![Platform](https://img.shields.io/badge/Termux%20%7C%20Linux%20%7C%20Windows-e01e1e?style=flat-square)
![Version](https://img.shields.io/badge/version-1.25.0-e01e1e?style=flat-square)

**Bot WhatsApp personnel, léger et rapide.** Commandes sans préfixe, liaison par code d'appairage, gestion de groupe, téléchargements et assistant IA `psps` avec vision, pensé pour tourner 24/7 sur un téléphone (Termux) ou un PC.

Instagram : [@s7_osly](https://instagram.com/s7_osly)

</div>

## 🚀 Étapes de déploiement

### Étape 1 : Fork le dépôt

Clique sur **Fork** en haut de cette page pour copier le dépôt sur ton compte GitHub.

### Étape 2 : Installer les prérequis

```bash
pkg install -y git nodejs ffmpeg
# yt-dlp/gallery-dl : version système si présente, sinon binaires
# autonomes téléchargés automatiquement dans ./bin au premier usage
# (hébergement sans root, ex. Wispbyte)
```

### Étape 3 : Cloner et installer

```bash
git clone https://github.com/oussamalahdily/id102
cd id102
npm install
```

### Étape 4 : Lancer et lier

```bash
termux-wake-lock
npm run code
```

> Entre le code d'appairage tout de suite dans WhatsApp → **Appareils liés** → **Lier avec un numéro de téléphone**. Il expire vite.

## 🔄 Mise à jour

```bash
cd ~/id102 && git pull && npm run code
```

Ou directement dans le groupe, en tant que propriétaire : `reboot` — le bot se met à jour et redémarre tout seul (`tsna 🔄` → `salina ✅`).

## ⚙️ Fonctionnalités

- Commandes sans préfixe : réaction 🔄 à la demande, puis ✅ si la commande réussit, ❌ si elle échoue
- Suppression automatique des stickers
- Anti-suppression : tout message effacé est renvoyé par le bot
- Téléchargement de vidéos/images et de musique depuis un lien
- Gestion de groupe : expulsion, fermeture, ajout en masse, mention cachée
- En discussion privée, seul le propriétaire peut parler au bot : tout autre expéditeur est bloqué immédiatement, sans réponse
- Conversation avec le bot : `psps <question>` démarre, puis répondre (citer) à la réponse du bot continue la conversation avec le contexte, sans réécrire `psps` ; le bot cite chaque question et répond en darija latine via plusieurs API IA en rotation (Groq, Gemini, OpenRouter, Mistral, Cerebras), avec repli automatique si l'une échoue ou atteint sa limite. Vision : une image avec la légende `psps ...`, ou répondre (citer) à une image avec `psps <question>` ou simplement la question, et le bot lit le texte et le contenu de l'image puis répond en darija latine (Gemini vision d'abord, Groq vision `meta-llama/llama-4-scout-17b-16e-instruct` en repli, image de 8 MB maximum) ; répondre ensuite à sa réponse continue la conversation

## 🧩 Commandes

Toutes les commandes s'écrivent sans préfixe. Les réponses du bot dans WhatsApp sont en darija latine.

### `menu` — liste publique

`menu` affiche les commandes publiques : `menu`, `admin`, `pfp`, `kick`, `close`, `open`, `img`, `vid`, `vts`, `wipe`, `del`, `delmine`, `lock`, `unlock`, `antidelete`, `antideleteoff`, `play`, `music`, `mfhmtx` et `psps`. Leur rôle exact est expliqué en français dans le tableau ci-dessous.

### `admin` — section du propriétaire

`admin` affiche uniquement les commandes du propriétaire : `promote`, `reboot`, `tagall`, `stop`, `promote` et `add`. Leur rôle exact est expliqué en français dans le tableau ci-dessous.

### Explication de chaque commande

| Commande | Explication |
|---|---|
| `menu` | Affiche la liste publique des commandes ci-dessus |
| `admin` | Affiche uniquement la section du propriétaire ci-dessus |
| `mfhmtx` | Explique le rôle de chaque commande en darija latine |
| `psps <question>` | Pose une question au bot ; voir la section dédiée ci-dessous |
| `pfp` | En répondant à un message, envoie la photo de profil de son auteur |
| `kick` | En répondant à un message, expulse son auteur du groupe |
| `close` | Ferme le groupe : seuls les administrateurs peuvent écrire |
| `open` | Ouvre le groupe : tous les membres peuvent écrire |
| `img` | Convertit le sticker cité, ou le dernier sticker reçu, en image |
| `vid` | Convertit le sticker cité, ou le dernier sticker reçu, en vidéo |
| `vts` | Convertit une vidéo (envoyée avec la légende `vts` ou citée) en sticker avec son, jusqu'à 20 secondes, avec le son d'origine de la vidéo |
| `wipe` | Efface pour tout le monde les messages connus du bot, sauf les PDF et PPTX |
| `del` | En répondant à un message, l'efface pour tout le monde |
| `delmine` | Efface pour tout le monde uniquement les messages envoyés par le bot |
| `promote` | Promeut la personne mentionnée administrateur, puis envoie sa photo et l'audio |
| `lock` | Active l'effacement automatique de tous les messages du groupe |
| `unlock` | Désactive l'effacement automatique activé par `lock` |
| `tagall` | Mentionne tous les membres du groupe sans afficher leurs noms, avec le message `lol` |
| `antidelete` | Active la republication des messages effacés pour tout le monde |
| `antideleteoff` | Désactive l'anti-suppression |
| `play <lien>` | Télécharge la vidéo ou l'image du lien et l'envoie dans la discussion |
| `music <lien>` | Télécharge la musique du lien et l'envoie en audio |
| `reboot` | Propriétaire uniquement : met à jour le bot (`git pull`) et le redémarre |
| `stop` | Propriétaire uniquement : ferme le groupe et expulse les membres, sauf le propriétaire et le bot |
| `add` | Ajoute jusqu'à 100 membres, un numéro par ligne après la commande |
| `profile <numéro>` | Propriétaire uniquement, en privé : envoie la photo de profil WhatsApp du numéro (avec indicatif pays) et son statut, s'ils sont visibles |
| `insta <lien ou username>` | Propriétaire uniquement, en privé : envoie la photo de profil Instagram du compte indiqué |

## 🤖 `psps` — assistant IA avec vision

- **Démarrer** : `psps <question>` une seule fois au début. Le bot cite la question et répond en darija latine.
- **Continuer** : répondre (citer) à la réponse du bot suffit pour poursuivre la conversation avec le contexte, sans réécrire `psps`. Le bot cite chaque nouveau message, et ainsi de suite.
- **Plusieurs API en rotation** : Groq (`openai/gpt-oss-20b`), Gemini (`gemini-3.5-flash-lite`), OpenRouter (`openrouter/free`), Mistral (`mistral-small-latest`) et Cerebras (`gpt-oss-120b`) se relaient à chaque question pour varier les réponses. Si un fournisseur échoue ou atteint sa limite (429), le bot essaie automatiquement le suivant. Une seule clé suffit pour démarrer ; les clés restent locales, voir la section Sécurité.
- **Vision** : envoyer une image avec la légende `psps <question>` (ou `psps` seul pour la décrire et la lire), ou répondre (citer) à une image avec `psps <question>` ou simplement la question. Le bot télécharge l'image via Baileys, lit le texte et le contenu, puis répond en darija latine. Gemini vision d'abord, Groq vision (`meta-llama/llama-4-scout-17b-16e-instruct`) en repli, image de 8 MB maximum. Répondre ensuite à sa réponse continue la conversation avec le contexte.
- **Identité** : le bot ne met ni nom ni version dans ses réponses. À la question « chkoun nta » / « chno smiytek », il répond exactement `diha f krk` (ou `ديها فكرك` si la question est en arabe).
- **Heure locale** : une question sur l'heure actuelle est répondue directement, sans appel API.
- Court délai anti-spam entre deux questions.

## 🔐 Sécurité

- Ne partage **jamais** le dossier `id102Session/` : c'est la clé de liaison du bot.
- `cookies.txt` (optionnel, pour Instagram) reste local et ignoré par Git.
- Clés IA pour `psps` (une seule suffit, plus il y en a plus les réponses varient et moins on tombe sur une limite) : mettre chaque clé **uniquement en local**, une seule ligne dans le fichier correspondant à la racine du bot (tous ignorés par Git), ou dans la variable d'environnement indiquée. Ne jamais les envoyer dans un chat ni les publier sur GitHub. Sans aucune clé, le bot répond simplement que la fonction n'est pas configurée.
  - Groq (gratuit, sans carte) : clé sur [console.groq.com](https://console.groq.com) → `groq-key.txt` ou `GROQ_API_KEY`
  - Gemini (palier gratuit Google AI Studio) : clé sur [aistudio.google.com](https://aistudio.google.com) → `gemini-key.txt` ou `GEMINI_API_KEY` (modèle modifiable via `GEMINI_MODEL`)
  - OpenRouter (modèles `:free` gratuits, 50 requêtes/jour sans achat) : clé sur [openrouter.ai](https://openrouter.ai) → `openrouter-key.txt` ou `OPENROUTER_API_KEY` (modèle via `OPENROUTER_MODEL`)
  - Mistral (API payante à l'usage, pas de palier gratuit API) : clé sur [console.mistral.ai](https://console.mistral.ai) → `mistral-key.txt` ou `MISTRAL_API_KEY`
  - Cerebras (essai payant/crédit temporaire) : clé sur [cloud.cerebras.ai](https://cloud.cerebras.ai) → `cerebras-key.txt` ou `CEREBRAS_API_KEY`
- Une seule instance par numéro. Le bot doit être **admin du groupe** pour expulser, ajouter ou effacer les messages des autres.

## 🛠️ Stack

`Node.js` · `JavaScript` · `Baileys` · `Groq` · `Gemini` · `OpenRouter` · `Mistral` · `Cerebras` · `yt-dlp` · `gallery-dl` · `ffmpeg`

## ⚠️ Avertissement

Bot non officiel, à usage personnel. L'utilisation de bots WhatsApp non officiels peut entraîner le bannissement du numéro. Utilise-le à tes risques, sans spam.

---

<div align="center">

`s7_osly` — Instagram : [@s7_osly](https://instagram.com/s7_osly)

</div>
