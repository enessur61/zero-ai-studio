// Nao's acting layer. The iris, eyelids, waterline, brow and lip contours are independent.
import {pi,sin,cos,seeds,cl,sm,brush} from './ink.mjs';
import {harbourLight,waterline} from './waterline.mjs';
const ink='#4a263a',warm='#914752',light='#fff9ce';
function eyes(p,a){
 const {g,box,shape,poly,line,oval,lin,rad,glow,clip,local}=p;
 const {blink,gaze,surprise,focus,rise,f}=a;
 let v=blink*(.78+.115*rise+.196*surprise-.096*focus);
 const il=401-44*v-3*gaze,ol=389-30*v-12*focus+5*surprise;
 const lid=1-sm(0,.82,blink);
 const p0=[848,il+19],p1=[862+5*lid,370-39*v+2*focus+67*lid],p2=[915+14*lid,374-65*v+22*focus+44*lid-17*focus*lid],p3=[971,ol];
 const top='M'+p0+'C'+p1+' '+p2+' '+p3;
 const lower='C948 '+(419-17*v-5*focus)+' 894 '+(439+7*v-15*focus*blink)+' 848 '+(il+19);
 let inner=top+lower+'Z';
 const u=882+20*(1-gaze)-6*surprise-4*focus,z=369+31*(1-gaze)+4*(1-rise)+1.4*surprise;
 const sclera=lin(900,337,900,421,'#a18295','#efc5bb','#fff0d6','#fff9da');
 // Brow, crease and catchlight under the lower lid.
 const brow=294+24*focus-16*surprise-(1-blink)*2;
 shape('M842 '+brow+' C868 '+(brow-18)+' 926 '+(278-26*surprise-12*focus)+' 980 '+(306-9*surprise-11*focus)+' Q947 '+(283-21*surprise-13*focus)+' 925 '+(286-24*surprise-15*focus)+' Q902 '+(285-18*surprise-12*focus)+' 851 '+(brow+6)+' Q844 '+(brow+6)+' 842 '+brow,'#4e2937');
 line('M847 '+(brow-3)+'Q870 '+(brow-17)+' 899 '+(brow-16),'#8f4954',1.25);
 if(focus>.2){
  line('M838 '+(brow-6)+'q-4 5-2 15','#a25453b5',1.38);
 }
 const crease=top.replace('M848','M848');
 local(()=>{
  g.translate(13,-18+7*(1-v));
  g.globalAlpha=blink*.88;
  line(crease,'#a75857',1.9)
 });
 shape('M849 '+(il+2)+' Q861 '+(il-42)+' 926 '+(il-35)+' C880 '+(il-23)+' 866 '+(il-8)+' 849 '+(il+2),'#a3585e58');
 if(blink>.07){
  shape(inner,sclera);
  clip(inner,()=>{
    const r=29.2+2.7*(1-gaze)-2.5*surprise;
    const h=46.7-3*surprise;
    oval(u,z,r,h,'#4e2f42',.048,'#432238',3.2);
    oval(u,z+1.5,r-2,h-3,lin(u,z-h,u-4,z+h,'#151931','#242643','#4d5568','#43949c','#8ad3bf','#ffeea5'),.052);
    let rng=seeds(32178);
    for(let i=0;i<37;i++){
     let t=.13+pi*rng(.01,.95),x=cos(t)*r,y=sin(t)*h,k=rng(.54,.91);
     line('M'+(u+.91*x)+' '+(z+.89*y)+' L'+(u+x*k)+' '+(z+y*k),i%4?'#23466d8a':'#d5ffc0bb',rng(.65,1.52))
    }
    oval(u-1,z-1,r*.48,h*.68,'#14223d',.02);
    oval(u-1,z-5,r*.31,h*.49,'#20192e',.02);
    oval(u-5,z+8,r*.16,h*.084,'#72bfb58e');
    line('M'+(u-r*.67)+' '+(z+h*.58)+'q'+r*.63+' '+(h*.5)+' '+(r*1.35)+' -1','#aef6dd',2.45);
    line('M'+(u-r*.53)+' '+(z+h*.68)+'q'+r*.4+' '+(h*.23)+' '+(r*.78)+' 0','#fffddb',2.65);
    local(()=>{
     // Last strip of warm kitchen lights reflected in the cornea.
     g.globalAlpha=cl(1-sm(43,79,f)*.92);
     let xx=u-r*.72,yy=z+2+4*(1-gaze);
     for(let i=0;i<4;i++){
      if(f>46+10*i)continue;
      box(xx+1,yy+i*3.1,5,1.98,'#ffc075');box(xx+8,yy+i*3.1-.7,2.4,1.68,'#ffb372')
     }
     glow(xx+3,yy+4,11,'#ff804598')
    });
    shape(top+'L990 300H838L834 434Z','#271c3c82');
    local(()=>{g.translate(0,20);shape(top+'L990 278H835L839 394Z','#3419353d')});
    oval(u-11,z-17,9.5,7.8,'#fffbd9',-.28);
    oval(u-16,z-13,5.6,4.4,'#fffef1',-.26);
    oval(u+14,z-15,2.66,3.8,'#fff6dc',.36);
    oval(u+8,z+22,4.4,2.55,'#f7ffff',-.19);
    oval(u+18,z+16,1.7,1.7,'#fff3de');
    line('M'+(u-21)+' '+(z+6)+'q-5 -14 7 -27','#fff5e3a9',1.6);
    glow(u-11,z-14,24,'#feab837e');
    glow(u+3,z+31,17,'#7ac3bd75');
    harbourLight(p,a,u,z);
  });
 }
 // Solid tapered brush at the root of the upper lashes.
 shape(top+'Q980 '+(ol+5)+' 987 '+(ol-7)+' Q974 '+(ol-1)+' 961 '+(ol-18+17*lid)+' C'+(914+14*lid)+' '+(365-61*v+22*focus+62*lid-17*focus*lid)+' 870 '+(357-34*v+90*lid)+' 848 '+(il+5+12*lid)+' L838 '+(il+2+20*lid)+' Q844 '+(il+21)+' 848 '+(il+19),'#261a2c');
 line(top,'#2d1728',2.8);
 if(blink>.5)shape('M849 '+(il+17)+' Q841 '+(il+6)+' 840 '+(il-12)+' Q848 '+(il+2)+' 861 '+(il-2)+'Z','#28192a');
 shape('M956 '+(ol-7)+'Q979 '+ol+' 997 '+(ol-18)+'Q994 '+(ol-8)+' 973 '+(ol+3)+'Z','#28192a');
 line('M974 '+(ol-3)+'q13 4 22 -6','#432034',2.05);
 if(blink>.6)line('M853 '+(il+2)+'q-7 -5-7 -13','#412339',1.91);
 if(blink>.65){
  shape('M871 '+(il-17)+' Q894 '+(il-38+6*focus)+' 914 '+(il-32+7*focus)+'Q895 '+(il-33+9*focus)+' 871 '+(il-17),'#87515f');
 }
 if(blink>.09){
  line('M971 '+ol+lower,'#773d4b8a',1.45);
  line('M954 '+(ol+17)+'q-4 7 -13 14','#482033',2.05);
  line('M943 '+(ol+33)+'l5 4','#5b3040',1.75);
  line('M949 '+(ol+28)+'l4 4.5','#602c40',1.38)
 }
 let bot=425-9*focus*blink+v*1.6-6*(1-v)+15*lid;
 if(a.detail){
   // The tear starts on the actual cubic lash line at x = 896.
   const y=.34**3*ol+3*.34**2*.66*(419-17*v-5*focus)+3*.34*.66**2*(439+7*v-15*focus*blink)+.66**3*(il+19);
   waterline(p,a,421+(y-421)*sm(.07,.82,blink),.19*blink-.08*(1-blink));
 }else{
   shape('M870 '+bot+' q24 13 54 -4 q-26 20 -54 4','#fff4ccbe');
   line('M876 '+(bot+5)+' q14 5 31 0','#cc7c75',1.15);
   oval(889,bot+3,6.1,1.5,'#fffbe6',.018);
 }
 if(blink<.32){
   shape('M840 420Q885 439 970 388Q886 444 843 427Z','#2f2031');
   line('M846 424q-6 2-9 5','#28192a',2.4);
   line('M852 429q2 2 0 6','#532638',1.63);
   line('M862 428q4 5 1 7','#532638',1.45)
 }
}
function skin(p,a){
 const {g,box,shape,poly,line,oval,lin,rad,glow,clip,local}=p;
 let {surprise,focus,blink,mouth,wind,f}=a;
 let lip=mouth*(a.lipWidth?31:17.5),jaw=mouth*(a.lipWidth?13.5:7.7);
 let profile='M1209 211 C1114 133 874 138 827 245 C815 272 816 302 826 339 C837 378 828 407 806 433 L763 482 Q754 493 769 497 L803 510 Q810 513 810 522 L808 536 Q806 543 816 545 L'+(819+lip*.48)+' '+(548+lip)+' Q806 '+(557+lip)+' 816 '+(566+lip)+' Q828 '+(576+lip)+' 829 '+(583+jaw)+' C837 '+(606+jaw)+' 828 '+(625+jaw)+' 854 '+(641+jaw)+' Q870 '+(654+jaw)+' 900 '+(644+jaw)+' Q999 '+(614+jaw)+' 1071 '+(562+jaw)+' Q1101 539 1126 504 L1246 444 Z';
 let base=lin(822,302,1078,585,'#ffddbd','#ffe0c0','#ffc09e','#ec8b77','#c26d6d');
 shape(profile,base,ink,3.5);
 clip(profile,()=>{
  // One flat shadow shape fixes the volume under the bangs and behind the jaw.
  shape('M793 230L1000 142 L1240 216 L1252 550L1060 591L888 680L827 650Q969 637 1042 536 Q1068 503 1040 474L1017 497 Q1029 437 1002 380L987 390Q992 348 961 288L961 323Q946 264 906 241 Q904 282 890 324 L885 257 Q873 287 832 307L818 342Z',lin(942,229,1076,570,'#a9575b','#cc6c63','#db826e','#cf6663'));
  shape('M757 444 Q808 447 850 369 Q841 417 815 462 L830 482L790 508L738 501Z','#faac87');
  shape('M810 484 Q790 490 770 495 L818 510 Q828 490 810 484','#df806e');
  shape('M801 566 Q839 569 859 552Q842 584 841 599L805 619Z','#f39b79');
  shape('M780 550 L800 525 Q814 536 829 549L849 548 Q828 560 812 565Z','#cc6363');
  glow(879,485,91,'#fe7876b1',.7,'source-over');
  glow(917,464,67,'#fb735e72',.57,'source-over');
  glow(894,579,72,'#fff1c75e',.64);
  for(let i=0;i<10;i++){
    let x=867+i*9.15,y=458+sin(i*.39)*4;
    line('M'+x+' '+y+'l-6 '+(7+5*cos(i*.75)),'#cb6866b8',1.27)
  }
  shape('M823 286Q824 355 848 356L839 369C839 407 799 449 780 477L776 486L793 501L721 514L740 303Z','#fff2bc');
  shape('M783 538Q813 527 818 509 Q821 524 814 541L829 551L825 561L841 603Q840 636 876 645L852 658L813 655Z','#ffde97');
  shape('M858 643Q928 637 1022 585Q970 629 874 655L850 650Z','#fa8b6d');
  glow(812,403,104,'#ffd57b82');
  line('M785 486l18-20','#fff3b7',4.4);
  line('M789 480l5-6','#ffffff',3.5)
 });
 line('M839 590Q839 621 853 '+(629+jaw),'#f18c6c',1.45);
 line('M857 '+(642+jaw)+' Q883 '+(657+jaw)+' 929 '+(634+jaw),ink,2.4);
 line('M818 496Q823 489 831 493','#85424a',1.88);
 shape('M820 493 Q825 487 835 494 L827 492 Z','#763a44');
 oval(866,473,3.9,1.75,'#ffefd4',.16);
 oval(857,470,1.87,1.3,'#fff5cd');
 oval(982,466,2.6,2.1,'#763c48');
 // In profile the far corner follows the cheek, while the near lip,
 // visible teeth and tongue meet at closure. A round vowel narrows
 // horizontally but the jaw can stay open.
 const smile=a.smile??0;
 const wide=a.lipWidth??1;
 const end=812+52*wide,top=544+focus*1.6;
 const corner=547+3.1*surprise-10.5*smile;
 const opening=lip*Math.min(1,.72+wide*.38);
 const lower=547+opening;
 const left=819+lip*.48;
 const lipline='M812 '+top+' Q'+(812+21*wide)+' '+(top+2.6)+' '+end+' '+corner;
 if(mouth>.045){
  const inner=lipline+' Q'+(end-5*wide)+' '+(corner+opening*.5)+' '+left+' '+lower+' L813 '+(top+1)+'Z';
  shape(inner,lin(812,top,end,lower,'#581932','#772840','#ae4752'),'#542539',1.8);
  clip(inner,()=>{
    if(mouth>.18)shape('M814 '+(lower+1)+'Q'+(left+4)+' '+(lower-opening*.51)+' '+(end-4)+' '+(lower-1)+'L'+end+' '+(lower+4)+'Z','#db777c');
    if(wide>.73)shape('M812 '+(top-1)+'L'+end+' '+(corner-1)+'Q'+(end-7)+' '+(corner+mouth*4)+' '+(end-11)+' '+(corner+mouth*5)+'L819 '+(top+2+4*mouth)+'Z','#ffebd4');
  });
 }
 line(lipline,'#5d2435',mouth>.045?2.3:2.9);
 line('M'+(end-3)+' '+(corner+.8)+'q4-3 9-1','#934457',1.43);
 line('M'+(left+5)+' '+(lower+9)+'l8 -2','#fff9df',2.94);
 shape('M'+(left+1)+' '+(lower+16)+'l11 -2l-7 6Z','#dd7665');
 eyes(p,a);
 // Outer ear and small amber enamel pin.
 shape('M1094 426 C1118 393 1160 372 1183 404 C1200 428 1171 468 1151 485 Q1133 503 1130 517 Q1115 541 1094 523 Q1082 515 1086 499',lin(1094,426,1156,507,'#ffb292','#cb6b67','#ffb18a'),ink,3.15);
 shape('M1100 450Q1130 395 1163 410Q1181 427 1151 448L1141 433Q1136 430 1128 442L1115 456L1127 474Q1105 485 1101 500Q1104 466 1100 450','#a64654');
 line('M1112 431Q1134 399 1162 409Q1179 418 1168 438','#8b3948',2.1);
 line('M1136 454Q1135 440 1151 440Q1161 450 1126 488','#893b44',2.14);
 line('M1095 492Q1104 482 1110 478','#ffe0a6',3);
 line('M1108 514l12 -7','#ffcf98',4);
 oval(1113,511,9.5,9.9,'#43203b',0,'#812f41',1.8);
 oval(1112,510,7.5,7.9,'#fd9d36');
 oval(1112,511,5.9,5.9,'#d94c37');
 oval(1109,507,3.7,2.4,'#fffbe1',-.7);
 line('M1115 516l2 -2','#ffbc75',1.38)
}
export {skin,eyes};
