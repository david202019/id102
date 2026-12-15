# IDOSR — Bot WhatsApp minimal

Bot WhatsApp (Baileys) créé de zéro, commandes sans préfixe.
Liaison normale par code d'appairage uniquement, sans QR.

## Commandes

pfp
vi
bn8
FRG
OVG
stp
stv
VC
rm
adm
SAM
SSAM
w9
ndlt
sdlt
play
m3
reboot
stop
add
rmp
menu
admin

stp convertit le dernier sticker reçu (ou le sticker cité) en image.
stv convertit le dernier sticker reçu (ou le sticker cité), avec ou sans
son, en vidéo. La conversion utilise ffmpeg dans Termux
(`pkg install ffmpeg` une fois).

Quand une commande est exécutée, le bot réagit 🆔 au message de la
commande, sans réponse et sans expliquer ce qu'il a fait.
Pour VC et rm, il réagit seulement ✔️.

VC efface tout le chat pour tout le monde, sauf les fichiers PDF et PPTX.
Propriétaire ou admin du groupe uniquement, et le bot doit être admin du
groupe pour effacer les messages des autres. VC ne peut effacer que les
messages reçus pendant que le bot tournait (cache local), et WhatsApp
peut refuser les messages trop anciens.

rm efface le message cité pour tout le monde, des deux côtés.
Propriétaire ou admin du groupe uniquement, et le bot doit être admin du
groupe pour effacer le message de quelqu'un d'autre.

adm @personne promeut la personne taguée admin du groupe, puis envoie sa
photo de profil avec l'audio du propriétaire (media-adm.js).
Propriétaire ou admin du groupe uniquement, bot admin requis.

SAM active, dans le groupe, l'effacement automatique pour tout le monde
de tout message ou sticker reçu, de n'importe qui. SSAM l'arrête.
Propriétaire ou admin du groupe uniquement, bot admin requis. L'état est
gardé sur disque et survit aux redémarrages.

w9 tague tout le groupe en caché : le message envoyé ne montre aucun @,
mais tous les membres reçoivent la mention.
Propriétaire ou admin du groupe uniquement.

ndlt active, sdlt arrête l'anti-suppression dans le chat : WhatsApp ne permet pas
d'empêcher un expéditeur d'effacer son message pour tout le monde, donc
le bot garde une copie des messages, photos, vidéos, audios et stickers
reçus pendant que ndlt est actif et renvoie le contenu dès qu'il est
effacé, en taguant l'expéditeur avec « مسحتيه هانا رجعتو ههه ».
Propriétaire ou admin du groupe uniquement. Les messages reçus avant
l'activation ne sont pas en cache.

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
