// d3-ease v3.0.1, a0919680efc6f8e667275ba1d6330bf6a4cc9301, src/sin.js (blob d8e09b8ea08913cb3f895af2d5a7e84b7fb81ba5).
// BSD-3-Clause; see public/licenses/d3-ease-BSD-3-Clause.txt. Original source unchanged.
var pi = Math.PI,
    halfPi = pi / 2;

export function sinIn(t) {
  return (+t === 1) ? 1 : 1 - Math.cos(t * halfPi);
}

export function sinOut(t) {
  return Math.sin(t * halfPi);
}

export function sinInOut(t) {
  return (1 - Math.cos(pi * t)) / 2;
}
