type Vec3 = [number,number,number];
type Vec2 = [number,number];
export interface ActorBodyFrame { lean: number; crouch: number; leftHand: Vec3; rightHand: Vec3; leftFoot: Vec3; rightFoot: Vec3; }
export function actorBodyAt(context: string, progress: number, action: string, amplitude?: number): ActorBodyFrame | undefined;
export function solveMotionLimb(start: Vec3, target: Vec3, pole: Vec3, upper: number, lower: number): {joint: Vec3; end: Vec3} | undefined;
export function motionLimb2d(start: Vec2, target: Vec2, pole: Vec2, offset: Vec3, amount: number, upper: number, lower: number): {joint: Vec2; end: Vec2} | undefined;
export function actorPhonemeAt(context: string, progress: number, amplitude: number): {width: number; opening: number} | undefined;
