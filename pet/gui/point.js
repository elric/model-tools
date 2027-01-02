// Where the ring, the bubble and the pig go for one answer. Pure, so it can be tested without a screen.
const RING = 7, GAP = 8, EDGE = 8, BUBBLE_W = 260, BUBBLE_H = 80, ARROW_W = 22, ARROW_H = 14

const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi))
const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y

// `area` is the usable part of the display. `pig` is null when he can't stand nearby without covering something.
function layout(box, area, size) {
  const ring = { x: box.x - RING, y: box.y - RING, w: box.w + RING * 2, h: box.h + RING * 2 }
  const mid = ring.x + ring.w / 2
  // macOS pushes windows out of the menu bar, so a ring there would land on the wrong thing. An arrow under it points up instead.
  const arrow = ring.y < area.y && box.y + box.h / 2 < area.y
    ? { x: clamp(mid - ARROW_W / 2, area.x, area.x + area.w - ARROW_W), y: area.y, w: ARROW_W, h: ARROW_H } : null
  if (!arrow && ring.y < area.y) { ring.h -= area.y - ring.y; ring.y = area.y }
  const shown = arrow || ring
  const below = arrow ? arrow.y + arrow.h : ring.y + ring.h + GAP, above = ring.y - GAP - BUBBLE_H, floor = area.y + area.h
  const under = below + BUBBLE_H <= floor || above < area.y
  const bubble = {
    x: clamp(mid - BUBBLE_W / 2, area.x + EDGE, area.x + area.w - BUBBLE_W - EDGE),
    y: clamp(under ? below : above, area.y, floor - BUBBLE_H), w: BUBBLE_W, h: BUBBLE_H
  }
  const y = under ? bubble.y : bubble.y + bubble.h - size.h
  const pig = [
    { x: bubble.x - size.w, y }, { x: bubble.x + bubble.w, y },
    { x: ring.x - size.w - GAP, y }, { x: ring.x + ring.w + GAP, y }
  ].map(p => ({ x: p.x, y: clamp(p.y, area.y, floor - size.h), ...{ w: size.w, h: size.h } }))
    .find(p => p.x >= area.x && p.x + p.w <= area.x + area.w && apart(p, shown) && apart(p, bubble))
  const x = Math.min(shown.x, bubble.x), top = Math.min(shown.y, bubble.y)
  return {
    under, ring, arrow, bubble, pig: pig ? { x: pig.x, y: pig.y } : null,
    window: { x, y: top, w: Math.max(shown.x + shown.w, bubble.x + bubble.w) - x, h: Math.max(shown.y + shown.h, bubble.y + bubble.h) - top }
  }
}

module.exports = { layout }
