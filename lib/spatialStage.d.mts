export type SpatialVec = [number, number, number];
export type SpatialFraming = 'nah' | 'halbnah' | 'total' | 'seitlich';
export type SpatialSet = 'industrie' | 'labor';
export function compileSpatialStage(text: string): { framing?: SpatialFraming; set?: SpatialSet };
export function spatialCamera(framing: SpatialFraming | undefined, eye: SpatialVec, target: SpatialVec, actorX: number, actorZ: number, action: string): { eye: SpatialVec; target: SpatialVec };
export function spatialJoint(start: SpatialVec, end: SpatialVec, legacy: SpatialVec, upper: number, lower: number): SpatialVec;
export function spatialSet(set: SpatialSet | undefined, location: string): Array<{center: SpatialVec; size: SpatialVec; color: SpatialVec}>;

export function directedSpatialCamera(context:string,baseline:{eye:SpatialVec;target:SpatialVec},x:number,z:number,action:string,progress:number,explicitFraming?:boolean):{eye:SpatialVec;target:SpatialVec};
