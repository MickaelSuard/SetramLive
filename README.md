# SETRAM Live

Application React + TypeScript + Tailwind CSS pour visualiser les véhicules SETRAM en temps réel au Mans.

## Fonctionnalités

- Carte vectorielle 2D et 3D avec MapLibre et OpenFreeMap. La 3D incline la carte et affiche les bâtiments en volume lorsqu’ils sont disponibles ; une carte raster 2D prend le relais si WebGL ou le fond vectoriel ne démarre pas.
- Pictogrammes de bus et de tram en 2D, à la couleur de leur ligne (gris si la ligne est inconnue) ; maquettes en volume orientées par le cap GTFS-RT en 3D. Les maquettes sont agrandies pour rester lisibles, sans modifier la position du véhicule. Au zoom éloigné, les pictogrammes prennent le relais.
- Positions GTFS-RT VehiclePosition rafraîchies toutes les 5 secondes, en pause quand l’onglet est caché.
- Arrêts, lignes, couleurs et tracés chargés depuis le GTFS statique SETRAM.
- Nouvel essai automatique si le GTFS statique ou le temps réel ne répond pas.
- Filtre par ligne et par type, fiche et suivi d’un véhicule, prochains passages à un arrêt.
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
