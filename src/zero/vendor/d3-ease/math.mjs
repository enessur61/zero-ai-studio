// d3-ease v3.0.1, a0919680efc6f8e667275ba1d6330bf6a4cc9301, src/math.js (blob d342db17777210e9c239decc454308132b0974ff).
// BSD-3-Clause; see public/licenses/d3-ease-BSD-3-Clause.txt.
// ZERO: original source unchanged.
// tpmt is two power minus ten times t scaled to [0,1]
export function tpmt(x) {
  return (Math.pow(2, -10 * x) - 0.0009765625) * 1.0009775171065494;
}
