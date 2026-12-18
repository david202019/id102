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
![Version](https://img.shields.io/badge/version-1.22.0-e01e1e?style=flat-square)

**Bot WhatsApp personnel, léger et rapide.** Commandes sans préfixe, liaison par code d'appairage, pensé pour tourner 24/7 sur un téléphone (Termux) ou un PC.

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
- Conversation avec le bot : `psps <question>` démarre, puis répondre (citer) à la réponse du bot continue la conversation avec le contexte, sans réécrire `psps` ; le bot cite chaque question et répond en darija latine via Groq

## 🧩 Commandes

Toutes les commandes s'écrivent sans préfixe. Les réponses du bot dans WhatsApp sont en darija latine.

| Commande | Explication |
|---|---|
| `menu` | Affiche la liste des commandes publiques |
| `admin` | Affiche les commandes du bot et la section réservée au propriétaire |
| `mfhmtx` | Explique le rôle de chaque commande en darija latine |
| `psps <question>` | Démarre une conversation avec le bot ; ensuite, répondre (citer) à sa réponse continue la conversation avec le contexte, sans réécrire `psps`. Réponse courte en darija latine via Groq (`openai/gpt-oss-20b`), avec un court délai anti-spam entre deux questions |
| `pfp` | En répondant à un message, envoie la photo de profil de son auteur |
| `kick` | En répondant à un message, expulse son auteur du groupe |
| `close` | Ferme le groupe : seuls les administrateurs peuvent écrire |
| `open` | Ouvre le groupe : tous les membres peuvent écrire |
| `img` | Convertit le sticker cité, ou le dernier sticker reçu, en image |
| `vid` | Convertit le sticker cité, ou le dernier sticker reçu, en vidéo |
| `wipe` | Efface pour tout le monde les messages connus du bot, sauf les PDF et PPTX |
| `del` | En répondant à un message, l'efface pour tout le monde |
| `delmine` | Efface pour tout le monde uniquement les messages envoyés par le bot |
| `promote` | Promeut la personne mentionnée administrateur, puis envoie sa photo et l'audio |
| `lock` | Active l'effacement automatique de tous les messages du groupe |
| `unlock` | Désactive l'effacement automatique activé par `lock` |
| `tagall` | Mentionne tous les membres du groupe sans afficher leurs noms |
| `antidelete` | Active la republication des messages effacés pour tout le monde |
| `antideleteoff` | Désactive l'anti-suppression |
| `play <lien>` | Télécharge la vidéo ou l'image du lien et l'envoie dans la discussion |
| `music <lien>` | Télécharge la musique du lien et l'envoie en audio |
| `add` | Ajoute jusqu'à 100 membres, un numéro par ligne après la commande |
| `stop` | Propriétaire uniquement : ferme le groupe et expulse les membres |
| `reboot` | Propriétaire uniquement : met à jour le bot et le redémarre |

## 🔐 Sécurité

- Ne partage **jamais** le dossier `id102Session/` : c'est la clé de liaison du bot.
- `cookies.txt` (optionnel, pour Instagram) reste local et ignoré par Git.
- Clé Groq pour `psps` : créer une clé sur [console.groq.com](https://console.groq.com), puis la mettre **uniquement en local** dans un fichier `groq-key.txt` à la racine du bot (une seule ligne, ignoré par Git) ou dans la variable d'environnement `GROQ_API_KEY`. Ne jamais l'envoyer dans un chat ni la publier sur GitHub. Sans clé, le bot répond simplement que la fonction n'est pas configurée.
- Une seule instance par numéro. Le bot doit être **admin du groupe** pour expulser, ajouter ou effacer les messages des autres.

## 🛠️ Stack

`Node.js` · `JavaScript` · `Baileys` · `Groq` · `yt-dlp` · `gallery-dl` · `ffmpeg`

## ⚠️ Avertissement

Bot non officiel, à usage personnel. L'utilisation de bots WhatsApp non officiels peut entraîner le bannissement du numéro. Utilise-le à tes risques, sans spam.

---

<div align="center">

`s7_osly` — Instagram : [@s7_osly](https://instagram.com/s7_osly)

</div>
