# Cahier des charges : suivi des projets du pôle retraite

## 1. Objectif
Disposer d'un outil unique, partagé entre Thib (chef de projet pôle retraite) et son responsable, pour suivre les projets du pôle, en particulier ceux assignés à Thib. Chaque matin, un point de situation part automatiquement sur Slack.

## 2. Utilisateurs et droits

| Rôle | Qui | Voit | Peut |
|---|---|---|---|
| Administrateur | Thib | Tous les projets | Tout, y compris gérer les comptes, ouvrir un projet aux invités, supprimer un projet, envoyer le brief à la main |
| Membre | Responsable | Tous les projets | Créer et modifier des projets, déposer et retirer des pièces jointes, archiver |
| Invité | Collègues ponctuels | Les projets qui lui sont ouverts | Modifier ces projets (étapes, réunions) et déposer des pièces jointes |

## 3. Fonctionnalités livrées (version 1)

1. **Vue globale** :
   - quatre chiffres clés : projets actifs, étapes dans les 7 jours, étapes en retard, prochain délai final ;
   - feuille de route : une ligne par projet, les étapes, le délai final et un repère pour aujourd'hui ;
   - cartes projet ;
   - filtre « Mes projets » / « Tout le pôle ».
2. **Calendrier** mensuel des étapes, délais finaux et réunions, avec l'agenda du mois en dessous.
3. **Fiche projet** :
   - titre, description, responsable, membres, délai final, couleur ;
   - accès des invités ;
   - ce qui est attendu (livrables cochables) ;
   - étapes datées cochables, avec la date de réalisation enregistrée ;
   - comptes rendus de réunion avec résumé automatique des décisions et actions ;
   - pièces jointes (20 Mo max. par fichier) ;
   - archivage et suppression.
4. **Statut calculé automatiquement** :
   - « Terminé » si toutes les étapes sont faites ;
   - « En retard » si une étape ou le délai final est dépassé ;
   - « Échéance proche » si la prochaine étape tombe dans les 7 jours ;
   - « À cadrer » si le projet n'a aucune étape ;
   - sinon « En cours ».
5. **Brief & export** :
   - aperçu du brief Slack ;
   - copie du brief ;
   - téléchargement de l'export CSV (une ligne par étape, séparateur « ; » pour Excel) et du brief en .txt ;
   - envoi manuel du brief sur Slack.
6. **Envoi Slack automatique** les jours ouvrés à 7h30, heure de Genève, via un webhook entrant.
7. **Équipe** : création d’un lien d’accès par personne (nom et rôle), copie du lien, désactivation, nouveau lien qui remplace l’ancien. Il n’y a pas d’identifiant ni de mot de passe.
8. **Conflits d'édition** : si deux personnes modifient le même projet en même temps, la seconde est prévenue et la fiche est rechargée.
9. **Tableau de bord par projet** : blocs réordonnables et masquables (synthèse, attendus, étapes, réunions), notes libres et listes de suivi à colonnes.
10. **Classeur démarches** : versions figées, thèmes, sous-thèmes et cas, chacun suivi sur quatre étapes (cahier des charges, procédures, code, tests). L’état du 7 décembre 2026 est la version « Reprise 1 ». L’avancement des cas alimente le statut, le brief et l’export CSV.

## 4. Modèle de données (document JSON d'un projet)

```json
{
  "titre": "…",
  "desc": "…",
  "resp": "Thib",
  "membres": ["Responsable"],
  "fin": "2027-02-20",
  "couleur": 0,
  "archive": false,
  "acces": ["<id utilisateur invité>"],
  "attendus": [{ "t": "Livrable", "ok": false }],
  "etapes": [{ "id": "…", "t": "Étape", "d": "2026-12-15", "ok": false, "doneAt": "" }],
  "reunions": [{ "id": "…", "d": "2026-12-07", "titre": "…", "part": "…", "notes": "…", "resume": "…" }],
  "pj": [{ "id": "…", "n": "fichier.pdf", "s": 12345, "at": "2026-12-07" }],
  "tableau": {
    "blocs": [{ "id": "synthese", "type": "synthese", "titre": "Synthèse", "on": true }],
    "demarches": { "nodes": [], "cards": {}, "versions": [] }
  }
}
```

## 5. Évolutions prévues (à demander à Cursor, une par une)

Copiez la demande dans le chat de Cursor (mode Agent) ; les règles `.cursor/rules/projet.mdc` cadrent la réponse.

1. **Connexion Microsoft 365** : « Ajoute une connexion « Se connecter avec Microsoft » (OAuth 2.0 / OpenID Connect, Microsoft Entra ID) sans dépendance npm, en plus du mot de passe. Variables : MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET. N'accepte que les e-mails déjà présents dans la table users. »
   Prérequis : l'IT crée l'application dans Entra ID.
2. **Résumé IA des réunions** : « Ajoute un résumé par l'API Claude (variable ANTHROPIC_API_KEY), en gardant le résumé par règles si la clé est absente. Le résumé reste modifiable avant enregistrement. »
3. **Rappels individuels** : « Envoie à 7h30, en message privé Slack, la liste de ses étapes du jour à chaque responsable (app Slack avec bot token). »
4. **Vue Gantt imprimable** : « Ajoute un export PDF de la feuille de route au format A4 paysage, à la charte Planifique. »
5. **Historique par projet** : « Affiche dans la fiche projet le journal des modifications (qui, quoi, quand). »

## 6. Points ouverts
- Mode de connexion actuel : lien personnel à partager. Microsoft 365 reste une évolution possible.
- Validation IT : hébergement Railway (région européenne) et pièces jointes stockées sur le volume.
- Nom et membres du canal Slack privé.
