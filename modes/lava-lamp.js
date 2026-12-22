// name: Lava lamp
// about: Soft round blobs of molten red and orange rising and merging.
// Uses the lights' real positions in mm, so the blobs stay round on every mapping.

var t = 0

function beforeRender(delta) {
  t += delta * 0.22
}

function render(index, x, y) {
  var u = px(index) / 240, v = py(index) / 70
  var n = noise(u, v + t, t * 0.5) + 0.55 * noise(u * 2.2, v * 2.2 + t * 1.6, 9.5)
  var blob = smoothstep(0.02, 0.22, n)
  hsv(0.96 + blob * 0.09 + n * 0.03, 1 - blob * 0.2, 0.06 + 0.94 * blob)
}
