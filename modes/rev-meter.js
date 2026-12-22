// name: Rev meter
// gas: yes
// about: Each side is a segmented bar graph that fills outward from the plate with the revs:
// green, amber, then red past the redline, with a white peak marker. Turn signals and the brake still work.

var peak = 0, hold = 0, SEGS = 14

function beforeRender(delta) {
  level = clamp((rpm() - IDLE) / (LIMITER - IDLE), 0, 1)
  if (level >= peak) { peak = level; hold = 0.8 }
  else {
    hold -= delta
    if (hold < 0) peak = max(level, peak - delta * 0.6)
  }
}

function render(index, x, y) {
  var b = band(index)
  var mySignal = hazard() || (side(index) == 0 ? left() : right())
  if (b == 1 && mySignal) {
    if (blink()) rgb(1, 0.45, 0)
    return
  }
  if (brake() && b != 1) { rgb(1, 0, 0); return }
  var c = floor((abs(px(index)) - 165) / 13)   // columns out from the plate: 0 to 54
  if (c % 4 == 3) return                         // dark gap between segments
  var seg = floor(c / 4)
  var f = seg / SEGS
  if (f < level) {
    if (f < 0.55) rgb(0.1, 1, 0.15)
    else if (f < REDLINE / LIMITER - 0.06) rgb(1, 0.6, 0)
    else rgb(1, 0, 0.05)
  } else if (seg == floor(peak * SEGS - 0.001)) rgb(1, 1, 1)
  else if (lights()) rgb(0.06, 0, 0)            // a dim tail light where the bar isn't
}
