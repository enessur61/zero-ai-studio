// d3-ease v3.0.1, a0919680efc6f8e667275ba1d6330bf6a4cc9301, src/cubic.js (blob bad3a7caad3720303622ffb800f303545ecf710b).
// BSD-3-Clause; see public/licenses/d3-ease-BSD-3-Clause.txt. Original source unchanged.
export function cubicIn(t) {
  return t * t * t;
}

export function cubicOut(t) {
  return --t * t * t + 1;
}

export function cubicInOut(t) {
  return ((t *= 2) <= 1 ? t * t * t : (t -= 2) * t * t + 2) / 2;
}
