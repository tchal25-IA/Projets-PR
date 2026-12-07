# Suivi des projets · Pôle retraite (Planifique)

Outil interne de suivi des projets du pôle retraite (PR), à la charte Planifique.
La page d’accueil est le tableau de bord du pôle : feuille de route, calendrier, fiches projet (attendus, étapes et délais, comptes rendus de réunion, pièces jointes), synthèse PDF et **brief quotidien envoyé sur Slack à 7h30 du lundi au vendredi**.

Chaque projet ouvre ensuite **son** tableau de bord, à réordonner et à compléter (notes, listes de suivi). Le projet **Classeur démarches** y ajoute les versions de la reprise et l’arborescence thèmes / sous-thèmes / cas, avec les quatre étapes cahier des charges, procédures, code et tests. L’état importé est celui du **7 décembre 2026** (84 cas, dont 37 terminés).

- **Aucune dépendance à installer** : Node.js seul (base SQLite intégrée à Node 22.13+).
- **Accès fermé** : chaque personne entre par un lien personnel, créé dans l’onglet Équipe.
- **Hébergement** : Railway, avec un volume pour la base et les pièces jointes.

---

## 1. Contenu du dossier

| Fichier | Rôle |
|---|---|
| `server.js` | Serveur : API, comptes, pièces jointes, envoi Slack planifié |
| `public/index.html` | Interface (charte Planifique). Sans serveur, elle s'ouvre en **mode démonstration** |
| `public/brief.js` | Règles partagées : statuts, brief Slack, texte de la synthèse, résumé des réunions |
| `public/pdf.js` | Génération du PDF de synthèse |
| `public/demarches.js` | Classeur démarches : thèmes, cas, versions, nettoyage des données |
| `public/dashboard.js` | Tableau de bord personnalisable de chaque projet |
| `public/classeur.json` | Arborescence et cases du classeur au 7 décembre 2026 |
| `public/logo-planifique-*.png` | Logos officiels (marine et blanc) |
| `Dockerfile`, `railway.json` | Déploiement Railway |
| `.env.example` | Liste des variables à renseigner |
| `.cursor/rules/projet.mdc` | Règles lues automatiquement par l'IA de Cursor |
| `docs/CAHIER_DES_CHARGES.md` | Périmètre fonctionnel, modèle de données, évolutions prévues |

---

## 2. Regarder l’outil sans compte

Le code est sur GitHub : https://github.com/tchal25-IA/Projets-PR

Pour l’essai, aucun mot de passe n’est nécessaire. Après `npm run dev`, ouvrez http://localhost:3000 et cliquez **Ouvrir sans compte**, ou allez directement sur http://localhost:3000/?demo=1.

La démonstration charge le classeur démarches au 7 décembre 2026 et des projets d’exemple. Ce que vous modifiez reste dans le navigateur.

Le serveur local, lui, crée au premier démarrage un lien administrateur. `npm run dev` prépare le fichier `.env` (ignoré par Git) et le journal du serveur affiche `LIEN_ADMINISTRATEUR /acces/…`. Pour repartir de zéro, supprimez le dossier `data/`.

```bash
git clone https://github.com/tchal25-IA/Projets-PR.git
cd Projets-PR
npm run dev
```

Node.js **v22.13 ou plus** est requis. Aucun `npm install`.

---

## 3. Dépôt GitHub

Le fichier `.gitignore` empêche l'envoi du `.env` et des données locales. Chaque modification se fait par commit, puis poussée sur `main`.

---

## 4. Déployer sur Railway

1. Sur railway.com : **New Project → Deploy from GitHub repo**, puis sélectionnez le dépôt. Railway détecte le `Dockerfile`.
2. **Ajoutez un volume** (indispensable, sinon les données sont perdues à chaque déploiement) : dans le service, **Settings → Volumes → Add Volume**, chemin de montage **`/data`**.
3. **Variables** (onglet *Variables*) :

| Variable | Valeur |
|---|---|
| `SESSION_SECRET` | 64 caractères aléatoires, **différents** de votre `.env` local : `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `ADMIN_NAME` | Nom du premier lien administrateur, par exemple `Thib`. Lu seulement si la base est vide. |
| `ADMIN_LINK_TOKEN` | Facultatif. Jeton du premier lien si vous voulez le choisir vous-même. Sinon le serveur en génère un et l'écrit dans les journaux : `LIEN_ADMINISTRATEUR`. |
| `DATA_DIR` | `/data` (déjà fixé par le Dockerfile) |
| `SLACK_WEBHOOK_URL` | Laisser vide tant que le webhook Slack n'est pas créé (section 5) |
| `BRIEF_TIME` | `07:30` |
| `BRIEF_DAYS` | `1,2,3,4,5` |
| `APP_URL` | L'adresse publique Railway (étape 4), utilisée plus tard dans le brief Slack |

4. **Settings → Networking → Generate Domain** pour obtenir l'adresse `https://…up.railway.app`, puis renseignez-la dans `APP_URL`.
5. Gardez **une seule instance** (`numReplicas: 1`, déjà réglé) : la base SQLite et l'envoi du brief en dépendent.
6. Ouvrez le lien administrateur (`https://…up.railway.app/acces/…`, visible dans les journaux au premier démarrage). Dans l'onglet **Équipe**, créez un lien par personne et envoyez-le en message privé :
   - **Membre** : voit tous les projets ;
   - **Invité** : ne voit que les projets ouverts pour lui dans la fiche projet.

Chaque mise à jour poussée sur GitHub (Commit puis Sync dans Cursor) redéploie automatiquement l'outil.

---

## 5. Brief quotidien sur Slack

1. Créez une app Slack sur api.slack.com/apps : **Create New App → From scratch**, nommée « Suivi Planifique », dans votre espace de travail.
2. Activez **Incoming Webhooks**, puis cliquez **Add New Webhook to Workspace** et choisissez le canal **privé** du pôle (ex. `#pole-retraite-suivi`).
3. Copiez l'URL obtenue (`https://hooks.slack.com/services/…`) dans la variable `SLACK_WEBHOOK_URL` de Railway.

Selon les réglages de votre espace Slack, l'installation de l'app peut demander l'accord d'un administrateur Slack.

**Fonctionnement de l'envoi**
- Le brief part chaque jour ouvré à 7h30, heure de Genève. Il est envoyé une seule fois par jour, même après un redémarrage.
- Si l'outil redémarre après 7h30, le brief du jour part au redémarrage. Lors du tout premier déploiement un jour ouvré après 7h30, un premier brief part donc immédiatement.
- Un administrateur peut aussi l'envoyer à la main : onglet **Brief & export**, bouton « Envoyer maintenant sur Slack ».

**Contenu du brief**
- étapes en retard ;
- étapes des 7 prochains jours ;
- étapes terminées depuis hier ;
- délais finaux sous 30 jours ;
- réunions récentes ;
- état de chaque projet en cours.

---

## 6. Sauvegardes

Toutes les données sont dans le volume `/data` : `suivi.db` (base) et `files/` (pièces jointes).

- Activez les **sauvegardes du volume** dans Railway (**Volume → Backups**), avec une fréquence quotidienne.
- L'onglet **Brief & export** télécharge la synthèse du pôle en PDF à la date choisie. Le bouton **Synthèse** d'un projet fait de même pour ce projet. La date classe les échéances à partir de l'état enregistré maintenant.

---

## 7. Tableau de bord de chaque projet

Depuis la vue globale, un clic sur un projet ouvre son tableau de bord.

- **Modifier** ouvre la fiche : titre, description, responsable, membres, délai, couleur, étapes, réunions et pièces jointes. **Aperçu** ouvre une image, un PDF ou un texte ; les autres formats se téléchargent. **Personnaliser** réordonne les blocs, en masque, change la couleur, et permet d’ajouter une note ou une liste de suivi. **Supprimer** retire le projet (administrateur), après confirmation. **Synthèse** télécharge le PDF du projet, à la date choisie dans l’onglet Brief & export.
- Ces trois actions sont aussi sur chaque carte de la vue globale.

### Classeur démarches

Le projet est créé au premier démarrage. Son tableau de bord reprend la reprise des procédures :

- **Synthèse** : 84 cas, cases cochées par étape (CDC 59, procédures 57, code 54, tests 37, 37 cas terminés au 7 décembre 2026).
- **Versions** : « Reprise 1 » est l’instantané importé. « Enregistrer la version courante » en fige une nouvelle. « Consulter » est en lecture seule. « Reprendre » recopie un instantané dans la version courante.
- **Thèmes et sous-thèmes** : Résident FR, Résident CH, Résident CH → FR, puis le détail par thème.
- **Cas par thème** : coches CDC, Procédures, Code, Tests. La liste **Suite** met un cas de côté sans effacer les coches : Pour plus tard, En pause, En attente ou Écarté. Le filtre du même nom les retrouve. « Organiser les thèmes » ajoute, renomme, réordonne ou retire un thème, un sous-thème ou un cas.
- **Cas encore ouverts** et **ajustements ouverts** (au départ : ayant droit CMU, demande « sommaire » et question « procédures »).

Les cases modifiées sont enregistrées avec le projet. Le brief Slack et la synthèse PDF incluent l’avancement des cas.

## 8. Sécurité : ce qui est en place et ce qui reste à valider avec l'IT

**En place**
- **Liens et sessions** : chaque personne a un lien secret. L'ouvrir pose un cookie de session signé (`HttpOnly`, `SameSite`, `Secure` en production) pendant 14 jours, puis l'adresse affichée ne contient plus le lien. Un nouveau lien coupe l'ancien et les sessions déjà ouvertes avec lui. 10 essais invalides maximum par quart d'heure.
- **Droits** : contrôlés côté serveur. Un invité ne voit que les projets ouverts pour lui, y compris leurs pièces jointes. Seul un administrateur supprime un projet ou crée les liens.
- **En-têtes de sécurité** : CSP stricte, protection contre l'intégration dans une autre page, et en-tête obligatoire sur toutes les écritures (anti-CSRF).
- **Journal** : chaque action (connexion, création, modification, fichier) est tracée et consultable via `/api/journal` (administrateur).

**À faire valider**
- **Hébergement des données** : l'hébergement sur Railway et la région du serveur (choisir une région européenne dans **Settings → Region**).
- **Pièces jointes** : stockées sur le volume Railway, non chiffrées individuellement. Éviter d'y déposer des documents clients nominatifs tant que l'IT n'a pas validé.
- **Connexion Microsoft 365 (SSO)** : non activée pour l'instant (choix laissé ouvert). Voir l'évolution n°1 dans `docs/CAHIER_DES_CHARGES.md` pour l'ajouter avec Cursor.
