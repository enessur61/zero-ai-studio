import {shoeLeg} from './stride.mjs';
import {body,sleeve,head,hand} from './courier.mjs';
import {bag,bird} from './mail.mjs';
function actor(p,a){
 shoeLeg(p,a.legs[1]);sleeve(p.coat,a.arms[1],a);hand(p,a.arms[1]);
 shoeLeg(p,a.legs[0]);head(p,a,true);body(p.coat,a);head(p,a,false);
 bag(p,a);
 if(a.f>=36)hand(p,a.arms[1]);
 sleeve(p.coat,a.arms[0],a);hand(p,a.arms[0]);bird(p,a);
}
export {actor};
