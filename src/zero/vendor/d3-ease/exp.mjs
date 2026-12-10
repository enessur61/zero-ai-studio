// d3-ease v3.0.1, a0919680efc6f8e667275ba1d6330bf6a4cc9301, src/exp.js (blob f3c1cf0f6df81cf9dba1d6cf56fc2bf720013884).
// BSD-3-Clause; see public/licenses/d3-ease-BSD-3-Clause.txt.
// ZERO: original source; ESM import extension adapted to .mjs.
import {tpmt} from "./math.mjs";

export function expIn(t) {
  return tpmt(1 - +t);
}

export function expOut(t) {
  return 1 - tpmt(t);
}

export function expInOut(t) {
  return ((t *= 2) <= 1 ? tpmt(1 - t) : 2 - tpmt(t - 1)) / 2;
}
