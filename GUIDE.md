# Guide pas à pas

Ce guide t'accompagne pour :

1. installer la boîte à outils de Pose ton son ;
2. l'ouvrir dans le jeu ;
3. la relier à la carte Oasis du groupe.

Il faut environ 5 minutes. Rien à télécharger à la main, rien à taper dans une fenêtre noire.

**Ce que tu dois avoir :**

- un ordinateur avec Chrome, Firefox ou Zen ;
- pour l'étape 3 seulement : l'**adresse** et la **clé** du serveur du groupe, que Jules
  t'envoie en message privé.

**Ce que fait le script :** il lit le jeu et fait des calculs (devis, branchement, spots…).
Il ne joue jamais à ta place : il n'achète rien, ne lance aucune teuf. La seule chose qu'il
peut enregistrer, c'est un câblage de mur, et seulement si tu cliques deux fois pour le confirmer.

## Sommaire

1. [Installer le script](#1-installer-le-script)
2. [L'ouvrir dans le jeu](#2-louvrir-dans-le-jeu)
3. [Relier la carte Oasis du groupe](#3-relier-la-carte-oasis-du-groupe)
4. [Si quelque chose ne marche pas](#4-si-quelque-chose-ne-marche-pas)

## 1. Installer le script

**a. Installer Tampermonkey**

Tampermonkey est une extension de navigateur qui fait tourner des petits scripts sur des sites.

- **Chrome** : va sur le Chrome Web Store, cherche **Tampermonkey**, clique sur
  « Ajouter à Chrome ».
- **Firefox ou Zen** : va sur addons.mozilla.org, cherche **Tampermonkey**, clique sur
  « Ajouter à Firefox ».

**b. Sur Chrome seulement : autoriser les scripts**

Sans cette étape, rien ne se lance sur Chrome. Sur Firefox ou Zen, passe directement au c.

1. Tape `chrome://extensions` dans la barre d'adresse, puis Entrée.
2. Sur la carte de Tampermonkey, clique sur **« Détails »**.
3. Active **« Autoriser les scripts utilisateur »**.
   Si tu ne trouves pas cette option : active le **« Mode développeur »** en haut à droite
   de la page des extensions, puis recommence.

**c. Installer la boîte à outils**

1. Ouvre ce lien :
   **[installer le script](https://raw.githubusercontent.com/Couvbat/posetonson-tools/main/pose-ton-son-tools.user.js)**
2. Tampermonkey affiche une page d'installation. Clique sur **« Installer »**.

C'est tout. Le script **se met à jour tout seul** : tu n'auras jamais à refaire cette étape.

## 2. L'ouvrir dans le jeu

1. Va sur [posetonson.com/jeu](https://posetonson.com/jeu) et connecte-toi comme d'habitude.
   Si la page était déjà ouverte, recharge-la (**F5**).
2. Un bouton **« Boîte à outils »** apparaît en haut au centre de la carte. Clique dessus.
3. Le panneau s'ouvre, avec ses onglets en haut. Tu peux déplacer le bouton en le glissant ;
   un double-clic le remet au centre.

Les onglets les plus utiles pour commencer :

- **Branchement** : le câblage qui fait jouer ton mur le plus fort.
- **Achats** : ce qu'il vaut le coup d'acheter pour ton mur, et pour combien de dB.
- **Oasis** : les meilleurs spots autour de chez toi, et une carte colorée des zones isolées.

## 3. Relier la carte Oasis du groupe

Le **serveur du groupe** garde toutes les zones que chacun a analysées dans l'onglet Oasis.
Ce que Jules a déjà analysé s'affiche chez toi, et ce que tu analyses s'affiche chez lui.
C'est facultatif : sans lui, Oasis marche, mais chaque zone met environ 40 secondes à
s'analyser la première fois.

1. Dans la boîte à outils, ouvre l'onglet **Oasis**.
2. En bas, ouvre la section **« Analyses gardées (sur ton PC ou partagées avec le groupe) »**.
3. Dans **Adresse**, efface ce qui est écrit et colle l'adresse que Jules t'a envoyée
   (elle commence par `https://`).
4. Dans **Clé**, colle la clé que Jules t'a envoyée.
5. Clique sur **« Tester »**.
6. Tampermonkey ouvre une page qui demande si le script peut accéder à ce domaine.
   Clique sur **« Toujours autoriser le domaine »**.
7. Le message **« Joint : … cases gardées sur le serveur du groupe »** apparaît : c'est bon.
   Les zones déjà analysées sont encadrées en bleu sur la carte, et leurs couleurs
   s'affichent toutes seules quand tu t'en approches.

**Pour voir les meilleurs spots de toutes ces zones** : clique sur **« Voir mes cases (spots) »**.

**Pour analyser une nouvelle zone** : place la carte où tu veux, choisis « la vue » ou
« à … km de chez moi », puis **« Analyser »**. Si la zone est grande, le script te demande
d'abord confirmation et te dit combien de temps ça prendra. Tu peux fermer le panneau et
continuer à jouer pendant l'analyse ; le bouton « Arrêter » la met en pause, et « Analyser »
la reprend là où elle s'était arrêtée.

**La clé est à garder pour toi** : ne la poste pas sur un Discord public ni ailleurs.

## 4. Si quelque chose ne marche pas

**Le bouton « Boîte à outils » n'apparaît pas**

- Sur Chrome, revérifie l'étape 1b : c'est la cause la plus fréquente.
- Clique sur l'icône de Tampermonkey (en haut à droite du navigateur) : « Pose ton son :
  boîte à outils » doit être dans la liste, avec son interrupteur allumé. Sinon,
  réinstalle-le avec le lien de l'étape 1c.
- Recharge la page du jeu (**F5**).

**« Tester » dit que le serveur refuse la clé**

La clé a été mal collée : recopie-la en entier, sans espace avant ou après.

**« Tester » dit que le serveur est injoignable**

- Vérifie l'adresse : elle commence par `https://` et ne finit pas par `/meta.json`.
- Si tu avais cliqué sur « Interdire » dans la page de Tampermonkey : ouvre le tableau de
  bord de Tampermonkey, le script, onglet **Paramètres**, et retire le domaine de la liste
  des domaines bloqués.
- Le serveur est peut-être en pause : préviens Jules.

**Un onglet affiche une erreur**

Fais une capture du message et envoie-la à Jules : le message exact aide à corriger.
