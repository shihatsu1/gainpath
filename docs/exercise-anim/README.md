# Exercise animation inventory

The manifest covers 1,059 WebP strips (61,225,384 bytes).
37 appear in a built-in program and 1,022 are pool-only.
There are 111 batches, including 4 program batches. All have 8–12 exercises.
Loop counts are 321 return, 654 progressive, 55 alternating and 29 off.
2 rows carry draft notes from the core loop work.

## Re-run

Run `python3 scripts/anim/inventory.py` from the repo root. It uses Node, Pillow and NumPy.
Use `--ocr` to scan every image with the local Vision OCR binary. The default run keeps OCR text already in the manifest.
Status, method, animation bytes, poster bytes, registration offset and review notes are kept by slug.
Run `python3 scripts/anim/inventory.py --check` to validate the manifest without writing files.

## Exceptions

49 strips have at least one flag.

OCR ran on all 1,059 images. It reported text on 0.

Crop boxes use full-height, half-open x ranges. Detected gutters are excluded.
Undetected dividers are cut in the middle of the empty gap nearest each third.
A partial detection uses one measured divider and one gap cut.
A nonthirds flag means a measured divider is more than 1% of the image width from its expected third.

### Other pattern (4)

- `cable-pull-around`
- `dumbbell-service-exercise`
- `plate-halo`
- `plate-reach`

### nonstandard_size (6)

- `arnold-press` (1536×1024)
- `barbell-glute-bridge` (1456×720)
- `barbell-hip-thrust` (1536×1024)
- `glute-bridge` (1536×1024)
- `smith-machine-hip-thrust` (1536×1024)
- `smith-machine-inverted-row` (1536×1024)

### nonthirds (26)

- `barbell-forward-lunge` (`0-557;560-1146;1149-1774`)
- `barbell-lateral-lunge` (`0-562;564-1169;1171-1774`)
- `barbell-z-press` (`0-554;557-1157;1159-1774`)
- `bodyweight-lateral-lunge` (`0-556;558-1144;1147-1774`)
- `bodyweight-squat` (`0-577;581-1161;1165-1774`)
- `cable-bar-romanian-deadlift` (`0-578;581-1160;1163-1774`)
- `cable-behind-the-back-lateral-raise` (`0-565;567-1151;1153-1774`)
- `cable-rope-mid-lateral-raise` (`0-514;516-1096;1098-1774`)
- `cable-single-arm-cross-pushdown` (`0-543;547-1150;1153-1774`)
- `cable-single-leg-deadlift` (`0-561;564-1152;1155-1774`)
- `cable-zercher-squat` (`0-559;561-1125;1128-1774`)
- `dumbbell-floor-fly` (`0-570;573-1182;1184-1774`)
- `dumbbell-full-lateral-raise` (`0-574;576-1199;1203-1774`)
- `dumbbell-high-pull` (`0-565;568-1141;1145-1774`)
- `eccentric-dragon-flag` (`0-559;561-1148;1151-1774`)
- `hand-plank-jack` (`0-523;526-1117;1119-1774`)
- `inchworm` (`0-566;569-1179;1182-1774`)
- `landmine-goblet-lateral-lunge` (`0-557;559-1142;1145-1774`)
- `landmine-lateral-lunge` (`0-570;572-1123;1125-1774`)
- `plate-full-lateral-raise` (`0-568;570-1203;1205-1774`)
- `plate-goblet-deficit-reverse-lunge` (`0-563;565-1177;1179-1774`)
- `plate-internally-rotated-rear-delt-fly` (`0-531;533-1112;1114-1774`)
- `plate-lateral-lunge` (`0-547;549-1117;1119-1774`)
- `plate-lateral-raise` (`0-537;540-1148;1151-1774`)
- `plate-rear-delt-fly` (`0-564;566-1149;1151-1774`)
- `standing-plate-loaded-glute-kickback` (`0-563;567-1133;1135-1774`)

### divider_unknown (16)

- `machine-seated-crunch` (`0-592;592-1164;1164-1774`)
- `machine-shoulder-press` (`0-554;554-1123;1123-1774`)
- `overhead-cable-tricep-extension` (`0-582;582-1164;1164-1774`)
- `pike-push-ups` (`0-595;595-1180;1180-1774`)
- `plate-loaded-standing-calf-raise` (`0-624;624-1214;1214-1774`)
- `preacher-curl` (`0-590;590-1179;1179-1774`)
- `pull-ups` (`0-591;591-1182;1182-1774`)
- `push-ups` (`0-586;586-1184;1184-1774`)
- `reverse-grip-pulldown` (`0-572;572-1168;1168-1774`)
- `seated-calf-raise` (`0-592;592-1175;1175-1774`)
- `seated-hamstring-curl` (`0-584;584-1166;1166-1774`)
- `seated-machine-tricep-extension` (`0-596;596-1188;1188-1774`)
- `single-arm-dumbbell-row` (`0-587;587-1179;1179-1774`)
- `single-arm-tricep-kickback` (`0-598;598-1190;1190-1774`)
- `smith-machine-romanian-deadlift` (`0-584;584-1168;1168-1774`)
- `smith-machine-shoulder-press` (`0-590;590-1169;1169-1774`)

### divider_partial (1)

- `seated-dumbbell-shoulder-press` (`0-610;610-1183;1185-1774`)

### loop_off (29)

- `barbell-forward-lunge`
- `barbell-lateral-lunge`
- `barbell-z-press`
- `bodyweight-lateral-lunge`
- `bodyweight-squat`
- `cable-bar-romanian-deadlift`
- `cable-behind-the-back-lateral-raise`
- `cable-rope-mid-lateral-raise`
- `cable-single-arm-cross-pushdown`
- `cable-single-leg-deadlift`
- `cable-zercher-squat`
- `dumbbell-floor-fly`
- `dumbbell-full-lateral-raise`
- `dumbbell-high-pull`
- `eccentric-dragon-flag`
- `hand-plank-jack`
- `inchworm`
- `landmine-goblet-lateral-lunge`
- `landmine-lateral-lunge`
- `machine-shoulder-press`
- `plate-full-lateral-raise`
- `plate-goblet-deficit-reverse-lunge`
- `plate-internally-rotated-rear-delt-fly`
- `plate-lateral-lunge`
- `plate-lateral-raise`
- `plate-rear-delt-fly`
- `seated-dumbbell-shoulder-press`
- `seated-hamstring-curl`
- `standing-plate-loaded-glute-kickback`

### ocr_detected (0)

None.

## Batches

Program batches go first. Within each group, simpler motions go first.
Movement family and equipment guide the split within each difficulty and loop group.

| Batch | Pattern | Slugs |
| --- | --- | --- |
| 1 (program) | curl, extension, calf raise, pulldown/pull-up, fly, shrug | `preacher-curl`, `hammer-curls`, `lying-hamstring-curl`, `overhead-cable-tricep-extension`, `triceps-pushdown`, `leg-extension`, `seated-calf-raise`, `straight-arm-cable-pulldown`, `machine-rear-delt-fly`, `barbell-shrug` |
| 2 (program) | curl, raise, fly, core | `barbell-curl`, `dumbbell-bicep-curl`, `dumbbell-lateral-raise`, `cable-chest-fly`, `dumbbell-fly`, `machine-seated-crunch`, `hanging-leg-raise`, `plank`, `cable-crunch` |
| 3 (program) | hinge, squat, pulldown/pull-up, row, dip, press | `romanian-deadlift`, `barbell-back-squat`, `leg-press`, `pull-ups`, `lat-pulldown`, `barbell-row`, `single-arm-dumbbell-row`, `seated-cable-row`, `tricep-dips`, `close-grip-bench-press` |
| 4 (program) | press, hinge, hip thrust/bridge, lunge/step-up, row | `flat-barbell-bench-press`, `bench-dumbbell-chest-press`, `dumbbell-romanian-deadlift`, `barbell-hip-thrust`, `dumbbell-lunge`, `cable-face-pull`, `incline-bench-dumbbell-press`, `seated-dumbbell-shoulder-press` |
| 5 | curl | `reverse-ez-bar-curl`, `wide-grip-barbell-curl`, `nordic-hamstring-curl`, `spider-curl`, `zottman-curl`, `kettlebell-preacher-curl`, `kettlebell-reverse-curl`, `kettlebell-single-arm-curl`, `kettlebell-single-arm-reverse-curl` |
| 6 | curl, wrist | `machine-plate-loaded-kneeling-hamstring-curl`, `machine-preacher-curl`, `machine-standing-plate-loaded-preacher-curl`, `plate-loaded-machine-bicep-curl`, `smith-machine-drag-curl`, `standing-machine-hamstring-curl`, `landmine-bicep-curl`, `landmine-concentration-curl`, `plate-bicep-curl`, `kettlebell-wrist-curl`, `kettlebell-wrist-extension` |
| 7 | extension | `barbell-skull-crusher`, `overhead-ez-bar-tricep-extension`, `clamshells`, `standing-hip-abduction`, `machine-cable-v-bar-pushdown`, `side-lying-dumbbell-hip-adduction`, `single-arm-dumbbell-overhead-tricep-extension`, `single-arm-tricep-kickback` |
| 8 | extension | `kettlebell-overhead-tricep-extension`, `kettlebell-shoulder-extension`, `kettlebell-single-arm-shoulder-extension`, `kettlebell-skull-crusher`, `kettlebell-standing-tricep-extension`, `kettlebell-tate-press`, `machine-abduction`, `machine-adduction` |
| 9 | extension | `machine-hip-and-glute-abduction`, `machine-hip-and-glute-adduction`, `machine-hip-and-glute-kickback`, `machine-overhead-tricep-extension`, `seated-machine-tricep-extension`, `smith-machine-bodyweight-skull-crusher`, `smith-machine-glute-kickback`, `smith-machine-skull-crusher`, `landmine-glute-kickback`, `landmine-lying-tricep-extension`, `plate-overhead-press-to-tricep-extension`, `plate-overhead-tricep-extension` |
| 10 | raise | `side-lying-leg-raise`, `dumbbell-front-raise`, `prone-dumbbell-y-raise`, `kettlebell-long-lever-lateral-raise`, `kettlebell-single-arm-lateral-raise`, `machine-lateral-raise`, `landmine-lateral-raise`, `plate-front-raise` |
| 11 | calf raise | `barbell-standing-calf-raise`, `single-leg-bodyweight-calf-raise`, `standing-bodyweight-calf-raise`, `standing-tibialis-raise`, `single-leg-dumbbell-calf-raise`, `kettlebell-seated-calf-raise`, `kettlebell-seated-calf-raise-double`, `kettlebell-single-arm-calf-raise`, `kettlebell-single-leg-calf-raise` |
| 12 | calf raise | `kettlebell-single-leg-single-arm-calf-raise`, `kettlebell-tibialis-raise`, `leg-press-calf-raise`, `machine-45-degree-calf-raise`, `plate-loaded-standing-calf-raise`, `smith-machine-seated-calf-raise`, `smith-machine-standing-calf-raise`, `landmine-calf-raise` |
| 13 | pulldown/pull-up, fly | `kettlebell-pullover`, `kettlebell-single-arm-pullover`, `machine-pullover`, `single-arm-cable-fly`, `kettlebell-pec-fly`, `kettlebell-single-arm-chest-fly`, `kettlebell-single-arm-floor-fly`, `kettlebell-single-arm-rear-delt-fly`, `machine-bent-arm-pec-fly`, `machine-chest-fly` |
| 14 | shrug | `trap-bar-shrug`, `kettlebell-incline-shrug`, `kettlebell-shrug`, `kettlebell-shrug-single`, `kettlebell-silverback-shrug`, `kettlebell-silverback-shrug-single`, `machine-seated-shrug`, `plate-loaded-shrug`, `smith-machine-shrug`, `landmine-shrug`, `plate-overhead-shrug` |
| 15 | curl | `21s-barbell-curl`, `barbell-reverse-curl`, `drag-curl`, `ez-bar-close-grip-curl`, `ez-bar-curl`, `ez-bar-drag-curl`, `ez-bar-reverse-preacher-curl`, `ez-bar-reverse-spider-curl`, `ez-bar-spider-curl` |
| 16 | curl | `glute-ham-raise`, `inverted-curl`, `cable-bar-reverse-grip-curl`, `cable-bicep-curl`, `cable-bilateral-bayesian-curl`, `cable-bilateral-cross-curl`, `cable-bilateral-high-curl`, `cable-hamstring-curl`, `cable-high-bayesian-curl` |
| 17 | curl | `cable-high-single-arm-rolling-curl`, `cable-rope-hammer-curl`, `cable-seated-bayesian-curl`, `cable-seated-leg-curl`, `cable-single-arm-bayesian-curl`, `cable-single-arm-hammer-curl`, `cable-single-arm-reverse-curl`, `cable-single-leg-laying-leg-curl`, `cable-spider-curl`, `cable-twisting-curl` |
| 18 | curl | `concentration-curl`, `cross-body-hammer-curl`, `dumbbell-bench-braced-flat-curl`, `dumbbell-bench-braced-hammer-flat-curl`, `dumbbell-bench-braced-hammer-incline-curl`, `dumbbell-bench-braced-incline-curl`, `dumbbell-bench-braced-reverse-flat-curl`, `dumbbell-bench-braced-reverse-incline-curl`, `dumbbell-drag-curl`, `dumbbell-flat-preacher-curl`, `dumbbell-incline-hammer-curl` |
| 19 | curl | `dumbbell-incline-reverse-curl`, `dumbbell-incline-twisting-curl`, `dumbbell-incline-zottman-curl`, `dumbbell-laying-curl`, `dumbbell-leg-curl`, `dumbbell-preacher-curl`, `dumbbell-reverse-curl`, `dumbbell-seated-curl`, `dumbbell-seated-hammer-curl`, `dumbbell-seated-reverse-curl`, `dumbbell-seated-single-arm-curl` |
| 20 | curl | `dumbbell-seated-single-arm-hammer-curl`, `dumbbell-seated-single-arm-reverse-curl`, `dumbbell-seated-single-arm-zottman-curl`, `dumbbell-seated-zottman-curl`, `dumbbell-single-arm-bench-braced-flat-curl`, `dumbbell-single-arm-bench-braced-hammer-flat-curl`, `dumbbell-single-arm-bench-braced-hammer-incline-curl`, `dumbbell-single-arm-bench-braced-incline-curl`, `dumbbell-single-arm-bench-braced-reverse-flat-curl`, `dumbbell-single-arm-bench-braced-reverse-incline-curl`, `dumbbell-single-arm-hammer-curl` |
| 21 | curl | `dumbbell-single-arm-incline-curl`, `dumbbell-single-arm-incline-hammer-curl`, `dumbbell-single-arm-incline-reverse-curl`, `dumbbell-single-arm-incline-twisting-curl`, `dumbbell-single-arm-preacher-curl`, `dumbbell-single-arm-spider-curl`, `dumbbell-standing-single-arm-curl`, `dumbbell-standing-single-arm-reverse-curl`, `dumbbell-standing-single-arm-twisting-curl`, `dumbbell-twisting-curl`, `incline-dumbbell-curl` |
| 22 | curl, wrist | `kettlebell-concentration-curl`, `kettlebell-curl`, `kettlebell-drag-curl`, `kettlebell-goblet-curl`, `plate-curl-to-overhead-press`, `plate-curl-to-overhead-press-to-tricep-extension`, `barbell-behind-the-back-wrist-curl`, `barbell-wrist-curl` |
| 23 | wrist | `barbell-wrist-extension`, `cable-reverse-wrist-curl`, `cable-wrist-curl`, `dumbbell-bench-wrist-curl`, `dumbbell-bench-wrist-extension`, `dumbbell-finger-curl`, `dumbbell-reverse-wrist-curl`, `dumbbell-single-arm-bench-wrist-curl`, `dumbbell-single-arm-bench-wrist-extension`, `dumbbell-wrist-curl`, `kettlebell-bench-wrist-curl`, `kettlebell-bench-wrist-extension` |
| 24 | extension | `barbell-overhead-tricep-extension`, `barbell-shoulder-extension`, `bodyweight-tricep-extension`, `donkey-kicks`, `cable-bar-reverse-grip-pushdown`, `cable-bar-rolling-pushdown`, `cable-bar-skull-crusher`, `cable-bench-straight-leg-kickback`, `cable-bent-over-single-arm-overhead-tricep-extension`, `cable-bilateral-cross-skull-crusher`, `cable-cross-pushdown`, `cable-glute-kickback` |
| 25 | extension | `cable-hip-abduction`, `cable-hip-adduction`, `cable-overhead-tricep-press`, `cable-quadruped-hip-abduction`, `cable-rope-tricep-extension`, `cable-seated-leg-extension`, `cable-single-arm-overhead-tricep-extension`, `cable-single-arm-pushdown`, `cable-single-arm-skull-crusher`, `cable-standing-leg-extension`, `cable-standing-mid-kickback`, `cable-tricep-kickback` |
| 26 | extension | `dumbbell-bench-braced-single-arm-overhead-tricep-extension`, `dumbbell-decline-skull-crusher`, `dumbbell-incline-skull-crusher`, `dumbbell-leg-extension`, `dumbbell-overhead-tricep-extension`, `dumbbell-rolling-tricep-extension`, `dumbbell-seated-overhead-tricep-extension`, `dumbbell-shoulder-extension` |
| 27 | extension | `dumbbell-single-arm-incline-skull-crusher`, `dumbbell-single-arm-seated-overhead-tricep-extension`, `dumbbell-single-arm-shoulder-extension`, `dumbbell-single-arm-skull-crusher`, `dumbbell-skull-crusher`, `dumbbell-standing-hip-abduction`, `dumbbell-tate-press`, `kettlebell-decline-skull-crusher` |
| 28 | raise | `barbell-front-raise`, `barbell-full-front-raise`, `barbell-seated-full-front-raise`, `ez-bar-front-raise`, `adductor-leg-raise-side-lying`, `cable-front-raise`, `cable-lateral-raise`, `cable-low-bilateral-lateral-raise` |
| 29 | raise | `cable-rope-front-raise`, `cable-y-raise`, `dumbbell-bayesian-lateral-raise`, `dumbbell-bent-arm-lateral-raise`, `dumbbell-full-front-raise`, `dumbbell-incline-front-raise`, `dumbbell-laying-incline-lateral-raise`, `dumbbell-scaption-raise` |
| 30 | raise | `dumbbell-seated-bent-arm-lateral-raise`, `dumbbell-seated-full-lateral-raise`, `dumbbell-seated-single-arm-full-lateral-raise`, `dumbbell-seated-single-arm-lateral-raise`, `dumbbell-single-arm-full-lateral-raise`, `dumbbell-single-arm-lateral-raise`, `dumbbell-standing-bayesian-lateral-raise`, `kettlebell-front-raise` |
| 31 | calf raise | `barbell-seated-calf-raise`, `barbell-toes-up-calf-raise`, `bodyweight-donkey-calf-raise`, `cable-belt-calf-raise`, `cable-calf-raise`, `dumbbell-seated-calf-raise`, `dumbbell-seated-tibialis-raise`, `dumbbell-standing-calf-raise`, `dumbbell-standing-tibialis-raise`, `kettlebell-calf-raise`, `kettlebell-goblet-calf-raise`, `donkey-calf-raise-machine` |
| 32 | calf raise, pulldown/pull-up | `hack-squat-calf-raise`, `barbell-pullover`, `cable-bent-over-bar-pullover`, `cable-kneeling-straight-arm-pull-in`, `cable-pullover`, `cable-standing-bilateral-straight-arm-pull-in`, `cable-straight-arm-pull-in`, `dumbbell-pullover`, `dumbbell-single-arm-pullover` |
| 33 | fly | `cable-bench-chest-fly`, `cable-braced-single-arm-chest-fly`, `cable-crossover`, `cable-decline-bench-chest-fly`, `cable-high-single-arm-rear-delt-fly`, `cable-incline-fly-around`, `cable-low-to-high-fly`, `cable-reverse-fly`, `cable-single-arm-bench-chest-fly`, `cable-single-arm-decline-bench-chest-fly`, `cable-single-arm-incline-chest-fly`, `cable-standing-single-arm-incline-chest-fly` |
| 34 | fly | `cross-cable-reverse-fly`, `bench-supported-seated-reverse-fly`, `bent-over-dumbbell-reverse-fly`, `decline-dumbbell-fly`, `dumbbell-head-on-bench-rear-delt-fly`, `dumbbell-internally-rotated-chest-fly`, `dumbbell-internally-rotated-floor-fly`, `dumbbell-internally-rotated-incline-chest-fly` |
| 35 | fly, shrug | `dumbbell-internally-rotated-rear-delt-fly`, `dumbbell-internally-rotated-single-arm-floor-fly`, `dumbbell-laying-reverse-fly`, `dumbbell-laying-reverse-fly-internally-rotated`, `dumbbell-single-arm-floor-fly`, `incline-bench-dumbbell-rear-delt-fly`, `incline-dumbbell-fly`, `kettlebell-floor-fly`, `barbell-30-degree-shrug` |
| 36 | shrug | `barbell-behind-the-back-30-degree-shrug`, `barbell-behind-the-back-shrug`, `barbell-silverback-shrug`, `ez-bar-shrug`, `cable-shrug`, `cable-silverback-shrug`, `cable-single-arm-30-degree-shrug`, `dumbbell-laying-30-degree-shrug`, `dumbbell-laying-silverback-shrug`, `dumbbell-seated-shrug`, `dumbbell-shrug`, `dumbbell-silverback-shrug` |
| 37 | curl, extension, raise, fly | `seated-hamstring-curl`, `cable-single-arm-cross-pushdown`, `standing-plate-loaded-glute-kickback`, `cable-behind-the-back-lateral-raise`, `cable-rope-mid-lateral-raise`, `dumbbell-full-lateral-raise`, `plate-full-lateral-raise`, `plate-lateral-raise`, `dumbbell-floor-fly`, `plate-internally-rotated-rear-delt-fly`, `plate-rear-delt-fly` |
| 38 | carry/twist, core | `smith-machine-side-bend`, `decline-sit-ups`, `laying-bent-leg-raise`, `leg-raise`, `long-lever-forearm-plank`, `oblique-crunch`, `oblique-jackknife`, `reverse-crunch`, `side-plank` |
| 39 | core | `sit-up`, `superman`, `superman-pull`, `v-ups`, `kettlebell-sit-up`, `smith-machine-hanging-knee-tuck`, `landmine-sit-up`, `weighted-forearm-plank`, `weighted-sit-up` |
| 40 | carry/twist | `dead-hang`, `cable-half-kneeling-high-to-low-wood-chopper`, `cable-half-kneeling-low-to-high-wood-chopper`, `cable-half-kneeling-wood-chopper`, `cable-kneeling-wood-chopper`, `cable-pallof-press-rotation`, `cable-side-bend`, `cable-standing-low-to-high-wood-chopper`, `cable-woodchopper` |
| 41 | carry/twist | `dumbbell-half-kneeling-wood-chopper`, `dumbbell-kneeling-wood-chopper`, `dumbbell-overhead-side-bend`, `dumbbell-side-bend`, `dumbbell-wood-chopper`, `kettlebell-single-arm-farmers-march`, `kettlebell-single-arm-farmers-walk`, `kettlebell-walking-farmers-march`, `kettlebell-wood-chopper`, `plate-overhead-carry`, `plate-pinch-grip-farmers-carry` |
| 42 | core | `barbell-sit-up`, `ab-wheel-rollout`, `bird-dog`, `captains-chair-leg-raise`, `crunch`, `dead-bug`, `hand-plank`, `hand-side-plank`, `hanging-knee-raises`, `hanging-l-sit` |
| 43 | core | `hollow-body-hold`, `plank-up-down`, `cable-kneeling-oblique-crunch`, `cable-kneeling-pallof-press`, `cable-oblique-pushdown`, `cable-pallof-press`, `cable-standing-crunch`, `dumbbell-crunch` |
| 44 | core | `dumbbell-elbow-side-plank`, `dumbbell-hand-side-plank`, `dumbbell-hollow-hold`, `dumbbell-side-plank-up-down`, `dumbbell-sit-up`, `dumbbell-suitcase-crunch`, `kettlebell-hollow-hold`, `landmine-hollow-hold`, `plate-hollow-hold`, `eccentric-dragon-flag` |
| 45 | hinge | `stiff-leg-deadlift`, `sumo-deadlift`, `trap-bar-deficit-deadlift`, `trap-bar-romanian-deadlift`, `trap-bar-single-leg-deadlift`, `trap-bar-staggered-romanian-deadlift`, `back-extension`, `single-leg-dumbbell-rdl` |
| 46 | hinge | `kettlebell-half-kneeling-goblet-romanian-deadlift`, `kettlebell-half-kneeling-romanian-deadlift`, `kettlebell-romanian-deadlift`, `kettlebell-single-arm-swing`, `kettlebell-single-leg-deadlift`, `kettlebell-spinal-jefferson-curl`, `kettlebell-staggered-deadlift`, `kettlebell-staggered-deadlift-single`, `kettlebell-staggered-swing` |
| 47 | hinge | `kettlebell-swing`, `kettlebell-swing-double`, `machine-reverse-hyperextension`, `smith-machine-romanian-deadlift`, `smith-machine-staggered-deadlift`, `smith-machine-sumo-romanian-deadlift`, `landmine-romanian-deadlift`, `landmine-single-leg-romanian-deadlift` |
| 48 | hinge | `landmine-staggered-romanian-deadlift`, `landmine-sumo-deadlift`, `plate-deadlift`, `plate-good-morning`, `plate-good-morning-anterior`, `plate-pinch-grip-deadlift`, `plate-single-leg-deadlift`, `plate-single-leg-pinch-grip-deadlift`, `plate-staggered-deadlift`, `plate-staggered-pinch-grip-deadlift` |
| 49 | hip thrust/bridge | `single-leg-glute-bridge`, `kettlebell-hip-thrust`, `kettlebell-single-leg-glute-bridge`, `kettlebell-single-leg-hip-thrust`, `machine-hip-thrust`, `smith-machine-hip-thrust`, `smith-machine-single-leg-hip-thrust`, `landmine-hip-thrust`, `landmine-single-leg-hip-thrust`, `plate-glute-bridge-to-chest-press` |
| 50 | jump/conditioning, lunge/step-up | `alternating-jump-lunge`, `jumping-mountain-climber`, `jump-rope`, `trap-bar-reverse-lunge`, `trap-bar-split-squat`, `plate-deficit-lunge`, `step-up-knee-drive`, `bulgarian-split-squat` |
| 51 | lunge/step-up | `kettlebell-lateral-lunge-single`, `kettlebell-reverse-lunge`, `kettlebell-single-arm-forward-lunge`, `kettlebell-single-arm-front-rack-forward-lunge`, `kettlebell-single-arm-front-rack-reverse-lunge`, `kettlebell-single-arm-front-rack-step-up`, `kettlebell-single-arm-front-rack-step-up-knee-drive`, `kettlebell-single-arm-reverse-lunge` |
| 52 | lunge/step-up | `kettlebell-single-arm-step-up-balance`, `kettlebell-single-arm-step-up-knee-drive`, `smith-machine-reverse-lunge`, `smith-machine-split-squat`, `landmine-goblet-curtsy-lunge`, `landmine-goblet-step-up`, `plate-forward-lunge`, `plate-reverse-lunge` |
| 53 | squat | `trap-bar-squat`, `sumo-squat-hold`, `wall-sit`, `machine-goblet-sissy-squat`, `kettlebell-heels-up-goblet-squat`, `kettlebell-kickstand-squat`, `machine-horizontal-leg-press`, `machine-horizontal-sissy-leg-press`, `machine-single-leg-leg-press`, `machine-sissy-squat`, `pendulum-squat`, `smith-machine-narrow-stance-squat` |
| 54 | squat, other | `smith-machine-sissy-squat`, `smith-machine-squat`, `vertical-leg-press`, `landmine-goblet-cossack-squat`, `landmine-hack-squat`, `landmine-squat`, `plate-overhead-squat`, `plate-squat`, `plate-squat-hold`, `plate-reach` |
| 55 | pulldown/pull-up | `l-sit-chin-up`, `l-sit-pull-up`, `scapular-pull-ups`, `machine-assisted-chin-up`, `machine-assisted-narrow-pull-up`, `machine-assisted-neutral-chin-up`, `machine-assisted-pull-up`, `machine-plate-loaded-pulldown`, `reverse-grip-pulldown`, `single-arm-lat-pulldown`, `smith-machine-assisted-pull-up`, `weighted-chin-ups` |
| 56 | pulldown/pull-up, row | `weighted-pull-ups`, `pendlay-row`, `underhand-inverted-row`, `wide-grip-cable-row`, `kettlebell-rear-delt-row`, `kettlebell-rear-delt-row-double`, `kettlebell-row`, `kettlebell-row-single`, `kettlebell-single-arm-pendlay-row`, `kettlebell-single-arm-rear-delt-row`, `kettlebell-single-arm-row`, `kettlebell-single-arm-row-on-bench` |
| 57 | row | `kettlebell-upright-row`, `kettlebell-upright-row-single`, `machine-chest-supported-t-bar-row`, `machine-high-row`, `machine-plate-loaded-low-row`, `machine-plate-loaded-row`, `machine-plate-loaded-seal-row`, `machine-rear-deltoid-row` |
| 58 | row | `machine-underhand-row`, `smith-machine-inverted-row`, `smith-machine-overhand-row`, `smith-machine-underhand-row`, `smith-machine-upright-row`, `t-bar-row`, `landmine-rear-delt-row`, `plate-pinch-grip-row`, `yates-row` |
| 59 | dip, press | `machine-assisted-dip`, `machine-dips`, `barbell-overhead-press`, `barbell-seated-shoulder-press`, `incline-barbell-chest-press`, `pike-push-ups`, `decline-dumbbell-press`, `dumbbell-single-arm-press`, `neutral-grip-dumbbell-press` |
| 60 | press | `kettlebell-guillotine-bench-press`, `kettlebell-high-incline-bench-press`, `kettlebell-incline-bench-press`, `kettlebell-incline-guillotine-bench-press`, `kettlebell-larsen-press`, `kettlebell-seated-overhead-press`, `kettlebell-single-arm-chest-press`, `kettlebell-single-arm-floor-press`, `kettlebell-single-arm-high-incline-chest-press`, `kettlebell-single-arm-incline-chest-press`, `kettlebell-single-arm-larsen-press`, `kettlebell-single-arm-press` |
| 61 | press | `kettlebell-z-press`, `machine-chest-press`, `machine-neutral-overhead-press`, `machine-plate-loaded-decline-chest-press`, `machine-plate-loaded-incline-chest-press`, `plate-loaded-shoulder-press`, `smith-machine-bench-press`, `smith-machine-close-grip-bench-press`, `smith-machine-guillotine-bench-press` |
| 62 | press | `smith-machine-incline-press`, `smith-machine-shoulder-press`, `landmine-half-kneeling-single-arm-overhead-press`, `landmine-kneeling-overhead-press`, `landmine-press`, `landmine-seated-overhead-press`, `landmine-seated-single-arm-overhead-press`, `landmine-single-arm-chest-press` |
| 63 | press, push-up | `landmine-single-arm-overhead-press`, `knee-push-ups`, `leg-raised-push-up`, `plate-deficit-push-up`, `push-ups`, `wide-grip-push-ups`, `smith-machine-push-up`, `weighted-push-ups` |
| 64 | hinge | `barbell-block-conventional-deadlift`, `barbell-deadlift`, `barbell-deficit-conventional-deadlift`, `barbell-good-morning`, `barbell-jefferson-deadlift`, `barbell-low-bar-good-morning`, `barbell-reverse-deadlift`, `barbell-single-leg-deadlift`, `barbell-spinal-jefferson-curl`, `barbell-staggered-deadlift`, `barbell-suitcase-deadlift`, `barbell-zercher-good-morning` |
| 65 | hinge | `ez-bar-romanian-deadlift`, `rack-pull`, `bodyweight-good-morning`, `bodyweight-single-leg-deadlift`, `cable-bar-staggered-romanian-deadlift`, `cable-elevated-deadlift`, `cable-pull-through`, `cable-zercher-good-morning` |
| 66 | hinge | `dumbbell-cross-body-romanian-deadlift`, `dumbbell-goblet-good-morning`, `dumbbell-half-kneeling-goblet-romanian-deadlift`, `dumbbell-half-kneeling-romanian-deadlift`, `dumbbell-single-leg-single-arm-deadlift`, `dumbbell-spinal-jefferson-curl`, `dumbbell-staggered-deadlift`, `dumbbell-sumo-deadlift` |
| 67 | hinge | `dumbbell-swing`, `kettlebell-conventional-deadlift-double`, `kettlebell-deadlift-single`, `kettlebell-full-swing`, `kettlebell-goblet-good-morning`, `kettlebell-suitcase-deadlift`, `kettlebell-sumo-deadlift`, `45-degree-hip-extension-machine` |
| 68 | hip thrust/bridge | `b-stance-barbell-hip-thrust`, `barbell-feet-elevated-figure-four-glute-bridge`, `barbell-feet-elevated-glute-bridge`, `barbell-feet-elevated-single-leg-glute-bridge`, `barbell-feet-elevated-staggered-glute-bridge`, `barbell-figure-four-heels-elevated-hip-thrust`, `barbell-figure-four-hip-thrust`, `barbell-glute-bridge`, `barbell-heels-elevated-hip-thrust`, `barbell-single-leg-heels-elevated-hip-thrust`, `barbell-single-leg-hip-thrust` |
| 69 | hip thrust/bridge | `bodyweight-feet-elevated-figure-four-glute-bridge`, `bodyweight-feet-elevated-glute-bridge`, `bodyweight-feet-elevated-single-leg-glute-bridge`, `bodyweight-feet-elevated-staggered-glute-bridge`, `bodyweight-figure-four-heels-elevated-hip-thrust`, `bodyweight-heels-elevated-hip-thrust`, `bodyweight-single-leg-heels-elevated-hip-thrust`, `frog-pump`, `glute-bridge` |
| 70 | hip thrust/bridge | `dumbbell-feet-elevated-figure-four-glute-bridge`, `dumbbell-feet-elevated-glute-bridge`, `dumbbell-feet-elevated-single-leg-glute-bridge`, `dumbbell-feet-elevated-staggered-glute-bridge`, `dumbbell-figure-four-glute-bridge`, `dumbbell-figure-four-heels-elevated-hip-thrust`, `dumbbell-figure-four-hip-thrust`, `dumbbell-glute-bridge` |
| 71 | hip thrust/bridge | `dumbbell-heels-elevated-hip-thrust`, `dumbbell-hip-thrust`, `dumbbell-single-leg-glute-bridge`, `dumbbell-single-leg-heels-elevated-hip-thrust`, `dumbbell-single-leg-hip-thrust`, `dumbbell-staggered-glute-bridge`, `dumbbell-staggered-hip-thrust`, `kettlebell-figure-four-hip-thrust`, `kettlebell-glute-bridge` |
| 72 | jump/conditioning | `box-jump`, `burpee`, `depth-jump`, `in-and-out-jump-squat`, `jump-squat`, `lateral-lunge-jump`, `plank-jack`, `seated-box-jump`, `single-leg-box-jump` |
| 73 | lunge/step-up | `barbell-bulgarian-split-squat`, `barbell-curtsy-deficit-lunge`, `barbell-curtsy-lunge`, `barbell-deficit-lunge`, `barbell-front-rack-deficit-lunge`, `barbell-front-rack-step-up`, `barbell-front-rack-step-up-knee-drive`, `barbell-reverse-lunge`, `barbell-side-step-up`, `barbell-split-squat`, `barbell-step-up`, `barbell-step-up-knee-drive` |
| 74 | lunge/step-up | `barbell-zercher-deficit-lunge`, `bodyweight-deficit-reverse-lunge`, `bodyweight-forward-lunge`, `bodyweight-reverse-lunge`, `bodyweight-reverse-step-up`, `bodyweight-split-squat`, `bodyweight-step-down`, `cable-belt-split-squat`, `cable-split-squat` |
| 75 | lunge/step-up | `curtsy-lunge`, `dumbbell-assisted-bulgarian-split-squat`, `dumbbell-curtsy-deficit-lunge`, `dumbbell-deficit-reverse-lunge`, `dumbbell-front-rack-curtsy-deficit-lunge`, `dumbbell-front-rack-deficit-reverse-lunge`, `dumbbell-front-rack-step-up`, `dumbbell-front-rack-step-up-knee-drive`, `dumbbell-goblet-bulgarian-split-squat` |
| 76 | lunge/step-up | `dumbbell-goblet-curtsy-deficit-lunge`, `dumbbell-goblet-curtsy-lunge`, `dumbbell-goblet-deficit-reverse-lunge`, `dumbbell-goblet-forward-lunge`, `dumbbell-goblet-lateral-lunge`, `dumbbell-goblet-reverse-lunge`, `dumbbell-goblet-side-step-up`, `dumbbell-goblet-split-squat`, `dumbbell-goblet-step-up`, `dumbbell-lateral-lunge-reach` |
| 77 | lunge/step-up | `dumbbell-reverse-lunge`, `dumbbell-side-step-up`, `dumbbell-single-arm-front-rack-step-up`, `dumbbell-single-arm-front-rack-step-up-knee-drive`, `dumbbell-single-arm-step-up`, `dumbbell-single-arm-step-up-knee-drive`, `dumbbell-split-squat`, `dumbbell-step-up`, `dumbbell-step-up-knee-drive`, `walking-lunge` |
| 78 | lunge/step-up | `kettlebell-assisted-bulgarian-split-squat`, `kettlebell-deficit-reverse-lunge`, `kettlebell-forward-lunge-double`, `kettlebell-front-rack-curtsy-lunge-double`, `kettlebell-front-rack-deficit-reverse-lunge`, `kettlebell-front-rack-forward-lunge-double`, `kettlebell-front-rack-lateral-lunge-double`, `kettlebell-front-rack-reverse-lunge-double`, `kettlebell-front-rack-single-arm-lateral-lunge`, `kettlebell-front-rack-step-up`, `kettlebell-front-rack-step-up-knee-drive`, `kettlebell-lateral-lunge` |
| 79 | lunge/step-up | `kettlebell-single-arm-curtsy-lunge`, `kettlebell-step-up`, `kettlebell-step-up-double`, `landmine-alternating-lunge-to-chest-press`, `landmine-curtsy-lunge`, `landmine-lunge`, `landmine-lunge-to-overhead-press`, `landmine-split-squat`, `plate-curtsy-lunge`, `plate-overhead-walking-lunge` |
| 80 | squat | `barbell-cossack-squat`, `barbell-front-squat`, `barbell-front-squat-bodybuilding`, `barbell-heels-up-back-squat`, `barbell-heels-up-front-squat`, `barbell-kickstand-squat`, `barbell-landmine-sissy-squat`, `barbell-low-bar-squat`, `barbell-zercher-squat`, `ez-bar-zercher-squat` |
| 81 | squat | `bodyweight-assisted-sissy-squat`, `bodyweight-heels-up-squat`, `bodyweight-kickstand-squat`, `bodyweight-single-leg-squat`, `bodyweight-skater-squat`, `pop-squat`, `cable-belt-squat`, `cable-goblet-squat` |
| 82 | squat | `dumbbell-box-squat`, `dumbbell-cossack-squat`, `dumbbell-front-rack-cossack-squat`, `dumbbell-front-squat`, `dumbbell-goblet-cossack-squat`, `dumbbell-heels-up-narrow-goblet-squat`, `dumbbell-kickstand-squat`, `dumbbell-offset-squat`, `dumbbell-overhead-squat`, `dumbbell-sumo-squat`, `goblet-squat`, `heel-elevated-dumbbell-squat` |
| 83 | squat | `kettlebell-box-squat`, `kettlebell-cossack-squat`, `kettlebell-front-rack-cossack-squat`, `kettlebell-front-rack-squat`, `kettlebell-goblet-cossack-squat`, `kettlebell-goblet-squat`, `belt-squat`, `hack-squat`, `box-squat`, `landmine-cossack-squat` |
| 84 | other, pulldown/pull-up | `cable-pull-around`, `dumbbell-service-exercise`, `plate-halo`, `chin-ups`, `gironda-chin-up`, `cable-kneeling-bilateral-pull-in`, `cable-pull-in`, `cable-single-arm-lat-prayer`, `cable-standing-bilateral-pull-in` |
| 85 | row | `barbell-high-pull`, `barbell-meadows-row`, `barbell-supinated-pendlay-row`, `barbell-upright-row`, `ez-bar-upright-row`, `inverted-row`, `cable-archer-row`, `cable-bilateral-cross-upright-row` |
| 86 | row | `cable-kayak-row`, `cable-rope-kneeling-face-pull`, `cable-row-bar-standing-row`, `cable-seated-rope-face-pull`, `cable-single-arm-face-pull`, `cable-single-arm-neutral-grip-row`, `cable-single-arm-rear-delt-row`, `cable-single-arm-underhand-grip-row`, `cable-standing-single-arm-cross-rear-delt-row`, `cable-supinating-row`, `cable-upright-row` |
| 87 | row | `chest-supported-dumbbell-row`, `dumbbell-knee-lawnmower-row`, `dumbbell-kneeling-single-arm-row`, `dumbbell-laying-row`, `dumbbell-pendlay-row`, `dumbbell-rear-delt-row`, `dumbbell-row-bilateral`, `dumbbell-seated-rear-delt-row`, `dumbbell-single-arm-pendlay-row` |
| 88 | row | `dumbbell-single-arm-rear-delt-row`, `dumbbell-single-arm-row-knee`, `dumbbell-single-arm-upright-row`, `dumbbell-supinated-row`, `dumbbell-upright-row`, `incline-dumbbell-row`, `kroc-row`, `kettlebell-gorilla-row`, `chest-supported-machine-row` |
| 89 | dip, press | `bench-dips`, `chest-dips`, `barbell-behind-the-neck-press`, `barbell-behind-the-neck-seated-overhead-press`, `barbell-bradford-press`, `barbell-decline-close-grip-bench-press`, `barbell-floor-press`, `barbell-guillotine-high-incline-bench-press` |
| 90 | press | `barbell-guillotine-incline-bench-press`, `barbell-high-incline-bench-press`, `barbell-hooklying-bench-press`, `barbell-jm-press`, `barbell-larsen-bench-press`, `barbell-reverse-grip-bench-press`, `decline-barbell-bench-press`, `ez-bar-cuban-press`, `ez-bar-overhead-press` |
| 91 | press | `elevated-pike-press`, `cable-bench-press`, `cable-braced-single-arm-chest-press`, `cable-chest-press`, `cable-decline-bench-press`, `cable-decline-press-around`, `cable-decline-single-arm-bench-press`, `cable-incline-bench-press` |
| 92 | press | `cable-incline-press-around`, `cable-overhead-press`, `cable-single-arm-bench-press`, `cable-single-arm-incline-bench-press`, `cable-standing-decline-chest-press`, `cable-standing-incline-chest-press`, `cable-standing-single-arm-chest-press`, `cable-standing-single-arm-incline-chest-press`, `cable-standing-svend-press` |
| 93 | press | `arnold-press`, `dumbbell-close-grip-floor-press`, `dumbbell-cuban-press`, `dumbbell-decline-guillotine-bench-press`, `dumbbell-decline-neutral-bench-press`, `dumbbell-decline-single-arm-bench-press`, `dumbbell-decline-squeeze-press`, `dumbbell-floor-press`, `dumbbell-guillotine-bench-press`, `dumbbell-guillotine-incline-bench-press`, `dumbbell-half-kneeling-overhead-press` |
| 94 | press | `dumbbell-half-kneeling-single-arm-overhead-press`, `dumbbell-high-incline-bench-press`, `dumbbell-larsen-press`, `dumbbell-neutral-high-incline-bench-press`, `dumbbell-neutral-incline-bench-press`, `dumbbell-neutral-overhead-press`, `dumbbell-neutral-seated-overhead-press`, `dumbbell-overhead-press`, `dumbbell-reverse-grip-bench-press`, `dumbbell-seated-arnold-press`, `dumbbell-seated-single-arm-arnold-press` |
| 95 | press | `dumbbell-seated-y-press`, `dumbbell-single-arm-arnold-press`, `dumbbell-single-arm-chest-press`, `dumbbell-single-arm-high-incline-chest-press`, `dumbbell-single-arm-incline-chest-press`, `dumbbell-single-arm-larsen-press`, `dumbbell-single-arm-neutral-overhead-press`, `dumbbell-single-arm-overhead-press`, `dumbbell-single-arm-z-press`, `dumbbell-squeeze-press`, `dumbbell-y-press`, `dumbbell-z-press` |
| 96 | press | `kettlebell-bench-press`, `kettlebell-bottoms-up-overhead-press`, `kettlebell-bottoms-up-single-arm-overhead-press`, `kettlebell-chest-press-single`, `kettlebell-floor-press`, `kettlebell-kneeling-bottoms-up-overhead-press`, `kettlebell-single-arm-z-press`, `landmine-single-arm-staggered-overhead-press` |
| 97 | push-up | `clapping-push-up`, `close-grip-push-ups`, `decline-push-ups`, `diamond-push-ups`, `explosive-push-up`, `hand-release-push-ups`, `incline-push-up`, `dumbbell-elevated-push-up`, `kettlebell-walkover-push-up` |
| 98 | hinge, jump/conditioning, lunge/step-up | `cable-bar-romanian-deadlift`, `cable-single-leg-deadlift`, `hand-plank-jack`, `inchworm`, `barbell-forward-lunge`, `barbell-lateral-lunge`, `bodyweight-lateral-lunge`, `landmine-goblet-lateral-lunge` |
| 99 | lunge/step-up, squat, row, press | `landmine-lateral-lunge`, `plate-goblet-deficit-reverse-lunge`, `plate-lateral-lunge`, `bodyweight-squat`, `cable-zercher-squat`, `dumbbell-high-pull`, `barbell-z-press`, `machine-shoulder-press` |
| 100 | carry/twist | `barbell-landmine-side-bend`, `barbell-suitcase-carry`, `russian-twist`, `windshield-wiper`, `dumbbell-feet-down-russian-twist`, `dumbbell-long-lever-russian-twist`, `dumbbell-russian-twist`, `farmers-carry`, `kettlebell-farmers-carry` |
| 101 | carry/twist | `kettlebell-farmers-march`, `kettlebell-russian-twist`, `landmine-kneeling-twist`, `landmine-oblique-twist`, `landmine-russian-twist`, `plate-car-driver`, `plate-pinch-grip-side-bend`, `plate-russian-twist`, `plate-standing-twist`, `plate-wood-chopper` |
| 102 | core, hinge, jump/conditioning | `alternating-heel-touch`, `bicycle-crunch`, `scissor-kick`, `kettlebell-alternating-swing`, `butt-kick`, `elbow-plank-mountain-climber`, `mountain-climbers`, `slalom-mountain-climber` |
| 103 | lunge/step-up, row | `barbell-walking-lunge`, `dumbbell-alternating-forward-lunge`, `dumbbell-alternating-lateral-lunge`, `dumbbell-alternating-reverse-lunge`, `dumbbell-goblet-alternating-curtsy-lunge`, `kettlebell-alternating-curtsy-lunge`, `kettlebell-alternating-forward-lunge`, `kettlebell-alternating-lateral-lunge`, `kettlebell-alternating-reverse-lunge`, `dumbbell-alternating-pendlay-row`, `kettlebell-alternating-row` |
| 104 | row, press, fly | `plate-alternating-deadstop-row`, `dumbbell-alternating-arnold-press`, `dumbbell-alternating-overhead-press`, `dumbbell-alternating-single-arm-press`, `dumbbell-alternating-z-press`, `dumbbell-decline-alternating-single-arm-press`, `dumbbell-neutral-alternating-overhead-press`, `kettlebell-alternating-z-press`, `landmine-alternating-single-arm-press`, `landmine-kneeling-alternating-overhead-press`, `landmine-seated-alternating-overhead-press`, `dumbbell-alternating-rear-delt-fly` |
| 105 | combined/complex | `barbell-clean-and-jerk`, `barbell-clean-and-press`, `kettlebell-windmill`, `kettlebell-windmill-bottom-hand`, `plate-glute-bridge-to-pullover`, `plate-squat-hold-curl`, `plate-squat-hold-reach`, `plate-squat-reach` |
| 106 | combined/complex | `barbell-hang-clean-and-press`, `barbell-muscle-snatch`, `barbell-power-snatch`, `barbell-push-press`, `barbell-snatch`, `barbell-snatch-grip-deadlift`, `barbell-snatch-grip-high-pull`, `barbell-snatch-grip-romanian-deadlift`, `barbell-split-jerk`, `barbell-thruster`, `cable-kneeling-pallof-press-to-wood-chopper`, `cable-leaning-single-arm-skullover` |
| 107 | combined/complex | `cable-push-pull`, `cable-thruster`, `dumbbell-clean-and-press`, `dumbbell-hang-clean-and-press`, `dumbbell-high-incline-skullover`, `dumbbell-incline-skullover`, `dumbbell-push-press`, `dumbbell-single-arm-clean-and-press`, `dumbbell-single-arm-hang-clean-and-press`, `dumbbell-single-arm-push-press`, `dumbbell-single-arm-thruster`, `dumbbell-six-way-lateral-raise` |
| 108 | combined/complex | `dumbbell-thruster`, `kettlebell-clean-and-jerk`, `kettlebell-clean-and-press`, `kettlebell-hang-clean-and-jerk`, `kettlebell-hang-clean-and-press`, `kettlebell-hang-squat-clean-and-jerk`, `kettlebell-push-press`, `kettlebell-single-arm-clean-and-jerk` |
| 109 | combined/complex | `kettlebell-single-arm-clean-and-press`, `kettlebell-single-arm-hang-clean-and-jerk`, `kettlebell-single-arm-hang-clean-and-press`, `kettlebell-single-arm-push-press`, `kettlebell-single-arm-snatch`, `kettlebell-single-arm-thruster`, `kettlebell-snatch-double`, `kettlebell-squat-clean-and-jerk` |
| 110 | combined/complex | `kettlebell-thruster`, `landmine-lunge-rotate-to-press`, `landmine-rotational-lift-to-press`, `landmine-single-arm-push-press`, `landmine-snatch`, `landmine-split-jerk`, `landmine-thruster`, `plate-clean` |
| 111 | combined/complex | `plate-clean-and-press`, `plate-reverse-lunge-twist`, `plate-thruster`, `dumbbell-alternating-single-arm-thruster`, `dumbbell-plank-pull-through`, `dumbbell-renegade-row`, `kettlebell-alternating-single-arm-thruster`, `landmine-alternating-lunge-and-twist` |
