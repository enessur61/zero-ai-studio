type Vec3 = [number,number,number];
type Vec2 = [number,number];
export interface ActorBodyFrame { lean: number; crouch: number; leftHand: Vec3; rightHand: Vec3; leftFoot: Vec3; rightFoot: Vec3; leftElbow?: Vec3; rightElbow?: Vec3; leftKnee?: Vec3; rightKnee?: Vec3; }
export function actorBodyAt(context: string, progress: number, action: string, amplitude?: number, sceneDurationSec?: number): ActorBodyFrame | undefined;
export function solveMotionLimb(start: Vec3, target: Vec3, pole: Vec3, upper: number, lower: number): {joint: Vec3; end: Vec3} | undefined;
export function motionLimb2d(start: Vec2, target: Vec2, pole: Vec2, offset: Vec3, amount: number, upper: number, lower: number, poleOffset?: Vec3): {joint: Vec2; end: Vec2} | undefined;
export function actorPhonemeAt(context: string, progress: number, amplitude: number): {width: number; opening: number} | undefined;

export function groundContactMode(context:string,action:string):'floor'|'fixed'|undefined;
export function solveGroundedLimb(start:Vec3,target:Vec3,pole:Vec3,upper:number,lower:number,floorY:number):{joint:Vec3;end:Vec3}|undefined;
export function groundedLimb2d(start:Vec2,target:Vec2,pole:Vec2,offset:Vec3,amount:number,upper:number,lower:number,floorY:number,mode:'floor'|'fixed'|undefined,poleOffset?:Vec3):{joint:Vec2;end:Vec2}|undefined;
