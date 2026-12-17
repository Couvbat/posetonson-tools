# Serveur de grille du groupe, sur le NAS

C'est le serveur qui met en commun les analyses de l'onglet Oasis. Chaque case analysée par un
membre y est enregistrée et s'affiche chez tous les autres : calque, cadres bleus et
« Voir mes cases (spots) ». Une case n'est donc téléchargée depuis OpenStreetMap qu'une
fois pour tout le groupe.

C'est le même `serveur-grille.js` que sur ton PC, lancé avec une clé. Il tourne avec Node 24,
sans aucune dépendance : TrueNAS le lance avec l'image Node officielle, sans image à
construire. **Le code n'est pas copié sur le NAS** : à chaque démarrage, l'application
télécharge `serveur-grille.js` et `pose-ton-son-tools.user.js` depuis ce dépôt. Pour la mettre
à jour, il suffit de la redémarrer.

Le serveur est joignable en HTTPS (`https://grille.<ton domaine>`) grâce à Nginx Proxy Manager,
qui tourne déjà sur le NAS. L'application [autoxpose](https://github.com/mostafa-wahied/autoxpose)
y crée l'hôte toute seule, d'après les deux étiquettes du `docker-compose.yml`.

## Ce qu'il garde

Il garde les cases de la grille. Pour chaque carré d'environ 140 × 95 m : la distance au premier
bâtiment, l'accès, l'eau et le village le plus proche, tirés d'OpenStreetMap. Il ne garde rien
du compte d'un joueur : ni pseudo, ni domicile, ni spots. Il ne note pas qui a envoyé quoi.

La clé est celle du groupe. Sans elle, le serveur ne répond qu'à `/health`. Avec elle, on peut
lire toutes les cases et en ajouter. Il ne prend que de vraies cases de grille : il les décode
avec le script avant de les écrire. Il en garde 20 000 au plus (environ 1 Go).

## Installer sur TrueNAS

1. **Le dossier des cases.** Crée un dataset, par exemple `ptst-grille` dans ton pool. Il doit
   appartenir à l'utilisateur `apps` (568) : Datasets → le dataset → Permissions → propriétaire
   `apps`, groupe `apps`.
2. **La clé.** Tire une clé au hasard, sur n'importe quel PC qui a Node :

   ```powershell
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
   ```

   Garde-la dans un fichier à toi. Ne la mets jamais dans ce dépôt.
3. **L'application.** Va dans Apps → Discover → ⋮ → *Install via YAML*. Nomme-la `ptst-grille`,
   colle [`docker-compose.yml`](docker-compose.yml), puis remplace `<POOL>` par le chemin du
   dataset et `<CLE>` par la clé.
4. **L'adresse HTTPS.**
   - **Avec autoxpose** : les étiquettes `autoxpose.enable=auto` et `autoxpose.subdomain=grille`
     suffisent. Dans les minutes qui suivent, autoxpose crée `grille.<ton domaine>` dans Nginx
     Proxy Manager, avec le certificat du domaine.
   - **Sans autoxpose** : dans Nginx Proxy Manager → Proxy Hosts → Add, mets le domaine
     `grille.<ton domaine>`, le schéma `http`, l'IP du NAS et le port `8788`, puis choisis le
     certificat dans l'onglet SSL.
5. **Vérifier.**
   - `https://grille.<ton domaine>/health` doit répondre `ok`.
   - `https://grille.<ton domaine>/meta.json` doit répondre `clé manquante ou fausse`.
   - Si une des deux réponses n'est pas celle-là, regarde les journaux de l'application
     (Apps → ptst-grille → Logs). Un `wget` qui échoue veut dire que le NAS n'a pas pu
     télécharger le code depuis GitHub.

## Envoyer les cases déjà analysées sur ton PC

Depuis le dossier du dépôt sur ton PC :

```powershell
node serveur-grille.js envoyer https://grille.ton-domaine.fr LA-CLE
```

Il n'envoie que les cases que le serveur n'a pas encore. Tu peux le relancer sans risque.

## Relier le script

Dans le jeu, ouvre la boîte à outils, puis Trouver un spot → Oasis → « Analyses partagées avec le groupe ».
Mets l'adresse (`https://grille.<ton domaine>`) et la clé, puis clique sur « Tester ».
La première fois, Tampermonkey demande d'autoriser ce domaine : accepte (« Toujours autoriser
le domaine »).

Pour tes amis, le [guide pas à pas](../GUIDE.md) détaille tout. Envoie-leur l'adresse et la clé
en message privé, jamais dans un endroit public.

## Mettre à jour, changer la clé

- **Mettre à jour** : redémarre l'application (Apps → ptst-grille → Restart). Elle retélécharge
  le code de `main`. Les cases restent dans le dataset.
- **Changer la clé** : Apps → ptst-grille → Edit, remplace `CLE`, enregistre. Chaque membre
  doit ensuite mettre la nouvelle clé dans Oasis.
