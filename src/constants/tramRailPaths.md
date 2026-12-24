# Le Mans tram rail geometry

`tramRailPaths.json` is a static extraction from © OpenStreetMap contributors, under the Open Database License (ODbL): https://www.openstreetmap.org/copyright.

Keys identify the source relation orientation (not the GTFS direction identifier): `T1:0` relation 1838955, `T1:1` 1838956, `T2:0` 4205038, `T2:1` 4205039. Points are `[latitude, longitude]` in travel order. Consecutive member ways share endpoints, with two roughly 6 m joins around Hôpital. The extraction inserts mapped way 1020322575 where relation 1838955 omits it, and removes the backtracking member immediately before way 158971946 in 1838956. In 1838955 it also drops a way travelled there and back before Hôpital (398 m), and in 4205038 one point reached 39 m too early. A path never turns back on itself: `tests/tram-rails.test.mjs` checks it. This data is loaded locally, so the app does not depend on Overpass availability.

`src/utils/tramRails.ts` picks a path by geometry, not by shape identifier: every point of the GTFS shape must lie within 25 m of the rails and the shape must run in the same direction. Shapes that do not fit (diversions, substitute services) retain their GTFS geometry. The GTFS is still the authority for courses, stops, and route identifiers.
