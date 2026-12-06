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
// Selected groups from tweenjs/tween.js v25.0.0 src/Easing.ts.
export type EasingFunction = (amount: number) => number

export type EasingFunctionGroup = {
	In: EasingFunction
	Out: EasingFunction
	InOut: EasingFunction
}

export const Easing = Object.freeze({
	Cubic: Object.freeze(<EasingFunctionGroup>{
		In(amount: number): number {
			return amount * amount * amount
		},
		Out(amount: number): number {
			return --amount * amount * amount + 1
		},
		InOut(amount: number): number {
			if ((amount *= 2) < 1) {
				return 0.5 * amount * amount * amount
			}
			return 0.5 * ((amount -= 2) * amount * amount + 2)
		},
	}),

	Sinusoidal: Object.freeze(<EasingFunctionGroup>{
		In(amount: number): number {
			return 1 - Math.sin(((1.0 - amount) * Math.PI) / 2)
		},
		Out(amount: number): number {
			return Math.sin((amount * Math.PI) / 2)
		},
		InOut(amount: number): number {
			return 0.5 * (1 - Math.sin(Math.PI * (0.5 - amount)))
		},
	}),
})
