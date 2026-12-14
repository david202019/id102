# IDOSR — Bot WhatsApp minimal

Bot WhatsApp (Baileys) créé de zéro, avec seulement 7 commandes, sans préfixe.

## Commandes

pfp
vi
bn8
FRG
OVG
menu
admin

Les stickers sont supprimés automatiquement, sans commande.
Le bot doit être **admin du groupe** pour bn8, FRG, OVG et la suppression des stickers.

La configuration est dans `config.js`.

## Installation sur Termux (téléphone)

```bash
pkg install -y git nodejs
git clone https://github.com/david202019/id102
cd id102
npm install
termux-wake-lock
npm run code
```

Entrer le code affiché dans WhatsApp > Appareils liés > Lier avec un numéro
de téléphone, pour le compte du bot. Entre le code tout de suite : il expire vite.

## Mise à jour

```bash
cd ~/id102
git pull
npm run code
```

Ne jamais partager le dossier `id102Session/`.
