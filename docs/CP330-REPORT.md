# CP330 Width-Matched Rail Gradient Analysis

**Classification: GRADIENT_SAMPLING_SUPPORTED.**

The rail is strongly non-uniform, and the negative `RailInsert − rail`
result is an artifact of the reference, not a property of the insert.

When the comparison is made like for like — a 3-pixel insert against 3-pixel
rail bands on the same rows — **the insert is brighter than the rail at every
venue and at every viewport**, which is the sign CP329's source arithmetic
predicted. The only band it loses to is the one immediately inboard, which
carries a specular highlight up to **9× the surrounding rail**.

The earlier negative numbers, and their instability across viewports, both
follow from that highlight being inside the broad "adjacent rail"
neighbourhood.

Analysis only. Production changes: **0**. All four digests unchanged.

---

## Input

Five CP328 clean screenshots, all present, all 390×844, written 21:22:

```
docs/cp328-clean/venue-pool-hall.png     223 916 B
docs/cp328-clean/venue-club.png          210 033 B
docs/cp328-clean/venue-pro.png           194 493 B
docs/cp328-clean/venue-elite.png         168 371 B
docs/cp328-clean/venue-high-roller.png   132 817 B
```

Distinct from the CP326 captures by md5 (`62870e852925` vs `3222869c7a38` at
pool-hall), so the CP328.1 fixture did produce new renders. Unmodified by this
checkpoint — mtimes are still 21:22.

**Pipeline cross-check.** Running the CP327 broad method against these same
clean images reproduces the figures the brief supplies exactly — pool-hall
`insert 27.24 / rail 29.02 = −1.78`, high-roller `9.77 / 10.20 = −0.43`. So
CP330's measurements and CP328's come from the same pixels, and any difference
below is a difference of method, not of input.

## RailInsert width

**3 px** at 390×844, measured, not assumed: 442 exact-3-pixel runs per venue
across rows 200–640. `RailAccent` is **2 px**.

## Method

The projected-mesh coordinate system of CP327/CP329 is reused unchanged — no
hand-picked pixels. For each row on the table's **long sides**, the insert's
contiguous run is located, and rail is sampled in bands of exactly the
feature's own width at offsets 3, 6 and 9 pixels to either side.

- `+` = **outboard**, toward the table edge
- `−` = **inboard**, toward the cloth

A band pixel counts only where the front-most mesh is genuinely
`Rail/railWood`; anything else is rejected and the rejections are reported.
The table **ends** are excluded on purpose: there the ring runs horizontally,
so a horizontal band would sample *along* it rather than across it. That
exclusion turns out to matter — see interpretation.

## Per-venue profiles

RailInsert, 3 px feature, 3 px bands. Medians, CP320 luminance formula.

| venue | runs | insert | −9 | −6 | −3 | +3 | insert−(−3) | insert−(+3) | insert−(−9) | profile spread |
|---|---|---|---|---|---|---|---|---|---|---|
| pool-hall | 442 | **55.96** | 53.69 | 55.76 | 53.69 | 51.26 | +2.27 | **+4.70** | **+2.27** | 4.51 |
| club | 442 | **40.60** | 35.19 | 36.69 | **72.40** | 36.89 | −31.81 | **+3.70** | **+5.41** | 35.51 |
| pro | 442 | **30.41** | 26.20 | 26.41 | **95.02** | 27.40 | −64.61 | **+3.01** | **+4.21** | 68.82 |
| elite | 442 | **21.69** | 19.35 | 19.35 | **73.54** | 20.13 | −51.85 | **+1.56** | **+2.34** | 54.19 |
| high-roller | 442 | **11.78** | 10.50 | 11.07 | **42.20** | 10.92 | −30.41 | **+0.86** | **+1.28** | 31.70 |

Spread, IQR and counts:

| venue | insert n / IQR | −3 n / IQR | +3 n / IQR |
|---|---|---|---|
| pool-hall | 1326 / 31.6 | 797 / 31.4 | 221 / 25.7 |
| pro | 1326 / 13.9 | 797 / **101.4** | 221 / 9.2 |
| elite | 1326 / 8.0 | 797 / **85.6** | 221 / 5.0 |
| high-roller | 1326 / 3.2 | 797 / **52.1** | 221 / 2.2 |

Band pixels rejected (band ran off `railWood`), identical at every venue:

```
+3: 1105   +6: 1326   +9: 1326      -3: 529   -6: 481   -9: 88
```

The `+6` and `+9` bands are **fully rejected** at every venue, and that is
geometry rather than failure: `_buildRailInlay` places the ring at
`railOuterX − 0.08`, so only ~5 px of rail exist outboard of it before the
`OuterFrame` begins. Reported rather than silently dropped.

**The −3 band is the finding.** At club through high-roller it is 3–9× the
rail 6 px further in (72.40 vs 36.69; 95.02 vs 26.41; 73.54 vs 19.35; 42.20 vs
11.07), with an IQR of 52–101 — strongly bimodal, i.e. a highlight partially
covering the band. That is the specular band CP323 identified at y≈136 and
mistook for "the inlay". At pool-hall it is absent (53.69, spread only 4.51),
which is why pool-hall behaves differently throughout.

## RailAccent control

2 px feature, 2 px bands. `RailAccent` is disabled at pool-hall and is not
forced.

| venue | insert-equivalent | −9 | −6 | −3 | +3 | +9 | accent−(−3) | accent−(+3) |
|---|---|---|---|---|---|---|---|---|
| club | **43.34** | 37.19 | 34.19 | 36.19 | 35.98 | 38.89 | **+7.15** | **+7.36** |
| elite | **21.35** | 20.56 | 19.35 | 19.35 | 19.56 | 21.41 | **+2.00** | **+1.79** |
| high-roller | **11.86** | 10.78 | 10.50 | 10.50 | 11.07 | 11.21 | **+1.36** | **+0.79** |

The accent is **brighter than every band at every venue**, and its profile is
flat — no 3–9× spike anywhere. It sits further inboard than the inlay, away
from the highlight band, so it never had the contaminated reference the inlay
had. This is the discriminating control the brief asked for: the effect is
**specific to RailInsert's position on the rail**, not a general problem with
narrow rail decorations.

## High-roller viewport cross-check

Sign and profile only. The 375×667 and 430×932 images are CP326 captures
(balls present) rather than clean ones, so absolute luminance is **not**
compared between rows.

| viewport | insert | −9 | −6 | −3 | insert−(−9) | insert−(−6) | broad method (CP327) |
|---|---|---|---|---|---|---|---|
| 375×667 | 20.40 | 17.49 | 17.28 | **75.38** | **+2.91** | **+3.12** | +0.98 |
| 390×844 | 11.78 | 10.50 | 11.07 | **42.20** | **+1.28** | **+0.71** | −0.43 |
| 430×932 | 11.71 | 10.78 | 11.14 | **13.50** | **+0.93** | **+0.57** | 0.00 |

Two things fall out:

1. **Width-matched, the sign is positive at all three viewports.** The broad
   method's +0.98 / −0.43 / 0.00 instability does not survive matching the
   reference width.
2. **The −3 highlight band swings 75.38 → 42.20 → 13.50 across viewports** —
   a 5.6× change in the one band nearest the insert. Any "adjacent rail"
   neighbourhood that includes it inherits that swing. This is a direct
   explanation of the sign instability CP327 flagged and CP329 could only
   hypothesise.

## PocketOrnament control

From the same clean captures:

| venue | ornament | adjacent rail | delta | ratio |
|---|---|---|---|---|
| elite | 122.80 | 30.14 | **+92.66** | 4.075× |
| high-roller | 73.40 | 15.78 | **+57.62** | 4.651× |

It does **not** exhibit the artifact, and the reason is checkable rather than
asserted: at high-roller the ornament reads 73.40 while the *brightest* band
anywhere across the rail's width is 42.20 and the darkest is 10.50. The
ornament is brighter than every part of the rail, so no choice of rail
reference — narrow, broad, inboard or outboard — can flip its sign. Its
margin (57.62) exceeds the rail's entire profile spread (31.70).

Contrast the insert, whose margin (+0.86 to +4.70) is a small fraction of that
same 31.70 spread. That is precisely why one feature is robust to the
reference and the other is not.

## Interpretation

**1. Is the adjacent rail spatially non-uniform?**
**Yes, strongly, and in two directions.** Across its width the profile spans
10.50 → 42.20 at high-roller (spread 31.70) and 26.41 → 95.02 at pro (spread
68.82), driven by a specular band immediately inboard of the inlay. Along its
length it also varies: restricting the insert to the long sides moves its
median from 9.77 to 11.78 at high-roller and from 27.24 to 55.96 at pool-hall,
because the foreshortened table ends are much darker.

**2. Does the local profile explain the negative broad-rail result?**
**Yes.** CP327's "adjacent rail" is every `railWood` pixel within 12 px of the
feature, which necessarily includes the bright −3 band, while the insert
sample includes the dark foreshortened ends. The reference is inflated and the
feature is deflated by the same broad averaging. All three of the brief's
Step 5 criteria hold: nearby width-matched bands differ materially (criterion
1); the direction corresponds — the contaminating band is *brighter*, which
drives the measured difference *negative* (criterion 2); and the broad sample
moves toward the opposite result because it averages several parts of the
gradient (criterion 3).

One honest qualification: at **pool-hall** there is no highlight at −3 and the
profile spread is only 4.51, yet CP328 still measured −1.78 there. At that
venue the flip is driven by the *length-wise* variation rather than the
width-wise one — the insert's median moves 27.24 → 55.96 when the ends are
excluded. So the mechanism is gradient sampling at every venue, but not the
same gradient at every venue.

**3. Does the effect persist when rail width is matched to the insert?**
**No — it reverses.** Against the outboard band the insert is brighter by
+4.70 / +3.70 / +3.01 / +1.56 / +0.86 across the ladder, and against the far
inboard band by +2.27 / +5.41 / +4.21 / +2.34 / +1.28. Positive at all five
venues and all three viewports.

Worth noting against CP329: these margins are 4–20× larger than the
+0.17–0.23/255 that CP329's albedo→render transfer coefficient predicted. That
coefficient came from a single CP317 datum measured on a different surface, so
it appears to understate the transfer. The *sign* CP329 derived from source is
confirmed; its magnitude estimate was pessimistic.

**4. Is another lighting or material change justified?**
**No.** The inlay is already brighter than the rail beside it, at every venue
and every viewport, in the direction source predicts. There is nothing to
correct. What made it look otherwise was the measurement, and that is now
identified rather than suspected.

If the goal shifts from *correctness* to *making the inlay more visible*, that
is a design decision with a known lever — the `PocketOrnament` mechanism, a
specular response that separates by 4× where a diffuse albedo difference
separates by ~1 — and it belongs in its own checkpoint, not in a fix to a
defect that does not exist.

## Classification

**GRADIENT_SAMPLING_SUPPORTED**

## Production changes

**0.**

The only CP330 artifacts are `scripts/cp330-gradient-analysis.mjs` and this
report. Modification times against a CP330 wall clock of 22:22:

```
22:18:26  scripts/cp330-gradient-analysis.mjs   <- CP330, the only write
20:35:39  e2e/cp309-mobile-visual.spec.js        <- CP328.1, untouched
20:27:13  e2e/support/testEnvironment.js         <- CP328, untouched
20:16:13  scripts/cp327-screenshot-analysis.mjs  <- CP327, untouched
19:43:25  src/game3d/table/PoolTable.js          <- CP325
17:54:45  src/game3d/table/TableEnvironmentConfig.js
16:52:22  src/game3d/table/TableMaterials.js
14:43:05  src/game3d/core/Pool3D.js
```

The CP328 fixture was not modified. The five screenshots were read only and
still carry their 21:22 timestamps. No Chromium was run.

## Physics

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6   PASS
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591   PASS
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194   PASS
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb   PASS
```

All four byte-identical.

```
CP330_STATUS=PASS
CP330_CLASSIFICATION=GRADIENT_SAMPLING_SUPPORTED
CP330_PRODUCTION_CHANGES=0
CP330_PHYSICS_DIGESTS=UNCHANGED
```
