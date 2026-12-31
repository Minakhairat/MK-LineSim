# CC0 industrial 3D model library - manifest

Every model is glTF 2.0 binary (.glb) with materials and textures embedded, no external URIs, released CC0 1.0 (public domain: commercial use, modification and redistribution inside a paid application, no attribution, no share-alike). Every file was validated by parsing it, not by trusting the download.

Units are metres. `bbox` is the world-space bounding box measured from the vertex data through the node hierarchy. `min_y` is the lowest vertex: 0.000 means it already stands on the floor, a negative number means lift the model by that amount before placing it.

`scale` matters. Many free libraries normalise every model into a standard box instead of modelling at real size, so check this column before you trust a model in a plant layout. Where I could compare against a known real object (a 40 ft container is 12.19 m long, a person is 1.6-2.0 m tall, a pallet is 1.2 x 0.8 m) the verdict is stated. "unverified" means I measured the box but have no reference size for that class of object.

## Totals

- Models: 468
- Packed size: 444.4 MB across 37 zip parts
- Validated: 468 of 468 pass (glTF magic, version 2, header length = file size, JSON chunk parses, BIN chunk present, no external URIs, triangle count and bounding box from the file itself)

## Files by category

| category | models | subcategories |
|---|---|---|
| building-structure | 77 | access (24), doors-and-gates (3), shells-and-rooms (38), structure (12) |
| conveyors-and-robots | 9 | conveyors (2), robots (7) |
| electrical | 23 | cable-management (1), controls (12), it (1), lighting (5), motors (1), panels-and-power (1), power (2) |
| hand-tools | 40 | clamps-and-vises (2), cutting-and-shaping (4), hammers (10), pliers-and-cutters (9), pry-and-clamps (1), screwdrivers (3), tool-storage (3), wrenches (8) |
| loading-dock-and-shipping | 59 | containers (13), dock-and-containers (28), dock-and-vehicles (18) |
| material-handling | 110 | bins (7), cranes-and-rigging (11), crates-and-containers (42), drums-and-cylinders (14), pallets (5), racking-and-shelving (9), storage (6), trucks-and-carts (16) |
| mechanical-components | 7 | actuators (1), bearings (1), drives (2), fasteners (3) |
| people | 24 | animated-characters (12), workers (12) |
| pipes-valves-fittings | 10 | instruments (1), pipes-and-fittings (5), pumps (2), valves (2) |
| power-and-air-tools | 11 | air-tools (1), compressors (1), drills (4), fastening (1), heat-tools (4) |
| process-equipment | 21 | cooling-and-air (2), filtration (2), heating (2), power-plants (5), process (10) |
| production-machines | 38 | injection-moulding (1), machines (36), presses (1) |
| safety-and-signage | 11 | barriers-and-guarding (5), ppe (3), signage (3) |
| site-vehicles | 7 | construction (7) |
| tanks-and-silos | 19 | silos (2), tanks (17) |
| workbenches-and-storage | 2 | workbenches (2) |


## building-structure

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| aluminum-extension-ladder.glb | Aluminum Extension Ladder | access | 0.469 x 1.900 x 0.572 | -0.946 | 19796 | 1997.3 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/aluminum-extension-ladder |
| aluminum-step-ladder.glb | Aluminum Step Ladder | access | 0.914 x 1.896 x 1.293 | -0.956 | 19252 | 1534.0 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/aluminum-step-ladder |
| cargoport-cargo-port-gate-closed.glb | Cargo Port - Gate Closed | access | 1.180 x 1.625 x 4.600 | 0.0 | 332 | 19.3 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-gate-closed.glb |
| cargoport-cargo-port-gate-open.glb | Cargo Port - Gate Open | access | 1.180 x 4.775 x 4.600 | 0.0 | 332 | 19.3 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-gate-open.glb |
| cargoport-cargo-port-light.glb | Cargo Port - Light | access | 1.870 x 5.249 x 0.813 | 0.0 | 128 | 8.1 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-light.glb |
| cargoport-cargo-port-pad.glb | Cargo Port - Pad | access | 6.000 x 1.000 x 6.000 | -0.0 | 36 | 3.2 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-pad.glb |
| cargoport-cargo-port-pier.glb | Cargo Port - Pier | access | 6.000 x 1.505 x 6.000 | -0.0 | 420 | 26.5 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-pier.glb |
| cargoport-cargo-port-railing.glb | Cargo Port - Railing | access | 2.900 x 0.505 x 0.047 | 0.0 | 60 | 4.7 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-railing.glb |
| cargoport-cargo-port-road-junction.glb | Cargo Port - Road Junction | access | 6.000 x 1.024 x 6.000 | -0.0 | 240 | 15.6 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-road-junction.glb |
| cargoport-cargo-port-road-straight.glb | Cargo Port - Road Straight | access | 6.000 x 1.024 x 6.000 | -0.0 | 168 | 10.3 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-road-straight.glb |
| cargoport-cargo-port-road-turn.glb | Cargo Port - Road Turn | access | 6.000 x 1.024 x 6.000 | -0.0 | 192 | 12.6 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-road-turn.glb |
| extension-ladder.glb | Extension Ladder | access | 0.533 x 1.900 x 0.229 | -0.951 | 19976 | 1894.0 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/extension-ladder |
| folding-metal-ladder.glb | Folding Metal Ladder | access | 0.661 x 2.135 x 0.178 | -0.0 | 19424 | 828.3 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/folding-metal-ladder |
| kenney-factory-catwalk-corner.glb | Kenney Factory Kit - Catwalk Corner | access | 1.154 x 0.601 x 1.154 | 0.0 | 486 | 13.7 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-catwalk-corner.glb |
| kenney-factory-catwalk-cross.glb | Kenney Factory Kit - Catwalk Cross | access | 1.000 x 0.400 x 1.000 | 0.0 | 196 | 7.2 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-catwalk-cross.glb |
| kenney-factory-catwalk-junction.glb | Kenney Factory Kit - Catwalk Junction | access | 1.000 x 0.601 x 1.128 | 0.0 | 290 | 9.5 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-catwalk-junction.glb |
| kenney-factory-catwalk-stairs-loop.glb | Kenney Factory Kit - Catwalk Stairs Loop | access | 1.000 x 0.900 x 1.256 | 0.0 | 328 | 12.0 | no | - | NOT real scale | CC0 1.0 | https://getcarve.app/assets/factory-catwalk-stairs-loop.glb |
| kenney-factory-catwalk-stairs.glb | Kenney Factory Kit - Catwalk Stairs | access | 2.000 x 1.400 x 1.256 | 0.0 | 668 | 21.6 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/factory-catwalk-stairs.glb |
| kenney-factory-catwalk-straight.glb | Kenney Factory Kit - Catwalk Straight | access | 1.000 x 0.601 x 1.256 | 0.0 | 328 | 10.6 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-catwalk-straight.glb |
| ladder-back-chair.glb | Ladder Back Chair | access | 0.934 x 1.907 x 0.920 | -0.953 | 19360 | 2153.2 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/ladder-back-chair |
| steel-scaffolding-section.glb | Steel Scaffolding Section | access | 0.880 x 1.913 x 0.832 | -0.946 | 19476 | 2820.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/steel-scaffolding-section |
| step-ladder.glb | Step Ladder | access | 0.974 x 1.900 x 1.378 | -0.951 | 19904 | 1440.7 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/step-ladder |
| wooden-folding-stepladder.glb | Wooden Folding Stepladder | access | 1.092 x 1.900 x 0.682 | 0.0 | 6126 | 476.1 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/wooden-folding-stepladder |
| wooden-step-ladder.glb | Wooden Step Ladder | access | 0.959 x 1.335 x 0.500 | 0.0 | 8492 | 656.8 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/wooden-step-ladder |
| kenney-factory-door-wide-half.glb | Kenney Factory Kit - Door Wide Half | doors-and-gates | 1.800 x 1.244 x 0.300 | 0.0 | 20 | 2.1 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/factory-door-wide-half.glb |
| kenney-factory-door-wide-open.glb | Kenney Factory Kit - Door Wide Open | doors-and-gates | 1.800 x 0.780 x 0.300 | 0.0 | 16 | 1.8 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/factory-door-wide-open.glb |
| steel-door-hinge.glb | Steel Door Hinge | doors-and-gates | 1.592 x 1.898 x 0.561 | -0.949 | 19254 | 1248.2 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/steel-door-hinge |
| abandoned-factory-building.glb | Abandoned Factory Building | shells-and-rooms | 1.915 x 1.467 x 1.032 | -0.732 | 19264 | 3886.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/abandoned-factory-building |
| abandoned-warehouse-building.glb | Abandoned Warehouse Building | shells-and-rooms | 1.894 x 1.669 x 1.911 | -0.843 | 18862 | 2862.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/abandoned-warehouse-building |
| car-mechanic-workshop.glb | Car Mechanic Workshop | shells-and-rooms | 1.907 x 1.108 x 1.089 | -0.554 | 18708 | 1821.6 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/car-mechanic-workshop |
| carriage-house-garage.glb | Carriage House Garage | shells-and-rooms | 1.943 x 1.746 x 1.775 | -0.874 | 19936 | 1818.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/carriage-house-garage |
| detached-two-car-garage.glb | Detached Two Car Garage | shells-and-rooms | 1.897 x 0.977 x 1.311 | -0.481 | 19430 | 1844.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/detached-two-car-garage |
| factory-complex-diorama.glb | Factory Complex Diorama | shells-and-rooms | 1.704 x 1.149 x 1.887 | -0.577 | 19630 | 2690.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/factory-complex-diorama |
| garage-door.glb | Garage Door | shells-and-rooms | 1.903 x 1.703 x 0.342 | -0.854 | 19900 | 1455.8 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/garage-door |
| industrial-factory-building.glb | Industrial Factory Building | shells-and-rooms | 1.909 x 1.335 x 0.958 | -0.674 | 18996 | 2599.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/industrial-factory-building |
| industrial-metal-warehouse.glb | Industrial Metal Warehouse | shells-and-rooms | 1.909 x 0.814 x 1.402 | -0.401 | 19362 | 2428.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/industrial-metal-warehouse |
| kenney-city-building-a.glb | Kenney City Kit Industrial - Building A | shells-and-rooms | 2.084 x 1.470 x 1.242 | 0.0 | 2046 | 184.9 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-b.glb | Kenney City Kit Industrial - Building B | shells-and-rooms | 2.084 x 1.470 x 1.262 | -0.0 | 2422 | 218.8 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-c.glb | Kenney City Kit Industrial - Building C | shells-and-rooms | 1.876 x 1.250 x 2.108 | -0.0 | 1928 | 183.5 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-d.glb | Kenney City Kit Industrial - Building D | shells-and-rooms | 0.884 x 1.415 x 1.420 | -0.0 | 1158 | 110.1 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-e.glb | Kenney City Kit Industrial - Building E | shells-and-rooms | 1.684 x 1.650 x 1.290 | 0.0 | 1484 | 138.1 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-f.glb | Kenney City Kit Industrial - Building F | shells-and-rooms | 1.790 x 1.925 x 1.280 | -0.0 | 1552 | 143.5 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-g.glb | Kenney City Kit Industrial - Building G | shells-and-rooms | 1.678 x 1.280 x 1.284 | -0.0 | 1242 | 116.2 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-h.glb | Kenney City Kit Industrial - Building H | shells-and-rooms | 1.322 x 0.734 x 1.310 | -0.0 | 698 | 73.9 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-i.glb | Kenney City Kit Industrial - Building I | shells-and-rooms | 1.028 x 0.734 x 1.300 | 0.0 | 798 | 83.9 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-j.glb | Kenney City Kit Industrial - Building J | shells-and-rooms | 1.027 x 0.861 x 1.300 | 0.0 | 886 | 90.6 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-k.glb | Kenney City Kit Industrial - Building K | shells-and-rooms | 1.303 x 0.773 x 0.914 | 0.0 | 702 | 75.7 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-l.glb | Kenney City Kit Industrial - Building L | shells-and-rooms | 2.084 x 1.925 x 1.870 | -0.0 | 1896 | 170.4 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-m.glb | Kenney City Kit Industrial - Building M | shells-and-rooms | 1.316 x 1.519 x 1.700 | 0.0 | 1694 | 147.4 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-n.glb | Kenney City Kit Industrial - Building N | shells-and-rooms | 0.977 x 1.905 x 1.420 | -0.0 | 1262 | 118.4 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-o.glb | Kenney City Kit Industrial - Building O | shells-and-rooms | 0.884 x 0.918 x 1.240 | 0.0 | 868 | 86.5 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-p.glb | Kenney City Kit Industrial - Building P | shells-and-rooms | 1.684 x 0.715 x 0.992 | 0.0 | 1162 | 113.1 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-q.glb | Kenney City Kit Industrial - Building Q | shells-and-rooms | 2.140 x 0.880 x 1.770 | 0.0 | 2062 | 188.7 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-r.glb | Kenney City Kit Industrial - Building R | shells-and-rooms | 2.484 x 1.393 x 1.272 | 0.0 | 1912 | 180.7 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-s.glb | Kenney City Kit Industrial - Building S | shells-and-rooms | 2.120 x 0.837 x 0.916 | 0.0 | 876 | 91.0 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-building-t.glb | Kenney City Kit Industrial - Building T | shells-and-rooms | 1.722 x 1.015 x 1.390 | 0.0 | 1586 | 148.4 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| low-poly-factory-building.glb | Low Poly Factory Building | shells-and-rooms | 1.916 x 1.592 x 0.851 | -0.788 | 19974 | 1214.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-factory-building |
| low-poly-warehouse.glb | Low Poly Warehouse | shells-and-rooms | 1.905 x 1.152 x 1.782 | -0.584 | 18470 | 1133.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-warehouse |
| metal-prefab-garage.glb | Metal Prefab Garage | shells-and-rooms | 1.904 x 1.219 x 1.536 | -0.604 | 19984 | 2186.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/metal-prefab-garage |
| modern-factory-building.glb | Modern Factory Building | shells-and-rooms | 1.903 x 0.929 x 1.198 | -0.465 | 18728 | 2172.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/modern-factory-building |
| modern-flat-roof-garage.glb | Modern Flat Roof Garage | shells-and-rooms | 1.910 x 0.998 x 1.142 | -0.504 | 19284 | 1471.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/modern-flat-roof-garage |
| pole-barn-garage.glb | Pole Barn Garage | shells-and-rooms | 1.579 x 1.288 x 1.914 | -0.635 | 19664 | 1728.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/pole-barn-garage |
| quonset-hut-garage.glb | Quonset Hut Garage | shells-and-rooms | 1.900 x 1.211 x 1.543 | -0.598 | 19024 | 2444.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/quonset-hut-garage |
| three-car-garage.glb | Three Car Garage | shells-and-rooms | 1.890 x 1.113 x 1.660 | -0.609 | 19784 | 1743.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/three-car-garage |
| woodworking-workshop-interior.glb | Woodworking Workshop Interior | shells-and-rooms | 1.893 x 1.207 x 1.600 | -0.605 | 19034 | 1882.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/woodworking-workshop-interior |
| concrete-dam.glb | Concrete Dam | structure | 1.899 x 0.859 x 1.538 | -0.435 | 19944 | 2120.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/concrete-dam |
| factory-smokestack.glb | Factory Smokestack | structure | 0.450 x 1.925 x 0.450 | 0.0 | 160 | 26.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/factory-smokestack |
| kenney-city-chimney-basic.glb | Kenney City Kit Industrial - Chimney Basic | structure | 0.200 x 1.000 x 0.200 | 0.0 | 88 | 20.6 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-chimney-large.glb | Kenney City Kit Industrial - Chimney Large | structure | 1.080 x 1.700 x 1.080 | 0.0 | 218 | 32.2 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-chimney-medium.glb | Kenney City Kit Industrial - Chimney Medium | structure | 0.450 x 1.925 x 0.450 | 0.0 | 160 | 26.4 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-chimney-small.glb | Kenney City Kit Industrial - Chimney Small | structure | 0.300 x 0.750 x 0.300 | 0.0 | 124 | 22.0 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| pillow-block-bearing.glb | Pillow Block Bearing | structure | 0.140 x 0.081 x 0.038 | 0.0 | 6244 | 186.7 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/pillow-block-bearing |
| red-clay-brick.glb | Red Clay Brick | structure | 1.883 x 0.929 x 0.594 | -0.463 | 18996 | 1014.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/red-clay-brick |
| stack-of-bricks.glb | Stack Of Bricks | structure | 1.895 x 1.625 x 1.881 | -0.812 | 19318 | 2700.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/stack-of-bricks |
| steel-i-beam.glb | Steel I Beam | structure | 1.878 x 0.746 x 0.784 | -0.373 | 19734 | 1259.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/steel-i-beam |
| steel-rebar-bundle.glb | Steel Rebar Bundle | structure | 1.925 x 0.945 x 0.581 | -0.471 | 19000 | 2083.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/steel-rebar-bundle |
| two-post-car-lift.glb | Two Post Car Lift | structure | 1.752 x 1.904 x 1.283 | -0.949 | 19890 | 1796.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/two-post-car-lift |

## conveyors-and-robots

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| conveyor-belt.glb | Conveyor Belt | conveyors | 1.903 x 0.759 x 0.636 | -0.378 | 19904 | 2483.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/conveyor-belt |
| extras-assembly-conveyor.glb | Assembly conveyor with belt, gear motor and legs | conveyors | 1.903 x 0.759 x 0.636 | -0.378 | 19904 | 2483.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/assembly-line |
| collaborative-robot-arm.glb | Collaborative Robot Arm | robots | 1.022 x 1.901 x 1.542 | -0.953 | 18528 | 1565.0 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/collaborative-robot-arm |
| extras-welding-robot-arm.glb | 6-axis welding robot arm with torch (arm only, no fencing) | robots | 0.762 x 1.899 x 1.607 | -0.946 | 19186 | 1881.2 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/welding-robot-arm |
| industrial-robot-arm.glb | Industrial Robot Arm | robots | 1.896 x 1.845 x 1.731 | -0.921 | 19880 | 1986.4 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/industrial-robot-arm |
| industrial-robotic-arm.glb | Industrial Robotic Arm | robots | 0.594 x 1.900 x 0.594 | 0.0 | 472 | 36.6 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/industrial-robotic-arm |
| warehouse-picking-robot.glb | Warehouse Picking Robot | robots | 0.734 x 1.901 x 1.081 | -0.946 | 18842 | 2024.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/warehouse-picking-robot |
| welding-robot-arm.glb | Welding Robot Arm | robots | 0.762 x 1.899 x 1.607 | -0.946 | 19186 | 1881.2 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/welding-robot-arm |
| yellow-industrial-robot-arm.glb | Yellow Industrial Robot Arm | robots | 0.862 x 1.895 x 1.636 | -0.944 | 19360 | 1988.5 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/yellow-industrial-robot-arm |

## electrical

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| wooden-cable-spool.glb | Wooden Cable Spool | cable-management | 1.900 x 1.753 x 1.646 | -0.878 | 18972 | 1955.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/wooden-cable-spool |
| industrial-control-room.glb | Industrial Control Room | controls | 1.773 x 1.357 x 1.914 | -0.686 | 18652 | 2009.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/industrial-control-room |
| kenney-factory-oopi.glb | Kenney Factory Kit - Oopi | controls | 0.422 x 0.562 x 0.532 | 0.0 | 938 | 20.8 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-oopi.glb |
| kenney-factory-scanner-high.glb | Kenney Factory Kit - Scanner High | controls | 0.484 x 1.270 x 1.774 | 0.0 | 236 | 9.7 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-scanner-high.glb |
| kenney-factory-scanner-low.glb | Kenney Factory Kit - Scanner Low | controls | 0.700 x 1.070 x 1.600 | 0.0 | 236 | 10.9 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-scanner-low.glb |
| kenney-factory-screen-flat.glb | Kenney Factory Kit - Screen Flat | controls | 1.200 x 0.745 x 0.645 | 0.0 | 118 | 5.9 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-screen-flat.glb |
| kenney-factory-screen-hanging-small.glb | Kenney Factory Kit - Screen Hanging Small | controls | 0.600 x 0.691 x 0.577 | 0.0 | 86 | 4.3 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-screen-hanging-small.glb |
| kenney-factory-screen-hanging-wide.glb | Kenney Factory Kit - Screen Hanging Wide | controls | 0.900 x 0.691 x 0.577 | 0.0 | 96 | 4.9 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-screen-hanging-wide.glb |
| kenney-factory-screen-panel-flat.glb | Kenney Factory Kit - Screen Panel Flat | controls | 1.200 x 0.745 x 0.800 | 0.0 | 136 | 6.7 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/factory-screen-panel-flat.glb |
| kenney-factory-screen-panel-small.glb | Kenney Factory Kit - Screen Panel Small | controls | 0.600 x 0.991 x 0.657 | 0.0 | 142 | 6.9 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/factory-screen-panel-small.glb |
| kenney-factory-screen-panel-wide.glb | Kenney Factory Kit - Screen Panel Wide | controls | 1.200 x 0.991 x 0.657 | 0.0 | 162 | 7.7 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/factory-screen-panel-wide.glb |
| kenney-factory-screen-small.glb | Kenney Factory Kit - Screen Small | controls | 0.600 x 0.991 x 0.499 | 0.0 | 124 | 6.2 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-screen-small.glb |
| kenney-factory-screen-wide.glb | Kenney Factory Kit - Screen Wide | controls | 1.200 x 0.991 x 0.487 | 0.0 | 144 | 6.9 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-screen-wide.glb |
| data-center.glb | Data Center | it | 1.926 x 0.533 x 1.830 | -0.275 | 19582 | 2897.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/data-center |
| brass-industrial-wall-sconce.glb | Brass Industrial Wall Sconce | lighting | 0.150 x 0.342 x 0.252 | -0.019 | 9826 | 400.8 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/brass-industrial-wall-sconce |
| industrial-pendant-lamp.glb | Industrial Pendant Lamp | lighting | 0.550 x 1.355 x 0.550 | -1.34 | 9530 | 755.6 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/industrial-pendant-lamp |
| industrial-wall-sconce.glb | Industrial Wall Sconce | lighting | 1.209 x 1.900 x 0.620 | -0.0 | 4446 | 536.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/industrial-wall-sconce |
| industrial-warning-beacon.glb | Industrial Warning Beacon | lighting | 0.589 x 1.900 x 0.589 | 0.0 | 154 | 13.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/industrial-warning-beacon |
| portable-light-tower.glb | Portable Light Tower | lighting | 0.712 x 1.903 x 1.359 | -0.949 | 18874 | 2126.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/portable-light-tower |
| motor-grader.glb | Motor Grader | motors | 1.037 x 0.837 x 1.899 | -0.418 | 18718 | 2109.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/motor-grader |
| electrical-substation.glb | Electrical Substation | panels-and-power | 1.362 x 1.370 x 1.905 | -0.728 | 19838 | 3122.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/electrical-substation |
| portable-generator.glb | Portable Generator | power | 1.607 x 1.560 x 1.898 | -0.78 | 19982 | 1720.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/portable-generator |
| yellow-portable-generator.glb | Yellow Portable Generator | power | 0.818 x 0.577 x 0.564 | 0.0 | 19427 | 1114.9 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/yellow-portable-generator |

## hand-tools

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| bar-clamp.glb | Bar Clamp | clamps-and-vises | 0.172 x 0.748 x 1.902 | -0.375 | 18720 | 1984.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/bar-clamp |
| c-clamp.glb | C Clamp | clamps-and-vises | 0.340 x 1.905 x 1.086 | -0.948 | 19124 | 1829.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/c-clamp |
| caulking-gun.glb | Caulking Gun | cutting-and-shaping | 0.210 x 1.027 x 1.896 | -0.509 | 19994 | 1680.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/caulking-gun |
| hot-glue-gun.glb | Hot Glue Gun | cutting-and-shaping | 1.598 x 1.281 x 1.835 | -0.64 | 19964 | 1303.2 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/hot-glue-gun |
| metal-flat-file.glb | Metal Flat File | cutting-and-shaping | 0.131 x 1.907 x 0.264 | -0.954 | 19952 | 1364.6 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/metal-flat-file |
| utility-knife.glb | Utility Knife | cutting-and-shaping | 0.656 x 1.368 x 1.894 | -0.682 | 18764 | 1394.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/utility-knife |
| ball-peen-hammer.glb | Ball Peen Hammer | hammers | 0.273 x 1.896 x 0.794 | -0.942 | 19640 | 1636.1 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/ball-peen-hammer |
| claw-hammer.glb | Claw Hammer | hammers | 0.234 x 1.901 x 0.844 | -0.948 | 19878 | 1341.0 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/claw-hammer |
| cross-pein-hammer.glb | Cross Pein Hammer | hammers | 0.099 x 0.300 x 0.024 | -0.123 | 2124 | 240.3 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/cross-pein-hammer |
| jackhammer.glb | Jackhammer | hammers | 0.363 x 1.897 x 0.969 | -0.948 | 18912 | 2242.6 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/jackhammer |
| low-poly-hammer.glb | Low Poly Hammer | hammers | 0.598 x 1.904 x 1.006 | -0.95 | 18802 | 1151.9 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-hammer |
| rubber-mallet.glb | Rubber Mallet | hammers | 0.543 x 1.899 x 0.816 | -0.948 | 18632 | 933.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/rubber-mallet |
| sledgehammer.glb | Sledgehammer | hammers | 0.437 x 1.887 x 0.786 | -0.946 | 19768 | 1607.6 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/sledgehammer |
| steel-sledgehammer.glb | Steel Sledgehammer | hammers | 0.590 x 1.752 x 1.901 | -0.877 | 18726 | 1396.0 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/steel-sledgehammer |
| vintage-wooden-mallet.glb | Vintage Wooden Mallet | hammers | 0.429 x 1.900 x 0.212 | 0.0 | 19497 | 551.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/vintage-wooden-mallet |
| worn-wooden-hammer.glb | Worn Wooden Hammer | hammers | 0.112 x 0.279 x 0.023 | -0.124 | 3617 | 309.6 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/worn-wooden-hammer |
| bolt-cutters.glb | Bolt Cutters | pliers-and-cutters | 0.587 x 1.903 x 0.158 | -0.945 | 19116 | 1364.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/bolt-cutters |
| channel-lock-pliers.glb | Channel Lock Pliers | pliers-and-cutters | 0.486 x 0.108 x 1.900 | 0.0 | 2694 | 358.8 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/channel-lock-pliers |
| locking-pliers.glb | Locking Pliers | pliers-and-cutters | 0.183 x 1.902 x 0.618 | -0.952 | 18868 | 1463.5 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/locking-pliers |
| needle-nose-pliers.glb | Needle Nose Pliers | pliers-and-cutters | 0.648 x 1.905 x 0.114 | -0.951 | 19236 | 1223.1 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/needle-nose-pliers |
| pipe-cutter.glb | Pipe Cutter | pliers-and-cutters | 0.324 x 1.906 x 1.727 | -0.953 | 19316 | 1413.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/pipe-cutter |
| pliers.glb | Pliers | pliers-and-cutters | 0.055 x 0.180 x 0.018 | -0.13 | 4540 | 375.2 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/pliers |
| rusty-bolt-cutters.glb | Rusty Bolt Cutters | pliers-and-cutters | 0.151 x 0.803 x 0.036 | -0.487 | 3410 | 448.2 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/rusty-bolt-cutters |
| wire-cutters.glb | Wire Cutters | pliers-and-cutters | 0.762 x 1.892 x 0.284 | -0.951 | 19536 | 1457.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/wire-cutters |
| wire-stripper-pliers.glb | Wire Stripper Pliers | pliers-and-cutters | 0.773 x 1.899 x 0.824 | -0.95 | 18876 | 1454.5 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/wire-stripper-pliers |
| crowbar.glb | Crowbar | pry-and-clamps | 0.040 x 0.555 x 0.128 | -0.296 | 2300 | 331.4 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/crowbar |
| impact-driver.glb | Impact Driver | screwdrivers | 0.624 x 1.896 x 1.525 | -0.948 | 19782 | 1594.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/impact-driver |
| phillips-screwdriver.glb | Phillips Screwdriver | screwdrivers | 1.508 x 0.382 x 1.907 | -0.191 | 19252 | 1244.8 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/phillips-screwdriver |
| red-handle-screwdriver.glb | Red Handle Screwdriver | screwdrivers | 0.027 x 0.209 x 0.027 | -0.074 | 3412 | 261.3 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/red-handle-screwdriver |
| leather-tool-belt.glb | Leather Tool Belt | tool-storage | 1.927 x 1.018 x 1.608 | -0.501 | 18476 | 1606.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/leather-tool-belt |
| oil-can.glb | Oil Can | tool-storage | 0.266 x 0.237 x 0.104 | 0.0 | 16746 | 733.7 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/oil-can |
| rotary-tool.glb | Rotary Tool | tool-storage | 0.260 x 1.890 x 0.262 | -0.947 | 19704 | 1469.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/rotary-tool |
| adjustable-wrench.glb | Adjustable Wrench | wrenches | 0.165 x 1.905 x 0.521 | -0.95 | 19826 | 1739.1 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/adjustable-wrench |
| allen-key-set.glb | Allen Key Set | wrenches | 1.899 x 0.333 x 1.285 | -0.165 | 19006 | 1680.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/allen-key-set |
| pipe-wrench.glb | Pipe Wrench | wrenches | 0.202 x 1.907 x 0.553 | -0.949 | 19876 | 1899.6 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/pipe-wrench |
| ratchet-wrench.glb | Ratchet Wrench | wrenches | 0.044 x 0.246 x 0.043 | -0.12 | 8796 | 380.7 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/ratchet-wrench |
| rusty-red-pipe-wrench.glb | Rusty Red Pipe Wrench | wrenches | 0.084 x 0.405 x 0.034 | -0.201 | 10746 | 814.3 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/rusty-red-pipe-wrench |
| socket-wrench.glb | Socket Wrench | wrenches | 0.513 x 1.905 x 0.514 | -0.957 | 19200 | 1285.8 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/socket-wrench |
| torque-wrench.glb | Torque Wrench | wrenches | 1.502 x 1.898 x 1.543 | -0.948 | 19558 | 1267.4 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/torque-wrench |
| vintage-adjustable-wrench.glb | Vintage Adjustable Wrench | wrenches | 0.068 x 0.254 x 0.031 | -0.049 | 5390 | 593.5 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/vintage-adjustable-wrench |

## loading-dock-and-shipping

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| blue-freight-diesel-locomotive.glb | Blue Freight Diesel Locomotive | containers | 0.518 x 0.746 x 1.913 | -0.371 | 19024 | 2194.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/blue-freight-diesel-locomotive |
| car-hauler-trailer.glb | Car Hauler Trailer | containers | 1.356 x 1.040 x 1.889 | -0.515 | 19126 | 2105.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/car-hauler-trailer |
| diesel-freight-locomotive.glb | Diesel Freight Locomotive | containers | 0.950 x 1.264 x 1.900 | 0.0 | 1742 | 98.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/diesel-freight-locomotive |
| farm-tipping-trailer.glb | Farm Tipping Trailer | containers | 0.908 x 1.184 x 1.907 | -0.593 | 18724 | 2194.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/farm-tipping-trailer |
| fifth-wheel-trailer.glb | Fifth Wheel Trailer | containers | 0.789 x 0.796 x 1.909 | -0.397 | 19864 | 2173.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/fifth-wheel-trailer |
| kenney-city-shipping-container-a.glb | Kenney City Kit Industrial - Shipping Container A | containers | 0.373 x 0.348 x 0.823 | 0.0 | 402 | 47.5 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-shipping-container-b.glb | Kenney City Kit Industrial - Shipping Container B | containers | 0.373 x 0.348 x 0.823 | 0.0 | 402 | 47.9 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-shipping-container-c.glb | Kenney City Kit Industrial - Shipping Container C | containers | 0.373 x 0.348 x 0.823 | 0.0 | 402 | 47.5 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| low-poly-freight-train-wagon.glb | Low Poly Freight Train Wagon | containers | 1.887 x 1.012 x 0.726 | -0.507 | 18788 | 1361.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-freight-train-wagon |
| open-utility-trailer.glb | Open Utility Trailer | containers | 1.163 x 1.147 x 1.888 | -0.576 | 18658 | 2405.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/open-utility-trailer |
| refrigerated-semi-trailer.glb | Refrigerated Semi Trailer | containers | 0.608 x 0.912 x 1.918 | -0.458 | 18514 | 2125.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/refrigerated-semi-trailer |
| semi-truck-with-trailer.glb | Semi Truck With Trailer | containers | 0.439 x 0.604 x 1.900 | -0.302 | 19690 | 2154.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/semi-truck-with-trailer |
| vintage-wooden-freight-wagon.glb | Vintage Wooden Freight Wagon | containers | 1.878 x 1.138 x 1.051 | -0.568 | 18900 | 1964.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/vintage-wooden-freight-wagon |
| cargoport-assembled-port.glb | Cargo Port - Assembled Port | dock-and-containers | 26.158 x 9.596 x 24.850 | -0.0 | 11268 | 623.7 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/assembled-port.glb |
| cargoport-cargo-port-bollard.glb | Cargo Port - Bollard | dock-and-containers | 0.380 x 0.357 x 0.340 | -0.0 | 76 | 4.3 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-bollard.glb |
| cargoport-cargo-port-buoy.glb | Cargo Port - Buoy | dock-and-containers | 1.100 x 1.425 x 1.100 | -0.0 | 160 | 7.0 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-buoy.glb |
| cargoport-cargo-port-container-blue.glb | Cargo Port - Container Blue | dock-and-containers | 2.400 x 1.200 x 1.200 | -0.0 | 576 | 36.0 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-container-blue.glb |
| cargoport-cargo-port-container-coral.glb | Cargo Port - Container Coral | dock-and-containers | 2.400 x 1.200 x 1.200 | -0.0 | 552 | 34.5 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-container-coral.glb |
| cargoport-cargo-port-container-gold.glb | Cargo Port - Container Gold | dock-and-containers | 2.400 x 1.200 x 1.200 | -0.0 | 552 | 34.5 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-container-gold.glb |
| cargoport-cargo-port-container-jade.glb | Cargo Port - Container Jade | dock-and-containers | 2.400 x 1.200 x 1.200 | -0.0 | 624 | 36.6 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-container-jade.glb |
| cargoport-cargo-port-container-reefer.glb | Cargo Port - Container Reefer | dock-and-containers | 2.400 x 1.200 x 1.200 | -0.0 | 600 | 37.4 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-container-reefer.glb |
| cargoport-cargo-port-dock-empty.glb | Cargo Port - Dock Empty | dock-and-containers | 6.000 x 1.357 x 6.000 | -0.0 | 536 | 30.4 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-dock-empty.glb |
| cargoport-cargo-port-dock-loaded.glb | Cargo Port - Dock Loaded | dock-and-containers | 6.000 x 2.210 x 6.000 | -0.0 | 1304 | 74.5 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-dock-loaded.glb |
| cargoport-cargo-port-dock-loading.glb | Cargo Port - Dock Loading | dock-and-containers | 6.000 x 2.210 x 6.000 | -0.0 | 776 | 45.0 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-dock-loading.glb |
| cargoport-cargo-port-forklift.glb | Cargo Port - Forklift | dock-and-containers | 3.245 x 2.309 x 1.340 | -0.0 | 688 | 29.9 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/cargo-port-forklift.glb |
| cargoport-cargo-port-freighter-loaded.glb | Cargo Port - Freighter Loaded | dock-and-containers | 11.760 x 4.350 x 3.840 | -0.0 | 1440 | 82.2 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-freighter-loaded.glb |
| cargoport-cargo-port-freighter.glb | Cargo Port - Freighter | dock-and-containers | 11.760 x 4.350 x 3.840 | -0.0 | 696 | 39.6 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-freighter.glb |
| cargoport-cargo-port-gantry.glb | Cargo Port - Gantry | dock-and-containers | 5.985 x 6.440 x 4.400 | 0.0 | 464 | 27.2 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-gantry.glb |
| cargoport-cargo-port-pallet-boxes.glb | Cargo Port - Pallet Boxes | dock-and-containers | 1.200 x 1.060 x 1.020 | 0.0 | 216 | 14.2 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/cargo-port-pallet-boxes.glb |
| cargoport-cargo-port-pallet.glb | Cargo Port - Pallet | dock-and-containers | 1.200 x 0.228 x 1.020 | 0.0 | 96 | 6.9 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/cargo-port-pallet.glb |
| cargoport-cargo-port-quay-crane.glb | Cargo Port - Quay Crane | dock-and-containers | 5.247 x 8.585 x 12.190 | -0.0 | 744 | 46.1 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-quay-crane.glb |
| cargoport-cargo-port-ramp.glb | Cargo Port - Ramp | dock-and-containers | 6.000 x 1.029 x 6.000 | 0.0 | 140 | 9.5 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-ramp.glb |
| cargoport-cargo-port-spreader.glb | Cargo Port - Spreader | dock-and-containers | 2.320 x 0.319 x 1.210 | 0.0 | 96 | 6.9 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-spreader.glb |
| cargoport-cargo-port-tank.glb | Cargo Port - Tank | dock-and-containers | 4.360 x 4.000 x 4.360 | -0.0 | 528 | 24.2 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/cargo-port-tank.glb |
| cargoport-cargo-port-tower.glb | Cargo Port - Tower | dock-and-containers | 3.500 x 6.735 x 3.440 | -0.0 | 476 | 27.9 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-tower.glb |
| cargoport-cargo-port-trolley.glb | Cargo Port - Trolley | dock-and-containers | 1.290 x 0.883 x 2.170 | 0.0 | 128 | 6.9 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-trolley.glb |
| cargoport-cargo-port-truck-flat.glb | Cargo Port - Truck Flat | dock-and-containers | 4.595 x 1.918 x 1.440 | -0.0 | 996 | 43.7 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-truck-flat.glb |
| cargoport-cargo-port-truck-loaded.glb | Cargo Port - Truck Loaded | dock-and-containers | 4.595 x 1.948 x 1.440 | -0.0 | 1128 | 51.7 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-truck-loaded.glb |
| cargoport-cargo-port-tug.glb | Cargo Port - Tug | dock-and-containers | 4.640 x 3.178 x 2.185 | -0.0 | 704 | 32.2 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-tug.glb |
| cargoport-cargo-port-warehouse-closed.glb | Cargo Port - Warehouse Closed | dock-and-containers | 5.920 x 3.830 x 5.935 | 0.0 | 620 | 38.7 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-warehouse-closed.glb |
| cargoport-cargo-port-warehouse-open.glb | Cargo Port - Warehouse Open | dock-and-containers | 5.920 x 3.830 x 5.935 | 0.0 | 812 | 50.3 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/cargo-port-warehouse-open.glb |
| aerial-ladder-fire-truck.glb | Aerial Ladder Fire Truck | dock-and-vehicles | 0.645 x 0.689 x 1.903 | -0.345 | 19480 | 3099.9 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/aerial-ladder-fire-truck |
| cement-mixer-truck.glb | Cement Mixer Truck | dock-and-vehicles | 0.639 x 0.850 x 1.894 | -0.425 | 18798 | 2072.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cement-mixer-truck |
| concrete-mixer-truck.glb | Concrete Mixer Truck | dock-and-vehicles | 0.849 x 1.026 x 1.903 | -0.514 | 18870 | 2245.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/concrete-mixer-truck |
| day-cab-semi-truck.glb | Day Cab Semi Truck | dock-and-vehicles | 0.839 x 1.130 x 1.900 | -0.571 | 19010 | 2107.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/day-cab-semi-truck |
| dump-truck.glb | Dump Truck | dock-and-vehicles | 0.816 x 0.975 x 1.893 | -0.488 | 19692 | 1904.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/dump-truck |
| electric-semi-truck.glb | Electric Semi Truck | dock-and-vehicles | 0.794 x 1.077 x 1.897 | -0.539 | 19440 | 1552.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/electric-semi-truck |
| flatbed-delivery-van.glb | Flatbed Delivery Van | dock-and-vehicles | 1.500 x 1.350 x 3.250 | -0.0 | 2574 | 221.6 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/flatbed-delivery-van |
| flatbed-hauler.glb | Flatbed Hauler | dock-and-vehicles | 1.500 x 1.300 x 2.745 | -0.0 | 2488 | 214.7 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/flatbed-hauler |
| flatbed-tow-truck.glb | Flatbed Tow Truck | dock-and-vehicles | 0.787 x 0.727 x 1.907 | -0.363 | 19138 | 2329.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/flatbed-tow-truck |
| flatbed-truck.glb | Flatbed Truck | dock-and-vehicles | 0.725 x 0.930 x 1.912 | -0.461 | 19000 | 2042.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/flatbed-truck |
| front-loader-garbage-truck.glb | Front Loader Garbage Truck | dock-and-vehicles | 0.816 x 1.283 x 1.933 | -0.643 | 19712 | 2197.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/front-loader-garbage-truck |
| low-poly-cement-mixer-truck.glb | Low Poly Cement Mixer Truck | dock-and-vehicles | 0.708 x 0.986 x 1.910 | -0.492 | 19222 | 1636.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-cement-mixer-truck |
| low-poly-dump-truck.glb | Low Poly Dump Truck | dock-and-vehicles | 0.973 x 1.704 x 1.903 | -0.851 | 19464 | 1328.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-dump-truck |
| low-poly-semi-truck.glb | Low Poly Semi Truck | dock-and-vehicles | 0.443 x 0.645 x 1.898 | -0.32 | 19406 | 1558.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-semi-truck |
| mining-haul-truck.glb | Mining Haul Truck | dock-and-vehicles | 0.942 x 1.487 x 1.890 | -0.739 | 19934 | 1808.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/mining-haul-truck |
| orange-dump-truck.glb | Orange Dump Truck | dock-and-vehicles | 0.949 x 1.683 x 1.908 | -0.84 | 18878 | 2284.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/orange-dump-truck |
| side-loader-garbage-truck.glb | Side Loader Garbage Truck | dock-and-vehicles | 1.358 x 0.935 x 1.915 | -0.463 | 19332 | 1972.2 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/side-loader-garbage-truck |
| tiller-ladder-fire-truck.glb | Tiller Ladder Fire Truck | dock-and-vehicles | 0.507 x 0.579 x 1.899 | -0.288 | 18746 | 2774.6 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/tiller-ladder-fire-truck |

## material-handling

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| black-coal-hopper-car.glb | Black Coal Hopper Car | bins | 0.764 x 1.139 x 1.900 | -0.572 | 18734 | 2021.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/black-coal-hopper-car |
| combination-pliers.glb | Combination Pliers | bins | 0.734 x 1.898 x 0.143 | -0.949 | 19912 | 1369.0 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/combination-pliers |
| construction-skip-bin.glb | Construction Skip Bin | bins | 1.875 x 1.500 x 1.904 | -0.757 | 19042 | 2084.7 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/construction-skip-bin |
| covered-grain-hopper-car.glb | Covered Grain Hopper Car | bins | 0.489 x 0.813 x 1.912 | -0.406 | 19730 | 1994.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/covered-grain-hopper-car |
| green-metal-dumpster.glb | Green Metal Dumpster | bins | 1.920 x 1.718 x 1.245 | -0.866 | 19462 | 1629.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/green-metal-dumpster |
| steel-combination-wrench.glb | Steel Combination Wrench | bins | 0.319 x 0.121 x 1.900 | 0.0 | 1986 | 204.7 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/steel-combination-wrench |
| wheeled-trash-bin.glb | Wheeled Trash Bin | bins | 1.147 x 1.905 x 1.309 | -0.958 | 19186 | 1151.8 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/wheeled-trash-bin |
| crawler-crane.glb | Crawler Crane | cranes-and-rigging | 0.863 x 1.907 x 1.601 | -0.946 | 18912 | 2704.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/crawler-crane |
| engine-hoist-crane.glb | Engine Hoist Crane | cranes-and-rigging | 0.728 x 1.897 x 1.610 | -0.951 | 19286 | 1901.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/engine-hoist-crane |
| floating-crane-barge.glb | Floating Crane Barge | cranes-and-rigging | 1.119 x 1.500 x 1.902 | -0.756 | 19996 | 2589.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/floating-crane-barge |
| heavy-steel-chain.glb | Heavy Steel Chain | cranes-and-rigging | 1.900 x 0.357 x 1.651 | -0.179 | 18798 | 2179.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/heavy-steel-chain |
| kenney-factory-crane-lift.glb | Kenney Factory Kit - Crane Lift | cranes-and-rigging | 0.717 x 2.500 x 0.717 | 0.0 | 304 | 10.7 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-crane-lift.glb |
| kenney-factory-crane-magnet.glb | Kenney Factory Kit - Crane Magnet | cranes-and-rigging | 0.717 x 0.900 x 0.717 | 0.0 | 172 | 7.5 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-crane-magnet.glb |
| kenney-factory-crane.glb | Kenney Factory Kit - Crane | cranes-and-rigging | 1.926 x 3.553 x 3.680 | 0.0 | 564 | 22.7 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-crane.glb |
| mobile-crane.glb | Mobile Crane | cranes-and-rigging | 1.208 x 0.638 x 1.893 | -0.317 | 18828 | 2100.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/mobile-crane |
| overhead-crane-hoist.glb | Overhead Crane Hoist | cranes-and-rigging | 12.492 x 5.095 x 4.000 | -3.884 | 19433 | 1526.0 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/overhead-crane-hoist |
| railway-crane-car.glb | Railway Crane Car | cranes-and-rigging | 0.850 x 0.896 x 1.895 | -0.446 | 19064 | 2476.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/railway-crane-car |
| roller-chain-drive.glb | Roller Chain Drive | cranes-and-rigging | 0.201 x 0.080 x 0.017 | 0.0 | 39392 | 1180.6 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/roller-chain-drive |
| 40-foot-shipping-container.glb | 40 Foot Shipping Container | crates-and-containers | 1.900 x 0.776 x 0.796 | -0.383 | 18664 | 2101.7 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/40-foot-shipping-container |
| air-cargo-container.glb | Air Cargo Container | crates-and-containers | 1.425 x 1.727 x 1.904 | -0.871 | 19998 | 2206.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/air-cargo-container |
| army-cargo-truck.glb | Army Cargo Truck | crates-and-containers | 0.763 x 1.021 x 1.909 | -0.511 | 19680 | 1972.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/army-cargo-truck |
| blue-industrial-container.glb | Blue Industrial Container | crates-and-containers | 0.457 x 0.419 x 0.631 | 0.0 | 7118 | 556.8 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/blue-industrial-container |
| cargo-auto-rickshaw.glb | Cargo Auto Rickshaw | crates-and-containers | 1.515 x 1.379 x 1.906 | -0.689 | 19072 | 2306.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cargo-auto-rickshaw |
| cargo-bike.glb | Cargo Bike | crates-and-containers | 0.650 x 1.106 x 1.901 | -0.551 | 19876 | 2132.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cargo-bike |
| cargo-lorry.glb | Cargo Lorry | crates-and-containers | 0.883 x 0.989 x 1.920 | -0.486 | 19032 | 2090.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cargo-lorry |
| cargo-motor-tricycle.glb | Cargo Motor Tricycle | crates-and-containers | 0.939 x 1.022 x 1.891 | -0.506 | 19994 | 2729.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cargo-motor-tricycle |
| cartoon-toolbox.glb | Cartoon Toolbox | crates-and-containers | 1.898 x 1.687 x 1.143 | -0.844 | 18774 | 1049.9 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/cartoon-toolbox |
| compact-cargo-van.glb | Compact Cargo Van | crates-and-containers | 1.061 x 0.950 x 1.897 | -0.476 | 19082 | 1591.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/compact-cargo-van |
| container-port-terminal.glb | Container Port Terminal | crates-and-containers | 1.902 x 0.902 x 1.121 | -0.448 | 19422 | 2078.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/container-port-terminal |
| container-truck.glb | Container Truck | crates-and-containers | 0.541 x 0.719 x 1.893 | -0.36 | 19496 | 2312.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/container-truck |
| double-stack-container-rail-car.glb | Double Stack Container Rail Car | crates-and-containers | 0.925 x 1.667 x 1.935 | -0.835 | 19980 | 2474.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/double-stack-container-rail-car |
| dovetail-wooden-crate.glb | Dovetail Wooden Crate | crates-and-containers | 0.529 x 0.464 x 1.166 | -0.01 | 5176 | 420.4 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/dovetail-wooden-crate |
| enclosed-cargo-trailer.glb | Enclosed Cargo Trailer | crates-and-containers | 0.960 x 1.074 x 1.910 | -0.535 | 19512 | 1716.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/enclosed-cargo-trailer |
| flatcar-with-shipping-container.glb | Flatcar With Shipping Container | crates-and-containers | 0.910 x 1.264 x 1.932 | -0.63 | 18776 | 2207.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/flatcar-with-shipping-container |
| kenney-factory-box-long.glb | Kenney Factory Kit - Box Long | crates-and-containers | 1.100 x 0.550 x 0.500 | 0.0 | 70 | 3.7 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/factory-box-long.glb |
| kenney-factory-box-small.glb | Kenney Factory Kit - Box Small | crates-and-containers | 0.595 x 0.550 x 0.500 | 0.0 | 70 | 3.7 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/factory-box-small.glb |
| kenney-factory-box-wide.glb | Kenney Factory Kit - Box Wide | crates-and-containers | 0.595 x 0.550 x 1.000 | 0.0 | 70 | 3.7 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/factory-box-wide.glb |
| kenney-factory-hopper-high-round.glb | Kenney Factory Kit - Hopper High Round | crates-and-containers | 1.118 x 1.500 x 1.118 | 0.0 | 176 | 6.0 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-hopper-high-round.glb |
| kenney-factory-hopper-high-square.glb | Kenney Factory Kit - Hopper High Square | crates-and-containers | 1.117 x 1.500 x 1.117 | 0.0 | 120 | 6.4 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-hopper-high-square.glb |
| kenney-factory-hopper-round.glb | Kenney Factory Kit - Hopper Round | crates-and-containers | 1.118 x 1.000 x 1.118 | 0.0 | 144 | 5.4 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-hopper-round.glb |
| kenney-factory-hopper-square.glb | Kenney Factory Kit - Hopper Square | crates-and-containers | 1.117 x 1.000 x 1.117 | 0.0 | 104 | 5.2 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-hopper-square.glb |
| low-poly-box-truck.glb | Low Poly Box Truck | crates-and-containers | 0.841 x 1.290 x 1.901 | -0.646 | 19966 | 1333.1 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-box-truck |
| low-poly-cargo-ship.glb | Low Poly Cargo Ship | crates-and-containers | 0.926 x 1.684 x 1.897 | -0.846 | 18458 | 1530.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-cargo-ship |
| low-poly-cargo-truck.glb | Low Poly Cargo Truck | crates-and-containers | 0.801 x 0.975 x 1.895 | -0.485 | 18534 | 1465.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-cargo-truck |
| low-poly-wooden-supply-crate.glb | Low Poly Wooden Supply Crate | crates-and-containers | 1.892 x 0.958 x 1.130 | -0.478 | 19454 | 1352.1 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-wooden-supply-crate |
| metal-tool-chest.glb | Metal Tool Chest | crates-and-containers | 0.685 x 0.652 x 0.407 | 0.001 | 13360 | 650.1 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/metal-tool-chest |
| metal-toolbox.glb | Metal Toolbox | crates-and-containers | 1.899 x 1.457 x 1.275 | -0.736 | 19842 | 1706.0 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/metal-toolbox |
| military-cargo-truck.glb | Military Cargo Truck | crates-and-containers | 0.737 x 1.048 x 1.905 | -0.521 | 19152 | 1681.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/military-cargo-truck |
| mini-cargo-truck.glb | Mini Cargo Truck | crates-and-containers | 0.901 x 0.954 x 1.903 | -0.478 | 19392 | 1944.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/mini-cargo-truck |
| olive-metal-toolbox.glb | Olive Metal Toolbox | crates-and-containers | 0.400 x 0.305 x 0.271 | 0.0 | 14228 | 801.6 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/olive-metal-toolbox |
| open-shipping-container.glb | Open Shipping Container | crates-and-containers | 1.851 x 1.330 x 1.895 | -0.661 | 19342 | 1514.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/open-shipping-container |
| outsize-cargo-airlifter.glb | Outsize Cargo Airlifter | crates-and-containers | 1.817 x 0.726 x 1.902 | -0.36 | 19968 | 1940.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/outsize-cargo-airlifter |
| port-container-crane.glb | Port Container Crane | crates-and-containers | 0.612 x 1.498 x 1.900 | -0.748 | 19456 | 2678.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/port-container-crane |
| red-cargo-truck.glb | Red Cargo Truck | crates-and-containers | 0.819 x 0.993 x 1.902 | -0.497 | 19518 | 1980.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/red-cargo-truck |
| red-metal-toolbox.glb | Red Metal Toolbox | crates-and-containers | 1.900 x 1.486 x 1.397 | -0.747 | 19690 | 1485.9 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/red-metal-toolbox |
| semi-box-trailer.glb | Semi Box Trailer | crates-and-containers | 0.631 x 0.803 x 1.912 | -0.407 | 19684 | 2029.2 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/semi-box-trailer |
| shipping-container.glb | Shipping Container | crates-and-containers | 1.698 x 1.880 x 1.849 | -0.94 | 19178 | 1754.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/shipping-container |
| white-box-truck.glb | White Box Truck | crates-and-containers | 0.772 x 0.979 x 1.904 | -0.493 | 19880 | 1799.1 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/white-box-truck |
| wooden-crate.glb | Wooden Crate | crates-and-containers | 1.917 x 1.426 x 1.688 | -0.712 | 18962 | 1600.6 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/wooden-crate |
| wooden-military-crate.glb | Wooden Military Crate | crates-and-containers | 1.242 x 0.465 x 0.520 | 0.0 | 19397 | 946.3 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/wooden-military-crate |
| blue-plastic-barrel.glb | Blue Plastic Barrel | drums-and-cylinders | 1.364 x 1.890 x 1.383 | -0.949 | 19768 | 1146.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/blue-plastic-barrel |
| blue-plastic-drum.glb | Blue Plastic Drum | drums-and-cylinders | 0.488 x 0.880 x 0.485 | 0.005 | 2688 | 219.2 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/blue-plastic-drum |
| blue-steel-barrel.glb | Blue Steel Barrel | drums-and-cylinders | 0.634 x 0.930 x 0.639 | -0.0 | 1473 | 295.8 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/blue-steel-barrel |
| industrial-gas-cylinder.glb | Industrial Gas Cylinder | drums-and-cylinders | 0.478 x 1.913 x 0.475 | -0.958 | 19654 | 1626.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/industrial-gas-cylinder |
| oak-storage-barrel.glb | Oak Storage Barrel | drums-and-cylinders | 0.318 x 0.394 x 0.318 | 0.016 | 11278 | 698.3 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/oak-storage-barrel |
| oak-wine-barrel.glb | Oak Wine Barrel | drums-and-cylinders | 1.491 x 1.911 x 1.488 | -0.957 | 18742 | 2069.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/oak-wine-barrel |
| propane-torch.glb | Propane Torch | drums-and-cylinders | 0.068 x 0.328 x 0.058 | -0.0 | 4848 | 381.5 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/propane-torch |
| red-hazard-oil-drum.glb | Red Hazard Oil Drum | drums-and-cylinders | 0.563 x 0.880 x 0.563 | -0.007 | 2682 | 400.5 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/red-hazard-oil-drum |
| red-metal-jerrycan.glb | Red Metal Jerrycan | drums-and-cylinders | 0.350 x 0.455 x 0.172 | 0.0 | 19400 | 872.9 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/red-metal-jerrycan |
| red-oil-drum.glb | Red Oil Drum | drums-and-cylinders | 1.386 x 1.910 x 1.387 | -0.951 | 18798 | 1344.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/red-oil-drum |
| red-plastic-jerrycan.glb | Red Plastic Jerrycan | drums-and-cylinders | 0.268 x 0.318 x 0.341 | -0.0 | 7348 | 562.1 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/red-plastic-jerrycan |
| red-propane-tank.glb | Red Propane Tank | drums-and-cylinders | 0.337 x 0.554 x 0.337 | 0.0 | 5238 | 393.3 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/red-propane-tank |
| wooden-rain-barrel.glb | Wooden Rain Barrel | drums-and-cylinders | 1.452 x 1.898 x 1.648 | -0.944 | 18832 | 2225.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/wooden-rain-barrel |
| worn-oak-wine-barrel.glb | Worn Oak Wine Barrel | drums-and-cylinders | 0.742 x 0.871 x 0.756 | 0.001 | 10820 | 618.8 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/worn-oak-wine-barrel |
| pallet-jack.glb | Pallet Jack | pallets | 0.822 x 1.907 x 1.778 | -0.957 | 19064 | 1432.6 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/pallet-jack |
| skid-steer-loader.glb | Skid Steer Loader | pallets | 1.137 x 1.244 x 1.926 | -0.626 | 19716 | 1681.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/skid-steer-loader |
| warehouse-pallet-rack.glb | Warehouse Pallet Rack | pallets | 1.289 x 1.912 x 0.561 | -0.968 | 19222 | 2238.2 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/warehouse-pallet-rack |
| wooden-pallet.glb | Wooden Pallet | pallets | 1.909 x 0.325 x 1.675 | -0.161 | 19230 | 2266.4 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/wooden-pallet |
| wooden-shipping-pallet.glb | Wooden Shipping Pallet | pallets | 1.902 x 0.323 x 1.568 | -0.167 | 19380 | 1966.9 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/wooden-shipping-pallet |
| cube-display-shelf.glb | Cube Display Shelf | racking-and-shelving | 0.371 x 1.556 x 1.078 | 0.0 | 3174 | 245.1 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/cube-display-shelf |
| distressed-wooden-shelf.glb | Distressed Wooden Shelf | racking-and-shelving | 1.003 x 2.080 x 0.257 | 0.0 | 182 | 325.2 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/distressed-wooden-shelf |
| floating-wall-shelf.glb | Floating Wall Shelf | racking-and-shelving | 1.900 x 0.185 x 0.441 | -0.096 | 18840 | 1139.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/floating-wall-shelf |
| industrial-metal-shelving-unit.glb | Industrial Metal Shelving Unit | racking-and-shelving | 1.888 x 1.673 x 0.655 | -0.834 | 19774 | 1879.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/industrial-metal-shelving-unit |
| industrial-steel-shelving.glb | Industrial Steel Shelving | racking-and-shelving | 0.974 x 1.900 x 0.446 | 0.0 | 4348 | 282.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/industrial-steel-shelving |
| ladder-bookshelf.glb | Ladder Bookshelf | racking-and-shelving | 0.843 x 1.897 x 0.401 | -0.945 | 18820 | 2258.4 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/ladder-bookshelf |
| steel-bike-rack.glb | Steel Bike Rack | racking-and-shelving | 1.909 x 0.579 x 0.418 | -0.291 | 19948 | 2166.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/steel-bike-rack |
| wooden-cube-storage-shelf.glb | Wooden Cube Storage Shelf | racking-and-shelving | 1.919 x 1.885 x 0.628 | -0.939 | 18710 | 1331.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/wooden-cube-storage-shelf |
| work-pickup-with-ladder-rack.glb | Work Pickup With Ladder Rack | racking-and-shelving | 0.812 x 0.797 x 1.901 | -0.4 | 19732 | 1998.3 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/work-pickup-with-ladder-rack |
| 50kg-cement-bag.glb | 50Kg Cement Bag | storage | 0.463 x 0.180 x 0.700 | 0.001 | 844 | 131.6 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/50kg-cement-bag |
| cement-bag.glb | Cement Bag | storage | 1.540 x 1.899 x 0.778 | -0.947 | 18886 | 1332.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cement-bag |
| gravel-pile.glb | Gravel Pile | storage | 1.886 x 0.712 x 1.903 | -0.355 | 18692 | 2858.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/gravel-pile |
| industrial-storage-tank.glb | Industrial Storage Tank | storage | 1.508 x 0.962 x 1.648 | -0.0 | 566 | 58.1 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/industrial-storage-tank |
| lumber-stack.glb | Lumber Stack | storage | 1.927 x 0.604 x 1.033 | -0.302 | 19010 | 1851.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/lumber-stack |
| stacked-tire-pile.glb | Stacked Tire Pile | storage | 1.199 x 1.911 x 1.204 | -0.951 | 19048 | 2017.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/stacked-tire-pile |
| boom-lift.glb | Boom Lift | trucks-and-carts | 0.697 x 1.898 x 1.418 | -0.948 | 19318 | 1937.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/boom-lift |
| bucket-lift-truck.glb | Bucket Lift Truck | trucks-and-carts | 1.154 x 1.027 x 1.891 | -0.523 | 19544 | 2143.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/bucket-lift-truck |
| cartoon-axe.glb | Cartoon Axe | trucks-and-carts | 0.393 x 1.903 x 1.364 | -0.948 | 19042 | 1034.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cartoon-axe |
| cartoon-drill.glb | Cartoon Drill | trucks-and-carts | 0.680 x 1.660 x 1.894 | -0.829 | 19390 | 1267.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cartoon-drill |
| cartoon-dump-truck.glb | Cartoon Dump Truck | trucks-and-carts | 1.082 x 1.360 x 1.912 | -0.676 | 18846 | 1345.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cartoon-dump-truck |
| cartoon-hammer.glb | Cartoon Hammer | trucks-and-carts | 0.584 x 1.905 x 1.279 | -0.958 | 19634 | 1161.4 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/cartoon-hammer |
| cartoon-screwdriver.glb | Cartoon Screwdriver | trucks-and-carts | 0.518 x 1.903 x 0.521 | -0.945 | 19976 | 1203.7 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/cartoon-screwdriver |
| cartoon-semi-truck.glb | Cartoon Semi Truck | trucks-and-carts | 1.339 x 1.669 x 1.907 | -0.834 | 19804 | 1705.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cartoon-semi-truck |
| forklift.glb | Forklift | trucks-and-carts | 0.730 x 1.421 x 1.899 | -0.713 | 19964 | 1858.3 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/forklift |
| hand-truck.glb | Hand Truck | trucks-and-carts | 0.593 x 1.403 x 0.693 | -0.0 | 13220 | 1124.2 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/hand-truck |
| indian-street-food-cart.glb | Indian Street Food Cart | trucks-and-carts | 0.976 x 1.906 x 1.294 | -0.952 | 18882 | 2005.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/indian-street-food-cart |
| industrial-storage-cart.glb | Industrial Storage Cart | trucks-and-carts | 1.603 x 1.377 x 1.103 | 0.002 | 18902 | 857.7 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/industrial-storage-cart |
| mine-cart.glb | Mine Cart | trucks-and-carts | 1.900 x 1.713 x 1.037 | -0.876 | 19180 | 2541.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/mine-cart |
| street-food-cart.glb | Street Food Cart | trucks-and-carts | 0.853 x 1.899 x 1.728 | -0.949 | 18704 | 1656.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/street-food-cart |
| stylized-cartoon-wrench.glb | Stylized Cartoon Wrench | trucks-and-carts | 0.291 x 1.905 x 0.927 | -0.949 | 19112 | 1479.5 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/stylized-cartoon-wrench |
| telescopic-handler.glb | Telescopic Handler | trucks-and-carts | 0.688 x 1.333 x 1.893 | -0.666 | 18994 | 2207.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/telescopic-handler |

## mechanical-components

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| mine-shaft-entrance.glb | Mine Shaft Entrance | actuators | 1.892 x 1.734 x 1.805 | -0.869 | 19478 | 1962.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/mine-shaft-entrance |
| steel-ball-bearing.glb | Steel Ball Bearing | bearings | 1.898 x 1.905 x 0.381 | -0.954 | 19258 | 1510.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/steel-ball-bearing |
| airport-belt-loader.glb | Airport Belt Loader | drives | 0.725 x 1.056 x 1.892 | -0.522 | 19224 | 2281.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/airport-belt-loader |
| v-belt-pulley.glb | V Belt Pulley | drives | 0.100 x 0.100 x 0.028 | 0.0 | 6864 | 204.1 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/v-belt-pulley |
| metal-coil-spring.glb | Metal Coil Spring | fasteners | 1.030 x 1.896 x 1.030 | -0.948 | 19904 | 1318.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/metal-coil-spring |
| steel-bolt-and-nut.glb | Steel Bolt And Nut | fasteners | 0.804 x 1.892 x 0.807 | -0.947 | 19786 | 1486.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/steel-bolt-and-nut |
| steel-wood-screw.glb | Steel Wood Screw | fasteners | 0.883 x 1.891 x 0.881 | -0.948 | 18724 | 1363.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/steel-wood-screw |

## people

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| animated-corrywick-abbey-monk.glb | Corrywick - Abbey Monk (animated) | animated-characters | 0.864 x 1.885 x 0.708 | 0.0 | 7180 | 770.3 | yes | Idle; Walk; Run; Jump; Wave; Talk; ShieldFlame; Bow | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-abbey-monk.glb |
| animated-corrywick-dock-marshaller.glb | Corrywick - Dock Marshaller (animated) | animated-characters | 0.806 x 1.945 x 0.859 | 0.0 | 7504 | 759.0 | yes | Idle; Walk; Run; Jump; Wave; Talk; GuideIn; Stop | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-dock-marshaller.glb |
| animated-corrywick-garage-mechanic.glb | Corrywick - Garage Mechanic (animated) | animated-characters | 0.820 x 2.005 x 0.712 | 0.0 | 6814 | 724.4 | yes | Idle; Walk; Run; Jump; Wave; Talk; Tighten; LookOver | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-garage-mechanic.glb |
| animated-corrywick-lab-scientist.glb | Corrywick - Lab Scientist (animated) | animated-characters | 0.795 x 2.023 x 0.637 | 0.0 | 6888 | 731.3 | yes | Idle; Walk; Run; Jump; Wave; Talk; Swirl; HoldToLight | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-lab-scientist.glb |
| animated-corrywick-polar-researcher.glb | Corrywick - Polar Researcher (animated) | animated-characters | 0.862 x 2.020 x 0.718 | 0.0 | 6158 | 692.2 | yes | Idle; Walk; Run; Jump; Wave; Talk; Examine; HandOver | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-polar-researcher.glb |
| animated-corrywick-quarry-worker.glb | Corrywick - Quarry Worker (animated) | animated-characters | 0.855 x 1.880 x 0.911 | 0.0 | 7652 | 789.7 | yes | Idle; Walk; Run; Jump; Wave; Talk; Pick; WipeBrow | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-quarry-worker.glb |
| animated-corrywick-rock-garden-keeper.glb | Corrywick - Rock Garden Keeper (animated) | animated-characters | 1.225 x 1.953 x 1.185 | 0.0 | 7508 | 790.9 | yes | Idle; Walk; Run; Jump; Wave; Talk; Rake; LeanOnRake | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-rock-garden-keeper.glb |
| animated-corrywick-sawmill-worker.glb | Corrywick - Sawmill Worker (animated) | animated-characters | 0.843 x 1.880 x 1.244 | 0.0 | 6578 | 726.0 | yes | Idle; Walk; Run; Jump; Wave; Talk; CheckBoard; WipeBrow | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-sawmill-worker.glb |
| animated-corrywick-ski-patroller.glb | Corrywick - Ski Patroller (animated) | animated-characters | 0.814 x 1.949 x 0.783 | 0.0 | 6630 | 732.3 | yes | Idle; Walk; Run; Jump; Wave; Talk; UseRadio; PointWay | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-ski-patroller.glb |
| animated-corrywick-subway-station-guard.glb | Corrywick - Subway Station Guard (animated) | animated-characters | 0.840 x 1.898 x 0.829 | 0.0 | 6528 | 713.1 | yes | Idle; Walk; Run; Jump; Wave; Talk; SignalGo; CheckWatch | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-subway-station-guard.glb |
| animated-corrywick-tea-host.glb | Corrywick - Tea Host (animated) | animated-characters | 0.798 x 1.975 x 0.618 | 0.0 | 5962 | 680.7 | yes | Idle; Walk; Run; Jump; Wave; Talk; ServeTea; Bow | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-tea-host.glb |
| animated-corrywick-treetop-guide.glb | Corrywick - Treetop Guide (animated) | animated-characters | 0.820 x 1.861 x 0.786 | 0.0 | 5816 | 678.2 | yes | Idle; Walk; Run; Jump; Wave; Talk; LookFar; PointOut | real scale | CC0 1.0 | https://getcarve.app/assets/corrywick-treetop-guide.glb |
| auto-mechanic-character.glb | Auto Mechanic Character | workers | 0.902 x 1.907 x 0.397 | -0.957 | 19144 | 1269.9 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/auto-mechanic-character |
| female-mechanic.glb | Female Mechanic | workers | 0.760 x 1.904 x 0.489 | -0.948 | 19512 | 1349.6 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/female-mechanic |
| person-businessman.glb | Businessman (standing) | workers | 0.708 x 1.899 x 0.880 | -0.948 | 19528 | 1314.6 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/businessman |
| person-engineer-character.glb | Engineer Character (standing) | workers | 0.735 x 1.901 x 0.518 | -0.946 | 19420 | 1311.4 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/engineer-character |
| person-factory-worker.glb | Factory Worker (standing) | workers | 0.858 x 1.893 x 0.391 | -0.943 | 18640 | 1224.3 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/factory-worker |
| person-line-worker.glb | Line Worker (standing) | workers | 0.776 x 1.907 x 0.357 | -0.955 | 19146 | 1617.4 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/line-worker |
| person-office-worker.glb | Office Worker (standing) | workers | 0.755 x 1.909 x 0.505 | -0.956 | 18784 | 1347.2 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/office-worker |
| person-receptionist.glb | Receptionist (standing) | workers | 0.687 x 1.908 x 0.378 | -0.959 | 19782 | 1177.1 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/receptionist |
| person-secretary.glb | Secretary (standing) | workers | 0.614 x 1.893 x 1.631 | -0.941 | 19428 | 1740.9 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/secretary |
| person-warehouse-worker.glb | Warehouse Worker (standing) | workers | 0.746 x 1.898 x 0.507 | -0.947 | 19068 | 1375.7 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/warehouse-worker |
| person-worker-character.glb | Worker Character (standing) | workers | 0.748 x 1.909 x 0.352 | -0.958 | 18942 | 2178.9 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/worker-character |
| pit-crew-mechanic.glb | Pit Crew Mechanic | workers | 0.994 x 1.897 x 1.081 | -0.949 | 18320 | 1303.0 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/pit-crew-mechanic |

## pipes-valves-fittings

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| digital-multimeter.glb | Digital Multimeter | instruments | 1.158 x 1.903 x 0.491 | -0.95 | 19048 | 1437.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/digital-multimeter |
| bagpiper-character.glb | Bagpiper Character | pipes-and-fittings | 0.733 x 1.909 x 0.584 | -0.957 | 19120 | 1791.9 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/bagpiper-character |
| concrete-pipe-section.glb | Concrete Pipe Section | pipes-and-fittings | 1.932 x 1.030 x 0.978 | -0.515 | 19944 | 1527.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/concrete-pipe-section |
| industrial-pipe-lamp.glb | Industrial Pipe Lamp | pipes-and-fittings | 0.183 x 0.364 x 0.262 | -0.0 | 8626 | 549.6 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/industrial-pipe-lamp |
| pipe-elbow-with-flanges.glb | Pipe Elbow With Flanges | pipes-and-fittings | 0.167 x 0.167 x 0.130 | -0.0 | 15808 | 348.7 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/pipe-elbow-with-flanges |
| pipe-flange-with-four-bolts.glb | Pipe Flange With Four Bolts | pipes-and-fittings | 0.165 x 0.165 x 0.135 | -0.0 | 13392 | 353.3 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/pipe-flange-with-four-bolts |
| centrifugal-water-pump.glb | Centrifugal Water Pump | pumps | 0.953 x 1.256 x 1.895 | -0.632 | 19940 | 2157.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/centrifugal-water-pump |
| oil-pumpjack.glb | Oil Pumpjack | pumps | 0.825 x 1.764 x 1.895 | -0.885 | 19810 | 3091.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/oil-pumpjack |
| industrial-gate-valve.glb | Industrial Gate Valve | valves | 1.048 x 1.915 x 0.813 | -0.949 | 18518 | 1668.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/industrial-gate-valve |
| red-valve-handwheel.glb | Red Valve Handwheel | valves | 0.133 x 0.133 x 0.028 | -0.0 | 11448 | 226.0 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/red-valve-handwheel |

## power-and-air-tools

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| auto-repair-garage.glb | Auto Repair Garage | air-tools | 1.905 x 0.918 x 1.910 | -0.458 | 19696 | 1748.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/auto-repair-garage |
| military-air-compressor.glb | Military Air Compressor | compressors | 0.598 x 1.178 x 1.675 | -0.0 | 19593 | 1057.8 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/military-air-compressor |
| cordless-drill.glb | Cordless Drill | drills | 0.598 x 1.742 x 1.889 | -0.869 | 19568 | 1423.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cordless-drill |
| hand-drill.glb | Hand Drill | drills | 0.131 x 0.486 x 0.125 | -0.236 | 8338 | 857.6 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/hand-drill |
| lime-cordless-drill.glb | Lime Cordless Drill | drills | 0.183 x 0.185 x 0.052 | -0.003 | 2926 | 260.9 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/lime-cordless-drill |
| manual-hand-drill.glb | Manual Hand Drill | drills | 1.262 x 1.895 x 0.636 | -0.952 | 19872 | 2618.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/manual-hand-drill |
| nail-gun.glb | Nail Gun | fastening | 0.474 x 1.893 x 1.456 | -0.951 | 18778 | 1735.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/nail-gun |
| blowtorch.glb | Blowtorch | heat-tools | 0.426 x 1.899 x 1.798 | -0.951 | 19982 | 1457.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/blowtorch |
| brass-blowtorch.glb | Brass Blowtorch | heat-tools | 0.129 x 0.211 x 0.259 | 0.0 | 11750 | 576.9 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/brass-blowtorch |
| heat-gun.glb | Heat Gun | heat-tools | 0.443 x 1.262 x 1.902 | -0.63 | 19370 | 1382.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/heat-gun |
| soldering-iron.glb | Soldering Iron | heat-tools | 1.407 x 0.566 x 1.897 | -0.283 | 19512 | 1192.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/soldering-iron |

## process-equipment

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| cooling-tower.glb | Cooling Tower | cooling-and-air | 1.207 x 1.900 x 1.207 | 0.0 | 218 | 16.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cooling-tower |
| extras-air-cooled-chiller.glb | Air-cooled chiller with V-coil, six fans and control panel | cooling-and-air | 3.968 x 2.434 x 2.280 | -0.0 | 5236 | 678.1 | no | - | NOT real scale | CC0 1.0 | kernelCAD |
| sewage-treatment-plant.glb | Sewage Treatment Plant | filtration | 1.669 x 0.506 x 1.898 | -0.254 | 19544 | 2883.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/sewage-treatment-plant |
| water-treatment-plant.glb | Water Treatment Plant | filtration | 1.904 x 0.597 x 1.637 | -0.306 | 18994 | 2078.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/water-treatment-plant |
| stationary-steam-engine.glb | Stationary Steam Engine | heating | 0.779 x 1.332 x 1.894 | -0.663 | 19682 | 2046.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/stationary-steam-engine |
| steam-train-engineer.glb | Steam Train Engineer | heating | 1.029 x 1.904 x 0.730 | -0.953 | 19634 | 2075.5 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/steam-train-engineer |
| cement-factory.glb | Cement Factory | power-plants | 1.902 x 1.580 x 1.290 | -0.82 | 19740 | 2713.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/cement-factory |
| coal-power-plant.glb | Coal Power Plant | power-plants | 1.918 x 1.286 x 1.602 | -0.643 | 19460 | 3056.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/coal-power-plant |
| geothermal-power-plant.glb | Geothermal Power Plant | power-plants | 1.898 x 1.484 x 1.902 | -0.739 | 19752 | 2428.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/geothermal-power-plant |
| hydroelectric-power-plant.glb | Hydroelectric Power Plant | power-plants | 1.386 x 1.190 x 1.893 | -0.593 | 19792 | 1754.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/hydroelectric-power-plant |
| nuclear-power-station.glb | Nuclear Power Station | power-plants | 1.887 x 0.871 x 1.915 | -0.438 | 18842 | 2760.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/nuclear-power-station |
| biogas-plant-model.glb | Biogas Plant Model | process | 1.913 x 1.263 x 1.093 | -0.641 | 19222 | 1818.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/biogas-plant-model |
| chemical-plant.glb | Chemical Plant | process | 1.856 x 1.919 x 1.676 | -0.956 | 19156 | 3162.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/chemical-plant |
| coal-mine-headframe.glb | Coal Mine Headframe | process | 1.126 x 1.880 x 1.301 | -0.929 | 19900 | 2854.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/coal-mine-headframe |
| low-poly-farm-windmill.glb | Low Poly Farm Windmill | process | 1.319 x 1.900 x 0.831 | -0.0 | 7827 | 327.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-farm-windmill |
| low-poly-windmill.glb | Low Poly Windmill | process | 1.272 x 1.884 x 0.886 | -0.945 | 19418 | 1686.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-windmill |
| metal-farm-windmill.glb | Metal Farm Windmill | process | 0.711 x 1.898 x 0.741 | -0.951 | 19554 | 2644.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/metal-farm-windmill |
| offshore-oil-rig.glb | Offshore Oil Rig | process | 1.457 x 1.877 x 1.526 | -0.95 | 19092 | 2544.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/offshore-oil-rig |
| oil-refinery-plant.glb | Oil Refinery Plant | process | 1.853 x 1.887 x 1.598 | -0.941 | 19788 | 2233.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/oil-refinery-plant |
| recycling-plant.glb | Recycling Plant | process | 1.971 x 0.675 x 1.904 | -0.337 | 19776 | 2392.7 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/recycling-plant |
| steel-mill.glb | Steel Mill | process | 1.897 x 1.216 x 1.070 | -0.615 | 18812 | 3991.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/steel-mill |

## production-machines

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| extras-injection-moulding-machine-250t.glb | Injection moulding machine 250 t with dryer and sprue picker | injection-moulding | 8.700 x 3.610 x 2.702 | 0.0 | 880 | 340.3 | no | - | unverified | CC0 1.0 (stated inside the file) | https://www.innerscene.com/tools/library/3d-parts/injection-moulding-machine-250-t-with-dryer-and-sprue-picker-db0bd2c4 |
| angle-grinder.glb | Angle Grinder | machines | 1.890 x 0.795 x 1.894 | -0.401 | 19226 | 1781.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/angle-grinder |
| belt-sander.glb | Belt Sander | machines | 0.776 x 1.321 x 1.915 | -0.663 | 18588 | 1513.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/belt-sander |
| circular-saw.glb | Circular Saw | machines | 1.889 x 1.741 x 1.296 | -0.872 | 18568 | 1603.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/circular-saw |
| cnc-milling-machine.glb | Cnc Milling Machine | machines | 1.711 x 1.927 x 1.607 | -0.969 | 19360 | 1413.7 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/cnc-milling-machine |
| coping-saw.glb | Coping Saw | machines | 1.836 x 1.402 x 1.883 | -0.708 | 19138 | 1511.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/coping-saw |
| desktop-3d-printer.glb | Desktop 3D Printer | machines | 1.330 x 1.889 x 1.548 | -0.939 | 19978 | 1846.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/desktop-3d-printer |
| drill-press.glb | Drill Press | machines | 0.771 x 1.886 x 1.199 | -0.942 | 18776 | 2116.4 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/drill-press |
| female-welder.glb | Female Welder | machines | 1.002 x 1.904 x 0.554 | -0.958 | 19332 | 1503.9 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/female-welder |
| flathead-screwdriver.glb | Flathead Screwdriver | machines | 0.546 x 0.571 x 1.894 | -0.284 | 19178 | 1168.1 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/flathead-screwdriver |
| hacksaw.glb | Hacksaw | machines | 0.157 x 0.691 x 1.892 | -0.344 | 19946 | 1821.3 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/hacksaw |
| hand-saw.glb | Hand Saw | machines | 0.118 x 0.568 x 1.910 | -0.279 | 19906 | 1950.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/hand-saw |
| hydraulic-press.glb | Hydraulic Press | machines | 0.979 x 1.898 x 0.590 | -0.947 | 19298 | 2328.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/hydraulic-press |
| kenney-factory-cog.glb | Kenney Factory Kit - Cog | machines | 1.000 x 0.225 x 1.000 | 0.0 | 160 | 7.2 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-cog.glb |
| kenney-factory-machine-bed.glb | Kenney Factory Kit - Machine Bed | machines | 2.350 x 1.298 x 2.350 | 0.0 | 567 | 19.8 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-machine-bed.glb |
| kenney-factory-machine-connection-hole.glb | Kenney Factory Kit - Machine Connection Hole | machines | 1.200 x 1.293 x 1.500 | 0.0 | 294 | 13.3 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-machine-connection-hole.glb |
| kenney-factory-machine-connection-pipe.glb | Kenney Factory Kit - Machine Connection Pipe | machines | 1.200 x 1.750 x 1.500 | 0.0 | 342 | 14.8 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-machine-connection-pipe.glb |
| kenney-factory-machine-fortified.glb | Kenney Factory Kit - Machine Fortified | machines | 1.200 x 1.351 x 1.600 | 0.0 | 320 | 14.4 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-machine-fortified.glb |
| kenney-factory-machine.glb | Kenney Factory Kit - Machine | machines | 1.200 x 1.300 x 1.500 | 0.0 | 268 | 12.2 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-machine.glb |
| kenney-factory-robot-arm.glb | Kenney Factory Kit - Robot Arm | machines | 1.000 x 3.200 x 1.000 | 0.0 | 472 | 20.4 | no | - | real scale | CC0 1.0 | https://getcarve.app/assets/factory-robot-arm.glb |
| metal-lathe-machine.glb | Metal Lathe Machine | machines | 1.882 x 1.341 x 0.605 | -0.665 | 19166 | 2029.6 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/metal-lathe-machine |
| miter-saw.glb | Miter Saw | machines | 1.707 x 1.831 x 1.886 | -0.914 | 19834 | 2074.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/miter-saw |
| old-drill-press.glb | Old Drill Press | machines | 0.527 x 1.050 x 0.610 | 0.0 | 19398 | 856.5 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/old-drill-press |
| orbital-sander.glb | Orbital Sander | machines | 0.836 x 1.101 x 1.902 | -0.551 | 19144 | 1673.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/orbital-sander |
| painted-wooden-bookshelf.glb | Painted Wooden Bookshelf | machines | 0.863 x 1.900 x 0.620 | 0.0 | 524 | 301.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/painted-wooden-bookshelf |
| reciprocating-saw.glb | Reciprocating Saw | machines | 0.458 x 0.932 x 1.905 | -0.464 | 18712 | 1836.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/reciprocating-saw |
| rolling-tool-cart.glb | Rolling Tool Cart | machines | 1.273 x 0.965 x 0.754 | -0.004 | 19500 | 958.2 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/rolling-tool-cart |
| rusted-hacksaw.glb | Rusted Hacksaw | machines | 0.496 x 0.109 x 0.033 | -0.043 | 6546 | 474.1 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/rusted-hacksaw |
| saw-blade.glb | Saw Blade | machines | 1.900 x 1.900 x 0.726 | 0.0 | 128 | 12.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/saw-blade |
| table-saw.glb | Table Saw | machines | 1.425 x 1.828 x 1.917 | -0.912 | 19318 | 1688.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/table-saw |
| tunnel-boring-machine.glb | Tunnel Boring Machine | machines | 1.904 x 0.744 x 1.918 | -0.373 | 19788 | 3981.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/tunnel-boring-machine |
| vintage-drill-press.glb | Vintage Drill Press | machines | 0.354 x 0.901 x 0.598 | 0.0 | 19411 | 993.8 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/vintage-drill-press |
| welder-character.glb | Welder Character | machines | 0.842 x 1.889 x 0.419 | -0.944 | 18752 | 1468.0 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/welder-character |
| welding-cart.glb | Welding Cart | machines | 0.838 x 1.563 x 0.655 | -0.002 | 18920 | 799.7 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/welding-cart |
| wooden-flathead-screwdriver.glb | Wooden Flathead Screwdriver | machines | 0.030 x 0.261 x 0.030 | -0.047 | 2300 | 305.5 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/wooden-flathead-screwdriver |
| wooden-handle-handsaw.glb | Wooden Handle Handsaw | machines | 0.123 x 0.500 x 1.900 | 0.0 | 2548 | 517.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/wooden-handle-handsaw |
| workshop-flathead-screwdriver.glb | Workshop Flathead Screwdriver | machines | 0.191 x 0.191 x 1.548 | 0.0 | 2032 | 337.6 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/workshop-flathead-screwdriver |
| extras-hydraulic-press.glb | Hydraulic press, H-frame with motor and gauge | presses | 0.979 x 1.898 x 0.590 | -0.947 | 19298 | 2328.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/hydraulic-press |

## safety-and-signage

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| concrete-road-barrier.glb | Concrete Road Barrier | barriers-and-guarding | 1.545 x 0.831 x 0.639 | -0.008 | 19500 | 852.1 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/concrete-road-barrier |
| parking-boom-barrier-gate.glb | Parking Boom Barrier Gate | barriers-and-guarding | 1.906 x 0.757 x 0.394 | -0.381 | 18928 | 1550.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/parking-boom-barrier-gate |
| plastic-water-filled-barrier.glb | Plastic Water Filled Barrier | barriers-and-guarding | 1.901 x 1.193 x 0.692 | -0.595 | 19938 | 1215.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/plastic-water-filled-barrier |
| sandbag-wall-barricade.glb | Sandbag Wall Barricade | barriers-and-guarding | 1.901 x 0.851 x 0.484 | -0.426 | 18860 | 3081.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/sandbag-wall-barricade |
| steel-street-bollard.glb | Steel Street Bollard | barriers-and-guarding | 0.656 x 1.906 x 0.654 | -0.958 | 19088 | 1206.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/steel-street-bollard |
| gear-cog.glb | Gear Cog | ppe | 1.900 x 0.427 x 1.900 | 0.0 | 160 | 12.2 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/gear-cog |
| steel-gear-wheel.glb | Steel Gear Wheel | ppe | 1.906 x 1.887 x 0.554 | -0.944 | 18820 | 1382.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/steel-gear-wheel |
| yellow-hard-hat.glb | Yellow Hard Hat | ppe | 1.647 x 1.227 x 1.908 | -0.608 | 18710 | 980.1 | no | - | NOT real scale | CC0 1.0 | https://mint.gg/free-3d-models/yellow-hard-hat |
| kenney-factory-cone.glb | Kenney Factory Kit - Cone | signage | 0.300 x 0.306 x 0.300 | 0.0 | 66 | 3.4 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-cone.glb |
| kenney-factory-warning-orange.glb | Kenney Factory Kit - Warning Orange | signage | 0.400 x 1.290 x 0.400 | 0.0 | 154 | 5.9 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-warning-orange.glb |
| kenney-factory-warning-traffic.glb | Kenney Factory Kit - Warning Traffic | signage | 0.400 x 1.551 x 0.400 | 0.0 | 176 | 7.4 | no | - | unverified | CC0 1.0 | https://getcarve.app/assets/factory-warning-traffic.glb |

## site-vehicles

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| asphalt-paver.glb | Asphalt Paver | construction | 1.208 x 1.265 x 1.893 | -0.63 | 18866 | 2221.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/asphalt-paver |
| backhoe-loader.glb | Backhoe Loader | construction | 0.834 x 1.012 x 1.900 | -0.51 | 18746 | 2226.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/backhoe-loader |
| bulldozer.glb | Bulldozer | construction | 1.569 x 1.218 x 1.907 | -0.624 | 19536 | 2823.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/bulldozer |
| low-poly-bulldozer.glb | Low Poly Bulldozer | construction | 1.284 x 1.324 x 1.886 | -0.668 | 19708 | 1308.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-bulldozer |
| plate-compactor.glb | Plate Compactor | construction | 0.925 x 1.914 x 1.028 | -0.964 | 19152 | 1532.4 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/plate-compactor |
| road-roller.glb | Road Roller | construction | 1.068 x 1.628 x 1.913 | -0.814 | 19250 | 2058.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/road-roller |
| wheel-loader.glb | Wheel Loader | construction | 0.886 x 1.156 x 1.904 | -0.578 | 19194 | 1926.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/wheel-loader |

## tanks-and-silos

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| grain-silo.glb | Grain Silo | silos | 1.050 x 1.921 x 1.043 | -0.95 | 18954 | 2648.1 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/grain-silo |
| low-poly-farm-silo.glb | Low Poly Farm Silo | silos | 0.768 x 1.900 x 0.735 | 0.0 | 1592 | 68.1 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-farm-silo |
| black-oil-tank-car.glb | Black Oil Tank Car | tanks | 1.094 x 1.702 x 1.909 | -0.851 | 18884 | 1567.5 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/black-oil-tank-car |
| bucket-wheel-excavator.glb | Bucket Wheel Excavator | tanks | 0.803 x 1.255 x 1.896 | -0.627 | 19892 | 3670.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/bucket-wheel-excavator |
| fire-tanker-truck.glb | Fire Tanker Truck | tanks | 0.907 x 0.973 x 1.886 | -0.491 | 19430 | 2414.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/fire-tanker-truck |
| fuel-tanker-truck.glb | Fuel Tanker Truck | tanks | 0.469 x 0.568 x 1.899 | -0.289 | 19712 | 2133.1 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/fuel-tanker-truck |
| kenney-city-detail-tank-large.glb | Kenney City Kit Industrial - Detail Tank Large | tanks | 1.508 x 0.962 x 1.648 | -0.0 | 566 | 58.1 | no | - | real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-detail-tank.glb | Kenney City Kit Industrial - Detail Tank | tanks | 0.848 x 0.415 x 0.515 | -0.0 | 310 | 42.4 | no | - | NOT real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| kenney-city-water-tower.glb | Kenney City Kit Industrial - Water Tower | tanks | 0.852 x 2.142 x 0.832 | -0.0 | 968 | 103.4 | no | - | stylised kit, not real scale | CC0 1.0 | https://opengameart.org/content/city-kit-industrial |
| low-poly-excavator.glb | Low Poly Excavator | tanks | 0.848 x 1.514 x 1.899 | -0.766 | 19194 | 1828.0 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-excavator |
| low-poly-tanker-truck.glb | Low Poly Tanker Truck | tanks | 0.691 x 0.920 x 1.896 | -0.459 | 18692 | 1457.8 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/low-poly-tanker-truck |
| mini-excavator.glb | Mini Excavator | tanks | 1.128 x 1.393 x 1.891 | -0.697 | 19656 | 2091.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/mini-excavator |
| rail-tank-car.glb | Rail Tank Car | tanks | 0.975 x 1.233 x 1.900 | 0.0 | 1146 | 61.8 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/rail-tank-car |
| rooftop-water-tank.glb | Rooftop Water Tank | tanks | 1.500 x 1.900 x 1.562 | -0.947 | 19380 | 1934.5 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/rooftop-water-tank |
| silver-tank-rail-car.glb | Silver Tank Rail Car | tanks | 0.579 x 0.840 x 1.904 | -0.421 | 19332 | 2089.9 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/silver-tank-rail-car |
| tank-crewman.glb | Tank Crewman | tanks | 0.911 x 1.896 x 0.379 | -0.942 | 19782 | 1394.0 | no | - | real scale | CC0 1.0 | https://mint.gg/free-3d-models/tank-crewman |
| tanker-semi-trailer.glb | Tanker Semi Trailer | tanks | 0.584 x 0.764 x 1.887 | -0.383 | 18528 | 2064.6 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/tanker-semi-trailer |
| water-tanker-truck.glb | Water Tanker Truck | tanks | 1.072 x 0.830 x 1.902 | -0.413 | 18740 | 1766.5 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/water-tanker-truck |
| yellow-excavator.glb | Yellow Excavator | tanks | 0.698 x 1.246 x 1.900 | -0.632 | 18666 | 2108.9 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/yellow-excavator |

## workbenches-and-storage

| file | model | subcategory | bbox X x Y x Z (m) | min_y | tris | size KB | animated | clips | scale | licence | source |
|---|---|---|---|---|---|---|---|---|---|---|---|
| industrial-coffee-table.glb | Industrial Coffee Table | workbenches | 0.776 x 0.638 x 0.758 | -0.0 | 19400 | 937.0 | no | - | unverified | CC0 1.0 | https://mint.gg/free-3d-models/industrial-coffee-table |
| portable-cement-mixer.glb | Portable Cement Mixer | workbenches | 1.865 x 1.899 x 1.076 | -0.949 | 19640 | 1808.7 | no | - | normalised ~1.9 m box (rescale) | CC0 1.0 | https://mint.gg/free-3d-models/portable-cement-mixer |