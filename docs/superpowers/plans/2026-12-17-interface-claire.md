# Une boîte à outils plus claire : plan de mise en œuvre

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** La boîte à outils s'ouvre depuis un bouton à côté du téléphone du jeu, se déplace, range ses dix outils en quatre rubriques, et chaque outil donne sa réponse d'abord, en phrases, avec la raison.

**Architecture:** Tout reste dans `pose-ton-son-tools.user.js`. Quelques fonctions pures (rubriques, place du panneau, choix et texte des conseils) vont dans `Lib` pour être testées en Node. Quelques petites fonctions de rendu communes (`answer`, `fold`, `howTo`) et une CSS commune servent à toutes les vues. Chaque vue garde son calcul et n'est retouchée que dans sa présentation.

**Tech Stack:** userscript Tampermonkey en JS sans dépendance, shadow DOM, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-17-interface-claire-design.md`

## Global Constraints

- Les textes sont en français, au tutoiement, comme aujourd'hui.
- Les calculs ne changent pas. Rien n'est écrit dans le jeu sans un clic et une confirmation en deux temps, et le conseiller n'achète rien.
- Les clés `store` existantes gardent leur nom et leur forme : `tab`, `wide`, `btnPos`, `achats`, `cablage-undo`, etc. Les nouvelles clés sont `panelPos` et `group`.
- Le bouton ⇔ (élargir) reste.
- Aucune dépendance et aucune étape de build : la distribution par lien raw ne change pas.
- La version passe à `0.13.0`, dans `@version` et `OVERPASS_UA`.

## Review Focus

1. **Le jeu redessine sa barre** (React), ce qui retire le bouton du DOM. Il doit revenir à côté du téléphone, sans doublon. Ça se teste dans Chrome à la tâche 2.
2. **Page sans téléphone ou téléphone absent un instant :** le bouton flottant prend le relais, puis le bouton revient dans la barre quand le téléphone réapparaît. Test `dockTarget` à la tâche 2.
3. **Fenêtre rétrécie après avoir déplacé le panneau :** le panneau doit rester visible. Test `clampPanel` à la tâche 2.
4. **Budget qui ne permet aucun achat, ou aucun achat qui rapporte :** le conseil le dit en une phrase, sans carte vide. Test `pickAdvice` à la tâche 3.
5. **Ancien `store.tab` venu de la v0.12** (un id d'outil) : il ouvre la bonne rubrique sur le bon outil. Un id inconnu ouvre Branchement. Test `groupOf` à la tâche 1.

---

### Task 1: Rubriques, pastilles et briques communes

**Files:**
- Modify: `pose-ton-son-tools.user.js` (CSS, `TABS` ~l.1715, construction du panneau ~l.1732, `show()`)
- Test: `test/lib.test.js`

**Interfaces:**
- Produces:
  - `GROUPS: Array<{ id: 'mur'|'teuf'|'spot'|'veille', label: string, tabs: string[] }>`, dans cet ordre :
    - `mur` « Mon mur » : `['cablage','achats','devis']`
    - `teuf` « Ma teuf » : `['styles','buvette','meteo']`
    - `spot` « Trouver un spot » : `['spots','oasis','zones']`
    - `veille` « Veille » : `['veille']`
  - `groupOf(tab: string) → string`, l'id de la rubrique, `'mur'` si l'outil est inconnu.
  - Les briques de rendu (non exportées, utilisées par toutes les vues) :
    - `answer({ title, lines: Array<{ head, value?, why? }>, note? }) → string` : la carte de réponse en HTML ;
    - `fold(summary, html, open=false) → string` : un `<details>` ;
    - `howTo(html) → string`, qui vaut `fold('Comment ça marche ?', html)`.
  - Les classes CSS `.answer`, `.answer .head`, `.answer .value`, `.answer .why`, `.sub` (la barre de pastilles), `details.fold`.

- [ ] **Step 1: Write the failing test**

```js
test('ten tools in four groups, and an old tab id still finds its group', () => {
  assert.deepEqual(L.GROUPS.map((g) => g.id), ['mur', 'teuf', 'spot', 'veille']);
  assert.deepEqual(L.GROUPS.flatMap((g) => g.tabs).sort(), ['achats', 'buvette', 'cablage', 'devis', 'meteo', 'oasis', 'spots', 'styles', 'veille', 'zones']);
  assert.equal(L.groupOf('achats'), 'mur');
  assert.equal(L.groupOf('meteo'), 'teuf');
  assert.equal(L.groupOf('oasis'), 'spot');
  assert.equal(L.groupOf('nimporte'), 'mur');
});
```

- [ ] **Step 2: Run `node --test test/lib.test.js`.** Attendu : échec, `L.GROUPS` n'existe pas.
- [ ] **Step 3: Implémenter la navigation.**
  - Le `<nav>` montre les quatre rubriques.
  - Une barre `.sub` en dessous montre les outils de la rubrique en pastilles. Elle est masquée quand la rubrique n'a qu'un outil.
  - `show(tab)` sélectionne la rubrique et la pastille, et enregistre `store.tab`.
  - Cliquer une rubrique ouvre le dernier outil ouvert dans cette rubrique (`store.group` = `{ [groupId]: tab }`), ou son premier outil.
  - `store.tab` par défaut vaut `'cablage'`. Un `store.tab` inconnu est remplacé par `'cablage'`.
  - Écrire `answer`, `fold` et `howTo`, avec leur CSS. Exporter `GROUPS` et `groupOf` dans `Lib`.
- [ ] **Step 4: Run `node --test test/`.** Attendu : tout passe.
- [ ] **Step 5: Commit** `feat(ui): quatre rubriques et des briques de réponse communes`

### Task 2: Le bouton à côté du téléphone, le panneau qui se déplace

**Files:**
- Modify: `pose-ton-son-tools.user.js` (le bouton et le panneau, ~l.1732–1790)
- Test: `test/lib.test.js`

**Interfaces:**
- Produces:
  - `dockTarget(doc: Document) → Element|null` : l'élément avant lequel insérer le bouton.
    - `doc.querySelector('.phone-ctl')` s'il existe ;
    - sinon le parent de `button.phone-btn` ;
    - sinon `null`.
  - `clampPanel(pos: {x,y}|null, size: {w,h}, view: {w,h}) → {x,y}|null` : `null` reste `null` (place par défaut). Le panneau est gardé dans l'écran, avec au moins 40 px de son en-tête visibles : `x` dans `[0, view.w − 120]`, `y` dans `[0, view.h − 40]`.

- [ ] **Step 1: Write the failing tests**

```js
test('the toolbox button goes before the phone, wherever the game draws it', () => {
  const ctl = { id: 'ctl' }, btn = { parentElement: { id: 'par' } };
  assert.equal(L.dockTarget({ querySelector: (s) => (s === '.phone-ctl' ? ctl : null) }), ctl);
  assert.equal(L.dockTarget({ querySelector: (s) => (s === 'button.phone-btn' ? btn : null) }).id, 'par');
  assert.equal(L.dockTarget({ querySelector: () => null }), null);
});

test('a moved panel stays on screen when the window shrinks', () => {
  assert.equal(L.clampPanel(null, { w: 700, h: 900 }, { w: 1000, h: 800 }), null);
  assert.deepEqual(L.clampPanel({ x: 1500, y: 900 }, { w: 700, h: 900 }, { w: 1000, h: 800 }), { x: 880, y: 760 });
  assert.deepEqual(L.clampPanel({ x: -50, y: -10 }, { w: 700, h: 900 }, { w: 1000, h: 800 }), { x: 0, y: 0 });
});
```

- [ ] **Step 2: Run `node --test test/lib.test.js`.** Attendu : échec.
- [ ] **Step 3: Le bouton.**
  - Créer un second hôte shadow, `#ptst-dock`, qui contient un bouton rond de 36 px (icône 🧰, `title` « Boîte à outils », badge conservé).
  - Un `MutationObserver` sur `document.body` (`childList`, `subtree`), étranglé par `requestAnimationFrame`, appelle `dock()` :
    - si `dockTarget(document)` existe et que `#ptst-dock` n'est pas juste avant lui, insérer `#ptst-dock` avant et masquer le bouton flottant ;
    - sinon, montrer le bouton flottant actuel, qui garde son glisser et son double-clic.
  - Les deux boutons ouvrent le panneau.
- [ ] **Step 4: Le panneau.**
  - Faire `pointerdown` sur le `header`, mais pas sur ses boutons, puis déplacer : la position va dans `panelPos`, avec `left`/`top`, `right`/`bottom` à `auto` et la hauteur `min(calc(100vh − 24px), 900px)`.
  - Appliquer `clampPanel` au chargement, au `resize` et à chaque mouvement.
  - Un double-clic sur l'en-tête met `panelPos` à `null` et remet la place CSS d'origine.
  - Le curseur est `grab` sur l'en-tête.
  - Exporter `dockTarget` et `clampPanel` dans `Lib`.
- [ ] **Step 5: Run `node --test test/`.** Attendu : tout passe.
- [ ] **Step 6: Vérifier dans Chrome** avec le harnais de chargement du script, qui bloque tout envoi non-GET.
  - Sur la carte, le bouton est juste à gauche du téléphone.
  - Après un aller-retour vers « Ton garage » puis la carte, il y a encore exactement un `#ptst-dock`.
  - Le panneau se tire par l'en-tête, et le double-clic le remet en place.
- [ ] **Step 7: Commit** `feat(ui): le bouton à côté du téléphone, le panneau se déplace`

### Task 3: Achats, le conseil d'abord

**Files:**
- Modify: `pose-ton-son-tools.user.js` (`views.achats`, `hpTables`, `render`)
- Test: `test/lib.test.js`

**Interfaces:**
- Consumes: `answer`, `fold`, `howTo` (tâche 1). Les options de `adviseWall` gardent leur forme : `{ kind, label, key, box?, count, cents, db, gain, perK, spare, level, locked, newIssues }`.
- Produces:
  - `pickAdvice(options, budgetCents, showLocked, n = 3) → option[]` :
    - parmi les options dans le budget (et non verrouillées, sauf si `showLocked`), les `n` meilleures par `perK` ;
    - si le plus gros `gain` n'y est pas, il remplace la dernière ;
    - le résultat est sans doublon et trié par `gain` décroissant.
  - `adviceText(o, ctx) → { head: string, why: string }`, avec `ctx = { cat, baseDb }` :
    - `head` dit l'action à l'impératif, par exemple « Change les HP de tes 6 Planar BR pour des WD12S351 ». Pour `more` : « Ajoute 1 MTH-30 ». Pour `new` : « Ajoute 1 X (nouveau modèle) ». Pour `swap` : « Remplace tes 6 A par des B ». Pour un ampli ou un groupe, le libellé existant mis à l'impératif.
    - `why` commence toujours par « Ton mur passerait à N dB » (un chiffre après la virgule, virgule française). Ensuite, selon le cas :
      - HP de grave : la comparaison des fiches, « Ce HP n'est pas prévu par le plan (−3 dB), mais il encaisse 650 W au lieu de 280 W » quand il est hors plan ; sinon, la sensibilité et la puissance qui changent ;
      - `spare > 0` : « N déjà dans ton garage, non payé(s) » ;
      - `locked` : « Il faut le niveau N » ;
      - `newIssues` : « À surveiller : … », par `issuesText`.

- [ ] **Step 1: Write the failing tests**

```js
test('the advice keeps the best value, and the biggest gain', () => {
  const o = (label, cents, gain, extra = {}) => Object.assign({ label, cents, gain, perK: gain / (cents / 100000), locked: false }, extra);
  const opts = [o('a', 100000, 1), o('b', 100000, 0.9), o('c', 100000, 0.8), o('big', 1000000, 3), o('lock', 1000, 5, { locked: true }), o('dear', 9e9, 9)];
  assert.deepEqual(L.pickAdvice(opts, 2000000, false).map((x) => x.label), ['big', 'a', 'b']);
  assert.deepEqual(L.pickAdvice(opts, 0, false), []);
  assert.equal(L.pickAdvice(opts, Infinity, true)[0].label, 'dear');
});

test('an off-plan driver is explained in plain words', () => {
  const cat = { drivers: [{ id: 103, model: '12-280/8-A', powerAesW: 280 }, { id: 201, model: 'WD12S351', powerAesW: 650 }],
    enclosures: [{ id: 86, model: 'Planar BR', lfRefDriverId: 103, compatibleDriverIds: [], lfCount: 1 }] };
  const t = L.adviceText({ kind: 'hp', key: 'driver:201:0:0:0', box: 'enclosure:86:201:0:0', from: 'enclosure:86:103:0:0', count: 6, gain: 2.62, db: 133.92, spare: 0, newIssues: [] }, { cat, baseDb: 131.3 });
  assert.equal(t.head, 'Change les HP de tes 6 Planar BR pour des WD12S351');
  assert.match(t.why, /^Ton mur passerait à 133,9 dB\./);
  assert.match(t.why, /pas prévu par le plan \(−3 dB\), mais il encaisse 650 W au lieu de 280 W/);
});
```

- [ ] **Step 2: Run `node --test test/lib.test.js`.** Attendu : échec.
- [ ] **Step 3: Implémenter `pickAdvice` et `adviceText`.**
  - Les candidats `hp` d'`adviseWall` reçoivent aussi `from` (la clé de caisson remplacée), que `adviceText` lit pour l'ancien HP.
  - La perte hors plan affichée vient de `cfg.game['sound.offPlanDb']`, passée dans `ctx.offPlanDb` (3 par défaut).
  - Exporter les deux fonctions dans `Lib`.
- [ ] **Step 4: Réécrire le rendu d'Achats**, dans cet ordre :
  1. L'intro tient en une phrase : « Trouve ce qui fait jouer ton mur plus fort pour le moins cher. » Le texte actuel passe dans `howTo`.
  2. `answer` « Mon conseil pour « nom » — il joue N dB à 10 m », avec les lignes de `pickAdvice`. Pour chaque ligne :
     - `value` « +2,6 dB · 1 866 g », ou « déjà à toi » ;
     - `why` venant de `adviceText` ;
     - une note qui dit que chaque gain est mesuré seul.
     - Si la liste est vide : une phrase, « Aucun achat dans ce budget ne fait jouer ton mur plus fort », plus la cause quand elle est connue (budget à 0, tout est verrouillé).
  3. `fold('Tous les achats essayés (N)')` : un seul tableau avec les colonnes Achat, Prix, Gain, dB pour 1 000 g.
     - Le tri se fait par un clic sur l'en-tête : `perK` par défaut, sinon le prix ou le gain.
     - Des pastilles filtrent : Tout / Caissons (`more`,`new`,`swap` de caissons) / HP / Amplis / Autres.
     - Un clic sur une ligne ouvre en dessous « Mur après », « À surveiller », et ce qui est au garage ou le niveau demandé.
  4. `fold('Le meilleur HP pour chaque caisson')` : pour chaque caisson, une phrase.
     - Si un HP fait mieux : « Pour tes MTH-30, le meilleur HP est le WD12S351 : 128,6 dB max, contre 126,5 avec l'actuel (KL.12SB30). »
     - Sinon : « Pour tes X, ton HP actuel est déjà le meilleur. »
     - En dessous, `fold('Voir les N HP')` avec le tableau actuel.
- [ ] **Step 5: Run `node --test test/`.** Attendu : tout passe.
- [ ] **Step 6: Vérifier en Node** avec `hp.js` (scratchpad, données réelles du « new wall ») : `pickAdvice` et `adviceText` donnent des phrases justes, et le premier conseil est celui des Planar BR avec WD12S351.
- [ ] **Step 7: Commit** `feat(achats): le conseil en phrases d'abord, le détail replié`

### Task 4: Branchement, la réponse d'abord

**Files:**
- Modify: `pose-ton-son-tools.user.js` (`views.cablage`, rendu ~l.2505–2600)

**Interfaces:**
- Consumes: `answer`, `fold`, `howTo`.

- [ ] **Step 1: Réécrire la présentation**, sans toucher au calcul ni à « Appliquer », à sa confirmation ou à l'annulation.
  - L'intro tient en une phrase, et le reste passe dans `howTo`.
  - En tête vient une carte `answer` :
    - « Le meilleur branchement : N dB à 10 m, +X dB par rapport à ton câblage actuel » ;
    - les deux ou trois changements qui comptent le plus (processeur, prises, canaux), repris du détail existant ;
    - les problèmes du jeu à surveiller ;
    - le bouton « Appliquer » de cette variante, juste sous la carte.
  - Le tableau des variantes et leur détail passent dans `fold('Les autres variantes')`.
- [ ] **Step 2: Run `node --test test/`.** Attendu : tout passe.
- [ ] **Step 3: Commit** `feat(branchement): la réponse d'abord`

### Task 5: Devis, Styles, Buvette, Météo

**Files:**
- Modify: `pose-ton-son-tools.user.js` (`views.devis`, `views.styles`, `views.buvette`, `views.meteo`)

**Interfaces:**
- Consumes: `answer`, `fold`, `howTo`.

- [ ] **Step 1: Pour chaque vue :**
  - l'intro tient en une phrase, et le reste va dans `howTo` ;
  - le résultat principal est dit en tête, dans une carte `answer` ;
  - les tableaux existants restent dessous, repliés s'ils dépassent cinq lignes.

  Le résultat principal de chaque vue :
  - **Devis :** la variante qui rapporte le plus, avec ce qu'elle rapporte et pourquoi (public, dons, coût).
  - **Styles :** le style à jouer et l'écart avec le deuxième.
  - **Buvette :** « Oui, ta buvette suffit » ou « Non : il manque N boissons », sur la base du calcul existant.
  - **Météo :** pour chaque spot, la meilleure fenêtre à venir en une phrase.
- [ ] **Step 2: Run `node --test test/`.** Attendu : tout passe.
- [ ] **Step 3: Commit** `feat(ui): devis, styles, buvette et météo disent leur réponse d'abord`

### Task 6: Mes spots, Oasis, Zones, Veille, puis finition

**Files:**
- Modify: `pose-ton-son-tools.user.js` (`views.spots`, `views.oasis`, `views.zones`, `views.veille`, l'en-tête du script), `README.md`

- [ ] **Step 1: Même traitement que la tâche 5.**
  - **Oasis :** « Le meilleur spot trouvé : village, public, premier voisin à N m », puis le tableau.
  - **Mes spots :** le meilleur spot analysé en tête.
  - **Zones et Veille :** une phrase d'intro, avec le reste dans `howTo`.
- [ ] **Step 2: Passer en version `0.13.0`** (`@version`, `OVERPASS_UA`). Dans le README :
  - décrire les rubriques ;
  - dire que le bouton est à côté du téléphone et que le panneau se déplace ;
  - réécrire la ligne Achats (le conseil d'abord).
- [ ] **Step 3: Run `node --test test/`.** Attendu : tout passe.
- [ ] **Step 4: Vérifier dans Chrome**, avec le harnais qui bloque les envois non-GET, puis le nettoyer : ouvrir chaque rubrique et chaque outil. Aucune erreur dans la console, et `__sent` doit être vide. Les calculs qui demandent les modules du jeu ne tournent pas dans ce harnais à cause de la politique de sécurité de la page : ce qui n'a pas pu être vu se dit au joueur.
- [ ] **Step 5: Commit** `feat: une boîte à outils plus claire (v0.13.0)`
