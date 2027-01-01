# CC0 industrial model library for MK LineSim

636 models in 18 categories, 819.8 MB of .glb files, all CC0 1.0, all glTF 2.0 binary with embedded materials and textures.

## What this folder is

`models/` holds every model as its own `.glb`, one file per model, grouped by category folder.
Load them straight from the raw URL, there is nothing to unpack and nothing to install.

`manifest.json` is the index the program should read. One entry per model with its path relative
to this folder, name, category, subcategory, bounding box in metres, `min_y`, triangle count,
scale status, licence and source URL. `manifest.md` and `manifest.csv` carry the same data in
human-readable form.

The release `model-library-archives` holds an earlier snapshot of the first 548 models as zip parts,
for anyone who would rather download whole categories at once. It is not updated with later additions;
`models/` and `manifest.json` are authoritative.

## Start here

1. Read `manifest.md`. It is the index: every model with its measured bounding box in metres, triangle count, file size, whether it is animated and what the clips are called, and whether it is at real scale.
2. Read `gaps.md` before you plan a scene, so you know what this library does not cover and can pull the rest from Innerscene one model at a time.
3. Load `part-22_15-people.zip` first if you need a walkthrough with people in it. It holds the only animated characters (12 of them, rigged, 8 clips each: Idle, Walk, Run, Jump, Wave, Talk plus two job clips).
4. `models/03-material-handling/` is the core of a plant layout: pallets, crates, bins, racking,
   forklifts, pallet jacks, carts, drums, containers.

## Categories

| category | models | size |
|---|---|---|
| building-structure | 100 | 114.3 MB |
| canteen-and-washroom | 22 | 25.7 MB |
| conveyors-and-robots | 11 | 21.3 MB |
| electrical | 27 | 23.9 MB |
| hand-tools | 61 | 74.7 MB |
| loading-dock-and-shipping | 73 | 79.7 MB |
| material-handling | 114 | 157.8 MB |
| mechanical-components | 31 | 57.2 MB |
| office-and-admin | 32 | 38.8 MB |
| people | 34 | 37.7 MB |
| pipes-valves-fittings | 10 | 12.8 MB |
| power-and-air-tools | 12 | 15.8 MB |
| process-equipment | 22 | 45.6 MB |
| production-machines | 38 | 42.6 MB |
| safety-and-signage | 19 | 23.6 MB |
| site-vehicles | 7 | 13.8 MB |
| tanks-and-silos | 19 | 28.8 MB |
| workbenches-and-storage | 4 | 5.5 MB |


## Before you place anything

**Check the scale column.** Mint.gg, which is most of this library, ships every model fitted
into a standard ~1.9 m bounding box instead of at real size. A 40 ft shipping container in
this library measures 1.90 m long, not 12.19 m; a claw hammer measures 1.90 m, not 0.33 m.
The geometry and textures are good, but you must rescale. Where I had a known real object to
compare against, the manifest gives the factor (`scale_hint`, for example "uniform scale
x6.42"). Where it says `unverified`, measure against something you know before you trust it.

**Check `min_y`.** Models built around their own centre sit half below the floor. `min_y`
tells you the lift: if it reads -0.378, raise the model 0.378 m.

**Animation.** Only the 12 Corrywick characters are rigged and animated, with a standard
8-clip set. Every other model is a static mesh - no skeleton, no clips. The nine mint
worker characters are posed statues, useful for filling a scene, not for walking.

**Brands.** No manufacturer logos or readable brand names in any model here. The mint models
carry procedural textures only.

## Licence

Everything is CC0 1.0 Universal. Commercial use, modification, redistribution inside a paid
application, no attribution and no share-alike. The one file with a different provenance is
`extras-injection-moulding-machine-250t.glb`, which states CC0 1.0 inside the file itself.
Keep this README and `manifest.md` with the library: not because the licence needs it, but
because the scale warnings do.


## How to use this

**The scale problem.** Most of this library comes from mint.gg, which fits every model into a
standard ~1.9 m bounding box instead of modelling at real size: a 40 ft shipping container
measures 1.90 m long and a claw hammer measures 1.90 m. The geometry is fine; the size is not.
Before you place anything, apply a uniform scale on all three axes. For the core pack, use the
`uniform_scale` column in `core-manifest.csv`, which gives the factor and says what real
dimension it came from (x6.416 for the 40 ft container, x0.174 for the claw hammer). Do not
scale one axis only: these are not distorted models, they are uniformly shrunk ones.

**The min_y lift.** `min_y` in both manifests is the lowest vertex of the model. 0.000 means it
already stands on the floor. A negative number means the model was built around its own centre
and sits half below the floor: lift it by exactly that amount (abs(min_y)) before placing it, or
it will sink through the slab.

**Animated characters.** The twelve Corrywick characters are the only rigged models here. Each
carries eight named clips - Idle, Walk, Run, Jump, Wave, Talk plus two job-specific clips - and
the clip names are in the `clips` column, separated by semicolons. Your loader has to look up
the clip by name and drive the AnimationMixer yourself; nothing plays automatically. The other
twelve people are static posed meshes with no skeleton, so they stand and cannot walk.

**Loading.** Every file is a single self-contained .glb: load it with GLTFLoader, no texture
folder, no decoder needed.
