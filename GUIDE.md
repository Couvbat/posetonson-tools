# Guide pas à pas (pas besoin d'être développeur)

Ce guide t'accompagne de bout en bout :

1. installer l'extension ;
2. l'ouvrir dans le jeu ;
3. la relier à la carte Oasis du groupe ;
4. t'en servir au quotidien.

Compte environ 10 minutes. Il n'y a rien à télécharger à la main, et rien à taper dans une fenêtre noire.
Le guide est écrit pour **Chrome** ; les différences pour Firefox ou Zen sont signalées au passage.

**Ce qu'il te faut**

- Un ordinateur avec Chrome, Firefox ou Zen.
- Ton compte Pose ton son.
- Pour l'étape 4 : l'**adresse** et la **clé** du serveur du groupe, que Jules t'envoie en message privé.

**Sommaire**

1. [Installer Tampermonkey](#1-installer-tampermonkey)
2. [Installer le script](#2-installer-le-script)
3. [L'ouvrir dans le jeu](#3-louvrir-dans-le-jeu)
4. [Relier la carte Oasis du groupe](#4-relier-la-carte-oasis-du-groupe)
5. [Premiers pas](#5-premiers-pas)
6. [Au quotidien](#6-au-quotidien)
7. [Si quelque chose ne marche pas](#7-si-quelque-chose-ne-marche-pas)

---

## 1. Installer Tampermonkey

Tampermonkey est une extension de navigateur qui fait tourner de petits scripts sur des sites.

1. **Chrome** : va sur le Chrome Web Store, cherche **Tampermonkey**, clique sur **« Ajouter à Chrome »**.
   **Firefox ou Zen** : va sur addons.mozilla.org, cherche **Tampermonkey**, clique sur **« Ajouter à Firefox »**.
2. **Sur Chrome seulement**, autorise les scripts, sinon rien ne se lance :
   1. Tape `chrome://extensions` dans la barre d'adresse, puis Entrée.
   2. Sur la carte de Tampermonkey, clique sur **« Détails »**.
   3. Active **« Autoriser les scripts utilisateur »**.
      Si tu ne trouves pas cette option : active le **« Mode développeur »** en haut à droite de
      la page des extensions, puis recommence.

   Sur Firefox ou Zen, il n'y a rien à faire.

✅ **Tu dois voir** l'icône de Tampermonkey (un carré noir avec deux ronds) en haut à droite du navigateur.
Si elle n'y est pas, clique sur l'icône en forme de pièce de puzzle et épingle Tampermonkey.

---

## 2. Installer le script

1. Ouvre ce lien :
   **[installer le script](https://raw.githubusercontent.com/Couvbat/posetonson-tools/main/pose-ton-son-tools.user.js)**
2. Tampermonkey affiche une page d'installation. Clique sur **« Installer »**.

✅ **Tu dois voir**, en cliquant sur l'icône de Tampermonkey, la ligne **« Pose ton son : boîte à outils »**
avec son interrupteur allumé.

Le script **se met à jour tout seul** : Tampermonkey vérifie une fois par jour. Tu n'auras jamais
à refaire cette étape.

---

## 3. L'ouvrir dans le jeu

1. Va sur [posetonson.com/jeu](https://posetonson.com/jeu) et connecte-toi comme d'habitude.
   Si la page était déjà ouverte, recharge-la (**F5**).
2. En haut à droite, juste à gauche de l'icône du **téléphone**, un bouton **🧰** est apparu.
   Clique dessus : le panneau de la boîte à outils s'ouvre. Un second clic le referme.

✅ **Tu dois voir** un panneau titré **« Boîte à outils »**, avec quatre rubriques en haut :
**Mon mur**, **Ma teuf**, **Trouver un spot** et **Veille**.

- **Déplacer le panneau** : attrape-le par son titre et glisse-le. Il garde sa place.
  Un **double-clic** sur le titre le remet à sa place d'origine.
- **L'élargir** : bouton **⇔** à côté de la croix.
- Si le jeu n'affiche pas de téléphone (sur certaines pages), le bouton 🧰 flotte en haut au centre.

---

## 4. Relier la carte Oasis du groupe

Le **serveur du groupe** garde toutes les zones que chacun a analysées dans l'onglet Oasis.
Ce que les autres ont analysé s'affiche chez toi, et ce que tu analyses s'affiche chez eux.
C'est **facultatif** : sans lui, Oasis marche, mais chaque zone met environ 40 secondes à
s'analyser la première fois.

1. Dans la boîte à outils, clique sur **Trouver un spot**, puis sur la pastille **Oasis**.
2. En bas, ouvre la section **« Analyses gardées (sur ton PC ou partagées avec le groupe) »**.
3. Dans **Adresse**, efface ce qui est écrit et colle l'adresse que Jules t'a envoyée.
   Elle commence par `https://`.
4. Dans **Clé**, colle la clé que Jules t'a envoyée.
5. Clique sur **« Tester »**.
6. Tampermonkey ouvre une page qui demande si le script peut accéder à ce domaine.
   Clique sur **« Toujours autoriser le domaine »**.

✅ **Tu dois voir** le message **« Joint : … cases gardées sur le serveur du groupe »**. Sur la carte,
les zones déjà analysées sont encadrées en bleu, et leurs couleurs s'affichent toutes seules
quand tu t'en approches.

> **Garde la clé pour toi** : ne la poste pas sur un Discord public, et ne la montre pas dans une capture d'écran.

---

## 5. Premiers pas

Chaque outil commence par **une phrase** qui dit ce qu'il fait, puis donne **sa réponse d'abord**,
en phrases, avec la raison. Les tableaux complets sont **repliés en dessous** : clique sur leur
titre pour les ouvrir. Et **« Comment ça marche ? »** explique le calcul.

| Rubrique | Outil | À quoi il sert |
|---|---|---|
| **Mon mur** | **Branchement** | Le câblage qui fait jouer ton mur le plus fort. « Appliquer » l'enregistre, après un second clic de confirmation. |
| | **Achats** | Ce qu'il vaut le coup d'acheter pour ton mur, pour combien de dB et combien de galettes. Le meilleur HP pour chaque caisson. |
| | **Classement** | Tous les caissons du jeu avec tous leurs HP possibles, triés par niveau, par dB pour le prix ou par dB pour le poids. Le niveau qu'il faut pour les acheter. |
| | **Devis** | Quel mur, quelle durée, annoncée ou pas : la teuf qui attire le plus de monde pour ton argent. |
| **Ma teuf** | **Styles** | Les styles de musique qui plairont le plus au public d'un spot. |
| | **Buvette** | Si ton stand a assez à boire, et si tes prix ne font pas fuir. |
| | **Météo** | Quand il fera sec et doux sur tes spots. |
| **Trouver un spot** | **Spots** | Tes spots rangés, et le meilleur pour une teuf. Un clic centre la carte dessus. |
| | **Oasis** | Des endroits isolés sur la carte, sans voisin qui se plaigne. |
| | **Zones** | Quels abonnés de ton infoline un spot peut toucher. |
| **Veille** | | Ce que le jeu a changé dans ses réglages depuis ta dernière visite. |

**Par où commencer**

1. **Mon mur → Branchement** : choisis ton mur, clique sur **« Chercher »**. Si le câblage trouvé
   joue plus fort, **« Appliquer »** l'enregistre. Ton câblage d'avant est gardé :
   **« Remettre le câblage d'avant »** le restaure.
2. **Mon mur → Achats** : il te dit ce qui fait gagner le plus de dB pour tes galettes.
3. **Trouver un spot → Oasis** : place la carte où tu veux, puis **« Analyser »**.

> **Astuce** : dans les tableaux, un clic sur un titre de colonne trie selon cette colonne.

---

## 6. Au quotidien

- **Le bouton 🧰 n'est pas là ?** Appuie sur **F5**.
- **Après un achat**, refais **Branchement** : un nouveau caisson ou ampli change le meilleur câblage.
- **Pour analyser une nouvelle zone dans Oasis** : place la carte, choisis « la vue » ou « à … km
  de chez moi », puis **« Analyser »**. Si la zone est grande, le script te dit d'abord combien
  de temps ça prendra. Tu peux fermer le panneau et continuer à jouer pendant l'analyse ;
  **« Arrêter »** la met en pause, et **« Analyser »** la reprend là où elle s'était arrêtée.
- **Pour voir les meilleurs spots de toutes les zones déjà analysées** : Oasis → **« Voir mes cases (spots) »**.
- **Un petit chiffre sur le bouton 🧰** : le jeu a changé des réglages. Ouvre **Veille** pour voir lesquels.
- **Les mises à jour sont automatiques**, une fois par jour. Pour ne pas attendre : icône de
  Tampermonkey → **« Tableau de bord »** → **« Rechercher des mises à jour »**, puis recharge le jeu.

---

## 7. Si quelque chose ne marche pas

**Le bouton 🧰 n'apparaît pas**

- Sur Chrome, revérifie l'**étape 1.2** (« Autoriser les scripts utilisateur ») : c'est la cause la plus fréquente.
- Appuie sur **F5**.
- Clique sur l'icône de Tampermonkey : « Pose ton son : boîte à outils » doit y être, avec son
  interrupteur **allumé**. S'il n'y est pas, refais l'**étape 2**.

**« Tester » dit que le serveur refuse la clé**

- La clé a été mal collée : recopie-la en entier, sans espace avant ou après.

**« Tester » dit que le serveur est injoignable**

- Vérifie l'adresse : elle commence par `https://` et ne finit pas par `/meta.json`.
- Si tu avais cliqué sur « Interdire » dans la page de Tampermonkey : ouvre le tableau de bord
  de Tampermonkey, clique sur le script, onglet **Paramètres**, et retire le domaine de la liste
  des domaines bloqués.
- Le serveur est peut-être arrêté : préviens Jules.

**Un outil dit que le navigateur refuse que le script exécute le calcul du jeu**

- Branchement, Achats et Classement utilisent le calcul du jeu lui-même. Vérifie que le script
  tourne bien par Tampermonkey (étape 2), pas collé à la main dans la console, puis recharge le jeu.

**Un outil affiche une autre erreur**

- Fais une capture du message (sans clé visible) et envoie-la à Jules : le message exact aide à corriger.

**Tout désinstaller**

- Clique sur l'icône de Tampermonkey → **« Tableau de bord »**, puis supprime
  « Pose ton son : boîte à outils ».

---

## Ce que le script fait, et ce qu'il ne fait pas

- **Il lit le jeu et fait des calculs.** Il ne joue jamais à ta place : il n'achète rien, ne
  lance aucune teuf, ne lance aucune analyse de spot et ne répond à aucun moment de teuf.
- **Une seule exception** : **« Appliquer »** dans Branchement enregistre un câblage de mur,
  et seulement après **tes deux clics**. Ton câblage d'avant reste gardé.
- **Ce qui part vers le serveur du groupe** : seulement des cases de carte tirées
  d'OpenStreetMap (distance au premier bâtiment, accès, eau, village). Jamais ton pseudo, ton
  domicile, tes spots ni ton mur.

Pour le détail de chaque outil, voir le [README](README.md).
