# Fiche Chrome Web Store

Textes à reporter dans le tableau de bord développeur du Chrome Web Store, onglets **Fiche Play Store** et **Confidentialité**, à chaque version qui change les permissions ou les données collectées (LXP-55). À tenir à jour avec `manifest.json` et `regles-confidentialite.html`.

Dernière revue : v1.3.8, 27/11/2026.

## Fiche

**Nom** (champ `name` du manifest, inchangé pour l'instant) : `LinkXP - LinkedIn stats collector`

> Point à arbitrer : le règlement du Web Store interdit de laisser croire à un lien avec une autre marque. « LinkedIn » dans le nom est toléré pour décrire la fonction, mais « LinkXP — statistiques de vos posts LinkedIn » le fait plus clairement, et la mention de non-affiliation ci-dessous doit figurer dans la description.

**Résumé** (champ `description` du manifest, 132 caractères au plus) :

> Importe les statistiques de vos publications LinkedIn dans votre compte LinkXP, pour analyser ce qui fonctionne.

**Catégorie** : Productivité (outils).

**Description** :

> LinkXP analyse vos publications LinkedIn et vous dit ce qui fonctionne pour vous. Cette extension importe dans votre compte LinkXP les statistiques de vos propres publications : il faut un compte LinkXP (app.linkxp.net).
>
> Ce que fait l'extension
> • Elle lit, depuis votre session LinkedIn et dans un onglet LinkedIn ouvert, la liste de vos publications des 12 derniers mois et leurs statistiques : impressions, réactions, commentaires, republications, enregistrements, envois, vues du profil et abonnés gagnés.
> • Elle les envoie à votre compte LinkXP, où vous retrouvez l'analyse.
> • Sur demande, elle importe aussi les compétences de votre profil.
>
> Quand elle collecte
> • Quand vous cliquez sur « Collecter mes publications ».
> • Automatiquement une fois par semaine au plus, si Chrome est ouvert avec un onglet LinkedIn. Vous pouvez désactiver la collecte automatique depuis votre compte LinkXP.
>
> Une collecte discrète
> L'extension avance lentement (plusieurs secondes entre deux requêtes, 300 requêtes par jour au plus), reprend seule après une interruption, et s'arrête immédiatement si LinkedIn signale un usage inhabituel. Vous pouvez la mettre en pause à tout moment.
>
> Vos données
> L'extension ne lit que vos propres publications et statistiques. Elle ne lit ni votre historique de navigation, ni les autres sites. Les données vont uniquement à LinkXP, ne sont ni vendues ni partagées. Délier l'extension efface ses données locales. Règles de confidentialité : https://app.linkxp.net/regles-confidentialite
>
> LinkXP n'est ni affilié à LinkedIn, ni approuvé par LinkedIn. LinkedIn est une marque de LinkedIn Corporation.

## Confidentialité

**Finalité unique** :

> Importer dans le compte LinkXP de l'utilisateur les statistiques de ses propres publications LinkedIn, pour qu'il les analyse dans LinkXP.

**Justification des permissions** :

| Permission | Justification |
|------------|---------------|
| `storage` | Conserver la liaison avec le compte LinkXP (jetons), l'avancement de la collecte pour la reprendre après une interruption, et le nombre de requêtes du jour. |
| `alarms` | Reprendre une collecte interrompue après un délai, la reprendre le lendemain quand la limite de requêtes du jour est atteinte, et vérifier chaque heure si la collecte automatique hebdomadaire est due. |
| `scripting` | Exécuter les requêtes de collecte dans un onglet LinkedIn ouvert, avec la session de l'utilisateur, et lire la page de ses compétences. |
| Hôte `https://www.linkedin.com/*` | Lire les publications, leurs statistiques et le profil de l'utilisateur. |
| Hôte `https://app.linkxp.net/*` | Envoyer les données au compte LinkXP de l'utilisateur, lire son réglage de collecte automatique, et recevoir la liaison depuis la page de connexion LinkXP (`externally_connectable`). |

**Code distant** : Non, je n'utilise pas de code distant. Tout le code est dans le package ; les requêtes à LinkedIn et à LinkXP ne chargent que des données.

**Données collectées** (cases à cocher) :

| Catégorie | Cocher | Pourquoi |
|-----------|--------|----------|
| Informations permettant d'identifier personnellement l'utilisateur | Oui | Identifiant de profil LinkedIn et identifiant public, pour rattacher les publications au compte. |
| Informations relatives à la santé | Non | |
| Informations financières et de paiement | Non | |
| Informations d'authentification | Non | Aucun mot de passe ni identifiant LinkedIn n'est lu ni transmis. Les jetons stockés sont émis par LinkXP pour la liaison et ne quittent pas le navigateur, sauf vers LinkXP. |
| Communications personnelles | Non | Les commentaires sont seulement comptés ; leur texte et leurs auteurs ne sont pas transmis. Aucun message privé n'est lu. |
| Position | Non | |
| Historique Web | Non | Plus de permission `tabs` depuis la v1.3.8 : l'extension ne voit que les onglets LinkedIn et LinkXP. |
| Activité de l'utilisateur | Non | Aucun suivi des clics, de la navigation ou de la saisie. |
| Contenu du site Web | Oui | Texte, type et date des publications de l'utilisateur, leurs statistiques, nombre d'abonnés, compétences du profil. |

**Certifications** (les trois à cocher) :
- Je ne vends ni ne transfère les données des utilisateurs à des tiers, en dehors des cas d'utilisation approuvés.
- Je n'utilise ni ne transfère les données des utilisateurs à des fins sans rapport avec la finalité unique de mon article.
- Je n'utilise ni ne transfère les données des utilisateurs pour déterminer leur solvabilité ou pour accorder des prêts.

**Règles de confidentialité** : `https://app.linkxp.net/regles-confidentialite`, page Contao publiée à partir de `regles-confidentialite.html`. Jamais l'adresse `preview.php/…` : elle exige une session du back-office, l'examinateur du Store ne la verrait pas. À mettre à jour avant de soumettre la v1.3.8 : la version publiée du 19/10/2026 annonce encore une collecte uniquement manuelle.

## Avant chaque soumission

1. Les permissions de `manifest.json` correspondent au tableau ci-dessus.
2. Les données envoyées par `collector.js` correspondent aux catégories cochées et à `regles-confidentialite.html`.
3. La page de règles de confidentialité publiée est à jour (date de mise à jour comprise) : l'ouvrir dans une fenêtre de navigation privée, sans session Contao.
