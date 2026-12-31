// Second original adult actor for the canal set. Coat, nape, eye line,
// jaw and fringe are posed independently around the same 1600 × 900 rig.
import {sin,cos,cl,sm,seeds} from './ink.mjs';
import {harbourLight,waterline} from './waterline.mjs';
import {atHead,atBody} from './acting.mjs';
const ink='#20182c',sepia='#552939';
const hair={
  auburn:['#261323','#401729','#792531','#ac483a','#ea7950','#ffdd92'],
  ink:['#100f21','#1a1933','#292342','#3d335c','#756385','#ffc99c'],
  lilac:['#191831','#3f285a','#674680','#996bad','#da9bcd','#ffe1c1'],
  silver:['#201b3f','#48466c','#706e95','#a9adc8','#dbdaef','#fff0bf'],
};
const fabric={
  amber:['#421e30','#803637','#c56737','#e9973b','#ffca72'],
  indigo:['#14162a','#1a2141','#293963','#4b5c8c','#909bcd'],
  lagoon:['#102334','#123742','#12606c','#388881','#8bd7ac'],
  crimson:['#280f2e','#5b1933','#a32139','#e03e42','#f67656'],
};
function uniform(p,a,palette){
 const {g,local,shape,clip,line,lin,oval}=p;
 const [deep,shade,cloth,light,trim]=palette;
 local(()=>{
   atBody(g,a);
   shape('M1031 563Q1121 495 1324 507L1464 689L1281 855L999 688Z',shade,ink,4);
   shape('M1057 458L1241 406Q1202 574 1294 647L1118 814L958 735Q1042 681 1022 535Z',
     lin(1170,471,1062,735,'#4e2439','#923d42','#d07861','#ffa779'),sepia,3.8);
   shape('M1037 483L1199 445L1240 571L1080 675L1016 653Z','#7e3647');
   line('M1198 543Q1132 604 1110 671','#9c484b',5);
   shape('M973 673L1100 736L1217 645L1353 905L1046 1171H826L925 741Z','#181930',ink,4);
   shape('M947 715L1029 756L1103 766L1055 826L959 741Z','#976d64');
   line('M985 771L1079 813L1127 765','#604448',4);
   const jacket='M889 672Q955 650 1047 692Q1150 573 1331 518L1376 620L1561 699Q1668 741 1760 1067L1767 1245H830Q847 975 928 802Z';
   shape(jacket,lin(929,691,1492,919,light,cloth,shade,deep),ink,5);
   clip(jacket,()=>{
     shape('M831 683L929 794L875 735L820 1099L892 1030L1037 745L1088 834L1118 997L1065 1245H804Z',shade);
     shape('M1112 1002Q1142 840 1312 738L1542 671L1848 818L1864 1238H1117Z',shade);
     shape('M1195 944L1270 790L1427 696L1533 708L1399 778L1297 814Z',cloth);
     shape('M1172 1035Q1337 844 1500 855Q1413 897 1348 1000L1704 962L1724 1261H1156Z',deep);
     line('M902 688L950 811L896 1031',trim,4);
     line('M1489 680Q1233 742 1170 1012',deep,8);
     line('M1487 678Q1252 741 1184 960',light,4);
     for(let i=0;i<17;i++)line('M'+(933+i*3.1)+' '+(726+i*5.6)+'l-6 2','#ffbd6b',2.2);
   });
   // The double high collar turns away from the jaw. Warm piping catches
   // the light on the seam and the old brass fastener.
   shape('M1086 861L1026 693Q1136 583 1321 517L1367 643Q1160 733 1086 861Z',lin(1020,631,1330,604,light,cloth,shade),ink,4);
   shape('M1051 727Q1141 642 1311 570L1346 641Q1185 692 1102 803Z',shade);
   shape('M1044 705L1083 794L1061 683L1181 613L1096 680L1117 758Z',light);
   line('M1031 698Q1141 590 1318 521','#ffb374',5);
   line('M1036 713Q1114 630 1324 540',trim,3);
   line('M1084 826Q1187 708 1361 628',deep,3.1);
   line('M1078 803Q1184 691 1350 618',light,2.1);
   for(const [x,y] of [[1111,717],[1291,603]]){
     oval(x,y,13,16,deep,.38,ink,2.8);
     oval(x-2,y-2,10,12,'#dc8851',.33);
     oval(x-1,y,9,10,'#7c3e42',.38);
     oval(x-6,y-9,5,2,'#fff0b0',-.59);
     line('M'+x+' '+y+'l4 -6','#e58147',3)
   }
   // Woven shoulder strap, loop and a small stamped gull.
   shape('M1366 644L1430 652Q1318 755 1283 1077L1220 1119Q1243 818 1366 644Z',lin(1325,677,1371,762,'#36242e','#684043','#342338'),ink,3.8);
   line('M1376 652Q1272 791 1256 962','#ed9d68',3);
   line('M1410 663Q1310 789 1279 958','#98514b',3);
   local(()=>{
     g.translate(1312,788);g.rotate(.328);
     shape('M-34 -12H34V15H-34Z','#df9259',ink,3.1);
     shape('M-28 -7H28V8H-28Z','#57333b',ink,2);
     line('M-30 -10H31','#ffeca2',3.3);
   });
   shape('M1388 794Q1414 785 1434 798Q1449 774 1491 776Q1458 793 1436 818Q1415 803 1388 794Z','#aabbb2',shade,2);
   line('M1391 796L1422 798','#ffdda3',2.3);
 });
}
function look(p,a){
 const {g,local,shape,clip,line,oval,lin,rad,glow}=p;
 const {blink,gaze,surprise,focus,smile}=a;
 const upper=383-(48+29*surprise-19*focus)*blink;
 const far=375+10*focus-9*surprise;
 const lower=400+12*surprise-4*focus;
 const top='M842 404 Q865 '+upper+' 904 '+upper+' Q939 '+upper+' 968 '+far;
 const bottom=' Q923 '+(lower+8)+' 873 '+lower+' L842 404Z';
 const lift=28*surprise-23*focus+8*smile;
 local(()=>{
   g.translate(0,-lift);
   shape('M831 314Q838 303 850 301L906 280Q951 264 1008 305L968 295L976 301Q940 286 914 298L851 322L840 323Z','#3c2130','#301b2b',2.5);
   line('M879 296Q940 259 982 292','#844031',2.2);
   line('M828 315L847 309M836 322L861 313','#7d3a3b',2.1);
 });
 if(blink>.14){
  const lid=top+bottom;
  shape(lid,lin(874,342,879,404,'#a16b70','#fccead','#fff6db'),sepia,2.3);
  clip(lid,()=>{
    const x=878+31*(1-gaze)-6*focus,y=371+24*(1-gaze)+4*focus;
    oval(x,y,28,40,lin(x,y-38,x,y+34,'#100e23','#152335','#196064','#64bbb0','#f6e68e'),.14,ink,4);
    for(let i=0;i<18;i++){
      const t=i*.35;
      line('M'+[x+14*sin(t),y+23*cos(t)]+'l'+[9*sin(t),12*cos(t)],i%3?'#3ca29a':'#ffe998',1.57)
    }
    oval(x,y,16,26,rad(x,y,22,'#100c20','#162139'),.11);
    shape(top+'L990 305L820 300L820 410Z','#1d153877');
    harbourLight(p,a,x,y);
    oval(x-9,y-14,7.4,6.1,'#fffae5',-.32);
    oval(x-16,y-10,3.7,3.8,'#fffefa');oval(x+11,y+17,3.1,2.1,'#c1fff4');
    oval(x+19,y-9,1.9,3.1,'#fff6dc');
    glow(x-11,y-13,24,'#feac758c');
  });
  line('M857 '+(upper+12)+' Q903 '+(upper-31)+' 963 '+(far-11),'#7a3a47',2.4);
  line('M876 '+(lower+4)+'Q896 '+(lower+11)+' 924 '+(lower-1),'#c87461',2);
  line('M888 '+(lower+11)+'l19 -2','#ffdda3',3);
 }
 shape(top+' Q981 '+(far-2)+' 991 '+(far-14)+' Q984 '+(far+8)+' 962 '+(far+6)+' Q936 '+(upper+13)+' 904 '+(upper+11)+' Q869 '+(upper+8)+' 842 408Z','#24172a');
 line(top,'#24172a',2.5);
 waterline(p,a,lower+7);
 if(blink<.21)line('M841 404Q904 414 961 383','#2a1825',4.8);
 line('M945 399l12 -7M938 403l9 -3','#60303a',1.7)
}
function profile(p,a){
 const {g,local,shape,line,clip,glow,oval,rad,lin}=p;
 const jaw=13*a.mouth,open=32*a.mouth,w=a.lipWidth??1;
 const edge='M1201 190C1064 87 816 135 806 266Q789 307 814 343Q825 371 812 394L745 474Q736 486 757 492L792 509L795 532Q793 541 805 544L'+[811+open*.4,545+open]+'Q795 '+(555+open)+' 809 '+(565+open)+'L835 '+(621+jaw)+'Q844 '+(658+jaw)+' 882 '+(654+jaw)+'L1013 '+(598+jaw)+'L1155 501Q1237 444 1201 190Z';
 shape(edge,lin(839,286,1079,573,'#ffdbab','#ffc69f','#f4ac89','#e08064','#ad5d5c'),sepia,3.8);
 clip(edge,()=>{
   shape('M757 182L1241 129L1209 501L1013 623L843 687Q966 595 1022 523L1061 439L1008 452Q1031 385 989 299L983 333L949 231L884 299L889 265L858 292L841 260L818 300Z',lin(889,264,1117,421,'#da8367','#bc6059','#843c4c'));
   shape('M740 373Q809 424 831 374Q823 423 791 469L828 490L800 519L727 499Z','#e78665');
   shape('M753 485L794 490Q810 492 822 484L792 511Z','#c36254');
   shape('M791 503L809 515Q792 537 835 541L806 563L789 577Z','#cd6960');
   shape('M786 551L811 '+(545+open)+'L854 '+(545+open)+'L834 '+(560+open)+'L860 '+(570+open)+'L814 '+(592+open)+'Z','#da795e');
   shape('M789 267Q808 354 835 361Q840 378 813 424L760 478L790 501L731 494Z','#ffebac');
   shape('M795 516L810 537L808 '+(557+open)+'L854 '+(640+jaw)+'L883 '+(657+jaw)+'L808 669Z','#ffcd88');
   glow(817,414,140,'#ff9b5873');glow(932,493,91,'#ef5d4a63',.58,'source-over');
   line('M765 456L792 425','#fff4bd',4.4);
   line('M838 614Q855 660 893 642','#ffdb9c',3)
 });
 line('M808 490Q819 481 832 492','#7e3a42',2.4);
 oval(823,489,6,2.2,'#9b4546',.18);
 line('M997 452l-9 10 M990 447l-12 11 M979 448l-8 9','#ae5c58',1.25);
 oval(881,463,3.1,2.2,'#ffedcb');oval(890,461,2,1.5,'#ffdeae');
 const end=804+73*w,corner=542-10*a.smile+3*a.focus;
 const top='M800 542Q'+[819+10*w,546-a.mouth*4]+' '+[end,corner];
 if(open>1.3){
   const hole=top+'Q'+[end-12*w,corner+open*.78]+' '+[810+open*.4,545+open]+'Z';
   shape(hole,lin(836,540,838,545+open,'#40152b','#813241','#b45454'),sepia,1.8);
   clip(hole,()=>{
     shape('M802 '+(546+open)+'q15 -17 54 -4l-5 10Z','#dd776f');
     if(w>.69)shape('M797 534L'+[end,corner]+'Q849 550 799 '+(544+5*a.mouth)+'Z','#ffebd4');
   })
 }
 line(top,'#582136',3.1);
 line('M'+[end-3,corner+1]+'l9 -3','#94474c',1.84);
 line('M'+[815+open*.42,554+open]+'l15 -2','#ffe8ae',3.1);
 line('M831 '+(566+open)+'l13 -2','#c46158',3);
 line('M894 '+(655+jaw)+'L976 '+(615+jaw),sepia,2.4);
 look(p,a);
 // Ear, inner helix, and the obsidian earring.
 shape('M1086 416C1126 378 1184 361 1184 407Q1181 456 1138 483Q1115 541 1086 507L1079 487',lin(1096,411,1167,472,'#ffb083','#df8468','#ffac76'),sepia,3.4);
 shape('M1098 441Q1125 380 1166 404L1147 433L1136 417L1120 460Q1093 480 1107 488Z','#9a4146');
 line('M1110 420Q1148 384 1171 407M1146 429Q1161 452 1114 481','#833347',2.4);
 line('M1088 475L1107 466','#ffdba2',3.1);
 oval(1103,499,9,10,'#161931',.2,sepia,1.9);oval(1100,494,4.6,2.6,'#76ded3',-.38);
}
function fringe(p,a,palette){
 const {g,local,shape,line,oval,clip,glow,lin}=p;
 const [deep,shade,base,light,rim,sun]=palette;
 const f=a.f,tip=a.wind(f-2)*.34,u=a.wind(f-9)*.35,v=a.wind(f-4)*.43;
 const cap='M764 301Q769 209 822 145L771 181Q810 105 926 87L871 66Q931 54 1000 68L975 29L1061 52Q1103 17 1185 21L1149 50Q1268 27 1349 101L1299 99Q1373 130 1406 213L1371 186L1436 284L1391 257L1418 334L1370 317L1389 421L1344 388L1358 476L1320 447L1296 521L1248 486L1262 558L1201 503L1193 539L1140 487Q1203 420 1173 395Q1153 375 1092 435L1065 471L1069 395L1031 444L1027 352L999 383L976 282L961 311L935 223Q877 264 854 285L849 233L784 319L800 272Z';
 shape(cap,lin(843,49,1338,462,light,base,shade,deep),ink,4.6);
 clip(cap,()=>{
  shape('M730 248Q932 88 1077 98L1041 117L1108 106Q1263 135 1411 354L1320 144L1217 81L1048 38L819 79Z',light);
  shape('M906 221Q1001 142 1102 171L1060 171L1097 227L1006 175L1050 318L1004 260L1015 356L976 295Z',shade);
  shape('M1044 209L1140 278L1112 246L1222 344L1211 308L1293 383L1394 354L1433 473L1308 590L1043 468Z',deep);
  shape('M807 208L858 168L850 183L947 123L934 145L982 117L964 166L895 189L921 165L852 211L866 191Z',rim);
  shape('M1093 109L1158 110L1146 105L1214 128L1196 112L1276 140L1248 117L1308 151L1243 136L1264 157Z',rim);
  for(let i=0;i<6;i++)line('M'+[1050+i*18,148+i%2*9]+'q111 -7 202 142',i%2?shade:light,2.2);
  line('M821 157Q877 100 1028 87M1053 63L1162 30M1128 77Q1185 48 1291 75',sun,3);
  line('M786 229Q834 134 923 127M962 168Q995 148 1052 144',rim,4);
  line('M1123 326Q1160 334 1218 400M1305 276L1385 351',base,2.4);
 });
 shape('M919 137Q822 153 '+[775+tip,324-tip]+'Q849 237 898 210L'+[866+u,306-u]+'Q914 270 944 176Z',lin(839,156,913,287,base,shade),ink,3.1);
 shape('M941 118Q893 164 '+[935+tip,287-tip]+'L964 190L'+[988+v,322-v]+'Q1028 221 985 156L1012 175Q993 143 941 118Z',lin(932,124,982,302,light,base,shade),ink,3);
 shape('M827 196L909 144L873 197L887 173L847 213L846 199L804 242Z',rim);
 shape('M947 148L968 157L980 174L966 166L963 176Z',rim);
 line('M943 119Q916 180 '+[935+tip,266-tip],rim,2.8);
 line('M873 164Q793 207 '+[757+v,323-v],ink,2.1);
 line('M1304 444Q1281 499 '+[1290+tip,561-u],shade,2.3);
 line('M987 68Q947 7 '+[867+v,51-u]+'M991 68Q975 20 '+[1007+u,6+tip],base,3);
 glow(813,258,209,'#ff743e44');
 const rand=seeds(487);
 for(let i=0;i<14;i++){
   const x=rand(991,1308),y=rand(92,299),r=rand(.8,2.6);
   oval(x,y,r*1.6,r*2.15,shade,-.35);
   oval(x-.52*r,y-r,r,.65*r,'#fff2c7',-.53);
 }
}
export function lookout(p,a,actor){
 const {g,local}=p;
 const palette=hair[actor.hair];
 local(()=>{atHead(g,a);p.shape('M1055 248L1324 284L1293 472L1312 556L1266 529L1279 588L1226 566L1222 601L1170 507Z',palette[0],ink,4)});
 uniform(p,a,fabric[actor.coat]);
 local(()=>{atHead(g,a);profile(p,a);fringe(p,a,palette)});
}
