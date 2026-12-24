# Bus et trams du Mans

Application React + TypeScript + Tailwind CSS pour voir où sont les bus et les trams du Mans. Site indépendant, sans lien avec l’exploitant du réseau. Le nom de l’application se change dans `src/constants/brand.ts`.

## Fonctionnalités

- Carte vectorielle 2D et 3D avec MapLibre et OpenFreeMap. La 3D incline la carte et affiche les bâtiments en volume lorsqu’ils sont disponibles ; une carte raster 2D prend le relais si WebGL ou le fond vectoriel ne démarre pas.
- Pictogrammes de bus et de tram vus de face, toujours droits, avec leur numéro et la couleur de leur ligne (gris si la ligne est inconnue) ; un bec indique la direction ; maquettes en volume orientées par le cap GTFS-RT en 3D. Les maquettes sont agrandies pour rester lisibles, sans modifier la position du véhicule. Au zoom éloigné, les pictogrammes prennent le relais.
- Positions GTFS-RT VehiclePosition demandées juste après chaque publication du flux (toutes les 10 secondes), en pause quand l’onglet est caché.
- Arrêts, lignes, couleurs et tracés chargés depuis le GTFS statique SETRAM.
- Nouvel essai automatique si le GTFS statique ou le temps réel ne répond pas.
- Filtre par ligne et par type, fiche et suivi d’un véhicule avec l’heure de passage à chaque arrêt restant.
- Positions affichées avec 30 secondes de décalage : le mouvement est rejoué entre deux relevés confirmés, sans dépasser la dernière position connue. À l'ouverture, chaque véhicule arrive sur sa première position en suivant sa ligne, d'après la vitesse transmise. Les horaires des fiches, eux, sont en temps réel.
- Prochains passages à un arrêt : heure temps réel (GTFS-RT TripUpdate) quand elle existe, horaire prévu sinon. Points d’arrêt masqués en vue d’ensemble.
- Sur téléphone, un volet à trois hauteurs remplace le panneau latéral.
- Frontend uniquement: aucun backend n'est requis grâce aux en-têtes CORS des flux publics.

## Scripts

```bash
npm install
npm run dev
npm run build
npm run lint
npm test
```

## Sources

- GTFS-RT véhicules: https://proxy.transport.data.gouv.fr/resource/setram-lemans-gtfs-rt-vehicle-position
- Jeu de données SETRAM: https://transport.data.gouv.fr/datasets/gtfs-du-reseau-des-transports-bus-et-tramway-setram-circulant-sur-le-territoire-le-mans-metropole

## Vue conducteur

La cabine est une scène WebGL à part (`src/cab`), sans la carte dessous. Elle lit `public/batiments` et `public/rues`, un fichier par carré d’environ 1,1 km, chargés seulement en cabine.

- **IGN BD TOPO** (Licence Ouverte 2.0) : bâtiments, rues, eau, zones de végétation.
- **© OpenStreetMap** (ODbL) : revêtement des voies de tram, arbres isolés, passages piétons, abris. `public/rues` en est dérivé et suit la même licence.
- **Dessiné, faute de données :** fenêtres, portes et volets, trottoirs, lampadaires, poteaux de caténaire, arbres dans les zones de végétation. Les matériaux absents sont repris des bâtiments voisins.

Pour mettre à jour, avec un dossier de travail `<travail>` :

```sh
npm run build && node scripts/fetch-ign.mjs dist <travail>
curl -o sarthe.osm.pbf https://download.openstreetmap.fr/extracts/europe/france/pays_de_la_loire/sarthe-latest.osm.pbf
node scripts/read-osm.mjs sarthe.osm.pbf <travail>/osm.json
node scripts/buildings.mjs <travail>/traces.json <travail>/proches.json public/batiments
node scripts/streets.mjs <travail> public/rues
```
