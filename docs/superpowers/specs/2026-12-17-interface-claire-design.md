# Une boîte à outils plus claire et plus directe

## Pourquoi

Les outils marchent, mais leurs résultats se lisent mal : dix onglets à plat, un long
paragraphe avant chaque outil, et des réponses rendues en tableaux qu'il faut
interpréter soi-même. Le joueur (et le pote qui découvre la boîte) doit voir en ouvrant
un onglet **quoi faire** et **la réponse**, dite en mots simples, avec la raison.

Ce n'est pas la lisibilité des tableaux qui pose problème : c'est qu'ils arrivent avant
la conclusion. La conclusion vient d'abord, en phrases ; les tableaux deviennent le
détail, pour qui veut vérifier.

## Objectifs

- Quatre rubriques au lieu de dix onglets :
  - **Mon mur** : Branchement, Achats, Devis
  - **Ma teuf** : Styles, Buvette, Météo
  - **Trouver un spot** : Mes spots, Oasis, Zones
  - **Veille** (seule)

  Les outils d'une rubrique s'affichent en pastilles sous elle ; le dernier ouvert est retenu.
- Chaque outil suit le même ordre :
  1. une phrase qui dit à quoi il sert ;
  2. une ligne de réglages et un gros bouton ;
  3. **la réponse en tête, en phrases** (« Mon conseil », « Le meilleur branchement »…), chacune avec son chiffre clé et une raison courte ;
  4. le détail (tableaux complets) replié ou en dessous ;
  5. « Comment ça marche ? » replié, qui reprend les explications d'aujourd'hui.
- Un seul style pour les cartes de réponse, les tableaux, les messages et les pastilles.

## Achats, en exemple

```
Mon conseil pour « new wall » — il joue 131,3 dB à 10 m

 1  Change les HP de tes 6 Planar BR pour des WD12S351       +2,6 dB · 1 866 g
    Ton mur passerait à 133,9 dB. Ce HP n'est pas prévu par le plan
    (−3 dB), mais il encaisse 650 W au lieu de 280 W : il rattrape plus.
 2  Change les HP de tes 6 Planar BR pour des 12WO100          +1,8 dB · 1 080 g
    …
 3  …

Chaque gain est mesuré seul : deux conseils ensemble ne s'additionnent pas.
[Tous les achats essayés (141) ▸]   [Le meilleur HP pour chaque caisson ▸]
```

- Le conseil prend les meilleurs choix dans le budget : d'abord par dB pour 1 000 g,
  en gardant aussi le plus gros gain s'il n'y est pas.
- La raison est écrite selon le type d'achat, à partir des chiffres qu'on a déjà :
  HP (sensibilité, perte hors plan, puissance), caisson en plus, nouveau modèle,
  ampli (puissance), processeur, groupe ; plus « déjà dans ton garage » et le niveau demandé.
- « Tous les achats » : un seul tableau triable (Achat, Prix, Gain, dB pour 1 000 g),
  avec des filtres Tout / Caissons / HP / Amplis / Autres ; les colonnes « Mur après » et
  « À surveiller » passent dans le détail d'une ligne cliquée.
- « Le meilleur HP pour chaque caisson » : une phrase par caisson (« Pour tes MTH-30, le
  meilleur HP est le WD12S351 : 128,6 dB max contre 126,5 avec l'actuel »), puis le tableau
  de ce caisson replié.

Les autres outils reçoivent le même traitement : leur résultat principal devient une ou
quelques phrases en tête (le meilleur câblage et ce qu'il rapporte, le prix du devis, le
meilleur spot…), au choix du constructeur outil par outil.

## Le bouton et le panneau

- **Le bouton va juste à gauche de l'icône du téléphone**, en haut à droite, à sa taille
  (36 px), pour ne plus cacher les notifications. La barre n'est pas la même sur la carte
  (`header.gamebar`) et pendant une teuf : on s'accroche donc au téléphone lui-même
  (`.phone-ctl`, sinon le parent de `button.phone-btn`), où qu'il soit. Le jeu redessine
  ses barres : le bouton y est remis dès que la page change. Sur une page sans téléphone,
  il redevient le bouton flottant d'aujourd'hui.
- **Le panneau se déplace** en le tirant par son en-tête ; sa place est retenue et il reste
  dans l'écran. Un double-clic sur l'en-tête le remet à sa place de départ.

## Ce qui ne change pas

- Ce que calculent les outils, et les garde-fous : rien n'est écrit dans le jeu sans un clic
  et une confirmation en deux temps ; le conseiller n'achète rien.
- Le bouton ⇔ qui élargit le panneau.
- Les réglages déjà enregistrés de chaque outil (`store`) : mêmes clés.

## Approches envisagées

1. **Refaire la présentation dans le script actuel** (retenue) : nouvelle navigation à deux
   niveaux, quelques petites fonctions communes (carte de réponse, bloc repliable, phrase de
   raison), chaque vue réécrite pour mettre sa conclusion en tête. Pas de dépendance, un seul
   fichier comme aujourd'hui, mise à jour Tampermonkey inchangée.
2. Passer à un petit framework (Preact, lit) : plus propre à long terme, mais ajoute une
   étape de build et un changement de distribution pour un gain modeste.
3. Ne toucher qu'Achats : rapide, mais laisse le reste de la boîte confus, ce que le joueur
   veut justement corriger.

## Laissé au constructeur

- Le texte exact des phrases et des raisons, outil par outil.
- Combien de conseils afficher (3 par défaut, 5 au plus).
- Les icônes ou emojis éventuels des rubriques.
