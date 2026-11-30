# Moodads

Ta veille pub locale et gratuite : chercher les pubs qui marchent, les enregistrer, les classer et voir les tendances.

## Lancer l'app

1. Double-clique sur **Lancer Moodads.bat**.
2. Une fenêtre noire s'ouvre, puis l'app s'affiche dans ton navigateur (http://localhost:8000).
3. Garde la fenêtre noire ouverte tant que tu utilises l'app. Ferme-la pour arrêter Moodads.

Il faut Python (déjà installé sur ce PC) et Microsoft Edge ou Google Chrome. Rien d'autre à installer.

## Les écrans

- **Accueil** : statistiques, ta veille (pubs lancées depuis ta dernière visite), derniers ajouts.
- **Explorer** :
  - **Meta** : pubs actives Facebook et Instagram par mot-clé ou marque, plusieurs pays, durée de diffusion, variantes, badge « Performante ». Tri « Plus de couverture » (classement Meta par impressions, « Couverture n° X » sur chaque carte) ou « Plus récentes » (pubs lancées le plus récemment, demandées directement à Meta). Bouton « Suivre cette recherche » pour la veille.
  - **TikTok** : **moodboard** des comptes que tu suis (marques, concurrents, créateurs) avec leurs 12 dernières vidéos, lisibles au survol et enregistrables en un clic (la vraie vidéo est copiée), via le lecteur officiel de profil TikTok. Plus des liens vers les Top Ads, hashtags, vidéos tendance et la bibliothèque de pubs TikTok. Pas de classement « créateurs tendance » : TikTok ne le publie pas.
  - **Pinterest** : **moodboard** des comptes et tableaux suivis (25 dernières épingles chacun, flux RSS officiels), enregistrables en un clic ; barre mot-clé qui cherche dans ces épingles et propose les mots-clés associés de Pinterest ; tendances à la une, 5 mots-clés en hausse, Pinterest Predicts. **Recherche complète (mode connecté, optionnel)** : « Se connecter à Pinterest » ouvre une fenêtre Pinterest dédiée à Moodads ; tu t'y connectes toi-même (Moodads ne voit jamais ton mot de passe), tu fermes la fenêtre et cliques « J'ai terminé ». Un mot-clé affiche alors tous les résultats Pinterest. Une recherche toutes les 20 s au plus, résultats gardés 6 h. Pinterest interdit la lecture automatique : utilise de préférence un compte secondaire. « Se déconnecter » efface la session.
  - **YouTube** : vidéos populaires par pays (clé API gratuite à ajouter dans Paramètres).
  - **Google** : pubs Google et YouTube d'une marque, à partir de son site web.
- **Bibliothèque** : tes pubs, filtres, tags, notes, et des **dossiers** par client, projet ou thème (export PDF d'un dossier en planche d'inspiration).
  - **Bouton +** (au survol de chaque visuel, partout dans l'app) : choisis le dossier où enregistrer la pub, ou crée-en un. Dans la bibliothèque, le + sert à déplacer la pub vers un autre dossier. Le cœur, lui, enregistre directement dans « Non classées ».
  - **Dossiers** (colonne de gauche) : crée des dossiers et sous-dossiers, puis glisse les pubs dessus. Pour en ranger plusieurs, coche-les (case en bas à gauche de chaque pub, ou Ctrl + clic) puis « Déplacer vers ». Une pub est dans un seul dossier. « Exporter en PDF » (en haut d'un dossier ouvert ou dans son menu ⋯) crée une planche à envoyer. Supprimer un dossier ne supprime aucune pub : son contenu remonte d'un niveau. (Les anciennes « collections » ont été converties en dossiers du même nom.)
- **Tendances** : formats, annonceurs et boutons d'action des pubs performantes observées, et ce qui revient dans ta bibliothèque (30 jours).
- **Paramètres** : thème, pays par défaut, seuils « Performante », tags, clés optionnelles, dossier de sauvegarde.

## Ajouter des pubs juste avec leurs liens

Colle un ou plusieurs liens (TikTok, YouTube, Instagram…) dans la barre en haut de la Bibliothèque ou de l'onglet TikTok, ou fais simplement Ctrl + V n'importe où dans l'app. Rien à remplir :

- **TikTok et YouTube** : titre, créateur, miniature, format, ratio, pays par défaut, hashtags et tags sont remplis automatiquement (interface officielle oEmbed). La fiche propose « Lire la vidéo » avec le lecteur officiel.
- **Autres sites** : le lien et la plateforme sont enregistrés.
- Pour garder une vidéo TikTok complète : télécharge-la depuis TikTok, puis « Ajouter le fichier » dans sa fiche.
- Un mot-clé à la place d'un lien : recherche dans ta bibliothèque, ou (onglet TikTok) liens vers la recherche TikTok, le hashtag, les Top Ads et la recherche Meta.

## Ajouter une pub à la main

- Bouton **+ Ajouter une pub**, glisser-déposer, ou **Ctrl + V** n'importe où (capture d'écran ou lien).
- Le type et le ratio sont détectés automatiquement.

## Veille

Les recherches suivies sont revérifiées automatiquement au lancement de l'app (au plus une fois toutes les 12 h), ou à la demande depuis l'accueil. Une pub est signalée comme nouvelle si elle a démarré depuis la vérification précédente.

## Sauvegarder

Tout est dans le dossier `data/` (base `moodads.db` et fichiers dans `media/`). Copie ce dossier pour sauvegarder ou changer de PC.

## Limites connues

- Meta, Pinterest et Google sont lus depuis leurs pages publiques : si un site change, la source concernée peut cesser de fonctionner.
- Environ 30 pubs Meta par recherche et par pays.
- Pinterest ne publie pas de tendances pour la Suisse ; TikTok non plus.
- Les tendances portent sur les pubs que tu as explorées ou suivies, pas sur tout le marché.
