// A drop gathers on the mobile lower lid, detaches with the blink,
// then accelerates down a fixed path on the cheek in head coordinates.
import {cl,sm,bell,sin} from './ink.mjs';

export function tearMotion(t){
  const film=sm(.02,.31,t);
  const close=bell(t,.415,.047);
  const free=cl((t-.43)/.57);
  const travel=free*free*(1.12-.12*free);
  return {film,blink:cl(1-1.42*close),travel,
    width:1+.16*close-.11*sm(0,.35,free),
    height:.41+.59*sm(.09,.43,t)+.34*bell(t,.54,.06)+.18*travel};
}

export function harbourLight(p,a,x,y){
  if(!a.detail)return;
  const {g,local,glow,oval,line}=p;
  local(()=>{
    const r=a.detail.flash;
    g.globalAlpha=(.28+.72*r)*a.blink;
    g.translate(x+7,y-7);
    g.rotate(-.08);
    glow(0,0,17,'#ffb74fa1');
    oval(0,0,4.2,5.6,'#ffb563');
    for(let i=-1;i<=1;i++)line('M-3.1 '+(i*2.7)+'h6.2','#fff6b8',1.22);
    line('M-5 5.2h9M-2 6v5','#ffbd6d',.87);
    oval(-3,-2,1.3,1.3,'#ffffff');
    g.globalAlpha*=.61;
    for(let j=0;j<4;j++)line('M'+(-1.9+sin(j+a.f*.19)*1.6)+' '+(9+j*2.3)+'h'+(3.2-.51*j),'#fff4bf',.85);
  });
}

export function waterline(p,a,base,angle=0){
  if(!a.detail)return;
  const {g,local,line,shape,oval,glow,lin}=p;
  const {film,travel,width,height,time,flash}=a.detail;
  const x=896-11*travel+2.6*sin(travel*5.2),y=base+travel*111;
  local(()=>{
    g.globalAlpha=film;
    g.translate(896,base);
    g.save();
    g.rotate(angle);
    g.scale(1-.17*sm(.13,.7,travel),1-.4*sm(0,.39,travel));
    const wet=lin(0,-6,0,8,'#685687aa','#92daedce','#fff3cabe');
    shape('M-29 -7Q-9 1 4 -1Q20 -2 32 -7Q21 3 5 4Q-10 5 -29 -7Z',wet,'#8749526b',.57);
    line('M-22 -4Q-4 2 23 -4','#fffce9',1.15);
    oval(-15,-1,3.8,1.36,'#fffffe',.21);
    oval(18,-2,2.4,.85,'#fffada',-.3);
    oval(27,-5,1.6,.88,'#fffce2',-.24);
    g.restore();
    if(travel>.001){
      g.globalAlpha*=.89-.57*sm(.08,1,travel);
      const trail='M0 0Q5 '+travel*45+' '+(x-896)+' '+(y-base);
      line(trail,'#963d4b52',5.6);
      line(trail,'#c6ebff69',4);
      line(trail,'#fffde8cb',1.07);
    }
  });
  local(()=>{
    g.globalAlpha=film;
    g.translate(x,y+6.6);
    g.scale(width,height);
    g.rotate(.056+.12*travel);
    const tip=-6.1-6.3*sm(.005,.145,travel);
    const bead='M-5 -4Q-3 '+tip+' 0 '+tip+'Q2 '+tip+' 5 -4C11 2 6 10 0 10C-6 10 -10 3 -5 -4Z';
    g.translate(1,2.1);
    shape(bead,'#9338437e');
    g.translate(-1,-2.1);
    shape(bead,lin(0,-10,0,10,'#c3d8f638','#82bde380','#639cc5bd','#fff3c2de'),'#895255b5',.7);
    line('M-4 -4q-5 8 2 12','#fff6e3',1.22);
    line('M-1 9q6 0 7 -6','#ffeeb3',1.2);
    oval(-3.2,-1.7,1.75,2.6,'#ffffff',.42);
    oval(2.6,6.1,2,1.24,'#fff9ce',-.27);
    oval(4,-2,1.1,1,'#ffdfa1');
    glow(1,6,12,'#ffd56d70');
    g.globalAlpha=film*(.31+.52*flash+.14*sin(time*24));
    line('M-12 -2L7 -1.6M-3 -9L-3 5','#fff5dc',.59);
  });
}
