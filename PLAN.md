# Satisfactory 3D factory planner: plan

A browser app for laying out factories in 3D: pick a structure, place it on a level, connect belts, and see what it all costs. **Status:** all six phases are done (data, placing, levels, belts, saving, materials), plus power with poles and wires, recipes with clock speeds, pipes, and hand-placed deposits, mountains and lakes. Start it with `npm run dev`.

## 1. Where the data comes from

**Use the game's own data file, not the wiki.** It is at
`<Steam library>/steamapps/common/Satisfactory/CommunityResources/Docs/en-US.json`, and updates with the game.

Checked against the installed copy (Steam build 27395895):

| Need | In the file? | Notes |
|---|---|---|
| Building sizes | Yes | `mClearanceData`, filled in for 501 of 546 entries that have the field. The gaps are mostly things with no fixed size: belts, lifts, pipes, wires. |
| Build cost | Yes | 550 build-gun recipes, e.g. Constructor = 2 Reinforced Iron Plate + 8 Cable |
| Part recipes | Yes | Includes 110 alternates |
| Belt speed | Yes | `mSpeed / 2` = items per minute (Mk.1: 120 → 60) |
| Power use | Yes | Three variable-power machines read 0 and need their recipe's values |
| **Port positions** | **No** | The fields exist but are blank. See below. |

The wiki stays useful as a cross-check and for belt rules (max length 56 m, max slope 35°, min turn radius 2 m). It disagrees with itself on lift height (4–48 m in the text, 7–51 m in the infobox), so test that in game.

### Ports: the main risk, with a tested way round it

Belts can only snap to machines if we know where each input and output is. Neither the data file nor the wiki pages checked give positions.

Save files do: they record every belt's shape and which port each end is attached to. `scripts/import-ports.ts` reads this from local saves (read-only). Measured from 13 saves, in metres from the machine's centre, scene axes (y = up):

| Machine | Inputs | Outputs |
|---|---|---|
| Constructor | (0, 1, -3) | (0, 1, 3) |
| Smelter | (0, 1, -3) | (0, 1, 2) |
| Storage Container | (0, 1, -4) | (0, 1, 4) |
| Biomass Burner | (0, 1, 3) | none |
| Miner Mk.1 | none | (0, 1, 8) |
| Splitter | (-1, 0, 0) | (1, 0, 0), (0, 0, 1), (0, 0, -1) |

**Limit:** those saves are early-game, so 31 other machines have estimated ports for now.

**Fix:** one "calibration save". In a creative-style world, place each missing machine once with a belt or pipe on every port. The importer reads the rest. Until then, those machines get estimated ports marked `verified: false`, shown in a different colour, so nothing is blocked.

## 2. Sizes and units

- **1 scene unit = 1 metre.** The game stores centimetres with Z up; three.js uses Y up.
  `scene = (X/100, Z/100, Y/100)` and `rotation.y = -yaw`.
- Many machines have several clearance boxes. Draw them all, so the Refinery and Manufacturer have recognisable shapes, and use the non-`CT_Soft` ones for overlap checks.
- Some boxes are off-centre (Assembler by 0.5 m) and some are rotated (Particle Accelerator). Keep the offsets; do not reduce to width × depth × height.
- Ports sit *inside* the box: a Constructor's box ends at 5 m but its port is at 3 m. A belt must be allowed to overlap the machine it connects to.
- Foundations are 8 × 8 m. Snap to 1 m by default, with a 0.5 m fine mode, and 90° rotation.

## 3. Stack

Vite, React 19, TypeScript, `three`, `@react-three/fiber` 9, `@react-three/drei` 10, `zustand` for state, Vitest for the maths.

Pin React below 19.4: fiber 9.8.2 does not accept newer versions.

```
scripts/build-data.ts     game file → src/data/game.json (small, only what we use)
scripts/import-ports.ts   save file → src/data/ports.json
src/data/                 generated data + types
src/model/                factory state, commands, undo   (no React)
src/calc/                 costs, recipe tree, belt routing (no React, tested)
src/scene/                3D: machines, belts, grid, ghost preview
src/ui/                   palette, level bar, inspector, materials panel
```

## 4. How the factory is stored

```ts
type Factory = {
  version: 1; id: string; name: string
  levels: { id: string; name: string; elevation: number }[]
  buildings: { id: string; type: string; levelId: string
               x: number; z: number; yOffset: number; rot: 0|90|180|270
               recipe?: string }[]
  links: { id: string; type: string            // belt, lift or pipe tier
           from: PortRef; to: PortRef; via: Vec3[] }[]
  recipeChoice: Record<string, string>         // item → recipe used in breakdown
}
type PortRef = { building: string; port: string }
```

- A link refers to **ports, not coordinates**, so belts follow when a machine moves.
- A building belongs to a level and stores its offset from it, so changing a level's height moves everything on it.
- Costs, lengths and warnings are always calculated, never saved.

## 5. Build order

Each phase ends with something usable.

**Phase 1: Data. (Done)** Both scripts, plus types.
After a game update run `npm run data`. To add ports from one particular save: `npm run data:ports -- "path/to/save.sav"`; earlier measurements are kept.
Not tested on real data yet, because no local save has them: pipes. Lifts are ignored when measuring, so use belts and pipes in a calibration save. Trains, trucks, drones, the HUB and the Space Elevator have no ports yet.
*Done when:* Constructor is 8 × 10 m, costs 2 Reinforced Iron Plate + 8 Cable, and has the ports in section 1.

**Phase 2: Place things. (Done)** Searchable palette, ghost preview, snap, rotate (R), select, move, delete, duplicate, undo/redo, red highlight on overlap. Start with production machines, storage, splitters/mergers, miners and foundations.
*Done when:* a row of smelters and constructors can be laid out on foundations.
Rules chosen here: machines stand on whatever foundation is under the pointer; foundations tile edge to edge on the level; splitters and mergers may touch machines, as in the game; anything else that overlaps cannot be placed.

**Phase 3: Levels. (Done)** Add, rename, reorder and set the height of levels. The active level is where things land; others fade or hide.
*Done when:* a two-storey factory can be built without the floors getting in each other's way.
Rules chosen here: a new level starts at least 8 m up and clear of what is below, in 4 m steps; reordering swaps two levels' heights; a height that would push floors into each other is refused; whatever is in hand follows when the level changes, which is how buildings move or copy between levels; deleting a level deletes its buildings, with undo.

**Phase 4: Belts. (Done)** Click an output, then an input. Curved belts, waypoints, tiers Mk.1–6, and lifts between levels. Warn on length, slope and mismatched direction.
*Done when:* miner → smelter → constructor → storage connects across two levels, and survives moving a machine.

- Belts are kept in `factory.belts` and name their ports by place (`in0`, `out1`, from left to right), so they survive an estimated port being replaced by a measured one.
- Path (`src/model/dubins.ts`, `belts.ts`): bends of 2 m radius, straight until clear of the machine at each end. Limits: 56 m between supports, 35° slope. A belt too steep becomes a lift by itself if 4 to 48 m high; the lift stands right in front of the output.
- Clicking the floor adds a corner, which counts as a support.
- Flow (`src/calc/flow.ts`) is the settled state once belts have filled up: machines take only what they use and splitters pass on the rest. It flags belts that are too slow, jammed or impossible, and machines not getting enough.
- Simplified: smart and programmable splitters act like plain ones, priority mergers too. Storage nobody fills hands out whatever is asked for. A machine with no belts in counts as supplied by hand.
- Not checked: belts passing through machines or each other.

**Phase 5: Saving. (Done, ahead of belts)** Auto-save to local storage, several named factories, and export/import as a file.
*Done when:* a reload restores everything. Export matters because clearing browser data wipes local storage.
Rules chosen here: each factory has its own storage entry, saved 0.3 s after a change and when the page closes; imports always arrive as a new factory; two tabs on the same factory follow each other; damaged saves are never overwritten; buildings missing from the game data show as grey boxes. New fields such as belts must be added to `src/model/file.ts`, which only keeps fields it knows.

**Phase 6: Total materials. (Done)** See section 6; the sums are in `src/calc/materials.ts`.

**Power totals. (Done)** A panel with MW used, generated and spare, broken down by building.
Counted for the worst moment, because the game cuts the whole grid when use passes supply: fluctuating machines at their highest, geothermal at its lowest (on a normal geyser). Assumes every machine works nonstop, generators fuelled and Alien Power Augmenters without fuel. The Particle Accelerator uses its recipe's range once one is picked.

**Poles and wires. (Done)** Press W, click a generator, then a pole, then machines; clicking a connected building unplugs it.
- Limits come from the game: 4, 7 or 10 wires per pole (Mk.1–3), 100 m per wire. Machines take one wire, or two with the daisy-chain switch (a MAM unlock added in 1.2).
- Each group of wired buildings is its own grid. Red marker = no power; yellow = the grid is overloaded, which in the game shuts all of it down. Until the first wire, the plan counts as one grid and nothing is flagged.
- A pole can bring in MW "from main grid" for factories powered from elsewhere. Copying a pole does not copy this.
- Moving a building can stretch a wire past 100 m; it turns red and stops working instead of blocking the move.
- Where wires attach was measured from saves for 5 buildings and estimated for 40 (`power-points.json`), so lengths near 100 m may be slightly off.
- Not included yet: power towers, wall outlets, switches and power storage.

**Recipes and clock speeds. (Done)** Pick a recipe, fuel or ore for one machine or many of a kind at once, and a speed from 1 to 250%. Typing a target rate works out the speed.
- The Production panel lists what the factory makes, what it is short of, what must be brought in and what is still not set up. Clicking an item shows which machines make and use it.
- The totals (`src/calc/production.ts`) count items as shared across the whole factory, belts or not. What belts actually deliver is worked out separately in `src/calc/flow.ts`.
- Machine power is base × speed ^ 1.321929; generators scale evenly. Both match the game's published tables.
- Not included yet: Somersloop boosts, and Resource Well Extractors following their Pressurizer's speed (set theirs by hand).

**Pipes. (Done)** Press P. They are kept with the belts (`pipe: true`), so corners, moving, copying and saving are shared code.
- Capacity 300 or 600 m³/min and cost per 2 m come from the game file; 56 m between supports and 2 m bends from the wiki. No slope limit: what is too steep for a belt goes straight up.
- Flow (`src/calc/fluids.ts`) runs either way through a pipe. A shortage is shared about evenly. It flags pipes that are too small, too high or carry the wrong or mixed fluids, and slows machines down together with the belts.
- Height: machines push fluid 10 m above their base, full tanks 8 or 12 m. A pump starts afresh at 20 or 50 m above itself and does not add up; without power, on a wired grid, it lifts nothing. Gases climb freely.
- By-products (`findBacked` in `src/calc/flow.ts`): the game stops a machine when any output is full, so one that makes several things runs as fast as the slowest of them gets away. It slows down in the sums too. Checked once something leads out of the machine, and always for reactors with something connected. Tanks count as full in the long run; storage never does.
- By-products are used before fresh supply, so recycled water raises no alarm. In the game that takes a careful layout.
- Simplified: valves do not limit flow, and pumps are laid flat on the floor.
- All pipe port positions are still estimates; no local save has pipes to measure.

**Surroundings. (Done)** Deposits, mountains and lakes are sketched by hand as primitive shapes; no map data is used, by choice.

- Kept in `factory.land`, at their own height rather than on a level. Nothing here blocks building.
- Deposits are clicked into place. Mountains and lakes are dragged out, then changed with handles: arrow for height, corners for size, ring to move.
- A miner, oil pump, well extractor or geothermal generator within 6 m snaps onto a deposit that suits it and takes its resource and purity from it. Saves confirm that miners sit dead centre. Moving or changing the deposit takes the machine along.
- Buildings can stand on mountains: level on top, whole metres on the slopes.

**Later:** filters on smart splitters, a warning for belts through machines, blueprint-size guides, importing a real save as a starting layout.

Saving and materials were stretch goals, but both are small once the model above exists. Belts are the hardest phase.

## 6. Total materials

This is the **build cost**: everything needed to construct what is on screen. Each row expands into what makes it:

```
▾ Iron Plate          × 30
  ▾ Iron Ingot        × 45
      Iron Ore        × 45
```

(The standard recipe is 3 ingots → 2 plates, so 30 plates need 45 ingots.)

- Two views: the expandable tree, and a flat "raw materials only" list.
- Default to standard recipes, with a per-item switch to an alternate.
- Keep fractions while calculating; round up only for display.
- Belts, lifts and wires cost by length, rounded up for each piece: 1 item per 2 m of belt, 2 per 2 m of lift, 1 Cable per 25 m of wire. The wiki agrees with the game file.
- Each belt corner adds a Conveyor Pole, and overclocked machines add their Power Shards.
- Ores, water, crude oil and nitrogen are never broken down, although Converters can make some of them.
- By-products are not reused, so raw totals err on the high side.
- Recipes can loop (recycled plastic ↔ rubber, packaging ↔ unpackaging). Stop at an item already in the current branch.

## 7. Watch out for

- **Large factories.** Draw repeated boxes with instancing from Phase 2; adding it later means reworking selection.
- **Belt curves will not match the game exactly.** Aim for correct ports, length and slope, not identical bends.
- **Publishing.** The game file has no explicit licence. Fine for personal use; keep the original out of any public repo and check Coffee Stain's terms first. Never commit save files.
- **Game updates.** Re-run `build-data`. Factories store class names, so show unknown buildings as placeholders instead of failing.

## 8. Existing tools

The wiki's tools list has several 2D planners. The closest is the FICSIT Production Planner (multi-floor, cross-floor belts, elevation views). None is described there as 3D, so this looks worth building.

## Open questions

1. Is "total materials" the build cost, as assumed, or the items per minute the factory consumes?
2. Can you make the calibration save, or should those ports start as estimates?
