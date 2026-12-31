# Gaps and where the library is thin

These are the categories where this library has fewer than five models, or none at all.
Innerscene's 3D parts library is the only source I found with real-scale, real-dimension
versions of them, and it is the place to get them: https://www.innerscene.com/tools/library/3d-parts

Every model there is CC0 1.0 (stated in the file), modelled in metres at real-world scale
with the overall size in the description, and downloads with one click each. It is a
per-model click, not a bulk pull: their terms say bulk downloads are not allowed, so pick
only the ones you need.

| category | what is missing | suggested Innerscene search |
|---|---|---|
| conveyors | only 2 belt conveyors, no roller/curve/incline modules, no transfers | "roller conveyor", "pallet transfer conveyor", "chain conveyor" |
| robots | 7 arms in total, no palletising cell, no AGV/AMR, no 7th-axis track | "6-axis robot", "palletizing robot", "AGV", "cobot" |
| valves, pipes and fittings | 10 items, no DN range, no actuators, no pipe spools | "butterfly valve", "ball valve", "flange", "pipe spool" |
| electrical panels and switchgear | switchgear and transformers only, no MCC, no VFD panel | "switchgear cubicle", "distribution board", "VFD" |
| air tools and compressed air | impact driver and compressors only, no air line, FRL, quick coupler | "pneumatic impact wrench", "filter regulator", "quick coupling" |
| workbenches | 2, no tool wall, no assembly bench with fixtures | "workbench", "shadow board", "assembly table" |
| loading dock | containers and trucks only: no dock leveler, shelter, bumper or dock light | "dock leveler", "dock shelter" |
| tanks and silos | 19, mostly small; no large process silo or reactor | "silo", "process tank", "pressure vessel" |
| production machines | no injection moulding line beyond the 250 t machine, no welding cell or paint booth | "injection moulding machine", "welding cell", "spray booth" |

Not sourced at all, because the only sites carrying them were unreachable on 31 Dec 2026:
3dassets.dev's Car Factory Production Line pack (77 models: stamping press, framing cell,
paint booth, conveyor line, pallet racking, and five posed worker figures - line worker with
torque tool, quality inspector with tablet, supervisor pointing, kneeling maintenance
technician, seated forklift driver). Their API returned HTTP 522 on every call and
cdn.3dassets.dev has no DNS record, so the GLBs could not be fetched. The pack is worth
retrying later: https://3dassets.dev/demos/car-factory-production-line
