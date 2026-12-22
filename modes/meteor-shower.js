// name: Meteor shower
// about: White-hot meteors with fading orange tails streak across, one lane per row.
// In mirrored mapping they fly outward from the plate on both sides.

var pos = array(9), speed = array(9), tint = array(9)
for (var r = 0; r < 9; r++) {
  pos[r] = -random(1.5)
  speed[r] = 0.45 + random(0.9)
}
var TAIL = 0.4

function beforeRender(delta) {
  for (var r = 0; r < 9; r++) {
    pos[r] += speed[r] * delta
    if (pos[r] > 1 + TAIL) {           // off the end: wait a moment, then come round again
      pos[r] = -random(1.2)
      speed[r] = 0.45 + random(0.9)
      tint[r] = random(0.1)
    }
  }
}

function render(index, x, y) {
  var r = row(index)
  var d = pos[r] - x                   // how far behind the head this light is
  if (d < 0 || d > TAIL) {
    if (random(1) < 0.0006) rgb(0.25, 0.25, 0.3)   // the odd faint star
    return
  }
  var k = 1 - d / TAIL
  if (d < 0.015) rgb(1, 0.95, 0.85)
  else hsv(0.02 + tint[r] + (1 - k) * 0.03, 0.55 + 0.45 * (1 - k), k * k * k)
}
