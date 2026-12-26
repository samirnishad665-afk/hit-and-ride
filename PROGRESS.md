# Hit & Ride — Progress Diary

Pure WebGL2 combat car racing game inspired by Road Rash ("Hit & Ride" style), built from scratch with **zero external 3D engines** (no Three.js, Babylon, Unity, or Godot).

## Hard Constraints
- **Stack:** Pure WebGL2 + custom GLSL ES 3.00 shaders + vanilla JavaScript ES modules (JSDoc typed) + HTML5 Canvas.
- **Performance target:** Smooth 60 FPS and low RAM usage on Android phone browsers.
- **Architecture:** Zero runtime dependencies, zero per-frame allocations in the hot render/physics loop, DPR capped to `1.5`, procedural geometry/shading with minimal GPU memory footprint.

---

## Visual North Star (Long-Term Target — Do NOT build in V0)
Captured from the attached reference art (`HIT & RIDE — Coastal Highway`):

1. **Lighting & Atmosphere**
   - Bright sunlit coastal afternoon sky (cerulean zenith → pale warm-cyan horizon) with puffy warm-lit cumulus clouds.
   - Strong warm directional sunlight casting grounded shadows, balanced by cool sky hemisphere fill on shaded faces.
   - Light coastal distance haze/aerial perspective blending distant headlands and viaduct arches smoothly.
2. **Environment & Track Composition**
   - Sweeping elevated multi-lane coastal highway with weathered asphalt, tire wear darkening, dashed white lane dividers, solid edge lines, and curb shoulders.
   - Left side: concrete seawall/Jersey barrier, outer street lamps, turquoise ocean with breaking white shoreline surf/foam.
   - Right side: steel W-beam guardrail, yellow/black chevron curve warning signs, layered rocky cliffs, dry coastal grass, Mediterranean pines, and scrub bushes.
   - Distant landmark: multi-span arched concrete coastal viaduct curving along the bay with hillside coastal town silhouettes.
3. **Vehicles & Materials**
   - Sporty coupe silhouettes (e.g., metallic deep blue player car vs yellow/black livery rival car) with clearcoat specular highlights, Fresnel sky reflections, dark tinted glass, rear wing spoiler, dual exhausts, glowing warm-red taillights/brake lights.
   - Grounded contact shadows and crisp wheel/road contact.
4. **Combat & Juice VFX**
   - Golden-white metallic spark bursts + bright contact core flash on side-bash/ram impacts.
   - Soft semi-transparent tire dust/smoke plumes trailing behind rear wheels during hard turns and impacts.
   - Subtle impact camera trauma shake, speed FOV expansion, and hit-stop/recoil feel for collisions.
5. **Final HUD Direction (Later Phases)**
   - Top-left: `POS`, `LAP`, race timer.
   - Top-right: stylized curved coastal minimap with player/rival markers and route label.
   - Bottom-right: radial speedometer/RPM ring, gear readout, `BOOST / RAM` bar.
   - World-space markers: compact floating `YOU` and rival name/rank tags.

---

## Version 0 — Core Drivable Sandbox (Current)
**Goal:** Minimal drivable pure-WebGL2 vertical slice — nothing beyond V0 scope.

### Scope Implemented
- Closed-loop curved & hilly 3D road spline (Catmull-Rom, arc-length resampled at 600 segments, 14 m wide + concrete deck curb/skirts, flat grey ground reference plane below with muted grid).
- Procedural grey asphalt GLSL fragment shader with grain noise and `fwidth`-antialiased white dashed lane markers & solid outer edge lines (zero texture downloads).
- Player car: grey box chassis (with minimal front/rear headlight & brake-light face strips for orientation/brake readability) + 4 separate black wheel slabs with visible tread/spoke stripe so rotation speed reads clearly.
- Front 2 wheels visibly steer; all 4 wheels rotate with speed (including reverse) and articulate independently via basic 4-corner spring-damper suspension grounded on hills.
- Grounded procedural contact shadow quad under the chassis aligned to road normal (fades slightly with clearance).
- Smooth rear chase camera (`1 - exp(-rate * dt)` exponential follow, yaw/slope lag, road-floor anti-clip, speed-driven FOV `58° → 74°`, trauma shake on bash/wall bump).
- Full manual controls (**zero auto-steering assist**):
  - Two-stage progressive steering: short tap yields gentle `2–4°` wheel turn; holding ramps smoothly to full lock (speed-tapered at high speed for smooth control).
  - Throttle, brake-to-stop then pause-guarded reverse.
  - Side-Bash / Ram impulse (left/right) with 120 ms input buffer, 0.55 s cooldown, lateral lunge, body roll snap, FOV kick, and camera trauma shake.
  - Physical outer barrier wall bounce/slide (keeps car on the spline without steering assist).
  - Keyboard (`WASD` / Arrows, `Q`/`E` side-bash, `R` reset) and multi-touch mobile controls (safe-area padded, `touch-action: none`, pointer-ID tracked, toggleable on desktop).
- Minimal debug HUD: FPS (with ms), speed (km/h + mode tag), 4-wheel ground clearance (`FL`, `FR`, `RL`, `RR`), steer angle, and bash readiness indicator.

### Architecture Decisions
| Module | Responsibility |
|---|---|
| `src/math.js` | Zero-allocation `Float32Array` vec3/mat4 helpers |
| `src/road.js` | Closed Catmull-Rom spline, arc-length resampling, cached O(1) height/normal query, road ribbon & curb mesh builder |
| `src/physics.js` | Fixed 60 Hz accumulator simulation with render interpolation (`alpha`), progressive steering, brake/reverse state machine, 4-corner suspension, side-bash impulse |
| `src/camera.js` | Frame-rate-independent chase camera, slope tracking, speed FOV, trauma shake (`game-feel`) |
| `src/input.js` | Action-mapped keyboard + multi-touch pointer handler + bash action buffer |
| `src/shaders.js` | Custom GLSL ES 3.00 shaders (sky gradient, procedural road asphalt, lit solid/wheel/light shader, ground grid, contact shadow) |
| `src/renderer.js` | Pure WebGL2 context lifecycle, VAO/VBO builders (box, octagonal/12-sided wheel slab, shadow quad, road, ground), draw calls |
| `src/hud.js` | Throttled (~15 Hz) DOM debug HUD updates |
| `src/main.js` | Main loop, context-loss handling, resize with DPR cap (`<= 1.5`), wiring |

### Coordinate System
- Right-handed WebGL world space: `+X` right, `+Y` up, `-Z` forward.
- Car forward vector at `yaw = 0` is `(0, 0, -1)`.
- Heading `yaw` rotates counter-clockwise around `+Y` (positive = turning left).

### Fixes & Verification Log
- **Wheel cap culling winding (`src/renderer.js`):** Flipped index order on left/right caps of the 10-sided wheel slabs so outward normals face `+X`/`-X` under `gl.CULL_FACE`.
- **Suspension static equilibrium (`src/physics.js`):** Aligned `restRideHeight = 0.62 m`, `anchorOffsetY = -0.02 m`, `suspRestLen = 0.38 m`, `SUSP_K = 40.0`, `SUSP_C = 7.4`, clamped `compVel` to `[-8, 8] m/s`, and negated `turnRollTorque` for natural outward body roll. Verified 2 s idle equilibrium: `y - roadY = 0.6229 m`, `vy = 0.0000`, all 4 wheels `0.00 cm` clearance.
- **Spline curve smoothing (`src/road.js`):** Widened final corner control points into the start straight (`len = 1310.7 m`, elevation `1.4 m -> 21.1 m`, max grade `12.1%`, min horizontal turn radius `27.9 m`, min non-adjacent gap `77.3 m`).
- **Progressive tap steering tuning (`src/physics.js`):** Adjusted `TAP_WINDOW = 0.12 s`, `TAP_MAX_DEG = 4.0°`, active track rate `32.0`. Headless Node check at `72.7 km/h`: 100 ms tap -> `2.58°` wheel angle (`2.34°` total yaw change); 0.7 s hold -> `22.06°`.
- **Brake-to-reverse & Side-Bash checks (Node):** Accelerated to `91.2 km/h`, held brake -> stopped and engaged `REV` (`-31.4 km/h`); Side-Bash impulse imparted `8.84 m/s` lateral lunge and enforced `0.55 s` cooldown.
- **Camera rate independence (Node):** 1.5 s chase lag distance matched across 30 Hz (`9.10 m`) and 144 Hz (`9.32 m`).
- **Favicon 404 & visual polish (`index.html`, `src/shaders.js`, `src/camera.js`):** Added inline SVG favicon (eliminated `/favicon.ico` 404), masked lane dashes across the checkered start/finish band, and raised chase camera height slightly (`3.05 -> 2.75 m` speed-scaled) for clearer front-wheel and crest framing.
- **Browser WebGL2 Verification (`http://localhost:8080`):**
  - `0` WebGL, GLSL, JS, or network console errors.
  - Initial desktop (`1280x712`) rendered start pose with `0 KM/H`, `FWD`, `BASH READY`, and `0.0cm` on all 4 wheels.
  - Driving (`KeyW`), steering (`KeyD`), side-bash (`KeyQ`/`KeyE`), and reset (`KeyR`) verified visually and via HUD readouts.
  - Mobile landscape (`844x390`) touch controls (`BASH ◀`, `◀`, `▶`, `▶ BASH`, `BRK`, `GAS`, `Reset (R)`, `Touch`) confirmed with `0` overlaps and `0` clipping.
  - *(Note: software WebGL2 inside the headless container reports 10–20 FPS; on a real Android phone GPU the zero-texture, DPR-1.5-capped scene is designed for locked 60 FPS.)*

---

## Version 1 — Daytime Coastal Highway & Mobile Performance (Current)
**Goal:** Match the daytime Coastal Highway reference mood in pure WebGL2 while optimizing draw calls, VRAM, and sharpness for 3 GB RAM Android GPUs (NO rival cars, traffic, audio, or final 3D car models yet).

### Changes Implemented
- **Sky, Sun & Tonemapping (`src/shaders.js`, `src/renderer.js`):** Shared linear-space lighting chunk with warm afternoon directional sun (upper-left, casting shadows right), cool sky hemisphere ambient, coastal horizon mist (`vec3(0.36, 0.55, 0.72)` linear), **ACES filmic tonemapping**, and sRGB gamma conversion. Sky dome renders a cerulean zenith, warm horizon glow, and procedural drifting cumulus clouds in **1 draw call**.
- **Left Side — Concrete Jersey Seawall & Sparkling Ocean (`src/road.js`, `src/environment.js`, `src/shaders.js`):**
  - Integrated sloped concrete Jersey seawall directly into the batched road ribbon mesh (expansion joints every 4 m, weathered stains, crisp flat-faceted normals via `dFdx`/`dFdy`).
  - Animated ocean plane (`y = 0`) using rotated 3-layer directional wave noise (no repeating horizontal stripes), Fresnel sky reflection, sparkling sun glints, and scattered offshore whitecaps.
  - Alpha-blended shoreline surf foam apron (`52 m` wide) plus low-poly coastal riprap rocks hugging the outer seawall along the entire clockwise loop.
- **Right Side — Rocky Coastal Hills & Roadside Props (`src/environment.js`, `src/shaders.js`):**
  - Batched terrain mesh combining craggy coastal cliffs/hills along the right side, left riprap boulders, and central coastal headland mountain massif inside the loop (**1 draw call**). Slope + height blended shader with stratified warm ochre rock, dark shadow crevices/fissures, and olive-green Mediterranean grass.
  - Continuous steel W-beam guardrail ribbon (**1 draw call**), **320 instanced guardrail posts** (**1 draw call**), **31 instanced curved-arm street lamps** along the left seawall (**1 draw call**), and **55 instanced yellow/black chevron curve signs (`>`)** auto-placed by spline horizontal curvature (**1 draw call**).
- **Smart Mobile Foliage Cheat (`src/foliage.js`, `src/environment.js`):**
  - Generated one procedural `256×128` RGBA mipmapped sprite atlas (~128 KB GPU RAM) painting a Mediterranean umbrella pine and coastal scrub bush with sunlit dappled leaves and zero harsh dark outlines.
  - Rendered **587 instanced Y-axis camera-facing billboards** with subtle vertex wind sway and alpha testing (`discard` at `a < 0.46`) — **1 draw call** and zero transparent overdraw sorting cost.
- **Upgraded Road, Grounded Shadow & Placeholder Coupe (`src/shaders.js`, `src/renderer.js`, `src/physics.js`):**
  - Dry sunlit weathered asphalt with multi-scale grain, tire-track wear darkening, `fwidth`-antialiased lane markings and subtle tar seams (no wet neon puddles).
  - Projected directional sun-offset contact shadow hugging the road (shifts dynamically opposite `uSunDir` as the car rotates around the loop) + dark chassis AO core.
  - Cleaner placeholder metallic deep-blue coupe silhouette (lower body wedge, rear lip spoiler, tinted glossy cabin glass with clearcoat Fresnel sky reflection, glowing tail/brake lights, and 12-sided dark wheel slabs with bronze-silver rim spin cues).
  - Asymmetric barrier collision limits aligned flush with the left Jersey seawall (`-7.32 m`) and right W-beam guardrail (`+8.10 m`).
- **Mobile Performance & Sharpness (`src/main.js`, `src/hud.js`, `index.html`, `styles.css`):**
  - **21 total draw calls** for the entire world (`600+` props + `587` trees/bushes + ocean + foam + cliffs + seawall + guardrail + road + sky + coupe).
  - Smart DPR default (`MED = min(dpr, 1.0)` on touch/mobile, `HIGH = min(dpr, 1.5)` on desktop) plus live **`Res: HIGH / MED / LOW (0.75x)`** toggle button top-right.
  - Cached HUD DOM strings (~15 Hz updates, zero thrashing) displaying `FPS`, `DC` (draw calls), `Res` mode/scale, and `FL/FR/RL/RR` clearances. Zero per-frame JS allocations and zero blurry motion blur or FBO post-processing passes.

### Reference Image Comparison (Chrome DevTools Live Screenshots)
Compared live captures against `photo-20261226-000905-phki24.png` across 2 visual iterations:

**Fixed Biggest Gaps During V1 Pass 2:**
1. **Flat beige right-side hillside -> Craggy stratified rock & olive grass:** Added multi-frequency vertex crags, darker crevice/fissure shading, deeper Mediterranean olive grass, and softened naturalistic dappled foliage sprites (removed harsh dark cartoon leaf outlines).
2. **Striped ocean & round-shaded seawall -> Organic ripples & architectural Jersey barrier:** Replaced diagonal sine waves with rotated 3-octave directional noise ripples + deeper cerulean-turquoise hues, added flat face normals (`dFdx`/`dFdy`) on the concrete seawall, and flipped chevron arrows to point right (`>`) matching our clockwise bends.
3. **Sky washout, tar-seam moiré & start-line UV wrap bug:** Lowered linear fog/zenith values for crisp sunny blue sky + puffy clouds, antialiased road tar seams, darkened linear asphalt so white lines and cast shadow contrast pop, and replaced wrapped `relS` vertex UVs with monotonic `sVal` + `uStartS` uniform (eliminated compressed dotted lines right behind the start/finish line).

**Remaining Visual Gaps (For Later Phases — Intentionally Out of V1 Scope):**
- **Distant coastal viaduct bridge & hillside town silhouettes** curving across the bay background.
- **Final multi-part curved coupe 3D models** (rounded wheel arches, sculpted bumpers, rear diffuser, dual exhaust pipes, side mirrors, sharper painted liveries).
- **Rival cars, contact sparks & tire smoke plumes** during hard turns and side-bash collisions.
- **Breaking vertical splash spray** right against the rocky shoreline edge + richer 3D boulder meshes along the surf zone.
- **Final racing HUD styling** (curved coastal minimap, radial speedometer/RPM gauge, `POS`/`LAP`/timer, floating `YOU` tag).

### Verification Log (V1)
- **Geometry sanity (Node):** Road `6,410` verts / `11,520` tris (`NaN: false`); Terrain `3,529` verts / `5,680` tris (`NaN: false`); `320` posts, `31` lamps, `55` chevrons, `587` foliage instances.
- **Chrome DevTools (`http://localhost:8080`, `1280×720` & `844×390`):**
  - `0` WebGL, GLSL, JS, or network console errors (only headless Chromium's SwiftShader deprecation warning).
  - Verified `drawCalls: 21`, `wheelClearance: [0, 0, 0, 0]`, `Res: HIGH` (`1280×720`) -> `Res: LOW` (`960×540` at `0.75×`).
  - Visually confirmed start straight, mid-curve sweeping view (ocean, surf, seawall, lamps, cliffs, chevrons, trees, shadow), seam fix, and mobile landscape (`844×390`) HUD/touch layout with zero overlaps.
  - *(Note: headless Chromium uses CPU SwiftShader software WebGL2, capping VM preview at ~10 FPS regardless of `0.75x` vs `1.0x` scale; real Android GPU frame rate should be tested on-device.)*

---

## Version 1.5 — Visual & Mobile GPU Optimization Polish (Current)
**Goal:** Close all 5 Android test-drive gaps vs the daytime Coastal Highway reference (`photo-20261226-003133-2vx1tl.png`) with zero rivals, traffic, audio, or `.glb` cars yet.

### Fixes Implemented
1. **Eliminated blobby/cartoony hill cliff texture (`src/textures.js`, `src/shaders.js`):**
   - Root cause: `TERRAIN_FRAG` drew dark contour rings along every `0.5` isoline via `abs(nCrack - 0.5)`.
   - Replaced with a **baked seamless `512×512` coastal sedimentary rock albedo texture (`rockTex`)** + **`256×256` tangent-space rock normal map (`rockNormTex`)** featuring ridged layered rock blocks, cavity AO, warm-grey/ochre limestone tones, and moss flecks. Blended via tri-planar XZ/Y wall projection (`nRock` normal relief `1.35×`) naturally into darker olive-green hillside grass on flatter slopes.
2. **Brighter sunny sky, clouds & sparkling ocean (`src/shaders.js`, `src/textures.js`, `src/renderer.js`):**
   - Deepened linear sky zenith/mid-sky (`vec3(0.022, 0.135, 0.56)` → `vec3(0.085, 0.34, 0.78)`), tightened horizon haze (`fogColor = [0.32, 0.54, 0.78]`), and baked a seamless `256×256` FBM cumulus cloud texture (`cloudTex`, 2 cheap taps with sun-offset billow lighting).
   - Boosted warm afternoon sun (`SUN_COLOR = vec3(1.38, 1.22, 0.96)`).
   - Replaced 9 per-pixel `vnoise` ocean calls with 2 scrolling rotated taps into a baked seamless `256×256` ocean normal/height/whitecap texture (`waveTex`), richer sapphire-teal water, and crisp sparkling sun glints.
3. **Road realism & grounded coastal trees (`src/textures.js`, `src/shaders.js`, `src/foliage.js`, `src/environment.js`):**
   - Baked seamless `256×256` asphalt detail texture (`asphaltTex`: fine stone aggregate, macro tarmac blotches, subtle quartz sun glint, roughness variation) with lane tire-wear darkening and dry sunlit specular sheen.
   - Flared pine trunk bases and grounded scrub bush silhouettes lower in `foliage.js`, sunk instances deeper into hillside slopes (`-0.68 m` pines, `-0.48 m` bushes), and added base root-contact AO darkening in `FOLIAGE_FRAG`.
4. **Fixed Side-Bash flat grey/white car glitch (`src/physics.js`, `src/renderer.js`, `src/shaders.js`, `src/main.js`):**
   - Root cause: `renderer.js` previously added `+0.20 R, +0.14 G` directly onto the blue chassis color during `bashFlash`, washing the entire car grey/white.
   - Kept metallic deep-blue paint **100% pure (`0.022, 0.092, 0.39`)** at all times. Added `bashSide` tracking (`-1`/`+1`), snappier roll kick (`2.8`), subtle camera shake (`0.30`), **directional amber-orange Fresnel rim glint strictly on the bashing flank**, and a lightweight **zero-GC 16-spark instanced orange-gold burst pool** (`1` additive draw call only while alive).
5. **Real Mobile GPU Optimization (Target 45–60 FPS on 3 GB RAM Android):**
   - Root cause of 20–24 FPS at `0.75x`: fragment shaders executed heavy per-pixel ALU loops (`9× vnoise` ocean, `5× vnoise` sky, `3× vnoise` terrain, `3× vnoise + hash21` road) all in `precision highp float`, plus `pow(x, 1/2.2)` and `exp(-pow(d))` per pixel (cutting Mali/Adreno ALU throughput ~2×).
   - **Zero per-pixel noise loops** left in any fragment shader — all noise baked once at startup into 5 mipmapped textures (**~2.2 MB total VRAM** with mipmaps & capped `4×` anisotropy).
   - Switched all fragment shader arithmetic to **`precision mediump float`**, replaced `pow(1/2.2)` with fast **`sqrt()`**, replaced `exp(-pow())` fog with smooth quadratic mist, and moved static uniform uploads (`uSunDir`, `uFogColor`, texture slots, road dimensions) out of the render loop into `initGL()`.

### Chrome DevTools Verification (V1.5)
- **Console:** `0` WebGL, GLSL, JS, or network errors (`1` headless SwiftShader deprecation warning only).
- **Telemetry:** `21 DC` idle/driving (`22 DC` during spark burst), `wheelClearance: [0, 0, 0, 0]`, `587` foliage instances, `320` posts, `31` lamps, `55` chevrons.
- **Visual Comparison vs `photo-20261226-003133-2vx1tl.png`:**
  - Verified crisp cobalt-blue sky + bright white cumulus clouds, deep sparkling blue-teal ocean, chiseled layered warm-grey/ochre cliffs (zero dark contour blobs) blending into olive grass, fine grained asphalt with tire wear & sun sheen, spotless start/finish checker strip, grounded pines/bushes, and pure metallic blue paint during `BASH CD` cooldown after `KeyE` right lunge.
  - *(Note: headless Chromium uses CPU SwiftShader software WebGL2, reporting 10 FPS inside the VM; real Android Mali/Adreno GPU speedup from removing `highp` multi-octave noise loops should be confirmed on-device.)*

---

## Version 1.6 — Real 1K CC0 PBR Textures, Chunk Streaming & Black Void Fix (Current)
**Goal:** Eliminate V1.5 black shoulder/void strips, upgrade to real CC0 1K JPG PBR textures (with mipmaps + anisotropy + triplanar cliff mapping), refactor into modular chunked streaming/LOD/frustum culling with distant viaduct landmark & 3D boulders, fix ocean tiling, and prepare a clean static `dist/` build for native Android Vercel testing (NO rivals, traffic, audio, or `.glb` cars yet).

### Changes Implemented
1. **Black Void & Black Shoulder Strip Fix (`src/road.js`, `src/chunks.js`, `src/shaders.js`):**
   - Root cause in V1.5: `hillOffsets[0]` started at `{ lat: 8.5, rise: -0.25 }` (below the road shoulder `dy: +0.06` at `8.6 m`), leaving visible unlit voids behind the guardrail on bends; harsh `leftAO` (`0.55`), `shoulderAO` (`0.58`), and `rTex * rTex` darkening crushed corners near-black.
   - Rewrote road cross-section to **12 watertight columns**: deep left ocean skirt (`lat: -9.15, absY: -2.6`), beveled concrete Jersey seawall (`-8.60..-7.18`), asphalt (`-7.0..+7.0`), right concrete curb (`+7.55`), wide gravel/dirt shoulder apron (`+8.65..+11.2, dy: -0.05`), and deep right retaining skirt (`+11.2, dy: -4.8`).
   - Right terrain starts at `lat: 8.45, rise: -0.02` overlapping atop the gravel apron with outward normals, hardware `SRGB8_ALPHA8` decoding, and softened daylight contact AO (`0.78–0.80`). Zero black voids or seams anywhere.
2. **Real 1K CC0 JPG PBR Textures (`assets/textures/`, `src/pbrLoader.js`, `src/shaders.js`):**
   - Downloaded 12 free CC0 1K JPGs from **Poly Haven** (`9.8 MB` total on disk, immutable-cached):
     - Asphalt: `asphalt_02` (`asphalt_diff_1k.jpg`, `asphalt_nor_gl_1k.jpg`, `asphalt_rough_1k.jpg`)
     - Coastal cliff rock: `cliff_side` (`rock_diff_1k.jpg`, `rock_nor_gl_1k.jpg`, `rock_rough_1k.jpg`)
     - Dry grass: `sparse_grass` (`grass_diff_1k.jpg`, `grass_nor_gl_1k.jpg`, `grass_rough_1k.jpg`)
     - Concrete: `brushed_concrete_03` (`concrete_diff_1k.jpg`, `concrete_nor_gl_1k.jpg`, `concrete_rough_1k.jpg`)
   - Built non-blocking `pbrLoader.js` (instant `1×1` placeholder textures on frame 1 so boot never blocks): Diffuse uploaded as hardware-linearized `gl.SRGB8_ALPHA8`, NormalGL as `gl.RGBA8`, Roughness as single-channel `gl.R8` — all with mipmaps and `EXT_texture_filter_anisotropic` capped at `8×`.
   - Slimmed `src/textures.js` to bake only `cloudTex` & `waveTex` (~0.7 MB VRAM instead of ~2.2 MB), freeing ~1.5 MB unused procedural asphalt/rock VRAM.
   - Applied **world-space triplanar anti-stretch UV projection** on cliffs and 3D boulders; desaturated Poly Haven `cliff_side` orange-ochre tint (`0.34` saturation mix) into sunlit warm-grey granite/limestone with stronger strata normal relief (`1.55×`), and tinted `sparse_grass` into deep Mediterranean olive-sage.
3. **Chunk-Based Streaming, LOD, Frustum Culling & Coastal Landmarks (`src/chunks.js`, `src/renderer.js`):**
   - Split the `1,310.7 m` closed-loop highway into **`12` modular spline chunks** (~109 m each, +1 overlap ring at chunk seams) with bounding spheres and zero-allocation 6-plane Gribb-Hartmann frustum culling:
     - **Near tier (`<= 145 m`):** Full-density `roadHi`, craggy `terrainHi`, rich pine/bush `foliageHi`.
     - **Mid tier (`145–720 m`):** Decimated `roadLo`, lower-poly `terrainLo`, sparse distant pine `foliageLo`.
     - **Behind / Far (`> 720 m` or outside frustum):** Culled (`0` draw calls).
   - Added **138 sculpted 3D coastal boulders** (subdivided 80-tri stratified rock with flattened base) nestled behind the right guardrail (`lat >= 10.2`) and along the left seawall riprap shoreline.
   - Added a **12-span arched concrete coastal viaduct/overpass bridge** with tapered deck haunches sweeping over the bay, grounded at its western end into a new **western bay headland cape** (`-250, -340`).
   - Kept draw calls tight (**`34–40 DC`**, down from initial `62 DC`) by batching player light pairs, drawing the continuous W-beam guardrail in `1` seamless call (`globalRailGpu`), and consolidating instanced posts (`320`), lamps (`29`), chevrons (`55`), and boulders (`138`) into `4` global `drawElementsInstanced` calls.
4. **Non-Repeating Ocean & Coastal Realism (`src/shaders.js`):**
   - Upgraded `OCEAN_FRAG` to **3 non-harmonic irrational rotated scrolling wave scales** (`0.0085`, `0.017/-0.013`, `0.023/0.043`) — eliminates repetitive tiling completely.
   - Tuned deep Mediterranean sapphire-teal water, restrained Fresnel sky reflection (`0.46`), pinprick sun glints (removed broad blown-out glare), and crisp peak-only whitecaps alongside the global animated shoreline foam apron.
5. **Static Vercel Build (`scripts/build.mjs`, `vercel.json`):**
   - Added zero-dependency Node build script producing a clean static `dist/` directory (excluding superseded `src/environment.js`), plus `vercel.json` with immutable 1-year `Cache-Control` headers for `/assets/textures/*`.
   - Build & deploy command: `cd hit-and-ride && node scripts/build.mjs` (deploy `dist/` via Vercel CLI or connect repo with `outputDirectory: "dist"`).

### Chrome DevTools Visual Audit & Fixes During V1.6
Compared live captures (`1280×720` start straight, `sample 15`, `sample 45`, `sample 85`, and `844×390` mobile landscape) against `photo-20261226-005045-b8viaw.png`:
1. **Washed-out cream-green foliage -> Rich Mediterranean pines/bushes:** Fixed double-gamma bug in `FOLIAGE_FRAG` (`tex.rgb * tex.rgb` sRGB decode before lighting + `sqrt()` display gamma).
2. **Boulders overlapping right guardrail -> Grounded behind rail:** Pushed right cliff-base boulders outward behind the `8.05 m` W-beam guardrail (`lat >= 10.2`), added subdivided stratified flat-base geometry, and matched warm-grey granite shader tint.
3. **Orange-sandy cliff rocks & blown-out white ocean glare -> Natural coastal palette:** Desaturated `cliff_side` into warm-grey coastal granite, deepened olive grass, deepened ocean sapphire-teal, and tightened wave sparkles/whitecaps.
4. **Central headland piercing start-straight hillside -> Clean `35.9 m` clearance:** Diagnosed a diagonal dark olive wedge cutting over the top-right hillside at `start` / `sample 15` (`mainHill` reached `0.9 m` from road at `sample 70`!). Shrunk `mainHill` to `(138, -32, rx=78, rz=108)` — verified `min clearance = 35.9 m` at `y = 0.2 m`, wedge 100% gone.
5. **Draw calls `62 DC` -> `34–40 DC`:** Tightened `NEAR_CHUNK_DIST` (`255 -> 145 m`), merged `globalRail` (`1` DC) and `globalProps` (`4` DC).

### Verification Log (V1.6)
- **Syntax & Geometry Audit (Node):** `node --check` passed on all modules; `0` NaN vertices/matrices; `0` OOB indices; `0` stretched triangles `> 85 m`; `headland` normals `526/526` upward (`ny >= 0`); `mainHill` min road clearance `35.9 m`.
- **Chrome DevTools (`http://localhost:8080`, `1280×720` & `844×390`):**
  - `0` WebGL, GLSL, JS, or network/404 errors (only headless Chromium's SwiftShader deprecation warning). `gl.R8` roughness uploads and `dFdx`/`dFdy` flat seawall normals work cleanly.
  - `pbrReady: true`, `pbrCount: 12/12`, `wheelClearance: [0, 0, 0, 0]`, `drawCalls: 37` (`C 3/3/6` at start), `34` (`C 3/1/8` at sample 85), `40` (`C 3/4/5` at sample 15), `34` (`C 3/2/7` at mobile `844×390` with touch controls open).
  - Compact `C N/M/C` chunk tier counter added to `DebugHud` (plus temporary `PBR x/12` indicator while streaming in).
  - *(Note: headless Chromium runs CPU SwiftShader WebGL2 (~10 FPS inside VM). Deploy `dist/` to Vercel for true native Android GPU FPS measurement.)*

---

## Version 1.7 — Black Road Culling Fix, Pure-WebGL2 GLB Loader, PCF Shadow & Crossed Coastal Foliage (Current)
**Goal:** Fix the V1.6 disappearing/black-void road culling bug, build a custom pure-WebGL2 glTF 2.0 `.glb` loader & PBR hypercar shader (zero Three.js) for `Koenigsegg_textured.glb`, add a grounded 9-tap PCF shadow map, upgrade coastal foliage to realistic Mediterranean stone pine / cypress crossed cards, and deploy to Vercel for real Android Chrome GPU testing.

### Critical Asset Finding — Truncated Catbox GLB
- `curl -fSL https://files.catbox.moe/nfh5oq.glb` returned **`61,440 bytes` (`60 KB`)** (`Content-Length: 61440`, `Content-Range: bytes */61440`, `ETag: "6b2ed183-f000"`).
- The GLB header inside that file declares **`3,107,172 bytes` (`~2.96 MB`)**. Only the `20,844`-byte JSON metadata chunk and first `~40 KB` of binary data exist on Catbox; vertex buffers beyond 40 KB and all 10 embedded PNG textures (`paint`, `carbon`, `carbon_n`, `grille`, `grille_n`, `tyre`, `tyre_n`, `tail`, `head`, `rim`) are missing.
- Removed the broken 60 KB file so `dist/` does not ship a corrupt model; `src/glbLoader.js` falls back gracefully to the upgraded metallic-blue placeholder coupe (`glbStatus: "fallback"`) and will automatically load and render the real Koenigsegg hypercar with zero code changes once the full 3.1 MB `Koenigsegg_textured.glb` is provided at `assets/models/Koenigsegg_textured.glb`.

### Changes Implemented
1. **Fixed Black Void / Missing Road Under Car Bug (`src/physics.js`, `src/chunks.js`, `src/renderer.js`):**
   - Root cause: `sphereInFrustum` culled the entire 109 m chunk directly underneath/behind the player as soon as its sphere center (offset `+22 m` right) passed behind the camera plane.
   - Exposed `roadIndex` on `renderState` and enforced a **guaranteed non-cullable safety window** around `activeChunkId`: `[active-1 .. active+2]` always rendered at High LOD (`nearList`), `[active-2, active+3 .. active+5]` always rendered (`midList`, skipping `foliageLo` on `active-2` behind the camera).
   - Recentered chunk bounding spheres (`+8 m` right) and padded radius generously (`+85 m`) so curves never pop prematurely.
2. **Custom Pure-WebGL2 glTF 2.0 `.glb` Loader & PBR Hypercar Shader (`src/glbLoader.js`, `src/shaders.js`, `src/renderer.js`):**
   - Built zero-dependency binary GLB v2 parser validating magic/version/declared byte length, decoding embedded PNG/JPG maps (`baseColor`, `metallicRoughness`, `normal`, `emissive`), `KHR_materials_clearcoat`, `alphaMode: BLEND`, and `doubleSided`.
   - Reads the exact `Koenigsegg_textured.glb` node hierarchy (`Body` + `FL`/`FR`/`RL`/`RR` children, Blender Z-up `+90°` X rotation), auto-scales to `4.52 m` length (using `BluePaint + CarbonFibre + Glass` bounds to avoid outlier trim), aligns `HeadLight` to `-Z` forward (preserving positive determinant winding), and recenters each wheel mesh on its true geometric center for wobble-free steering & spin with suspension tracking.
   - Added `GLB_CAR_VERT` / `GLB_CAR_FRAG` with GGX specular, `KHR_materials_clearcoat`, screen-space cotangent normal mapping (`dFdx`/`dFdy`), **analytical daytime coastal sky/cloud/ocean/asphalt IBL reflection**, dynamic `TailLight` brake/reverse emissive boost (`3.2×`), and side-bash amber rim glint. Enhanced fallback `CAR_FRAG` with the same coastal reflection IBL.
3. **Grounded `1024×1024` 9-Tap PCF Car Shadow Map (`src/math.js`, `src/shaders.js`, `src/renderer.js`):**
   - Added `mat4Ortho` and a `1024×1024` `DEPTH_COMPONENT24` shadow depth FBO rendering the player car + 4 wheels from the sun direction (`±4.6 m` ortho box) onto a road-hugging 9-tap PCF receiver quad (`car.roadY + 0.025`). Clearly shows the car silhouette, rear spoiler, and tires grounded on the asphalt.
4. **Realistic Coastal Foliage — 3-Plane Crossed Cards (`src/foliage.js`, `src/chunks.js`, `src/shaders.js`, `src/renderer.js`):**
   - Upgraded procedural foliage atlas from `256×128` 2-slot blobs to a **`512×256` 3-slot needle-spray atlas**: Mediterranean umbrella stone pine, tall coastal Italian cypress spire, and dry olive maquis scrub with furrowed bark trunks, airy gaps, and deep olive shadow cores.
   - Replaced flat single billboards with **3-plane crossed vertical foliage cards (`0°`, `60°`, `120°`, 18 verts/instance)** with per-plane directional sunlight shading (still 1 instanced draw call per chunk).
5. **Static Build & Deploy Config (`vercel.json`, `index.html`, `src/main.js`):**
   - Added immutable 1-year `Cache-Control` header for `/assets/models/*` in `vercel.json`.
   - Exposed `activeChunkId`, `glbStatus`, and `glbError` in `window.__HIT_AND_RIDE_DEBUG__.getState()`.

### Chrome DevTools Verification (V1.7)
- **Console:** `0` WebGL, GLSL, or JS errors (only headless Chromium SwiftShader warning + expected `404` for removed truncated `Koenigsegg_textured.glb`, caught gracefully with fallback coupe).
- **Multi-Chunk Seamlessness:** Visually inspected start straight (`chunk 0`), `chunk 0 -> 1` seam (`sample 53` at `74 km/h`), `chunk 11 -> 0` wrap seam (`sample 625` at `59 km/h`), hilly curve (`sample 215` at `92 km/h`), and mobile landscape (`844×390` with touch UI). **Zero missing road or black void anywhere.**
- **Telemetry:** Steady `42 DC` (`C 4/4/4`), `wheelClearance: [0, 0, 0, 0]`, `pbrCount: 12/12`, `foliageHi: 486` / `foliageLo: 88` (`3` species × `3` crossed planes).
- **Static bundle:** `dist/` (`28 files, 9.98 MB`).
- **Resume re-check (`2026-12-26T02:42Z`):** Confirmed `/home/antigravity/hit-and-ride` is not yet a git repo, `node --check` passed on all JS/MJS modules, `scripts/build.mjs` outputs `dist/` (`28 files, 9.98 MB`) with cloud-build Poly Haven fetch fallback, Catbox GLB re-confirmed truncated via `Range: bytes=0-65535` (`Content-Range: bytes 0-61439/61440`, `ETag: "6b2ed183-f000"`), and fresh `1280×720` Chrome DevTools capture confirmed zero road void, crisp 9-tap PCF car silhouette shadow, crossed stone pines/cypresses, `42 DC · C 4/4/4`, `FL/FR/RL/RR 0.0cm`, and `pbrReady: true`.
- **Mobile WebGL2 Shadow Fix (`src/shaders.js`, `src/renderer.js`, `src/main.js`):**
  - Fixed real-Android-GPU pitch-black rectangle under/around the car: upgraded `SHADOW_DEPTH_FRAG`, `SHADOW_FRAG`, and `PCF_SHADOW_FRAG` to **`precision highp float;`** (and **`precision highp sampler2D;`** in `PCF_SHADOW_FRAG`) so depth comparisons never lose fp16 precision.
  - Added invalid-depth guard (`d > 0.001`) so mobile WebGL2 drivers returning `0.0` from unwritten/unsupported depth textures never black out the receiver quad.
  - Added `gl.checkFramebufferStatus` + `gl.getError()` verification on the `1024×1024 DEPTH_COMPONENT24` FBO with automatic fallback to the soft projected contact shadow (`SHADOW_VERT`/`SHADOW_FRAG`, also testable via `?shadow=contact`).
  - Explicitly guarded `colorMask`, `depthMask`, `clearDepth(1.0)`, `SCISSOR_TEST`, `BLEND` (`SRC_ALPHA, ONE_MINUS_SRC_ALPHA`), `viewport`, and texture unbind before/after Pass 0 and Pass 9 so zero state leaks between passes.
  - Smoothed separable border fade to `0.0` at all 4 quad borders and strictly capped shadow alpha at `≤ 0.48` (`PCF`) / `≤ 0.46` (`contact`).
  - Verified cleanly in Chrome DevTools across **`844×390` landscape (`pcf`)**, **`390×844` portrait (`pcf`)**, and **`844×390` (`?shadow=contact` fallback)** — zero black box, zero WebGL/GLSL/JS errors (`42 DC · C 4/4/4 · PBR 12/12 · 0.0cm`).
  - Minor portrait note: at narrow `390px` portrait width, `Res: MED` overlaps the top-right corner of the debug card (landscape `844×390` is clean).
- **Full Koenigsegg GLB & Live Vercel Deploy (`2026-12-26T11:34Z`):**
  - Pulled `d97aee1` from `https://github.com/samirnishad665-afk/hit-and-ride` containing full intact `assets/models/Koenigsegg_textured.glb` (`3,107,172` bytes, `glTF` v2 header exact match).
  - Rebuilt `dist/` (`30 files, 12.95 MB`).
  - Verified live in Chrome DevTools (`1280×720` rear chase, braking/reverse, steering `-26.8°`, and `844×390` mobile landscape):
    - `glbStatus: "ready"`, `glbError: ""`, `pbrReady: true`, `pbrCount: 12`, `pcfShadowSupported: true`, `shadowMode: "pcf"`, `ZERO` WebGL/GLSL/JS/404 errors.
    - Metallic blue clearcoat paint, carbon fibre rear wing/vents/diffuser, tinted canopy, dual mirrors, glowing LED dot-matrix taillights (brighter under braking/reverse), crisp `1024×1024` 9-tap PCF silhouette shadow (zero black box), steering front wheels inside arch (`STEER L 26.8°`), `wheelClearance: [0, 0, 0, 0]`, `50–56 DC` (`C 4/4/4`–`C 5/5/2`).
  - Deployed to Vercel production (`dpl_HWVgjqPRbY3jWWXagNJz98C99GKj`, `223ms` build): **https://hit-and-ride.vercel.app** — publicly accessible (`HTTP/2 200`), serving `Koenigsegg_textured.glb` with `content-type: model/gltf-binary`, `content-length: 3107172`, `cache-control: public, max-age=31536000, immutable`.

---

## Version 1.7.2 — Real Android `fp16` Black Road Fix & 30 DC Mobile FPS Pass (Current)
**Goal:** Eliminate the solid `#000000` road/seawall/shoulder cutoff observed on real Android Chrome (`photo-20261226-174952-cihvde.png`) and boost native phone GPU FPS from `15 FPS (66.8ms) · 50 DC` toward `45–60 FPS` without sacrificing visual quality.

### Root Cause — Real Mobile `fp16` (`mediump`) Derivative Underflow
- `ROAD_FRAG` ran at `precision mediump float;` and unconditionally evaluated `vec3 nFlat = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));` followed by `mix(nSmooth, nFlat, isSeawall)`.
- Within ~11 m of the camera (large close road triangles -> small per-pixel `dFdx/dFdy` ≈ `0.015 m`), `dot(cross, cross)` ≈ `5e-8` **underflows below IEEE fp16 min normal (`6.1e-5`) to `0.0`** on real mobile WebGL2 GPUs (Adreno/Mali). That produced `normalize(vec3(0)) = NaN`, and `mix(valid, NaN, 0.0) = NaN` turned the **entire road, left seawall, and right gravel shoulder solid `#000000`** up to the sharp horizontal perspective distance where `cross` climbed above fp16 underflow (~6 m ahead of the hood).

### Fixes & Mobile Optimizations Implemented
1. **`NaN`-Proof `highp` Shaders (`src/shaders.js`):**
   - Added `safeNormalize(v, fallback)` and `NaN`-safe `acesFast`/`toDisplay` in `COMMON_GLSL`.
   - Upgraded `ROAD_VERT`, `ROAD_FRAG`, `TERRAIN_VERT`, `TERRAIN_FRAG`, `OCEAN_FRAG`, and `GLB_CAR_FRAG` to **`precision highp float;`** (guarded `pow(max(...))`, tangent-frame derivatives, and `dFdx/dFdy`).
   - Computed flat seawall normals strictly inside `if (isSeawall > 0.01)` with `dot(fc, fc) > 1e-10` fallback to `nSmooth` so `NaN` is mathematically impossible on any phone GPU.
   - Wrapped `ROAD_FRAG` texture UVs to exact integer tile periods (`mod(s, 50.0) * 0.14`, `mod(s, 50.0) * 0.18`, `mod(s, 25.0) * 0.12`) so UVs stay small (`0..9`) across the full 1.3 km loop.
2. **Draw Calls `50–56 DC` -> `30 DC` (`src/renderer.js`):**
   - Added `mergePNUGeos` to batch all 12 `roadHi` slices (`14,080` tris) into **1 seamless `globalRoadGpu` draw**, all 12 `terrainHi` slices (`5,868` tris) into **1 seamless `globalTerrainGpu` draw**, and all `486` 3-plane crossed foliage instances into **1 `globalFoliageVao` draw** (`-21 DC`, `<400 KB` VRAM, zero chunk seams or pop-in).
   - Reset `gl.activeTexture(gl.TEXTURE0)` and guarded `colorMask`/`depthMask`/`SCISSOR_TEST`/`BLEND` cleanly between passes.
3. **Fragment Bandwidth & Fillrate Cut (`src/shaders.js`, `src/pbrLoader.js`):**
   - Replaced 6-tap triplanar cliff PBR sampling in `TERRAIN_FRAG` with **fast dominant-axis single-projection PBR sampling**, skipping normal/roughness taps beyond `115 m` (and skipping `ROAD_FRAG` normal/roughness taps beyond `95–110 m`, `grass` taps when `grassMask <= 0.01`, and 3rd `OCEAN_FRAG` wave tap beyond `320 m`).
   - Exposed `pbr.setAnisotropy(level)` (`1×` on `LOW`, `2×` on `MED`, `4×` on `HIGH`/`ULTRA`, down from `8×`).
4. **4-Tier Quality Toggle (`src/main.js`, `src/renderer.js`):**
   - **`LOW` (`0.75x`):** Zero shadow FBO (analytical directional contact shadow + chassis AO), `1×` aniso.
   - **`MED` (`0.85x`, mobile default):** Zero shadow FBO (contact shadow + AO), `2×` aniso.
   - **`HIGH` (`1.00x`, desktop default):** Zero shadow FBO (contact shadow + AO), `4×` aniso.
   - **`ULTRA` (`1.25x`, `?quality=ULTRA` showcase mode):** Enables `1024×1024` 9-tap PCF shadow FBO + `4×` aniso.

### Chrome DevTools Verification (V1.7.2)
- `node --check` passed on all JS/MJS modules; `node scripts/build.mjs` built `dist/` (`30 files, 12.95 MB`).
- **`844×390` mobile landscape (`MED 0.85x`, `shadowMode: "contact"`):** `30 DC`, `FL/FR/RL/RR 0.0cm`, crisp single-projection cliffs & directional contact shadow, zero black road/seawall/shadow.
- **Chunk 11 wrap seam (`sample 625`, `45 km/h`, `MED 0.85x`):** `30 DC`, seamless sweeping bend, boulders, viaduct, chevrons, zero missing road.
- **`1280×720` showcase (`ULTRA 1.25x`, `1600×900` buffer, `shadowMode: "pcf"`):** `30 DC`, razor-sharp Koenigsegg silhouette shadow, **`0` console errors**.

---

## Planned Next Phases (Not Started)
- **V1.8 (Optional polish):** Real Android GPU FPS check on `https://hit-and-ride.vercel.app`, minor portrait `390px` HUD spacing polish.
- **V2:** Rival cars with spline lane racing + car-to-car collision & side-bash spark burst VFX.
- **V3:** Hillside coastal town silhouettes, tire smoke particles, audio synthesis.
- **V4:** Race loop (laps, positions, timer, minimap, radial gauge HUD, polish).
