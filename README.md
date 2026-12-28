# Bus et trams du Mans

Application React + TypeScript + Tailwind CSS pour voir où sont les bus et les trams du Mans. Site indépendant, sans lien avec l’exploitant du réseau. Le nom de l’application se change dans `src/constants/brand.ts`.

## Fonctionnalités

- Carte vectorielle 2D et 3D avec MapLibre et OpenFreeMap. La 3D incline la carte et affiche les bâtiments en volume lorsqu’ils sont disponibles ; une carte raster 2D prend le relais si WebGL ou le fond vectoriel ne démarre pas.
- Pictogrammes de bus et de tram vus de face, toujours droits, avec leur numéro et la couleur de leur ligne (gris si la ligne est inconnue) ; un bec indique la direction ; maquettes en volume orientées par le cap GTFS-RT en 3D. Les maquettes sont agrandies pour rester lisibles, sans modifier la position du véhicule. Au zoom éloigné, les pictogrammes prennent le relais.
- Positions GTFS-RT VehiclePosition demandées juste après chaque publication du flux (toutes les 10 secondes), en pause quand l’onglet est caché.
- Arrêts, lignes, couleurs, tracés et horaires lus dans le GTFS statique SETRAM. À la première visite, une version compacte livrée avec le site (`public/reseau.bin`, environ 0,2 Mo au lieu de 2,6) s’affiche d’abord ; l’archive officielle est ensuite téléchargée et la remplace si elle a changé.
- Nouvel essai automatique si le GTFS statique ou le temps réel ne répond pas.
- Filtre par ligne et par type, fiche et suivi d’un véhicule avec l’heure de passage à chaque arrêt restant.
- Positions estimées à l’instant présent, sans décalage : un relevé a déjà une dizaine de secondes quand il arrive et le suivant tarde de 10 à 20 secondes. Entre les deux, le véhicule continue sur sa ligne à l’allure habituelle de l’endroit et s’arrête aux arrêts le temps habituel (`src/utils/course.ts`), puis se recale en douceur sur le relevé suivant, sans jamais reculer. Vu à l’arrêt, il y reste un peu ; à son premier arrêt, il ne part que lorsqu’un relevé le montre parti. Sans nouvelles depuis 45 secondes, il attend. Hors de son tracé, il rejoint simplement ses relevés. Les fiches et la liste décrivent le même instant que la carte.
- L’allure et les temps d’arrêt (`src/constants/pace.json`) sont appris sur du trafic enregistré, par `scripts/pace.mjs`. Là où personne n’est passé, l’allure vient des horaires.
- Un véhicule muet à l’un des bouts de sa ligne attend son départ : il est noté « en pause au terminus », pas « signal perdu ».
- Itinéraire, Autour de moi et Mes arrêts sont visibles dès l’ouverture, même quand une seule ligne est affichée.
- **Mes arrêts** : l’étoile sur la fiche d’un arrêt le garde en tête du volet, avec ses trois prochains départs. La liste reste dans le navigateur et retrouve un arrêt par son nom si l’exploitant change ses numéros.
- **Trafic perturbé** : l’appli compare les véhicules vus, les courses prévues et les retards, ligne par ligne (`src/utils/service.ts`), et le signale à l’accueil, sur la ligne, à l’arrêt et dans l’itinéraire. Un départ sans véhicule, repoussé minute après minute ou dont personne n’a de nouvelles n’est plus donné comme prochain passage. Les annonces du réseau (`service-alert`) s’affichent s’il en publie ; la cause d’un incident n’est pas connue autrement. À l’ouverture, un véhicule absent ne compte qu’après une minute d’observation : le flux en oublie parfois un le temps d’une réponse.
- **Itinéraire** : de la position, d’un arrêt (tapé sans se soucier des accents, `src/utils/findStops.ts`) ou d’un point de la carte à un autre, tout de suite ou plus tard. Le calcul se fait dans le navigateur (`src/utils/journeys.ts`), avec les retards et les suppressions du flux, sur les rues, chemins et passerelles d’OpenStreetMap (`public/marche.bin`, environ 0,2 Mo, chargé au premier trajet). Un changement ou une longue marche qui ne fait gagner que deux minutes n’est pas proposé.
- **Sonner à mon arrêt** : sur la fiche d’un véhicule on choisit où descendre, dans un itinéraire l’arrêt est déjà connu ; l’appli sonne un arrêt avant tant qu’elle reste ouverte à l’écran, et montre les correspondances à l’arrivée.
- **Fiche de ligne** : arrêts, premiers et derniers départs, même sans véhicule en route ; correspondances sous chaque arrêt.
- **Ponctualité** : en ce moment, et par ligne sur les jours enregistrés (`src/constants/punctuality.json`).
- Dernier départ de la nuit et accessibilité en fauteuil à chaque arrêt, courses supprimées signalées dans Mes arrêts.
- L’adresse de la page désigne la fiche ouverte : arrêt, ligne, véhicule ou trajet se partagent d’un lien. La position du visiteur n’y figure jamais.
- S’installe sur l’écran d’accueil et s’ouvre sans réseau (`public/sw.js`) avec les horaires prévus et la carte déjà vue. Positions et prévisions ne sont jamais gardées.
- Mode sombre, selon l’appareil ou au choix. Écran gardé allumé en cabine, en suivi et à bord.
- Une prévision du flux qui contredit l’arrêt précédent (terminus annoncé une heure avant) est ignorée au profit de l’horaire prévu.
- **Autour de moi** : arrêts à moins de 1,5 km, distance et prochains départs.
- Point bleu à la position du visiteur, toujours affiché. L’autorisation est demandée à l’ouverture ; après un refus, elle ne l’est plus tant qu’on n’ouvre pas « Autour de moi ». La position ne quitte pas l’appareil.
- Le véhicule dont la fiche ou la cabine est ouverte est gardé 20 minutes sans nouvelles : un tram se tait de 6 à 11 minutes pendant sa pause au terminus.
- Prochains passages à un arrêt : heure temps réel (GTFS-RT TripUpdate) quand elle existe, horaire prévu sinon. Points d’arrêt masqués en vue d’ensemble.
- Sur téléphone, un volet à trois hauteurs remplace le panneau latéral. Le bouton retour ferme les fiches une à une avant de quitter le site.
- Une coupure ne casse rien : les fichiers ratés sont redemandés, la carte et la cabine se relancent si le téléphone coupe la 3D, et une page ouverte avant une mise en ligne se recharge d’elle-même.
- Frontend uniquement: aucun backend n'est requis grâce aux en-têtes CORS des flux publics.

## Scripts

```bash
npm install
npm run dev
npm run build
npm run lint
npm test
node scripts/network.mjs public/reseau.bin   # avant chaque mise en ligne : horaires de la première visite
node scripts/punctuality.mjs public/reseau.bin src/constants/punctuality.json <enregistrement>...   # ponctualité par ligne
node scripts/walk.mjs sarthe.osm.pbf public/reseau.bin public/marche.bin   # plan piéton, extrait OpenStreetMap ci-dessous
node scripts/pace.mjs public/reseau.bin src/constants/pace.json <enregistrement>...   # allure habituelle ; un dossier de réponses GTFS-RT brutes par enregistrement
```

## Sources

- GTFS-RT véhicules: https://proxy.transport.data.gouv.fr/resource/setram-lemans-gtfs-rt-vehicle-position
- Jeu de données SETRAM: https://transport.data.gouv.fr/datasets/gtfs-du-reseau-des-transports-bus-et-tramway-setram-circulant-sur-le-territoire-le-mans-metropole

## Vue conducteur

La cabine est une scène WebGL à part (`src/cab`), sans la carte dessous. Elle lit `public/rues`, `public/batiments`, `public/relief` et `public/sol`, un fichier par carré d’environ 1,1 km, et `public/matieres.webp`, chargés seulement en cabine. Si leur format ou leur contenu change, augmenter `EDITION` dans `src/workers/edition.ts`.

- **IGN** (Licence Ouverte 2.0) : relief, arbres et haies (LiDAR HD), rues, ponts, eau et bâtiments (BD TOPO), nature et couleur du sol, couleur des toits (photo aérienne), couleur des façades (photos de rue à 360° publiées sur Panoramax).
- **© OpenStreetMap** (ODbL) : rues piétonnes, places, revêtements, trottoirs, bandes cyclables, éclairage, murs, haies et clôtures, passages piétons, quais, voies et poteaux de tram, abris. `public/rues` et `public/marche.bin` en sont dérivés et suivent la même licence.
- **Open-Meteo** (CC BY 4.0, gratuit pour un usage non commercial) : nuages et pluie sur Le Mans, demandés seulement en cabine. La nuit vient de la hauteur du soleil, calculée sur place.
- **Poly Haven** (CC0) : photographies des matières (goudron, pavés, dalles, herbe, enduit, pierre, brique, ardoise, tuile).
- **Dessiné, faute de données :** fenêtres, portes, volets et vitrines, largeur des trottoirs, place des lampadaires, rustines et plaques d’égout. Une façade qu’aucune photo ne montre prend la couleur d’une voisine. En terrain dégagé, un poteau de tram est ajouté là où aucun n’est cartographié.

Pour mettre à jour, avec un dossier de travail `<travail>` et `ffmpeg` installé :

```sh
npm run build && node scripts/fetch-ign.mjs dist <travail>
curl -o sarthe.osm.pbf https://download.openstreetmap.fr/extracts/europe/france/pays_de_la_loire/sarthe-latest.osm.pbf
node scripts/read-osm.mjs sarthe.osm.pbf <travail>/osm.json
node scripts/survey.mjs <travail> public      # relief, sol, arbres, haies, toits
node scripts/facades.mjs <travail>            # environ 30 min, une requête à la fois
node scripts/streets.mjs <travail> public/relief public/rues
node scripts/buildings.mjs <travail> public/relief public/batiments
node scripts/bus-paths.mjs <travail> public/reseau.bin src/constants/busPaths.json
node scripts/network.mjs public/reseau.bin
node scripts/clear-way.mjs public            # en dernier : dégage le passage des trams et des bus
node scripts/materials.mjs <travail> public/matieres.webp
```

**Ponts et souterrains :** le sol n’a qu’une hauteur par endroit, alors qu’à un croisement un véhicule passe dessus et un autre dessous. `public/rues/niveaux.json` garde la hauteur de chaque pont et passage inférieur emprunté par une ligne ; la cabine choisit la bonne d’après le trajet du véhicule (`src/utils/levels.ts`).

`clear-way.mjs` suit chaque ligne mètre par mètre et écarte ce qui la gêne : arbres, réverbères, clôtures, quais, ponts trop bas. Les relevés dont viennent ces éléments se contredisent d’un mètre ou deux. `tests/clear-way.test.mjs` refuse toute donnée où un véhicule traverserait quelque chose.
`bus-paths.mjs` remet sur les rues les tracés publiés qui sautent en ligne droite à travers des maisons ou coupent un rond-point : c’est le trajet le plus probable, pas un relevé.

`survey.mjs` mesure les carrés déjà présents dans `public/rues` : si `streets.mjs` en ajoute, relancer les deux.
