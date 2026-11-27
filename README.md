# LinkXP Collector — Extension Chrome

Extension Chrome (Manifest V3) qui collecte les publications LinkedIn d'un utilisateur et leurs statistiques, puis les envoie à l'API [LinkXP](https://www.linkxp.net/) pour analyse.

L'extension ne publie rien, ne modifie rien et n'interagit pas avec LinkedIn au nom de l'utilisateur. La collecte est déclenchée manuellement, s'exécute lentement en arrière-plan avec un délai aléatoire entre chaque requête et un plafond de requêtes par jour, et s'arrête immédiatement si LinkedIn signale un blocage.

---

## Stack et prérequis

- **Chrome / Chromium** 116+ (Manifest V3, `chrome.action.openPopup` utilisé depuis Chrome 127)
- **JavaScript natif** — pas de build, pas de bundler, pas de dépendance npm
- L'extension communique avec l'API LinkXP (`https://app.linkxp.net/api/v1`)

## Structure du dépôt

```
.
├── manifest.json        # Manifest V3 : permissions, service worker, externally_connectable
├── background.js        # Service worker — auth (device linking, tokens), orchestration de la collecte
├── collector.js         # Module de collecte — parsing des réponses LinkedIn, logique d'inventaire
│                        #   et de statistiques détaillées, envoi par lots à l'API LinkXP
├── popup.html           # Interface popup de l'extension
├── popup.js             # Logique popup — liaison compte, déclenchement collecte, collecte compétences
├── styles.css           # Styles de la popup
├── icons/               # Icônes de l'extension (16, 48, 128 px — PNG + SVG source)
├── store/               # Fiche du Chrome Web Store (textes, permissions, données déclarées) et
│                        #   règles de confidentialité à publier ; non inclus dans le paquet
├── .gitignore
└── README.md
```

### Rôle de chaque module

**`background.js`** — Service worker principal. Gère l'authentification par device linking (init → validation web → tokens), le refresh automatique des tokens, et les appels authentifiés à l'API LinkXP. Instancie `LinkXPCollector` pour lancer une collecte, manuelle ou automatique (vérification horaire, réglage lu sur l'API).

**`collector.js`** — Chargé par `background.js` via `importScripts()`. Contient :
- `LinkXPParsers` : fonctions pures de parsing (inventaire, statistiques, commentaires)
- `LinkXPCollector` : orchestration d'un passage de collecte (profil → abonnés → inventaire → file de collecte détaillée traitée post par post), persisté pour reprendre après une interruption
- `linkxpLinkedInRequest()` : fonction injectée dans un onglet LinkedIn via `chrome.scripting` pour exécuter les requêtes avec la session de l'utilisateur

**`popup.js`** — Interface utilisateur. Actions : ouvrir l'app LinkXP (onglet existant réutilisé), lier/délier le compte LinkXP, collecter les publications, mettre en pause / reprendre la collecte, collecter les compétences. Affiche le réglage de collecte automatique, la progression et la couverture (« statistiques détaillées pour X de vos Y posts ») en temps réel via `chrome.storage.onChanged`.

## Installation

L'extension s'installe depuis le Chrome Web Store : [LinkXP — LinkedIn Stats Collector](https://chromewebstore.google.com/detail/linkxp-linkedin-stats-col/ohokllohblbpglaehhjjfncdkommmbon) (ID `ohokllohblbpglaehhjjfncdkommmbon`). Chrome la met ensuite à jour automatiquement.

Une ancienne version installée à partir d'un fichier zip doit être supprimée depuis `chrome://extensions` : elle a un autre ID, que l'API LinkXP n'accepte plus pour lier un compte.

## Installation en développement (contributeurs)

Le mode développeur est réservé aux contributeurs.

1. Cloner le dépôt :
   ```bash
   git clone https://github.com/lexprodsas/linkxp-collector-extension.git
   ```

2. Ouvrir `chrome://extensions/` dans Chrome

3. Activer le **mode développeur** (toggle en haut à droite)

4. Cliquer **Charger l'extension non empaquetée** et sélectionner le dossier cloné

5. L'extension apparaît dans la barre d'outils. Cliquer dessus pour ouvrir la popup.

L'extension pointe par défaut vers l'API de production (`https://app.linkxp.net/api/v1`). Pour utiliser une API locale ou de staging, modifier `apiBaseUrl` et `webBaseUrl` dans le constructeur de `BackgroundLinkXPAuth` (`background.js`).

## Configuration

### Clé du manifest

Le champ `key` dans `manifest.json` est la **clé publique** de l'extension. Elle fixe l'identifiant de l'extension (`chrome.runtime.id`) quel que soit l'environnement, ce qui est nécessaire pour que `externally_connectable` fonctionne (communication entre `app.linkxp.net` et l'extension).

**Ne pas modifier ni supprimer cette clé** : l'API LinkXP utilise l'ID d'extension pour identifier les appels légitimes.

Le Chrome Web Store refuse un manifest qui contient `key` : `package.ps1` la retire de la copie packagée. L'ID de production est celui attribué par le Web Store (`ohokllohblbpglaehhjjfncdkommmbon`), le seul que l'API LinkXP accepte. Pour qu'une copie chargée en mode développeur ait le même ID, remplacer la valeur de `key` par la clé publique affichée dans le tableau de bord développeur (Package > Afficher la clé publique). C'est une clé publique : elle peut figurer dans le dépôt. La clé privée, elle, n'y a jamais sa place.

### Constantes de collecte

Les paramètres de collecte sont dans l'objet `LINKXP_COLLECT` en tête de `collector.js` :

| Constante | Valeur | Description |
|-----------|--------|-------------|
| `INVENTORY_DELAY_MS` | 3 000 – 5 000 | Délai aléatoire entre deux requêtes de l'inventaire (ms) |
| `DETAIL_DELAY_MS` | 8 000 – 15 000 | Délai aléatoire entre deux requêtes de la collecte détaillée (ms) |
| `LONG_PAUSE_EVERY` / `LONG_PAUSE_MS` | 25 / 3 – 6 min | Pause longue toutes les 25 pages de statistiques |
| `DAILY_REQUEST_CAP` | 300 | Requêtes LinkedIn par jour, tous passages confondus (réglable en développement, voir plus bas) |
| `INVENTORY_WINDOW_DAYS` | 380 | L'inventaire s'arrête à la page dont la dernière activité a plus de 365 jours + 15 de marge |
| `INVENTORY_MAX_PAGES` | 30 | Plafond de sécurité de l'inventaire (× 50 = 1 500 activités) ; atteint, il ajoute l'anomalie `inventory_truncated` au journal |
| `MATURITY_DAYS` | 7 | Aucun post n'est détaillé avant J+7 |
| `DETAIL_WINDOW_DAYS` | 365 | Seuls les posts des 12 derniers mois sont détaillés |
| `REFRESH_WINDOW_DAYS` | 90 | Âge maximal d'un post pour une actualisation automatique |
| `REFRESH_MIN_GROWTH` / `REFRESH_MIN_INTERACTIONS` | 15 % / 5 | Hausse des interactions qui déclenche une actualisation |
| `MAX_AUTO_REFRESHES` | 2 | Actualisations automatiques par post |
| `MAX_DETAIL_FAILURES` | 3 | Échecs consécutifs avant de marquer un post indisponible |

## Fonctionnement

1. **Liaison du compte** — L'utilisateur lie l'extension à son compte LinkXP via un flux device linking : l'extension demande un token temporaire à l'API, ouvre une page de validation sur `app.linkxp.net`, et reçoit les tokens d'accès en retour.

   **Déliaison** — Manuelle (popup), demandée par l'app à la suppression du compte, ou constatée sur un refus de l'API : `403 DEVICE_REVOKED` sur un appel, ou refresh token refusé (`401`/`403` sur `/auth/refresh`). Un `401` sur un appel déclenche d'abord un refresh forcé et un nouvel essai. Une panne réseau ou un `5xx` au refresh ne délie pas. La déliaison efface les tokens et les données de collecte du compte (`collectJob` et ses lignes pas encore envoyées, `collectState`, réglage de collecte automatique) : rien ne part vers un compte lié ensuite. Le compteur du plafond du jour est gardé : il protège le compte LinkedIn. Une collecte en cours s'arrête au prochain point d'arrêt, puis ses données sont effacées. Hors déliaison manuelle, la popup explique la cause une fois à son ouverture.

   Message de l'app à la suppression du compte (`externally_connectable`, depuis `app.linkxp.net`) :
   ```js
   chrome.runtime.sendMessage(EXTENSION_ID, { type: 'LINKXP_UNLINK', deviceId }, response => {
       // response.data.unlinked : true si cet appareil était lié au compte supprimé
   });
   ```
   `deviceId` est celui renvoyé par `LINKXP_PING` pour le compte supprimé : l'extension ne se délie que s'il correspond au sien, pour qu'un autre compte ouvert dans le même navigateur ne la délie pas. Sans ce message (extension fermée, autre navigateur), la déliaison a lieu au premier appel refusé, à condition que l'app révoque les appareils du compte (`tl_device_tokens`).

2. **Inventaire** — L'extension parcourt le flux de publications LinkedIn de l'utilisateur (via un onglet LinkedIn ouvert), du plus récent au plus ancien, jusqu'à la première page qui atteint 12 mois et 15 jours d'ancienneté, et envoie la liste à l'API LinkXP par lots.

   **Format des publications** — Déduit du type du bloc de contenu LinkedIn (`LinkXPParsers.MEDIA_TYPES`) : `image`, `video`, `document`, `article`, `poll`, `event`, `celebration`, `job` ; `text` sans bloc de contenu mais avec un texte ; `reshare` pour un repartage commenté. `EntityComponent` est une carte générique (offre d'emploi, page entreprise, profil…) : `job` seulement si elle renvoie à une offre d'emploi (`/jobs/view/` ou `jobPosting`), cas vérifié sur des republications d'annonces ; les autres cartes restent non connues. Un type absent de la liste, ou un post sans texte ni contenu, reste « non connu » (`mediaType: null`) : il n'est jamais classé par défaut, et le moteur l'écarte des comparaisons de format. Un type inconnu est signalé dans le journal par l'anomalie `media_unknown_<type>` (ex. `media_unknown_entitycomponent`), pour l'ajouter à la liste une fois identifié.

3. **File de collecte détaillée** — Seuls les posts qui en ont besoin y entrent : originaux publiés depuis 7 jours à 12 mois dont le détail est absent ou incomplet (visites de profil ou abonnés gagnés vides), les plus récents d'abord. Viennent en tête les demandes d'actualisation faites depuis l'app, en dernier les posts complets de moins de 90 jours dont les réactions + commentaires + reposts de l'inventaire ont augmenté d'au moins 15 % et de 5 depuis leur dernier détail (deux fois au plus). Un post complet qui n'a pas bougé n'est jamais recollecté.

4. **Statistiques détaillées** — Pour chaque post de la file : page de statistiques, puis commentaires (lus une fois, relus seulement si leur total a changé). Chaque post est envoyé à l'API dès qu'il est collecté. Un post en échec trois fois de suite est marqué indisponible et sort de la file.

5. **Arrière-plan et reprise** — Le passage (file, avancement, lignes et journal pas encore envoyés) est persisté dans `chrome.storage.local.collectJob`. Les attentes longues sont découpées en tranches de 20 s pour que le service worker ne soit pas arrêté. Une collecte interrompue (service worker arrêté, Chrome fermé, veille) reprend seule après un délai ; au plafond du jour, elle reprend le lendemain (`chrome.alarms`). Jamais après un signal de blocage LinkedIn ni une pause demandée par l'utilisateur.

6. **Collecte automatique** — Toutes les heures (`chrome.alarms`, `linkxp-auto-collect`), l'extension vérifie si une collecte est due : dernier passage, manuel ou automatique, plus ancien que l'intervalle fixé par l'app (7 jours), et un onglet LinkedIn ouvert. Elle n'ouvre pas d'onglet LinkedIn d'elle-même : la session doit être active, sinon la page de connexion serait prise pour un blocage. Le réglage du membre est lu alors seulement, par `GET /linkedin/settings` (`autoCollect`, `autoCollectIntervalDays`), désactivable depuis la page compte de l'app et coupé à la fin de l'accès. Aucune collecte automatique tant qu'un passage est en cours ou au plafond du jour. Après une pause demandée par l'utilisateur, elle est bloquée 24 h, puis repart sur un nouveau passage, inventaire compris. Après un blocage LinkedIn, elle est suspendue : seule une collecte relancée à la main la réactive. Le passage est le même qu'une collecte manuelle (rythme discret, plafond du jour) ; il commence par une ligne `collect_event` / `start_auto` (`start_manual` pour une collecte lancée depuis la popup). La popup affiche le réglage et la date de la prochaine collecte automatique.

7. **Journal du déroulement** — Les reprises et les pauses longues sont journalisées avec les appels LinkedIn (`POST /linkedin/collect-log`), sous la route `collect_event` : cause dans `target`, durée dans `durationMs`, `success = 1` et aucune anomalie, pour ne pas déclencher l'alerte de collecte. Causes :

   | `target` | Quand | `durationMs` |
   |----------|-------|--------------|
   | `resume_sw_restart` | Reprise après un arrêt du service worker, Chrome restant ouvert | Durée de l'interruption (depuis le dernier signe de vie) |
   | `resume_browser_start` | Reprise après une fermeture de Chrome | Idem |
   | `resume_next_day` | Reprise automatique après le plafond du jour | Depuis l'arrêt sur plafond |
   | `resume_manual` | **Reprendre la collecte** dans la popup | Depuis l'arrêt précédent |
   | `resume_unknown` | Reprise automatique sans cause enregistrée (ne devrait pas arriver) | Depuis le dernier appel LinkedIn |
   | `wake_from_sleep` | Sortie de veille détectée pendant une attente | Durée de la veille |
   | `long_pause_start` / `long_pause_end` | Début et fin d'une pause longue | Durée prévue / durée réelle |

   Chrome fermé ou service worker arrêté se distinguent par `chrome.storage.session`, vidé à la fermeture de Chrome. Le dernier signe de vie (`chrome.storage.local.collectHeartbeat`) est noté toutes les 20 s pendant les attentes.

8. **Progression** — L'état de la collecte est partagé avec la popup via `chrome.storage.local.collectState`. La collecte continue même si la popup est fermée.

Le détail du protocole de collecte, du parsing et de la gestion des anomalies est documenté dans les commentaires de `collector.js`.

### Tester l'arrêt sur blocage

Une copie chargée en mode développeur (pas celle du Store) peut simuler un signal de blocage LinkedIn. À faire avant toute première collecte sur le compte d'un testeur, pour chaque signal :

1. `chrome://extensions/` > LinkXP > **service worker** : dans la console, armer la simulation
   ```js
   chrome.storage.local.set({ simulateBlock: { signal: '429', route: 'post_stats' } })
   ```
   `signal` : `429`, `999`, `login` (redirection vers la connexion) ou `checkpoint` ; `route` : `post_stats` (page de statistiques, par défaut), `comments`, `profile_updates`… ou `any` pour la prochaine requête. La requête visée n'est pas envoyée à LinkedIn ; la simulation sert une seule fois.
2. Lancer **Collecter mes publications**. Sur `post_stats`, il faut au moins un post dans la file de détail (sinon prendre `any`).
3. Vérifier :
   - la console affiche `Blocage LinkedIn simulé` et plus aucune requête LinkedIn ne part ensuite (onglet Réseau de l'onglet LinkedIn) ;
   - la popup affiche « Collecte momentanément indisponible. Réessayez plus tard. », sans bouton **Reprendre la collecte** ;
   - `chrome.storage.local.get(['collectJob', 'collectState'])` : `collectJob.status` et `collectState.status` valent `blocked` ;
   - `chrome.alarms.getAll()` ne contient pas `linkxp-collect-resume`, y compris après un arrêt du service worker (bouton « Arrêter » dans `chrome://serviceworker-internals`) ou un redémarrage de Chrome ;
   - dans `tl_linkedin_collect_log`, la dernière ligne du passage : statut HTTP simulé (200 pour `login` / `checkpoint`), `success = 0`, anomalies `blocked_429`, `blocked_999` ou `redirected_to_verification`, plus `simulated_block`.
4. La collecte ne repart que si l'utilisateur la relance (nouveau passage, inventaire compris).

### Tester le plafond du jour et une collecte en plusieurs passages

Une copie chargée en mode développeur peut baisser le plafond de requêtes du jour, pour qu'un compte de test l'atteigne sans 300 requêtes. Le test dure deux jours : la reprise a lieu le lendemain, entre 0 h 10 et 0 h 40, Chrome restant ouvert.

1. `chrome://extensions/` > LinkXP > **service worker** : dans la console, baisser le plafond
   ```js
   chrome.storage.local.set({ devDailyCap: 30 })
   ```
   Le compte de test doit avoir assez de posts détaillables (plus de J+7, moins de 12 mois) pour dépasser 30 requêtes, inventaire compris.
2. Lancer **Collecter mes publications**.
3. Jour 1, vérifier :
   - la popup affiche « Limite du jour atteinte : la collecte reprendra seule demain, laissez Chrome ouvert. » ;
   - `chrome.storage.local.get(['collectJob', 'collectState', 'collectDaily'])` : `status` vaut `daily_cap`, `collectDaily.count` vaut au plus 30 ;
   - **Collecter mes publications** est désactivé ; seul **Pause** est proposé ;
   - `chrome.alarms.getAll()` contient `linkxp-collect-resume`, prévue le lendemain peu après minuit ;
   - relance manuelle le jour même (**Pause**, puis **Reprendre la collecte**) : aucune nouvelle requête LinkedIn, le statut revient à `daily_cap` et l'alarme du lendemain est reprogrammée ;
   - noter les URN des posts déjà détaillés.
4. Jour 2, après la reprise automatique :
   - les posts détaillés le jour 1 ne sont pas redemandés (journal de la console, `tl_linkedin_collect_log`) ;
   - le passage repart sur la suite de la file et s'arrête de nouveau à 30 requêtes s'il reste des posts ;
   - côté plateforme : pas de doublon dans `tl_linkedin_stats`, `tl_member.linkedin_collected_at` mis à jour à chaque passage.
5. Fin du test : `chrome.storage.local.remove('devDailyCap')` rétablit le plafond de 300.

Le réglage est ignoré sur une installation du Store.

### Tester la collecte automatique

Copie chargée en mode développeur, compte lié, onglet LinkedIn ouvert :

1. Console du service worker : raccourcir l'intervalle
   ```js
   chrome.storage.local.set({ devAutoCollectIntervalMinutes: 5 })
   ```
2. Lancer la vérification sans attendre l'alarme horaire, et lire la décision :
   ```js
   await maybeAutoCollect()
   ```
   Réponses attendues selon l'état : `pas encore due` (collecte de moins de 5 min), `aucun onglet LinkedIn ouvert`, `désactivée dans le compte LinkXP` (réglage coupé dans l'app), `passage paused depuis moins de 24 h`, `passage blocked`, `lancée`. Pour simuler une pause de plus de 24 h : `chrome.storage.local.get('collectJob').then(({ collectJob }) => chrome.storage.local.set({ collectJob: { ...collectJob, endedAt: Date.now() - 25 * 3600e3 } }))`.
3. Sur `lancée` : la popup affiche la collecte en cours, et le passage commence par une ligne `collect_event` / `start_auto` dans `tl_linkedin_collect_log`.
4. Désactiver la collecte automatique dans la page compte de l'app : la popup affiche « Collecte automatique désactivée », `maybeAutoCollect()` répond `désactivée dans le compte LinkXP`.
5. `chrome.alarms.getAll()` contient `linkxp-auto-collect` (toutes les 60 min), y compris après un redémarrage de Chrome.
6. Fin du test : `chrome.storage.local.remove('devAutoCollectIntervalMinutes')`.

### Tester la déliaison

Compte de test lié, une collecte terminée :

1. **Appareil révoqué côté plateforme** : noter le `deviceId` (`chrome.storage.local.get('linkxp_device_id')` dans la console du service worker), puis en base
   ```sql
   UPDATE tl_device_tokens SET is_revoked = 1 WHERE device_id = '…';
   ```
   Ouvrir la popup : elle lit le réglage de collecte automatique, reçoit `403 DEVICE_REVOKED`, passe à « Compte non lié » et affiche « LinkXP a révoqué cette extension… ». `chrome.storage.local.get(null)` : plus de tokens, ni `collectJob`, ni `collectState` ; `collectDaily` est gardé.
2. **Message de l'app** : relier l'extension, puis depuis la console d'une page `app.linkxp.net` (ID de l'extension dans `chrome://extensions`)
   ```js
   chrome.runtime.sendMessage('<ID>', { type: 'LINKXP_UNLINK', deviceId: 'autre' }, console.log)   // unlinked: false, rien ne change
   chrome.runtime.sendMessage('<ID>', { type: 'LINKXP_UNLINK', deviceId: '<deviceId>' }, console.log) // unlinked: true
   ```
   Popup : « Votre compte LinkXP a été supprimé… », compte non lié.
3. **Pendant une collecte** : envoyer le message pendant la collecte détaillée. Elle s'arrête après le post en cours, puis `collectJob` est effacé.
4. **Déliaison manuelle** : **Délier le compte** dans la popup efface aussi `collectJob` et `collectState` (« Aucune collecte pour le moment »).

### Vérifier la détection des formats

Sur un compte de test qui a au moins un post de chaque format (image, texte seul, sondage, carrousel, document, offre d'emploi, événement, célébration), après une collecte :

1. Console du service worker :
   ```js
   console.table((await chrome.storage.local.get('collectJob')).collectJob.formats)
   ```
   Une ligne par couple « type LinkedIn → format détecté », avec le nombre de posts et trois URN d'exemple. Ouvrir un exemple : `https://www.linkedin.com/feed/update/<urn>/`.
2. Pour chaque format, vérifier que le post ouvert est bien de ce format.
3. Une ligne `… → non connu` donne le type LinkedIn d'un format pas encore reconnu : l'ajouter à `MEDIA_TYPES` (et son libellé côté plateforme, `PublicationAnalyzer::MEDIA_LABELS`) s'il doit compter comme un format.

### Tester la journalisation des reprises

Pendant une collecte détaillée en cours (copie de développement ou du Store) :

1. **Arrêt du service worker** : `chrome://serviceworker-internals` > LinkXP > **Stop**. La collecte reprend seule une à deux minutes plus tard ; le passage contient une ligne `collect_event` / `resume_sw_restart`.
2. **Fermeture de Chrome** : fermer toutes les fenêtres pendant la collecte, rouvrir Chrome. Ligne `resume_browser_start`, `durationMs` proche du temps passé Chrome fermé.
3. **Veille** : mettre l'ordinateur en veille quelques minutes pendant la collecte. Ligne `wake_from_sleep` avec la durée de la veille.
4. **Reprise manuelle** : **Pause**, attendre, **Reprendre la collecte**. Ligne `resume_manual`.
5. **Pauses longues** : toutes les 25 pages de statistiques, une ligne `long_pause_start` puis `long_pause_end`.

Requête de lecture côté plateforme :
```sql
SELECT FROM_UNIXTIME(called_at), route, target, duration_ms / 1000 AS secondes
FROM tl_linkedin_collect_log WHERE run_id = '…' ORDER BY called_at, id;
```
Un écart de plus de quelques minutes entre deux appels LinkedIn sans ligne `collect_event` qui l'explique signale un arrêt non détecté.

## Build et packaging

Pas de build nécessaire. L'extension est distribuée uniquement par le Chrome Web Store. Pour publier une nouvelle version :

1. Mettre à jour `version` dans `manifest.json`. Si les permissions ou les données envoyées changent : mettre à jour `store/fiche-chrome-web-store.md` et `store/regles-confidentialite.html`, publier la page de confidentialité, puis reporter la fiche dans le tableau de bord (onglets Fiche et Confidentialité), en suivant la liste « Avant chaque soumission » de la fiche
2. Créer le paquet (retire le champ `key` du manifest et n'inclut que les fichiers de l'extension) :
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\package.ps1
   ```
   Le zip `linkxp-X.Y.Z.zip` est créé à la racine.
3. L'envoyer depuis le tableau de bord développeur du Chrome Web Store (Package > Importer un nouveau package), puis soumettre la version pour examen
4. Une fois la version publiée par le Store, mettre à jour la version attendue côté plateforme (`CHROME_EXTENSION_VERSION`) : l'écran de constats signale alors les installations restées sur une version plus ancienne. Ne pas le faire avant la publication, sinon tous les utilisateurs verraient « nouvelle version disponible » sans pouvoir l'obtenir
5. Le zip n'est pas distribué hors du Store et ne doit pas être committé : il est exclu par `.gitignore`

## Contribuer

- Pas de bundler ni de transpileur : JavaScript natif, compatible Chrome 116+
- Respecter la structure existante : parsing pur dans `LinkXPParsers`, effets de bord dans `LinkXPCollector`
- Commenter en français (cohérence avec le code existant)
- Tester manuellement sur un compte LinkedIn avec des publications
- Ouvrir une issue avant une PR pour discuter de l'approche

## Limites connues

- **Libellés de statistiques** : le parsing de la page de statistiques LinkedIn repose sur des libellés textuels. Seuls le français et l'anglais sont supportés (`STATS_PATTERNS` dans `collector.js`). D'autres langues LinkedIn produiront des valeurs nulles.
- **Commentaires** : seule la première page de commentaires (100) est chargée. Au-delà, le compteur de commentaires lecteurs peut être sous-estimé.
- **Durée du token** : le jeton d'accès expire après 7 heures (fixe). Le refresh est automatique tant que le refresh token est valide.
- **Routes LinkedIn non officielles** : l'extension s'appuie sur des routes internes de LinkedIn qui peuvent changer sans préavis.

## Ressources

- [LinkXP — Site du projet](https://www.linkxp.net/)
- Documentation interne de l'API : disponible pour les contributeurs sur demande

## Licence

Ce projet est distribué sous licence MIT. Voir le fichier [LICENSE](LICENSE).

## Disclaimer

Ce projet n'est pas affilié à, ni approuvé par LinkedIn Corporation. L'extension utilise des interfaces non documentées de LinkedIn susceptibles de changer à tout moment. Utilisation à vos propres risques. Respectez les conditions d'utilisation de LinkedIn.
