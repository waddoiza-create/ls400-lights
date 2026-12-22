# LS400 scripted show modes

Each `.js` file in this folder is one show mode for the LS400 taillights. When the control page
(https://waddoiza-create.github.io/ls400-lights/) connects to the car, it compiles every mode listed in
`index.json` and sends any new or changed ones to the ESP32 over Bluetooth. The ESP32 keeps them in
flash, so they keep working without the phone. They appear after the 18 built-in modes: the first
one listed is mode 18, the next 19, and so on.

## Adding or changing a mode

1. Add `your-mode.js` to this folder (or edit one). File names: lower case, digits, `-` or `_`.
2. Add the file name to `index.json`. The order there is the order of the modes on the car.
   Taking a name out of `index.json` removes that mode from the car at the next sync.
3. Wait for GitHub Pages to publish (about a minute; the Actions tab shows it). GitHub's cache can
   serve the old copy for up to 10 minutes.
4. Open the page. Its mode list shows the new mode with a live preview, and any mistake shows
   under the list with the file name and line number. Connect, and the mode goes to the car.
   **Check GitHub** under the mode list reloads the folder without reloading the page.

The firmware only needs flashing once, with the `LS400_Show_Scripts` sketch.

## A mode

```js
// name: Aurora
// gas: no
// about: one line about it (optional)

var drift = 0                       // top-level code runs once when the mode starts

function beforeRender(delta) {      // once per frame; delta = seconds since the last frame
  drift += delta * 0.1
}

function render(index, x, y) {      // once per light, every frame
  hsv(drift + x, 1, 1)              // set this light's colour
}
```

* `// name:` is what the mode list shows, up to 24 characters.
* `// gas: yes` makes it a driving mode: the page shows the gas pedal, turn signals and brake
  controls, the ESP32's BOOT button becomes the gas pedal, and auto-cycle skips it.
* `render` must set the colour with `hsv()` or `rgb()`. A light it doesn't set stays off.
* Time and `delta` follow the page's speed slider. Brightness and the current limit are applied
  after the script, so always work in full 0 to 1 colour.

### What `render` gets

| | |
|---|---|
| `index` | 0 to 953, the light's place in the wiring: LH outer (270), LH inner (216), RH inner (198), RH outer (270) |
| `x` | 0 to 1 along the effect mapping the page has selected (**Mapping** buttons) |
| `y` | the row: 0 is the top row, 1 the bottom row, in steps of 1/8 |

`x` by mapping, seen from behind the car:

* **Whole rear**: 0 at the far left, 1 at the far right, across all four panels.
* **Mirrored**: 0 next to the licence plate, 1 at the outer edge of the car, on both sides.
* **Each panel**: 0 at each panel's outboard end, 1 at its inboard end.

## The language

Scripts are a small part of JavaScript, like Pixelblaze patterns. Every value is a number (a 32-bit
float on the car).

* `var`, `let`, `const`; `function` declarations at the top level; `if` / `else`, `for`, `while`,
  `do ... while`, `break`, `continue`, `return`; `? :`, `&&`, `||`, `!`.
* `+ - * / % **`, comparisons, `& | ^ ~ << >> >>>`, `++ --`, `+= -= *= /= %=` and the rest.
* `true` is 1 and `false` is 0. A name you assign without declaring it becomes a top-level variable.
* Arrays of numbers: `array(n)`, `new Array(n)` or `[1, 2, 3]`, only at the top level (memory is set
  aside once). `a[i]`, `a[i] = v`, `a.length`. Arrays can hold other arrays: `grid[r] = array(30)`.
  Reading outside an array gives 0; writing outside it does nothing.
* `Math.sin`, `Math.floor`, `Math.PI` and the other common `Math` names work too.
* Not supported: text strings, objects, arrow functions or functions inside functions, `switch`,
  classes. Semicolons are optional.

## Built-in functions

**Maths**: `sin cos tan asin acos atan atan2(y, x) sqrt abs floor ceil round trunc fract sign`
`min(a, b, ...) max(a, b, ...) pow exp log log2 hypot(a, b[, c])`, `clamp(v, lo = 0, hi = 1)`,
`mix(a, b, t)` (also `lerp`), `smoothstep(e0, e1, v)`, `mod(a, b)` (always positive).

**Waves and time**: `wave(v)` (sine, 0 to 1 to 0 over one unit), `triangle(v)`,
`square(v, duty = 0.5)`, `time(interval)` (a 0 to 1 sawtooth that repeats every 65.536 × interval
seconds, like Pixelblaze), `now()` (seconds since the mode started), `random(n = 1)` (0 up to n),
`noise(x, y = 0, z = 0)` (smooth Perlin noise, about -1 to 1).

**Colour**: `hsv(h, s, v)` (hue wraps, so 0 and 1 are both red) and `rgb(r, g, b)`, each 0 to 1.

**Where a light is** (pass the index):

| | |
|---|---|
| `panel(i)` | 0 LH outer, 1 LH inner, 2 RH inner, 3 RH outer |
| `row(i)` | 0 (top) to 8 (bottom) |
| `col(i)` | 0 to 106, left to right across the whole rear |
| `pcol(i)`, `pcols(i)` | column inside its panel counted from the outboard end, and how many the panel has (30, 24, 23, 30) |
| `band(i)` | 0 top three rows, 1 middle three (the turn-signal band), 2 bottom three |
| `side(i)` | 0 left, 1 right |
| `outward(i)` | 0 at the plate to 1 at the outer edge of the car |
| `ring(i)` | 0 to 1 around its panel's border, or -1 for lights inside the border |
| `px(i)`, `py(i)` | position in mm: x from the car's centre line (left is negative, about -875 to 875), y down from the top row (6.5 to 122.5) |
| `mapx(i)` | the `x` that `render` gets for that light |
| `mapping()` | 0 whole rear, 1 mirrored, 2 each panel |

The RH inner panel has a cutout for the trunk lock at its inboard top corner (row 0 columns 2 to 6,
row 1 columns 3 to 6), so it has 198 lights. Columns are 13 mm apart, rows 13 mm with a 6 mm gap
after rows 2 and 5.

**The car** (from the page's drive controls or the ESP32's BOOT button): `rpm()` (700 idle, 6,000
redline, 7,500 limiter; also the constants `IDLE`, `REDLINE`, `LIMITER`), `throttle()` 0 to 1,
`brake() left() right() hazard() lights() reverse()` (1 when on), `blink()` (1 during the lit part of
each 0.75 s turn-signal flash), `pop()` (1 at each limiter fuel cut, fading fast).

**Constants**: `PI`, `TAU` (2π), `E`, `pixelCount` (954).

## Limits

* Arrays: 6,144 numbers in all (one per light is 954). Up to 256 top-level variables, 64 per function,
  31 functions, and 12 KB once compiled (most modes are well under 1 KB).
* Functions can call each other 22 deep.
* A loop that runs past about a million steps in one frame stops the mode. The car then goes back to
  mode 0 and the page shows why.
* Up to 32 scripted modes.
* `render` runs 954 times a frame on the ESP32, so keep it light. Do the work that's the same for every
  light once in `beforeRender`. A simple mode runs at 60 frames a second; a heavy one slows the frame rate.

## Testing without the car

The page previews every mode as soon as it loads, in the mode list and in the 3D view, with the same
engine rules as the ESP32. The page and the ESP32 run the same bytecode checks, so a mode that previews
correctly runs the same on the car.
