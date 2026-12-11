/*! The MIT License

Copyright (c) 2010-2012 Tween.js authors.

Easing equations Copyright (c) 2001 Robert Penner http://robertpenner.com/easing/

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
// Selected Linear and CatmullRom functions from tweenjs/tween.js v25.0.0 src/Interpolation.ts.
/**
 *
 */
export type InterpolationFunction = (v: number[], k: number) => number

/**
 *
 */
const Interpolation = {
	Linear: function (v: number[], k: number): number {
		const m = v.length - 1
		const f = m * k
		const i = Math.floor(f)
		const fn = Interpolation.Utils.Linear

		if (k < 0) {
			return fn(v[0], v[1], f)
		}

		if (k > 1) {
			return fn(v[m], v[m - 1], m - f)
		}

		return fn(v[i], v[i + 1 > m ? m : i + 1], f - i)
	},

	CatmullRom: function (v: number[], k: number): number {
		const m = v.length - 1
		let f = m * k
		let i = Math.floor(f)
		const fn = Interpolation.Utils.CatmullRom

		if (v[0] === v[m]) {
			if (k < 0) {
				i = Math.floor((f = m * (1 + k)))
			}

			return fn(v[(i - 1 + m) % m], v[i], v[(i + 1) % m], v[(i + 2) % m], f - i)
		} else {
			if (k < 0) {
				return v[0] - (fn(v[0], v[0], v[1], v[1], -f) - v[0])
			}

			if (k > 1) {
				return v[m] - (fn(v[m], v[m], v[m - 1], v[m - 1], f - m) - v[m])
			}

			return fn(v[i ? i - 1 : 0], v[i], v[m < i + 1 ? m : i + 1], v[m < i + 2 ? m : i + 2], f - i)
		}
	},

	Utils: {
		Linear: function (p0: number, p1: number, t: number): number {
			return (p1 - p0) * t + p0
		},
		CatmullRom: function (p0: number, p1: number, p2: number, p3: number, t: number): number {
			const v0 = (p2 - p0) * 0.5
			const v1 = (p3 - p1) * 0.5
			const t2 = t * t
			const t3 = t * t2

			return (2 * p1 - 2 * p2 + v0 + v1) * t3 + (-3 * p1 + 3 * p2 - 2 * v0 - v1) * t2 + v0 * t + p1
		},
	},
}

export default Interpolation
