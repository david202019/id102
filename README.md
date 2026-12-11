# IDOSR — Bot WhatsApp minimal

Bot WhatsApp (Baileys) créé de zéro, avec seulement 7 commandes.

## Commandes

| Commande | Qui | Effet |
|---|---|---|
| `.pfp` | tout le monde | Répondre au message de quelqu'un : envoie sa photo de profil dans le groupe |
| `.viewonce` | tout le monde | Répondre à une photo/vidéo vue une fois : la renvoie normalement (marche seulement si le média n'a pas été ouvert et que le bot était en ligne quand il a été envoyé) |
| `.hh` | admins + propriétaire | Répondre au message de quelqu'un : l'expulse du groupe |
| `.hhh` | admins + propriétaire | Ferme le groupe (seuls les admins peuvent écrire) |
| `.lkossan 7l lbab` | admins + propriétaire | Ouvre le groupe (tout le monde peut écrire) |
| `.menu` | tout le monde | Répond : سير تحوا او9 |
| `.admin` | tout le monde | Affiche le menu des commandes |

Le bot doit être **admin du groupe** pour `.hh`, `.hhh` et `.lkossan`.
Propriétaire : `212632739490` — numéro de liaison (test WhatsApp normal) : `212722763020` (voir `config.js`).

## Installation sur Termux (téléphone)

```bash
pkg install -y git nodejs
git clone https://github.com/david202019/id102
cd id102
npm install
termux-wake-lock
npm run code
```

Entrer le code affiché dans WhatsApp > Appareils liés > Lier avec un numéro de téléphone, pour le compte `212722763020` (0722763020). Entre le code tout de suite (en quelques secondes) : il expire vite. Avant ça, vérifie que le compte WhatsApp du téléphone est bien `212722763020` (WhatsApp > Paramètres > profil) : si c'est un autre numéro, WhatsApp refuse le code avec « Couldn't link device ».

### Si le code est toujours refusé : liaison par QR

```bash
cd ~/id102
git pull
npm install
rm -rf id102Session
npm run qr
```

Un QR s'affiche dans Termux. Scanne-le avec WhatsApp > Appareils liés > Lier un appareil. Si le QR est sur le même téléphone, fais une capture d'écran du QR puis choisis-la depuis la galerie dans l'écran de scan de WhatsApp.

Après la liaison, pour garder le bot en marche :

```bash
npm i -g pm2 && pm2 start index.js && pm2 save
```

## Mise à jour

```bash
cd ~/id102
git pull
npm run code
```

Pas besoin de nouveau code d'appairage après une mise à jour, sauf si WhatsApp déconnecte la session (erreur 401) : dans ce cas le bot sauvegarde l'ancienne session et demande un nouveau code.

## Données

`npm install` télécharge environ 100 Mo une seule fois. `git pull` ensuite ne télécharge que quelques Ko.
Ne jamais partager le dossier `id102Session/` : il contient les identifiants de connexion WhatsApp.
