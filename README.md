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
![Version](https://img.shields.io/badge/version-1.19.1-e01e1e?style=flat-square)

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
git clone https://github.com/david202019/id102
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

Ou directement dans le groupe, en tant que propriétaire : `reboot` — le bot se met à jour et redémarre tout seul (`att 🔄` → `Done ✅`).

## ⚙️ Fonctionnalités

- Commandes sans préfixe : réaction 🔄 à la demande, puis ✅ si la commande réussit, ❌ si elle échoue
- Suppression automatique des stickers
- Anti-suppression : tout message effacé est renvoyé par le bot
- Téléchargement de vidéos/images et de musique depuis un lien
- Gestion de groupe : expulsion, fermeture, ajout en masse, mention cachée

## 🧩 Commandes

| Commande | Rôle |
|---|---|
| `menu` | Réponse signature du bot |
| `admin` | Liste des commandes (propriétaire) |
| `pfp` | Photo de profil de la personne citée |
| `bn8` | Expulser la personne citée |
| `FRG` / `OVG` | Fermer / ouvrir le groupe |
| `stp` / `stv` | Sticker → image / vidéo |
| `VC` | Effacer le chat pour tous (sauf PDF/PPTX) |
| `rm` | Effacer le message cité pour tous |
| `rmp` | Effacer uniquement les messages du bot |
| `adm` | Promouvoir @personne admin + photo + audio |
| `SAM` / `SSAM` | Effacement automatique on / off |
| `w9` | Mention cachée de tout le groupe |
| `ndlt` / `sdlt` | Anti-suppression on / off |
| `play <lien>` | Télécharger vidéo ou image d'un lien |
| `m3 <lien>` | Musique Spotify / YouTube en audio |
| `add` | Ajouter jusqu'à 100 membres (20/min) |
| `stop` | Fermer le groupe + expulser tous les membres |
| `reboot` | Mise à jour + redémarrage (propriétaire) |

## 🔐 Sécurité

- Ne partage **jamais** le dossier `id102Session/` : c'est la clé de liaison du bot.
- `cookies.txt` (optionnel, pour Instagram) reste local et ignoré par Git.
- Une seule instance par numéro. Le bot doit être **admin du groupe** pour expulser, ajouter ou effacer les messages des autres.

## 🛠️ Stack

`Node.js` · `JavaScript` · `Baileys` · `yt-dlp` · `gallery-dl` · `ffmpeg`

## ⚠️ Avertissement

Bot non officiel, à usage personnel. L'utilisation de bots WhatsApp non officiels peut entraîner le bannissement du numéro. Utilise-le à tes risques, sans spam.

---

<div align="center">

`s7_osly` — Instagram : [@s7_osly](https://instagram.com/s7_osly)

</div>
