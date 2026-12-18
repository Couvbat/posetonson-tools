# Pose ton son : boîte à outils

Un script Tampermonkey pour [Pose ton son](https://posetonson.com/jeu). Il ajoute un bouton 🧰
en haut à droite, juste à côté du téléphone du jeu (sur la carte comme en teuf), qui ouvre la
boîte à outils. Si le jeu n'affiche pas de téléphone, le bouton flotte en haut au centre.
Le panneau se déplace en le tirant par son titre et garde sa place ; un double-clic sur le
titre le remet à sa place.

Les douze outils sont rangés en quatre rubriques : **Mon mur** (Branchement, Meilleur stack, Achats, Classement, Devis),
**Ma teuf** (Styles, Buvette, Météo), **Trouver un spot** (Spots, Oasis, Zones) et **Veille**.
Chaque outil dit en une phrase ce qu'il fait, puis donne sa réponse d'abord, en phrases avec
leur raison ; les tableaux complets sont repliés en dessous, et « Comment ça marche ? »
explique le calcul.

Le script **lit et calcule, il ne joue jamais à ta place**. Il n'utilise que des requêtes
de lecture du jeu : réglages, spots, préparation, devis, météo, vérification d'un point.
Il ne lance aucune analyse, aucune teuf, aucun achat, et ne répond à aucun moment de teuf.
Ses requêtes au jeu passent toutes par une file, espacées d'une demi-seconde.

**Pas développeur ?** Suis le **[guide pas à pas](GUIDE.md)** : de l'installation à la carte
Oasis partagée avec le groupe.

## Installer

1. Installe l'extension [Tampermonkey](https://www.tampermonkey.net/) : depuis le Chrome
   Web Store pour Chrome, depuis addons.mozilla.org pour Firefox et Zen.
2. **Chrome seulement** : ouvre `chrome://extensions`, clique sur « Détails » de
   Tampermonkey et active **Autoriser les scripts utilisateur**. Si l'option n'existe pas,
   active le **mode développeur** en haut à droite. Firefox et Zen n'ont pas cette étape.
3. **Ouvre ce lien** : [installer le script](https://raw.githubusercontent.com/Couvbat/posetonson-tools/main/pose-ton-son-tools.user.js). Tampermonkey affiche une page
   d'installation : clique sur « Installer ».
4. Recharge la page du jeu. La première fois qu'il cherche des oasis, Tampermonkey te
   demande d'autoriser l'accès aux serveurs OpenStreetMap : accepte.

Installé par ce lien, le script **se met à jour tout seul** : Tampermonkey vérifie une fois
par jour. Si tu l'avais importé depuis un fichier, supprime-le du tableau de bord
Tampermonkey et réinstalle-le par le lien : tes réglages sont gardés par le site, pas par le script.

### Garder les analyses d'Oasis

Chaque case de la grille (0,25°, environ 28 × 19 km) analysée par Oasis est téléchargée
depuis OpenStreetMap, ce qui prend une quarantaine de secondes. Sans rien installer, elle
reste 60 jours dans le navigateur. Pour la garder pour de bon :

- **Avec le groupe** : mets l'adresse et la clé du serveur du groupe dans Oasis →
  « Analyses partagées avec le groupe », puis « Tester ». Ce que l'un analyse s'affiche chez tous. Pour
  héberger ce serveur sur un NAS, voir [nas/README.md](nas/README.md).
- **Sur ton PC seulement** : installe [Node.js](https://nodejs.org/) (version 20 ou plus),
  télécharge ce dépôt, puis lance dans son dossier :

  ```powershell
  node serveur-grille.js
  ```

  Laisse la fenêtre ouverte pendant que tu joues : chaque case est enregistrée dans
  `grille/`, à côté du script. Les cases de ce dossier s'envoient ensuite au serveur du
  groupe avec `node serveur-grille.js envoyer <adresse> <clé>`.

## Les onglets

| Onglet | Ce qu'il fait |
|---|---|
| **Devis** | Demande au jeu le devis de plusieurs variantes d'une teuf sur un spot : murs, durées, avec ou sans annonce sur ton infoline. Pour chacune, le public attendu, le coût et le **gain prévu** : public × ce que chaque personne a donné dans tes teufs passées, moins le coût, avec une fourchette (ta teuf la moins et la plus généreuse ; jamais moins que la PAF minimale du jeu). Le jeu ne montre que tes 3 dernières teufs : le script garde chacune de celles qu'il voit, et la prévision s'affine avec le temps. La teuf conseillée est celle qui rapporte le plus, sauf si le jeu la refuse (camion trop chargé…). Seuls les dons sont comptés, pas la buvette. 12 devis au maximum par clic. |
| **Styles** | Pour un spot et une durée, demande au jeu la note de musique de chaque style de ton bac joué seul (jusqu'à 14), puis des combinaisons des 3 meilleurs. Tableau de la note, de la part du public touché, de la part en boucle et des heures de musique disponibles. Sur un spot testé, un seul style bien choisi faisait passer la note de 51 à 85 ; les mélanges la font baisser, et un style trop court baisse sur une longue teuf. La note compte dans celle de la teuf, pas dans le public attendu. Environ 20 devis, 10 secondes. |
| **Buvette** | Prend le public attendu d'un devis (avec ou sans annonce) et le compare au stock de ton stand : chaque personne présente fait 1,5 tentative d'achat par heure, 2 boissons au plus, tous stands confondus (réglages du jeu). Dit si ça suffit, vérifie tes prix (les PNJ n'achètent plus rien à 5 fois le prix de gros, le jeu conseille 2 fois) et rappelle que seul un Grand Comptoir vend les produits en plus. |
| **Branchement** | Pour un mur de ton garage, un mur du terrain de ton sound ou le mur de ta teuf (en montage ou en cours), cherche le câblage qui joue le plus fort à 10 m, avec le calcul du jeu lui-même (il retrouve le niveau que le jeu annonce pour ton mur) : quels caissons sur quel canal, en série ou non, la voie de chaque canal, les coupures du processeur dans leur zone verte, et le courant : chaque appareil (amplis, lumières, platines, table, processeur) sur un groupe et une prise, avec les multiprises qu'il faut, sur le moins de groupes possible sous leur charge conseillée de 80 %. Les lumières allumées passent avant les décibels (elles comptent dans le confort de la teuf : fumée +0,1, lumières jusqu'à +0,2 selon leur prix) ; une lumière qu'aucun groupe ne porte sous 80 % reste débranchée, et l'onglet dit quelle taille de groupe il lui faudrait. Un groupe inutile est laissé éteint (moins de bruit, moins d'essence). Compare ton câblage, le « Brancher tout » du jeu en prudent et à fond, ton câblage avec seulement le processeur réglé, et le meilleur trouvé en prudent et à fond. En prudent, il refuse tout caisson poussé ; il refuse toujours un groupe au-delà de 80 % (risque de coupure selon le jeu), une coupure de courant, un ampli en protection et un mur sans grave ou sans aigu. La note du mur compte aussi : 10 points valent 1 dB, il ne la salit pas pour un dixième de dB. « Appliquer » sous un résultat l'enregistre sur ton mur, après un second clic de confirmation : seul le câblage change, comme quand le jeu enregistre depuis « Ton terrain », le terrain du sound ou le Montage de la teuf. Le script relit le mur juste avant et refuse s'il a changé depuis la recherche (et, pour ton garage, si tu as des modifications non enregistrées de ce mur dans l'éditeur). Pour un mur de sound, il compte l'atelier de tous les membres. Ton câblage d'avant est gardé, « Remettre le câblage d'avant » le restaure. Tu peux aussi reporter les lignes « à changer » à la main dans « Brancher ». 6, 15 ou 40 secondes de recherche. Si le câblage conseillé laisse des **amplis trop justes** (« ampli juste » : leurs caissons reçoivent moins que ce qu'ils encaissent), il dit quel ampli acheter pour régler ça : les 3 meilleurs à ton niveau, avec leur prix, le gain mesuré mur réglé avant et après (« pas plus fort » si l'ampli fait seulement taire l'alerte) et ce qui reste trop juste après. Un bouton ouvre Achats sur les amplis. |
| **Meilleur stack** | Construit, à partir de rien et avec le matériel de ton garage (caissons avec leurs HP, amplis, processeur, groupe, locations en cours comprises), le mur qui joue le plus fort dans chaque véhicule que tu peux prendre : les tiens (sauf ceux que tu as prêtés), ceux que tu peux louer avec tes permis, et chacun avec une remorque, à toi ou louée (règles du jeu : remorque derrière un fourgon ou un porteur, permis BE, C1E ou CE selon le poids). Il part de tout le matériel, retire ce qui coûte le moins de dB pour la place libérée jusqu'à ce que ça rentre, puis retire ce qui ne sert à rien et rajoute ce qui fait gagner. Chaque mur est branché par le « Brancher tout » du jeu (prudent) et mesuré par son calcul ; puis les meilleurs, le meilleur de chaque véhicule, le matériel de tes propres murs (et de ta teuf) et chacun avec ton processeur sont **réglés comme le fait Branchement** (prudent), et c'est ce niveau qui les classe : celui que le jeu affiche une fois le mur câblé ainsi (un processeur réglé gagne souvent 1 dB sur « Brancher tout »). Le chargement (poids, volume, taille des soutes) est vérifié par le jeu lui-même, avec la place de la table de mixage et de deux platines de ton garage. Les caissons sont posés en rangées collées et centrées, le grave en bas. La réponse : le plus fort au moins cher, et le plus fort avec tes propres véhicules ; puis un tableau d'un véhicule par ligne (dB, location par jour, chargement). Une ligne s'ouvre sur le contenu du mur et **« Créer ce mur dans ton garage »** : après un second clic de confirmation, un nouveau mur câblé est ajouté à ton garage, sans toucher aux autres ; tu y poses ensuite platines, table, stand et lumières dans « Ton terrain ». Rien n'est acheté ni loué. Environ 30 secondes. |
| **Achats** | Pour un mur de ton garage, de ton sound ou de ta teuf, essaie chaque achat possible sur le mur : un caisson de plus d'un modèle déjà là (sur sa colonne la plus courte), un caisson de chaque modèle en vente (dans une colonne à droite), tous les caissons d'un modèle remplacés par un autre de la même famille, ou les mêmes avec d'autres haut-parleurs (tous ceux qui se montent, ceux du plan comme les « hors plan » : seuls les HP sont payés), un ampli ou un groupe de plus, un ampli ou le processeur remplacés. Chaque variante est d'abord branchée par le « Brancher tout » du jeu (prudent) et mesurée par son calcul, pour trier. Puis les meilleures (par gain, par dB pour 1 000 galettes, et celles du conseil) sont **réglées comme le fait Branchement** et comparées au mur réglé de la même façon (ou à son câblage s'il est plus fort) : c'est ce gain qui est affiché, celui que le jeu montrera une fois le mur rebranché. Le « Brancher tout » seul se trompe d'un dB dans les deux sens (sur un vrai mur, un ampli de plus annoncé à +0,2 dB n'apportait rien une fois réglé) : ce qui n'a pas été réglé est marqué « estimé », ce qui n'apporte rien une fois réglé est retiré, et le conseil ne cite que des gains réglés. Deux tableaux : le plus de dB pour 1 000 galettes, et le plus gros gain, dans ton budget (tes galettes par défaut). Les prix sont ceux du magasin du jeu ; ce que ton garage a déjà en plus de ce mur n'est pas payé. Ce qui demande un niveau plus haut que le tien est caché (une case l'affiche, avec le niveau). Une colonne signale ce que l'achat ferait apparaître (ampli juste, caisson débranché…). **Rien n'est acheté ni modifié** : tu achètes dans le jeu, puis « Branchement » trouve le meilleur câblage. Les gains se mesurent un par un et ne s'additionnent pas forcément. En dessous, pour chaque caisson du mur, **le meilleur HP de grave** : tous ceux qui se montent, avec la fiche que le garage du jeu leur donne (sensibilité, perte « hors plan », puissance, impédance) et leur niveau max. Le jeu plafonne ce qu'un HP changé rapporte (+2,5 dB au plus sur la fiche) : plusieurs HP finissent au même niveau, le moins cher passe devant. Un caisson rééquipé plus fort demande le niveau de ce qu'il devient : Achats le compte (un achat au-dessus de ton niveau est caché) et le tableau le marque. Environ une minute. |
| **Classement** | Toutes les variantes de caissons du jeu : chaque caisson avec chaque HP de grave qui s'y monte (près de 500), d'après la fiche du garage du jeu. Trois mesures, triables : le niveau max, les dB pour 1 000 galettes (ce que joueraient 1 000 g de ce caisson : deux caissons identiques font +3 dB) et les dB pour 100 kg (pour le camion). Le niveau qu'il faut pour l'acheter est affiché, et ce qui est au-dessus du tien est pâli. Par défaut, seules la meilleure variante et l'origine de chaque caisson sont montrées ; une case montre tout. Refait à chaque ouverture depuis le catalogue du jeu : un nouveau caisson ou une fiche modifiée y apparaît tout seul. Ne compte ni les amplis ni l'équilibre du mur : « Achats » mesure le vrai gain sur ton mur. |
| **Mes spots** | Tous tes spots dans un tableau triable : village et facteur de public, verdict, bâtiment le plus proche, accès, teufs posées, spot grillé jusqu'à quand, case d'abonnés. Un clic centre la carte. |
| **Oasis** | Cherche les spots avec les règles de la fiche du jeu, sur la vue ou à 5–50 km de chez toi (le domicile du jeu, ou un point que tu choisis). Pour chaque case d'environ 140 × 95 m : le premier voisin (un bâtiment à moins de 1,5 km, sinon le village, jamais compté à moins de 1,5 km), jusqu'où ton mur s'entend (10 m × 10^((dB − 90)/20) : 130 dB portent à 1 km, 136 dB à 2 km ; le niveau vient du dernier calcul de « Branchement »), et le public gardé (village : max(0,15 ; 1 − km/30), accès : route ou piste 100 %, sentier 50 %, rien 15 %). Classement par public, par proximité de chez toi ou en compromis (10 km de route en plus coûtent 10 % de public). Le **calque** colore chaque case selon la distance au premier bâtiment : orange de 600 m à 1 km (risqué), vert de 1 à 1,5 km (isolé), vert foncé de 1,5 à 2 km, bleu de 2 à 2,5 km, violet au-delà ; plus pâle là où ton mur ferait se plaindre quelqu'un. Il s'affiche tout seul, panneau ouvert ou fermé, sur toutes les cases déjà analysées visibles à l'écran (120 cases au plus : dézoomé au-delà, il se cache), et suit la carte quand tu te déplaces. Les 10 premiers points sont vérifiés auprès du jeu (village, eau). Une case de grille (0,25° de côté, environ 28 × 19 km) n'est téléchargée depuis OpenStreetMap qu'une fois : elle est gardée dans le navigateur 60 jours et, si `serveur-grille.js` tourne, pour de bon dans le dossier `grille/`. Au-delà de 6 cases nouvelles, l'analyse devient une **analyse longue** : elle demande d'abord (avec une estimation, environ 40 s par case), commence par le centre de la zone, laisse 3 s entre deux cases pour ménager les serveurs publics, remplit la carte au fur et à mesure et s'arrête avec le bouton « Arrêter ». Les cases finies sont gardées : relancer « Analyser » reprend là où ça s'était arrêté. L'analyse continue quand tu fermes le panneau ou changes d'onglet, et tu la retrouves en revenant sur Oasis. Zone de 200 cases au plus. Les cases déjà analysées sont **encadrées en bleu** sur la carte (en pointillés si elles ne sont que dans le navigateur), et **« Voir mes cases (spots) »** affiche les spots de toutes, sans rien télécharger. |
| **Zones** | Dessine sur la carte la grille des cases d'abonnés (un demi-degré sur un demi-degré), les cases où tu as déjà posé, la fenêtre de 9 cases d'un spot choisi, et en option les limites des zones météo. |
| **Météo** | Les prévisions à 7 jours de la zone météo de tes spots, par quart de journée, avec les créneaux secs et doux en vert, et le calendrier des saisons. |
| **Veille** | À chaque ouverture du jeu, compare les quelque 880 réglages du jeu à ceux de ta visite précédente. Un badge sur le bouton compte les changements. Permet aussi de chercher un réglage par son nom. |

## Limites connues

- **Firefox et Zen** : Tampermonkey y isole le script de la page. Depuis la version 0.1.1,
  le script fait passer ses données et ses fonctions à la page avec `cloneInto` et
  `exportFunction`, et ses requêtes passent par le `fetch` de la page. Testé dans Chrome
  seulement : si un onglet affiche une erreur sous Zen, le message exact aide à corriger.
- **Branchement** : le calcul du mur vit dans les modules du jeu, que la page refuse de
  partager (sa politique de sécurité interdit tout script ajouté). Le script lit donc leur
  code et en exécute sa propre copie, à qui il donne les réglages du jeu. Vérifié dans
  Node et dans Chrome (122,03 dB pour un mur que le jeu annonce à 122,0), pas encore dans
  Zen : si l'onglet y dit que le navigateur refuse d'exécuter le calcul, c'est ce point.
  Il ne change ni ce qui est posé, ni les retours du DJ, ni les multiprises. « Appliquer »
  touche les murs de ton garage, ceux du terrain de ton sound et le montage de ta teuf. La teuf n'a pas été
  testée en vrai (pas de teuf en cours pendant le développement) : si « Appliquer » y échoue, le message
  exact aide à corriger. Une mise à jour
  du jeu peut casser la recherche des fonctions : l'onglet le dit alors.
- **Veille** : sans serveur, elle ne voit les changements que quand tu ouvres le jeu.
- **Oasis** : les serveurs publics d'OpenStreetMap (Overpass) sont souvent saturés. Le
  script en essaie quatre, en quatre tours espacés de 10, 20 puis 40 s, et se présente sous son propre nom (sans ça, overpass-api.de répond 406). OpenStreetMap est aussi la source du jeu,
  mais sa copie peut différer un peu : la fiche du spot reste l'arbitre. La mer n'est pas connue (Overpass n'a pas de trait de côte utilisable) : un point
  au large d'une route du bord de mer peut sortir, et la vérification du jeu le marque
  « eau dans le jeu ». Le seuil des plaintes avec la portée du mur (« le verdict suit la
  portée ») est calculé côté serveur du jeu : le script en reprend la règle décrite dans
  ses réglages, pas son code. Le classement et le calque ont été testés dans Chrome, et
  l'enregistrement (sur ton PC et sur un serveur de groupe à clé) dans Node avec le vrai serveur ;
  pas encore les deux ensemble dans Tampermonkey (la page du jeu bloque ces adresses pour un
  script de test ; Tampermonkey, lui, passe outre). Si l'enregistrement échoue, la section
  « Analyses partagées avec le groupe » de l'onglet dit pourquoi.
- **Zones** : le script retrouve la carte du jeu dans ses composants internes. Une mise
  à jour du jeu peut casser ce lien ; l'onglet le dit alors, et le reste marche toujours.
- Le facteur village `max(0,15 ; 1 − km/30)` et la grille d'abonnés viennent des
  réglages du jeu et d'un test fait le 15 décembre 2026. Si le jeu les change, l'onglet
  Veille le montrera.

## Développer

La logique pure (distances, grilles, recherche d'oasis, comparaison des réglages,
recherche de câblage et chargeur des modules du jeu) est
en haut du fichier et se teste sans navigateur :

```powershell
node --test test/lib.test.js test/serveur.test.js
```

`serveur-grille.js` réutilise la partie pure du script pour vérifier chaque case avant de
l'écrire, et n'accepte que des cases de grille. Par défaut il n'écoute que sur ce PC
(127.0.0.1:8788 ; 8787 est pris par le pool WikiMasters). `GRILLE=<dossier>`,
`PORT=<port>`, `HOST=<adresse>`, `CLE=<clé>` et `MAX_CASES=<n>` changent où il range les cases,
où il écoute, la clé qu'il exige (en-tête `x-cle`) et combien il en garde. Il refuse
d'écouter au-delà de ce PC sans clé.

Pour publier une version : monte `@version` dans l'en-tête du script (Tampermonkey ne
propose la mise à jour que si elle augmente), puis pousse sur `main`.
