# Meilleur stack — design court

## Intention

Construire, à partir de rien, le mur qui joue le plus fort avec le matériel du garage du joueur, pour chaque véhicule qu'il peut emmener : les siens, et ceux qu'il peut louer avec ses permis (remorques comprises). Le mur trouvé peut être créé dans son garage, après une confirmation en deux clics.

## Approches considérées

- **Partir d'un mur existant** et ajouter/retirer du matériel : réutilise la disposition du joueur. Écarté par le joueur : il veut partir de rien.
- **Ajout pièce par pièce depuis un mur vide** : essayé sur un vrai garage, reste bloqué à 129,0 dB (un caisson de grave seul ne rapporte rien tant qu'il n'a pas son ampli et le processeur).
- **Retenu : tout le matériel, puis retirer** : on part de tout ce que le garage contient (un seul groupe), on retire la pièce qui coûte le moins de dB par part de chargement jusqu'à ce que ça rentre, puis on retire ce qui fait perdre des dB et on rajoute ce qui en fait gagner. Sur le même garage : 131,4 dB sans limite (le mur réel du joueur : 131,3), environ 50 ms par véhicule.

## Décisions

- Les dB sont ceux du jeu : son calcul du mur, câblé par son « Brancher tout » prudent.
- Disposition : une rangée par modèle de caisson, collée et centrée, grave en bas (sub, kick, médium, aigu) ; une rangée trop large (plus de 8 m) passe sur deux. Sur le mur réel, cette disposition redonne exactement ses dB.
- Rack (amplis, processeur) et groupe placés comme dans les murs du jeu (rack derrière le mur, groupe à 27 m).
- Matériel compté : caissons (avec leurs HP), amplis, processeurs, groupes du garage, locations en cours comprises (marquées « loué »). Platines, table, lumières, stands ne sont pas posés : le joueur les ajoute dans « Ton terrain » ; la place restante dans le véhicule est affichée.
- Véhicules : ceux du garage (sauf prêtés), ceux à louer dont le permis est couvert par les permis du joueur (`GET /api/player/licences`, règles de couverture du jeu), et les attelages véhicule + remorque selon les règles du jeu (remorque derrière un fourgon ou un porteur, pas plus lourde que lui ; permis B→BE, C1→C1E, C→CE).
- Chargement : la vérification du jeu lui-même (module `graphics` : poids, volume utile, taille des soutes), sur les pièces du mur.
- Création : `POST /api/garage/walls {name, plan}` avec le câblage trouvé, après « Créer ce mur » puis « Confirmer ». Relu ensuite et recalculé. Rien n'est jamais acheté ni loué.

## Place dans l'interface

Un onglet « Meilleur stack » dans « Mon mur », après « Branchement ». La réponse d'abord (le plus fort, et le plus fort avec tes propres véhicules), puis un tableau d'un véhicule par ligne (dB, prix de location par jour, chargement), une ligne s'ouvre sur son contenu et le bouton de création.

## Laissé au code

Le seuil de 8 m par rangée, les libellés, la limite de longueur du nom du mur.
