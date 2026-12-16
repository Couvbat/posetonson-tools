# Serveur de grille du groupe, sur le NAS

Le serveur qui met en commun les analyses de l'onglet Oasis. Chaque case analysée par un
membre y est enregistrée, et s'affiche chez tous les autres : calque, cadres bleus et
« Voir mes cases (spots) ». Une case n'est donc téléchargée depuis OpenStreetMap qu'une
fois pour tout le groupe.

C'est le même `serveur-grille.js` que sur ton PC, lancé avec une clé. Node 24, aucune
dépendance : il tourne sur TrueNAS avec l'image Node officielle, pas d'image à construire.
L'accès depuis Internet passe par un tunnel Cloudflare, sans ouvrir de port sur ta box.

## Ce qu'il garde

Les cases de la grille : pour chaque carré d'environ 140 × 95 m, la distance au premier
bâtiment, l'accès, l'eau et le village le plus proche, tirés d'OpenStreetMap. Rien du
compte d'un joueur : ni pseudo, ni domicile, ni spots. Il ne note pas qui a envoyé quoi.

La clé est celle du groupe : sans elle, le serveur ne répond qu'à `/health`. Avec elle,
on peut lire toutes les cases et en ajouter. Il ne prend que de vraies cases de grille
(il les décode avec le script avant de les écrire), 20 000 au plus (environ 1 Go).

## Installer sur TrueNAS

1. **Les fichiers.** Crée le dataset `apps/ptst-grille` avec deux dossiers, `app` et
   `data`, appartenant à l'utilisateur `apps` (568). Copie dans `app` les deux fichiers
   `serveur-grille.js` et `pose-ton-son-tools.user.js` de ce dépôt : le serveur se sert du
   script pour vérifier les cases.
2. **La clé.** Tire une clé au hasard, sur n'importe quel PC qui a Node :

   ```powershell
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
   ```

3. **Le tunnel.** Dans le tableau de bord Cloudflare, Zero Trust → Networks → Tunnels :
   crée un tunnel (type Cloudflared), copie son jeton, puis ajoute un *public hostname*,
   par exemple `grille.ton-domaine.fr`, de service `http://ptst-grille:8788`. Un tunnel à
   part de celui du pool WikiMasters : les deux applications ne sont pas sur le même réseau.
4. **L'application.** Apps → Discover → ⋮ → *Install via YAML*, colle
   [`docker-compose.yml`](docker-compose.yml), remplace `<POOL>`, la clé et le jeton.
5. **Vérifier.** `https://grille.ton-domaine.fr/health` doit répondre `ok`, et
   `https://grille.ton-domaine.fr/meta.json` doit répondre `clé manquante ou fausse`.

## Envoyer les cases déjà analysées sur ton PC

Depuis le dossier du script sur ton PC :

```powershell
node serveur-grille.js envoyer https://grille.ton-domaine.fr LA-CLE
```

Il n'envoie que les cases que le serveur n'a pas encore, et peut être relancé.

## Relier le script

Dans le jeu : Boîte à outils → Oasis → « Analyses gardées », mets l'adresse
(`https://grille.ton-domaine.fr`) et la clé, puis « Tester ». La première fois,
Tampermonkey demande d'autoriser ce domaine : accepte (« Toujours autoriser le domaine »).
Envoie l'adresse et la clé à tes amis en message privé, jamais dans un endroit public.

## Mettre à jour

Recopie les deux fichiers dans `app`, puis redémarre l'application. Les cases dans
`data` restent.
