// Painted harbor and railway. The sun and old bank retain the geography
// of the previous shot. Only screen parallax depends on the lens.
import {W,H,sin,cos,seeds,sm,bell} from './ink.mjs';
import {shift,rot,add,track,mod} from './motion.mjs';


const dark='#231d38',copper='#d36c58',gold='#ffd07e';
function lens(a){
 let {f,x,y,step,j}=a,tx,ty,k,r,horizon,ox,blur;
 const t=(...pairs)=>track(f,...pairs);
 if(f< -44){
   tx=815+62*cos(f*.13);ty=682+y*3.54+25*sin(step*.5);k=3.54;
   r=-.041+.029*sin(.14*f);
   horizon=507;ox=391- (x-4750)*.087;blur=6.9;
 }else if(f< -8){
   k=t([-44,2.4],[-34,2.17],[-23,1.81],[-12,1.85],[-8,1.79]);
   tx=t([-44,1007],[-34,957],[-26,1137],[-21,1150],[-13,1214],[-8,1254]);
   ty=t([-44,811],[-36,702],[-29,742],[-23,656],[-14,691],[-8,700])+.57*(y+334)+198*bell(f,-25,6.32);
   r=t([-44,-.093],[-31,-.069],[-23,.034],[-10,.109]);
   horizon=t([-44,627],[-34,698],[-22,542],[-9,509]);ox=416-(x-1981)*.063;blur=4.5;
 }else{
   k=t([-8,1.01],[0,1.005],[7,1.08],[18,1.31],[28,1.46],[31,1.43],[35,1.17],[41,.873],[47,.925],[53,1.015],[62,1.107],[75,1.295]);
   tx=t([-8,1144],[-3,1080],[0,1086],[8,988],[17,919],[26,1004],[31,982],[38,950],[43,900],[50,828],[64,880],[75,997]);
   ty=t([-8,457],[-3,463],[0,457],[7,469],[15,484],[25,486],[31,446],[36,353],[40,326],[44,391],[48,551],[52,525],[57,481],[64,506],[75,537])+(f<0?.65*(y-runAverage(f)):0);
   r=t([-8,.012],[1,.073],[15,.085],[21,.058],[31,-.045],[36,-.061],[45,-.03],[49,.06],[56,.015],[68,-.027],[75,-.017]);
   horizon=t([-8,477],[1,537],[11,659],[22,720],[31,617],[39,390],[45,344],[51,365],[63,483],[75,545]);
   ox=273-(x+221)*.122+68*(k-1);blur=t([-8,1.43],[10,1.03],[25,2.3],[36,1.11],[47,1.31],[75,2.31]);
   const kick=bell(f,47,2);
   tx+=kick*10*sin(f*2.7);ty+=kick*10*cos(f*2.33);
 }
 const cam={k,tx,ty,r,ox,horizon,blur};
 cam.world=q=>add([tx,ty],rot([(q[0]-x)*k,(q[1]-y)*k],r));
 return cam
}
function runAverage(f){return -334-26*sm(-2,0,f)}

function water(p,a,c){
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const {phase,x,f}=a,{horizon:y,ox}=c;
 if(y>818)return;
 const seed=seeds(592);
 box(-230,y,2070,884,lin(0,y,0,981,'#88517b','#513a68','#2f3962','#132c51'));
 for(let i=0;i<204;i++){
   let base=seed(-377,1690),at=mod(base-x*.13,1800)-88,w=seed(2,34),h=seed(28,326);
   box(at,y,w,h,lin(at,y,at,y+h,seed()>.58?'#f9956460':'#281b438e','#37145500'))
 }
 const bright=ox+518*(1.32+(c.k-1)*.05);
 glow(bright,y+68,391,'#ff9348b5',1.45);
 for(let i=0;i<1270;i++){
   const depth=seed()**1.67;
   const yy=y+depth*701;
   const xx=mod(seed(-60,1680)-x*(.085+depth*.135)+5*sin(phase*.066+seed(0,7)),1910)-166;
   const light=bell(xx,bright,133+105*depth);
   const v=seed(0,1)+.19*sin(i+phase*.14),w=seed(5,42)*(depth+.46),h=seed(.45,2.5)*(.5+depth);
   if(yy>1011)continue;
   if(light+v>1.3){
     oval(xx,yy,w,h,v>.76?'#ffeb9c':'#ffb478',-.012);
     if(i%11===0&&v>.95)glow(xx,yy,w*1.72,'#ff9b56c0',.41)
   }else oval(xx,yy,w*1.03,h*1.55,v>.64?'#ff956968':v>.23?'#b482af56':'#1016338c',.002)
 }
}
function train(p,a,c){
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const {phase,x,f}=a;
 let y=c.horizon-38,offset=mod(-x*.203+176,554)-554;
 const rng=seeds(417);
 local(()=>{
  g.translate(0,y);g.rotate(-.021);
  const base=lin(0,-46,0,45,'#9b4860','#3d2754','#231c40');
  for(let i=-1;i<5;i++){
    let u=offset+i*554;
    if(u< -632||u>1932)continue;
    box(u+10,0,32,134,'#342649');box(u+7,51,7,82,'#d3706a');box(u-4,9,65,56,'#352545');
    shape('M'+(u+14)+' 48l-19 10l-39 -47h149l-54 15Z','#4b2948');
    box(u-2,128,56,6,'#513251');
    oval(u+32,135,49,3,'#e68c84');
    for(let n=0;n<6;n++)box(u+rng(-9,33),138+n*5,rng(13,52),1.25,'#281b45ad');
    let node=u+26;
    let arch='M'+node+' -3 Q'+(node+277)+' -282 '+(node+554)+' -3';
    line(arch,'#622e4c',12);line(arch,'#ad5260',8);line(arch,'#da7c65',1.9);
    for(let n=1;n<14;n++){
      const v=n/14;let yy=-3-558*v*(1-v);
      box(node+n*554/14,yy,2.5,-yy,'#7c3d56');box(node+n*554/14,yy,1,-yy,'#dc7a6a')
    }
    const lamp=(u,y)=>{
       box(u-2,y-87,3.8,87,'#46264a');
       line('M'+u+' '+(y-80)+'l19 -11h5','#673451',3.3);
       box(u+18,y-92,12,4,'#ffdf95');
       glow(u+23,y-90,26,'#ff864490')
    };
    lamp(node,-1);lamp(node+277,-1)
  }
  // Opposite-bound commuter line with lit windows and a moving headlamp.
  let trainX=590+phase*6-x*.24;
  local(()=>{
    const rng=seeds(438);
    g.translate(trainX,0);
    for(let i=0;i<7;i++){
      let u=-i*219;
      box(u-212,-46,208,46,'#371f43');
      box(u-216,-45,208,3,'#f37d57');box(u-205,-51,87,5,'#492844');
      box(u-210,-39,202,29,'#673b57');
      box(u-209,-31,195,14,'#ffe58f');
      box(u-216,-16,212,7,'#cd4741');
      box(u-209,-7,201,1,'#ff9558');
      for(let j=0;j<12;j++){
        let dx=u-209+j*17;
        box(dx,-34,3,18,'#382541');
        if(rng()<.5){oval(dx+9,-21,2.9,3.4,'#be685b');box(dx+6,-21,6,6,'#7f435b')}
        if(j%4===0)box(dx,-34,7,27,'#462745')
      }
    }
    shape('M-34 -43H-5L6 -22V-5H-36Z','#342345');
    shape('M-26 -38H-8L-1 -24H-26Z','#f98f5b');
    box(-6,-18,11,4,'#fff2b0');glow(0,-16,55,'#ff904ed0',.77);
    glow(-490,-22,278,'#ec673456',.18)
  });
  box(-200,-5,2010,35,base);box(-200,-6,2009,4,'#ffab6b');box(-200,24,2010,5,'#281b3d');
  for(let i=0;i<72;i++){
    let x=offset+28*i;
    box(x,-19,1.76,16,'#542848');
    line('M'+x+' 1l14 21l14 -21','#2c183d',3);
  }
  box(-188,-19,2010,2,'#763f56');box(-188,-20,2010,1,'#f39465');
  glow(c.ox+700,-55,310,'#ff81356b',1.22)
 });
}
function pylons(p,a,c){
  const {g,local,box,shape,poly,line,oval,lin,rad,glow}=p;
  const {f,phase,x}=a;
  const y=c.horizon,shift=mod(-x*.36+656,1370)-1370;
  for(let z=shift-1370;z<1870;z+=1370){
    local(()=>{
      g.translate(z,y+54);
      for(let k=0;k<4;k++){
        let b=-470+k*19;
        line('M0 '+b+' Q670 '+(b+151+17*k)+' 1370 '+(b-16),'#5f3559',1.42-.17*k)
      }
      if(z< -202||z>1830)return;
      box(-6,-601,14,757,'#4e3051');box(-7,-601,3,752,'#d77361');
      box(-19,-591,35,6,'#371e3b');
      for(let k=0;k<2;k++){
        let h=-493+k*72;
        box(-57,h,131,8,'#442343');
        box(-58,h,132,2,'#fe935f');
        for(let xx of [-45,-29,36,55]){
          box(xx,h-17,4,19,'#412441');box(xx-3,h-14,10,9,'#301d37');
          box(xx-3,h-14,10,3,'#cb6b61')
        }
        line('M-52 '+(h+5)+'l54 45l51 -44','#542344',4.6)
      }
      line('M-42 -405Q-24 -339 8 -336 Q34 -325 58 -364','#603151',3.2);
      line('M8 -312Q51 -296 53 -270L46 -239Q15 -211 9 -222','#422345',2.4);
      box(14,-376,40,67,'#492743');box(12,-378,46,9,'#693550');
      box(13,-379,34,2,'#ff8e5b');
      box(-55,-310,49,30,'#6a324c');box(-52,-310,4,28,'#b6554f');
      for(let i=0;i<5;i++)box(-50,-304+i*4,32,2,'#361c40');
      box(-12,-261,29,30,'#412340');box(-10,-257,26,2,'#ffb058')
    })
  }
}
function harbor(p,a,c,{backdrop,mid,plate,night}){
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const {x,f,phase}=a;
 // Optical plates at successive depths. Motion along the canal is leftwards.
 const q=1.32+(c.k-1)*.05,off=-425+.69*(c.ox-150);
 plate.box(0,0,W,H,'#543958');
 plate.g.drawImage(backdrop,off,c.horizon-q*606,W*q,H*q);
 const center=off+518*q;
 water(plate,a,{...c,ox:off});
 if(night){
   plate.local(()=>{
     plate.g.globalCompositeOperation='multiply';
     plate.box(0,c.horizon,W,H,'#4779cd');
   });
   plate.glow(center,c.horizon-158,412,'#2891ef38',1.24);
 }else plate.glow(center,c.horizon-172,292,'#ffb34e63',1.24);
 local(()=>{
   g.filter='blur('+(c.blur*.78)+'px)';
   g.drawImage(plate.c,-13,-10,1626,920)
 });
 mid.g.clearRect(0,0,W,H);
 mid.local(()=>{
   mid.g.translate(800,450);mid.g.rotate(c.r*.25);
   mid.g.translate(-800,-450);
   train(mid,a,c);
   pylons(mid,a,c)
 });
 local(()=>{
   g.filter='blur('+(c.blur*.68)+'px)';
   g.drawImage(mid.c,-6,-6,1612,912)
 });
 if(night)return {sunx:center,suny:c.horizon-397,night};
 glow(center,c.horizon-182,221,'#ff922760',1.22);
 glow(center,c.horizon-182,504,'#fd59222a',.91);
 return {sunx:center,suny:c.horizon-194};
}
export {lens,harbor};
