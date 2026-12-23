# Le Mans tram rail geometry

`tramRailPaths.json` is a static extraction from © OpenStreetMap contributors, under the Open Database License (ODbL): https://www.openstreetmap.org/copyright.

Keys identify the source relation orientation (not the GTFS direction identifier): `T1:0` relation 1838955, `T1:1` 1838956, `T2:0` 4205038, `T2:1` 4205039. Points are `[latitude, longitude]` in travel order. Consecutive member ways share endpoints, with two roughly 6 m joins around Hôpital. The extraction inserts mapped way 1020322575 where relation 1838955 omits it, and removes the backtracking member immediately before way 158971946 in 1838956. This data is loaded locally, so the app does not depend on Overpass availability.

The GTFS shape mapping is deliberately limited to the known service patterns. Other shapes (including any future short-turn or substitute service) retain their GTFS geometry. The GTFS is still the authority for courses, stops, and route identifiers.
