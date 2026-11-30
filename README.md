# Moodads

Veille publicitaire locale et gratuite pour designers d'ads : chercher les pubs qui marchent sur Meta, Google, TikTok, Pinterest et YouTube, les enregistrer, les classer en dossiers et suivre les tendances.

**Créé par [sariaka-rabe](https://github.com/sariaka-rabe).**

👉 **[Voir la démo en ligne](https://moodads-demo.netlify.app/)** : l'interface complète avec de vraies pubs (Typology, Sephora…), en lecture seule.

🎬 **[Voir la vidéo de présentation (1 min)](https://moodads-demo.netlify.app/video.html)** : comment chercher sur Meta, TikTok, Pinterest et Google, et les limites de chaque plateforme.

[![Aperçu de Moodads : l'Explorer Meta avec des pubs Typology](docs/apercu.png)](https://moodads-demo.netlify.app/)

## Installation

Moodads fonctionne sous **Windows** (10 ou 11).

1. Installe [Python 3.9 ou plus récent](https://www.python.org/downloads/) (cocher « Add Python to PATH ») et Microsoft Edge ou Google Chrome.
2. Télécharge ce dépôt (bouton **Code** → **Download ZIP**, ou `git clone`).
3. Aucune autre dépendance : Moodads n'utilise que la bibliothèque standard de Python.

## Lancer l'app

1. Double-clique sur **Lancer Moodads.bat**.
2. Une fenêtre noire s'ouvre, puis l'app s'affiche dans ton navigateur (http://localhost:8000).
3. Garde la fenêtre noire ouverte tant que tu utilises l'app. Ferme-la pour arrêter Moodads.

Tes données (bibliothèque, visuels, réglages) sont créées dans le dossier `data/` au premier lancement. Ce dossier reste sur ton ordinateur et n'est jamais envoyé sur GitHub.

## Structure

```
app/main.py           serveur local et API (Python, bibliothèque standard)
app/collectors/       lecture des sources : Meta, Google, TikTok, Pinterest, YouTube, liens
app/make_icon.py      génère l'icône de l'app
web/                  interface (HTML, CSS, JavaScript sans framework)
demo/                 démo en ligne prête à publier (site statique, lecture seule)
tools/                fabrication de la démo (build_demo.py, demo.js)
docs/                 capture d'écran et vidéo de présentation
tools/video/          fabrication de la vidéo (captures, voix ElevenLabs, montage FFmpeg)
Lancer Moodads.bat    lanceur Windows
```

## Démo en ligne

**Démo publiée : [moodads-demo.netlify.app](https://moodads-demo.netlify.app/)**

Le dossier `demo/` est un site statique : l'interface complète avec un échantillon de vraies pubs figées (Typology, Sephora…), sans serveur ni recherche en direct. Les modifications y sont désactivées.

Les visuels et vidéos de la démo (`demo/img/`, `demo/media/`, environ 150 Mo) ne sont pas dans ce dépôt : le script ci-dessous les recrée.

**Mettre à jour l'échantillon** : lance une instance séparée (elle ne touche pas à ta bibliothèque), puis le script :

```powershell
$env:MOODADS_DATA = "build\demo-data"; py -3 app\main.py --port 8020 --no-browser --no-autocheck
py -3 tools\build_demo.py
```

**Publier sur Netlify (gratuit)** : glisse le dossier `demo/` complet sur [app.netlify.com/drop](https://app.netlify.com/drop), ou, pour un site existant, utilise « Drop new files » dans Netlify.

## Les écrans

- **Accueil** : statistiques, ta veille (pubs lancées depuis ta dernière visite), derniers ajouts.
- **Explorer** :
  - **Meta** : pubs actives Facebook et Instagram par mot-clé ou marque, plusieurs pays, durée de diffusion, variantes, badge « Performante ». Tri « Plus de couverture » (classement Meta par impressions, « Couverture n° X » sur chaque carte) ou « Plus récentes » (pubs lancées le plus récemment, demandées directement à Meta). Bouton « Suivre cette recherche » pour la veille.
  - **TikTok** : **moodboard** des comptes que tu suis (marques, concurrents, créateurs) avec leurs 12 dernières vidéos, lisibles au survol et enregistrables en un clic (la vraie vidéo est copiée), via le lecteur officiel de profil TikTok. Un clic sur une vidéo ouvre sa fiche : vues, j'aime, commentaires, partages, taux d'engagement, durée et date de publication. **Recherche par mot-clé** dans les vidéos des comptes suivis et d'une sélection de grandes marques, avec « Charger plus ». Plus des liens vers les Top Ads, hashtags, vidéos tendance et la bibliothèque de pubs TikTok. Pas de classement « créateurs tendance » : TikTok ne le publie pas.
  - **Pinterest** : **moodboard** des comptes et tableaux suivis (25 dernières épingles chacun, flux RSS officiels), enregistrables en un clic ; barre mot-clé qui cherche dans ces épingles et propose les mots-clés associés de Pinterest ; tendances à la une, 5 mots-clés en hausse, Pinterest Predicts. **Recherche complète (mode connecté, optionnel)** : « Se connecter à Pinterest » ouvre une fenêtre Pinterest dédiée à Moodads ; tu t'y connectes toi-même (Moodads ne voit jamais ton mot de passe), tu fermes la fenêtre et cliques « J'ai terminé ». Un mot-clé affiche alors tous les résultats Pinterest. Une recherche toutes les 20 s au plus, résultats gardés 6 h. Pinterest interdit la lecture automatique : utilise de préférence un compte secondaire. « Se déconnecter » efface la session.
  - **YouTube** : vidéos populaires par pays (clé API gratuite à ajouter dans Paramètres).
  - **Google** : pubs Google et YouTube d'une marque, à partir de son site web. Un clic sur une pub ouvre sa fiche : dates de diffusion, format, thème, payeur, et pour l'Union européenne le nombre de diffusions et l'audience visée.
  - Toutes les listes se terminent par **« Charger plus »** et proposent un tri **« Plus récentes »**.
- **Bibliothèque** : tes pubs, filtres, tags, notes, et des **dossiers** par client, projet ou thème (export PDF d'un dossier en planche d'inspiration).
  - **Bouton +** (au survol de chaque visuel, partout dans l'app) : choisis le dossier où enregistrer la pub, ou crée-en un. Dans la bibliothèque, le + sert à déplacer la pub vers un autre dossier. Le cœur, lui, enregistre directement dans « Non classées ».
  - **Dossiers** (colonne de gauche) : crée des dossiers et sous-dossiers, puis glisse les pubs dessus. Pour en ranger plusieurs, coche-les (case en bas à gauche de chaque pub, ou Ctrl + clic) puis « Déplacer vers ». Une pub est dans un seul dossier. « Exporter en PDF » (en haut d'un dossier ouvert ou dans son menu ⋯) crée une planche à envoyer. Supprimer un dossier ne supprime aucune pub : son contenu remonte d'un niveau.
- **Tendances** : formats, annonceurs, boutons d'action, angles et accroches des pubs performantes observées, et ce qui revient dans ta bibliothèque (30 jours).
- **Paramètres** : thème, pays par défaut, seuils « Performante », tags, clés optionnelles, dossier de sauvegarde.

## Ajouter des pubs juste avec leurs liens

Colle un ou plusieurs liens (TikTok, YouTube, Instagram…) dans la barre en haut de la Bibliothèque ou de l'onglet TikTok, ou fais simplement Ctrl + V n'importe où dans l'app. Rien à remplir :

- **TikTok et YouTube** : titre, créateur, miniature, format, ratio, pays par défaut, hashtags et tags sont remplis automatiquement (interface officielle oEmbed). La fiche propose « Lire la vidéo » avec le lecteur officiel.
- **Autres sites** : le lien et la plateforme sont enregistrés.
- Pour garder une vidéo TikTok complète : télécharge-la depuis TikTok, puis « Ajouter le fichier » dans sa fiche.
- Un mot-clé à la place d'un lien : recherche dans ta bibliothèque, ou (onglet TikTok) liens vers la recherche TikTok, le hashtag, les Top Ads et la recherche Meta.

## Ajouter une pub à la main

- Bouton **Ajouter** (carte « Une pub t'inspire ? » dans la barre latérale), glisser-déposer, ou **Ctrl + V** n'importe où (capture d'écran ou lien).
- Le type et le ratio sont détectés automatiquement.

## Veille

Les recherches suivies sont revérifiées automatiquement au lancement de l'app (au plus une fois toutes les 12 h), ou à la demande depuis l'accueil. Une pub est signalée comme nouvelle si elle a démarré depuis la vérification précédente.

## Sauvegarder

Tout est dans le dossier `data/` (base `moodads.db` et fichiers dans `media/`). Copie ce dossier pour sauvegarder ou changer de PC.

## Limites connues

- Meta, Pinterest et Google sont lus depuis leurs pages publiques : si un site change, la source concernée peut cesser de fonctionner.
- Environ 30 pubs Meta par recherche et par pays. Meta ne publie le nombre exact d'impressions que pour les pubs politiques ou sociales : pour les autres, Moodads affiche leur place dans le classement Meta.
- 12 vidéos par compte TikTok (limite du lecteur officiel). TikTok ne publie pas les ventes ni les achats liés à une vidéo.
- Google : le nombre de diffusions et l'audience ne sont publiés que pour les pays de l'Union européenne (pas pour la Suisse).
- Pinterest ne publie pas de tendances pour la Suisse ; TikTok non plus.
- Les tendances portent sur les pubs que tu as explorées ou suivies, pas sur tout le marché.

## Utilisation responsable

Moodads lit uniquement des pages publiques (bibliothèques de pubs, lecteurs et flux officiels), sans contourner aucune protection. Les pubs, visuels et marques affichés, y compris dans la démo, appartiennent à leurs annonceurs : utilise-les comme source d'inspiration et respecte les conditions d'utilisation de chaque plateforme.

## Auteur

Moodads est un projet de [sariaka-rabe](https://github.com/sariaka-rabe). © 2026 sariaka-rabe. Tous droits réservés.
