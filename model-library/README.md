# CC0 industrial model library for MK LineSim

615 models, 558.2 MB, 46 zip parts, all CC0 1.0, all glTF 2.0 binary with embedded materials and textures.


## What this folder is

`models/` holds every model as its own `.glb`, one file per model, grouped by category folder.
Load them straight from the raw URL, there is nothing to unpack and nothing to install.

`manifest.json` is the index the program should read. One entry per model with its path relative
to this folder, name, category, subcategory, bounding box in metres, `min_y`, triangle count,
scale status, licence and source URL. `manifest.md` and `manifest.csv` carry the same data in
human-readable form.

The zip archives of the same files are in the repository's release `model-library-archives`,
for anyone who would rather download one file per category.

## Start here

1. Read `manifest.md`. It is the index: every model with its measured bounding box in metres, triangle count, file size, whether it is animated and what the clips are called, and whether it is at real scale.
2. Read `gaps.md` before you plan a scene, so you know what this library does not cover and can pull the rest from Innerscene one model at a time.
3. Load `part-22_15-people.zip` first if you need a walkthrough with people in it. It holds the only animated characters (12 of them, rigged, 8 clips each: Idle, Walk, Run, Jump, Wave, Talk plus two job clips).
4. Load `part-03` to `part-06` for the material handling core: pallets, crates, bins, racking, forklifts, pallet jacks, carts, drums.

## What is in each part

| part | category | models | size |
|---|---|---|---|
| part-01_01-production-machines-1of3.zip | 01-production-machines | 12 | 14.7 MB |
| part-02_01-production-machines-2of3.zip | 01-production-machines | 19 | 12.8 MB |
| part-03_01-production-machines-3of3.zip | 01-production-machines | 7 | 6.8 MB |
| part-04_02-conveyors-and-robots.zip | 02-conveyors-and-robots | 9 | 13.3 MB |
| part-05_03-material-handling-1of9.zip | 03-material-handling | 13 | 15.3 MB |
| part-06_03-material-handling-2of9.zip | 03-material-handling | 12 | 13.8 MB |
| part-07_03-material-handling-3of9.zip | 03-material-handling | 11 | 14.8 MB |
| part-08_03-material-handling-4of9.zip | 03-material-handling | 9 | 14.2 MB |
| part-09_03-material-handling-5of9.zip | 03-material-handling | 24 | 14.6 MB |
| part-10_03-material-handling-6of9.zip | 03-material-handling | 11 | 14.3 MB |
| part-11_03-material-handling-7of9.zip | 03-material-handling | 13 | 13.7 MB |
| part-12_03-material-handling-8of9.zip | 03-material-handling | 11 | 14.7 MB |
| part-13_03-material-handling-9of9.zip | 03-material-handling | 9 | 11.9 MB |
| part-14_04-hand-tools-1of5.zip | 04-hand-tools | 13 | 14.6 MB |
| part-15_04-hand-tools-2of5.zip | 04-hand-tools | 15 | 14.7 MB |
| part-16_04-hand-tools-3of5.zip | 04-hand-tools | 16 | 14.6 MB |
| part-17_04-hand-tools-4of5.zip | 04-hand-tools | 14 | 14.2 MB |
| part-18_04-hand-tools-5of5.zip | 04-hand-tools | 3 | 2.8 MB |
| part-19_05-power-and-air-tools.zip | 05-power-and-air-tools | 12 | 12.7 MB |
| part-20_06-pipes-valves-fittings.zip | 06-pipes-valves-fittings | 10 | 10.2 MB |
| part-21_07-tanks-and-silos-1of2.zip | 07-tanks-and-silos | 13 | 14.7 MB |
| part-22_07-tanks-and-silos-2of2.zip | 07-tanks-and-silos | 6 | 9.1 MB |
| part-23_08-electrical-1of2.zip | 08-electrical | 23 | 13.9 MB |
| part-24_08-electrical-2of2.zip | 08-electrical | 4 | 5.4 MB |
| part-25_09-safety-and-signage-1of2.zip | 09-safety-and-signage | 16 | 14.8 MB |
| part-26_09-safety-and-signage-2of2.zip | 09-safety-and-signage | 3 | 4.5 MB |
| part-27_10-loading-dock-and-shipping-1of5.zip | 10-loading-dock-and-shipping | 35 | 13.7 MB |
| part-28_10-loading-dock-and-shipping-2of5.zip | 10-loading-dock-and-shipping | 12 | 14.8 MB |
| part-29_10-loading-dock-and-shipping-3of5.zip | 10-loading-dock-and-shipping | 13 | 14.4 MB |
| part-30_10-loading-dock-and-shipping-4of5.zip | 10-loading-dock-and-shipping | 8 | 14.4 MB |
| part-31_10-loading-dock-and-shipping-5of5.zip | 10-loading-dock-and-shipping | 5 | 7.5 MB |
| part-32_11-building-structure-1of4.zip | 11-building-structure | 17 | 15.6 MB |
| part-33_11-building-structure-2of4.zip | 11-building-structure | 41 | 13.6 MB |
| part-34_11-building-structure-3of4.zip | 11-building-structure | 11 | 14.6 MB |
| part-35_11-building-structure-4of4.zip | 11-building-structure | 10 | 12.2 MB |
| part-36_12-workbenches-and-storage.zip | 12-workbenches-and-storage | 4 | 4.2 MB |
| part-37_13-process-equipment-1of3.zip | 13-process-equipment | 10 | 15.4 MB |
| part-38_13-process-equipment-2of3.zip | 13-process-equipment | 8 | 14.5 MB |
| part-39_13-process-equipment-3of3.zip | 13-process-equipment | 4 | 8.5 MB |
| part-40_14-mechanical-components-1of4.zip | 14-mechanical-components | 8 | 14.5 MB |
| part-41_14-mechanical-components-2of4.zip | 14-mechanical-components | 10 | 14.3 MB |
| part-42_14-mechanical-components-3of4.zip | 14-mechanical-components | 11 | 14.9 MB |
| part-43_14-mechanical-components-4of4.zip | 14-mechanical-components | 2 | 3.6 MB |
| part-44_15-people-1of2.zip | 15-people | 19 | 8.9 MB |
| part-45_15-people-2of2.zip | 15-people | 5 | 6.1 MB |
| part-46_16-site-vehicles.zip | 16-site-vehicles | 7 | 11.4 MB |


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
