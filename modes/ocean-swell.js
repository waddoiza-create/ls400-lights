// name: Ocean swell
// about: Rolling waves with white foam on the crests and light shimmering in the water, under a dusk sky.

var t = 0

function beforeRender(delta) {
  t += delta
}

function render(index, x, y) {
  var X = px(index) / 300
  var surface = 0.42 + 0.17 * sin(X * 2.1 - t * 1.3) + 0.07 * sin(X * 5.3 + t * 2.1) + 0.06 * noise(X, t * 0.4, 2)
  var depth = y - surface
  if (depth < 0) {                      // above the water
    hsv(0.7 - y * 0.12, 0.75, 0.03 + 0.05 * (1 - y))
    return
  }
  var foam = clamp(1 - depth * 7, 0, 1)
  var shimmer = 0.5 + 0.5 * noise(X * 3, y * 4 - t * 0.7, t * 0.6)
  var deep = clamp(1 - depth * 1.3, 0.25, 1)
  hsv(0.56 - depth * 0.08 + shimmer * 0.03, 1 - foam * 0.85, (0.1 + 0.3 * shimmer * shimmer) * deep + 0.85 * foam * foam)
}
