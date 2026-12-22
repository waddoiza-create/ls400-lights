// name: Aurora
// about: Curtains of green light with violet tops and a pink lower fringe, drifting and folding
// across the rear like the northern lights.

var drift = 0

function beforeRender(delta) {
  drift += delta * 0.1
}

function render(index, x, y) {
  var glow = noise(x * 2.4 - drift, drift * 0.5, 1.7)              // bright and dim stretches
  var rays = 0.55 + 0.45 * noise(x * 16 + drift * 2, 3.3, drift * 0.4)   // fine vertical streaks
  var edge = 0.6 + 0.3 * noise(x * 3 + drift * 0.8, 8.2, 0.5)       // where the curtain ends below
  var body = smoothstep(edge + 0.2, edge - 0.2, y)                  // 1 inside the curtain
  var v = clamp(glow * 1.1 + 0.6, 0, 1) * rays * body
  var h = mix(0.78, 0.36, smoothstep(0, 0.4, y))                    // violet at the top, then green
  h = mix(h, 0.93, smoothstep(edge - 0.25, edge + 0.05, y) * 0.8)   // pink along the lower edge
  hsv(h, 0.85, v)
}
