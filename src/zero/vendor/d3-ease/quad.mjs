// d3-ease v3.0.1, a0919680efc6f8e667275ba1d6330bf6a4cc9301, src/quad.js (blob df65bc29c203754b2a7351e380d1a8a149df58b3).
// BSD-3-Clause; see public/licenses/d3-ease-BSD-3-Clause.txt. Original source unchanged.
export function quadIn(t) {
  return t * t;
}

export function quadOut(t) {
  return t * (2 - t);
}

export function quadInOut(t) {
  return ((t *= 2) <= 1 ? t * t : --t * (2 - t) + 1) / 2;
}
