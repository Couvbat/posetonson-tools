# Classement des caissons — design court

## Pourquoi

Changer les HP d'un caisson change sa sensibilité, sa puissance, son poids et son prix.
Certaines variantes battent le caisson d'origine, même « hors plan ». Le joueur veut voir
toutes les variantes du catalogue classées, pour savoir quoi viser avant d'acheter ou de
remplir le camion.

## Ce que le joueur voit

Un onglet **Classement** dans la rubrique « Mon mur ».

- Une phrase : « Classe toutes les variantes de caissons du jeu, HP compris. »
- La réponse d'abord : les 3 premières variantes selon le tri choisi, en phrases. Par
  exemple : « Planar BR avec WD12S351 : 134,1 dB max, 4,6 dB de plus que d'origine. »
- Un tableau, avec une ligne par variante (caisson × HP de grave qui s'y monte) :
  - caisson ;
  - HP, avec « origine » ou « hors plan » ;
  - niveau max ;
  - dB pour 1 000 g ;
  - dB pour 100 kg ;
  - prix ;
  - poids.
  Un clic sur l'un des trois titres de mesure trie le tableau.
- Des filtres :
  - pastilles de famille : Tout / Sub / Kick / Médium / Tête / Complet ;
  - case **« Seulement la meilleure variante et l'origine de chaque caisson »**, cochée
    par défaut. Elle garde, pour chaque caisson, la ligne d'origine et la meilleure selon
    le tri en cours. Décochée, elle montre toutes les variantes.
- « Comment ça marche ? » explique les trois mesures et leurs limites.

## Les trois mesures

- **Niveau max** = sensibilité + 10·log10(puissance). C'est la fiche du garage du jeu
  (`findCabSpec`), −3 dB hors plan compris, comme « Le meilleur HP pour chaque caisson ».
- **dB pour 1 000 g** = niveau max + 10·log10(1000 / prix). C'est le niveau qu'auraient
  1 000 galettes de ce caisson : deux caissons identiques donnent +3 dB. C'est ce qui
  permet de comparer un gros caisson cher à deux petits.
- **dB pour 100 kg** = niveau max + 10·log10(100 / poids), pour le camion.
- Le prix et le poids sont ceux de la fiche du jeu pour cette combinaison (caisson + HP).

**Limite, dite dans l'onglet :** ces mesures ne comptent ni les amplis, ni l'impédance,
ni l'équilibre du mur. Achats reste ce qui mesure le vrai gain sur ton mur.

## Mise à jour

Le classement est calculé dans le navigateur, depuis le catalogue public, à chaque
ouverture de l'onglet : moins d'une seconde pour 492 variantes. Un caisson ajouté ou une
fiche modifiée apparaît donc tout seul. Pas de NAS : le catalogue est le même pour tous.

## Approches écartées

- **Classement précalculé et gardé sur le NAS :** même résultat, mais un serveur à tenir
  à jour, et un classement qui peut retarder sur le jeu.
- **Mesurer chaque variante sur le mur du joueur (comme Achats) :** juste pour un mur,
  mais lent (des secondes par variante) et ne dit rien d'un caisson qu'on n'a pas.

## Hors champ

- Les HP médium et aigu (seul le HP de grave varie, comme dans Achats).
- Le filtre par niveau du joueur.
