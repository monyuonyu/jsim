// プリンエンジン本体。描画・物理・動き・音。画面のボタン類は index.html 側にある。
// 単位は m と 秒、x右 y奥 z上。
'use strict';
const PE=(()=>{
// ===== 計算の道具 =====
const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],mul=(a,s)=>[a[0]*s,a[1]*s,a[2]*s],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],len=a=>Math.hypot(a[0],a[1],a[2]),nrm=a=>{const l=len(a)||1;return[a[0]/l,a[1]/l,a[2]/l]},mad=(a,b,s)=>[a[0]+b[0]*s,a[1]+b[1]*s,a[2]+b[2]*s],clamp=(x,a,b)=>x<a?a:x>b?b:x,D2R=Math.PI/180;
const qm=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
const qa=(ax,t)=>{const s=Math.sin(t/2);return[ax[0]*s,ax[1]*s,ax[2]*s,Math.cos(t/2)]};
const qe=r=>qm(qm(qa([0,0,1],(r[2]||0)*D2R),qa([0,1,0],(r[1]||0)*D2R)),qa([1,0,0],(r[0]||0)*D2R));
const qM=q=>{const[x,y,z,w]=q;return[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]}; // 行優先
const mv=(m,v)=>[m[0]*v[0]+m[1]*v[1]+m[2]*v[2],m[3]*v[0]+m[4]*v[1]+m[5]*v[2],m[6]*v[0]+m[7]*v[1]+m[8]*v[2]],mtv=(m,v)=>[m[0]*v[0]+m[3]*v[1]+m[6]*v[2],m[1]*v[0]+m[4]*v[1]+m[7]*v[2],m[2]*v[0]+m[5]*v[1]+m[8]*v[2]];
const hex=h=>[1,3,5].map(i=>Math.pow(parseInt(h.slice(i,i+2),16)/255,2.2));

// ===== 物理：凸形状と球の剛体 =====
function hull(v,loops){const c=mul(v.reduce(add,[0,0,0]),1/v.length),f=[],dirs=[],eg=[];
  for(let l of loops){let n=nrm(cross(sub(v[l[1]],v[l[0]]),sub(v[l[2]],v[l[0]])));if(dot(n,sub(v[l[0]],c))<0){l=[...l].reverse();n=mul(n,-1)}f.push({n,l});
    l.forEach((a,i)=>{const b=l[(i+1)%l.length];if(a>b)return;const d=nrm(sub(v[b],v[a]));let k=dirs.findIndex(e=>Math.abs(dot(e,d))>.9995);if(k<0){k=dirs.length;dirs.push(d)}eg.push([a,b,k])})}
  return{v,f,dirs,eg}}
function boxHull(s){const h=mul(s,.5),v=[];for(const z of[-1,1])for(const y of[-1,1])for(const x of[-1,1])v.push([x*h[0],y*h[1],z*h[2]]);return hull(v,[[0,1,3,2],[4,5,7,6],[0,1,5,4],[2,3,7,6],[0,2,6,4],[1,3,7,5]])}
function latheHull(prof,s,K=10){ // 輪郭の外側だけを使って丸太のような凸形にする
  let p=prof.map(([r,z])=>[Math.max(r,.02),z]).sort((a,b)=>a[1]-b[1]||a[0]-b[0]);const o=[];for(const q of p){while(o.length>1){const a=o[o.length-2],b=o[o.length-1];if((b[0]-a[0])*(q[1]-a[1])-(b[1]-a[1])*(q[0]-a[0])<=1e-5)o.pop();else break}if(o.length&&Math.abs(o[o.length-1][1]-q[1])<.02){if(q[0]>o[o.length-1][0])o[o.length-1]=q;continue}o.push(q)}
  while(o.length>4){let k=1,b=1e9;for(let i=1;i<o.length-1;i++){const[a,c,d]=[o[i-1],o[i],o[i+1]],e=Math.abs((c[0]-a[0])*(d[1]-a[1])-(c[1]-a[1])*(d[0]-a[0]));if(e<b){b=e;k=i}}o.splice(k,1)}
  const v=[],l=[],n=o.length,R=[...Array(K).keys()];for(const[r,z]of o)for(const j of R){const a=(j+.5)/K*2*Math.PI;v.push([r*Math.cos(a)*s[0],r*Math.sin(a)*s[1],z*s[2]])}
  l.push(R.slice(),R.map(j=>(n-1)*K+j));for(let i=0;i<n-1;i++)for(const j of R)l.push([i*K+j,i*K+(j+1)%K,(i+1)*K+(j+1)%K,(i+1)*K+j]);return hull(v,l)}
const SHAPES={ // 形：高さ1・幅1を基準にした輪郭 [半径,高さ]
  cyl:[[0,-.5],[.47,-.5],[.5,-.47],[.5,.47],[.47,.5],[0,.5]],cone:[[0,-.5],[.49,-.5],[.5,-.48],[.02,.49],[0,.5]],
  capsule:[...Array(9).keys()].map(i=>{const a=-Math.PI/2+i/8*Math.PI/2;return[.5*Math.cos(a),-.25+.25*Math.sin(a)]}).concat([...Array(9).keys()].map(i=>{const a=i/8*Math.PI/2;return[.5*Math.cos(a),.25+.25*Math.sin(a)]})),
  vase:[[0,-.5],[.28,-.5],[.42,-.38],[.5,-.15],[.42,.12],[.24,.3],[.22,.4],[.3,.5],[.25,.49],[.17,.38],[0,.36]],mug:[[0,-.5],[.44,-.5],[.5,-.44],[.5,.48],[.48,.5],[.44,.48],[.43,-.36],[0,-.4]],
  pin:[[0,-.5],[.3,-.5],[.42,-.36],[.5,-.18],[.42,0],[.2,.2],[.17,.27],[.24,.38],[.2,.47],[0,.5]],purin:[[0,-.5],[.5,-.5],[.4,.36],[.36,.46],[.3,.5],[0,.51]]};
function makeBody(e){ // 部品の集まり → 質量・重心・慣性
  const sh=[];let M=0,com=[0,0,0];const ps=[];
  for(const p of e.parts){if(p.thin)continue;const s=p.s||[1,1,1],vol=p.k=='box'?s[0]*s[1]*s[2]:s[0]*s[1]*s[2]*.55,at=p.at||[0,0,0];M+=vol;com=mad(com,at,vol);ps.push([p,vol,at,qM(qe(p.r||[0,0,0]))])}
  if(!M)return null;com=mul(com,1/M);const m=e.mass||1,I=[0,0,0];
  for(const[p,vol,at,m3]of ps){const s=p.s||[1,1,1],w=m*vol/M,o=sub(at,com),c=[s[1]**2+s[2]**2,s[0]**2+s[2]**2,s[0]**2+s[1]**2].map(x=>w*x/12*(p.k=='box'?1:.8));for(let i=0;i<3;i++)I[i]+=c[0]*m3[i*3]**2+c[1]*m3[i*3+1]**2+c[2]*m3[i*3+2]**2+w*(dot(o,o)-o[i]*o[i]);
    if(p.k=='ball'&&Math.abs(s[0]-s[1])+Math.abs(s[0]-s[2])<.01)sh.push({c:o,r:s[0]/2});
    else{const h=p.k=='box'?boxHull(s):latheHull(p.k=='ball'?SHAPES.capsule.map(([r,z])=>[Math.sqrt(Math.max(0,.25-z*z)),z]):p.prof||SHAPES[p.k],s);const v=h.v.map(x=>add(mv(m3,x),o));sh.push({h:{v,f:h.f.map(f=>({n:mv(m3,f.n),l:f.l})),dirs:h.dirs.map(d=>mv(m3,d)),eg:h.eg}})}}
  let rad=0;for(const s of sh){if(s.h)for(const x of s.h.v)rad=Math.max(rad,len(x));else rad=Math.max(rad,len(s.c)+s.r)}
  const mov=e.body=='move';return{e,sh,com,rad,q:qe(e.r),p:null,v:[0,0,0],w:[0,0,0],im:mov?1/m:0,ii:mov&&!e.lock?I.map(x=>1/Math.max(x,1e-6)):[0,0,0],fr:e.fr??.6,re:e.re??.1,ghost:e.body=='ghost',still:0,asleep:false}}
class Physics{
  constructor(g){this.g=g;this.b=[];this.cache=new Map();this.id=1;this.touch=[]}
  add(b){b.id=this.id++;b.p=add(b.e.p,mv(qM(b.q),b.com));this.b.push(b);this.pose(b);return b}
  remove(b){this.b=this.b.filter(x=>x!==b);for(const x of this.b)this.wake(x)}
  wake(b){if(b.im){b.asleep=false;b.still=0}}
  pose(b){const m=b.m=qM(b.q),k=b.ii,I=b.I=new Array(9);for(let i=0;i<3;i++)for(let j=0;j<3;j++)I[i*3+j]=m[i*3]*k[0]*m[j*3]+m[i*3+1]*k[1]*m[j*3+1]+m[i*3+2]*k[2]*m[j*3+2];
    let lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];for(const s of b.sh){if(s.h){const h=s.h,w=s.w||(s.w={});w.v=h.v.map(x=>add(mv(m,x),b.p));w.n=h.f.map(f=>mv(m,f.n));w.d=h.dirs.map(d=>mv(m,d));let a=[1e9,1e9,1e9],z=[-1e9,-1e9,-1e9];for(const x of w.v)for(let i=0;i<3;i++){if(x[i]<a[i])a[i]=x[i];if(x[i]>z[i])z[i]=x[i]}s.lo=a;s.hi=z;s.o=mul(add(a,z),.5)}
      else{s.o=add(mv(m,s.c),b.p);s.lo=s.o.map(x=>x-s.r);s.hi=s.o.map(x=>x+s.r)}for(let i=0;i<3;i++){lo[i]=Math.min(lo[i],s.lo[i]);hi[i]=Math.max(hi[i],s.hi[i])}}for(const s of b.sh)if(s.h){s.lo=s.lo.map(x=>x-.006);s.hi=s.hi.map(x=>x+.006)}b.lo=lo.map(x=>x-.006);b.hi=hi.map(x=>x+.006)}
  ballBall(A,B){const d=sub(B.o,A.o),l=len(d);if(l>A.r+B.r)return null;const n=l>1e-6?mul(d,1/l):[0,0,1];return{n,c:[[mad(A.o,n,A.r),A.r+B.r-l]]}}
  ballHull(A,B){let bs=-1e9,bf=0;const w=B.w;for(let i=0;i<w.n.length;i++){const s=dot(w.n[i],sub(A.o,w.v[B.h.f[i].l[0]]));if(s>A.r)return null;if(s>bs){bs=s;bf=i}}
    const n=w.n[bf],l=B.h.f[bf].l;if(bs>0){let bd=1e9,bp=null,ins=true;for(let i=0;i<l.length;i++){const a=w.v[l[i]],b=w.v[l[(i+1)%l.length]],e=sub(b,a),r=sub(A.o,a);if(dot(cross(e,n),r)>0)ins=false;const t=clamp(dot(r,e)/dot(e,e),0,1),c=mad(a,e,t),d=len(sub(A.o,c));if(d<bd){bd=d;bp=c}}
      if(!ins){if(bd>A.r)return null;const m=nrm(sub(bp,A.o));return{n:m,c:[[bp,A.r-bd]]}}}
    return{n:mul(n,-1),c:[[mad(A.o,n,-bs),A.r-bs]]}} // 向きは A→B
  hullHull(A,B){const a=A.w,b=B.w,sep=(X,x,Y,y)=>{let s=-1e9,k=0;for(let i=0;i<x.n.length;i++){const n=x.n[i],d=dot(n,x.v[X.h.f[i].l[0]]);let m=1e9;for(const p of y.v){const t=n[0]*p[0]+n[1]*p[1]+n[2]*p[2];if(t<m)m=t}m-=d;if(m>s){s=m;k=i;if(s>.01)break}}return[s,k]};
    const[sa,ka]=sep(A,a,B,b);if(sa>.01)return null;const[sb,kb]=sep(B,b,A,a);if(sb>.01)return null;const cd=sub(B.o,A.o);let se=-1e9,en=null,ei,ej;
    for(let i=0;i<a.d.length;i++)for(let j=0;j<b.d.length;j++){let n=cross(a.d[i],b.d[j]);const l=len(n);if(l<.05)continue;n=mul(n,1/l);if(dot(n,cd)<0)n=mul(n,-1);let mx=-1e9,mn=1e9;for(const p of a.v){const t=n[0]*p[0]+n[1]*p[1]+n[2]*p[2];if(t>mx)mx=t}for(const p of b.v){const t=n[0]*p[0]+n[1]*p[1]+n[2]*p[2];if(t<mn)mn=t}const s=mn-mx;if(s>.01)return null;if(s>se){se=s;en=n;ei=i;ej=j}}
    if(en&&se>Math.max(sa,sb)*.9+.003){ // 辺どうし
      const pick=(X,x,k,sg)=>{let m=-1e9,r;for(const[p,q,d]of X.h.eg)if(d==k){const t=sg*dot(en,add(x.v[p],x.v[q]));if(t>m){m=t;r=[x.v[p],x.v[q]]}}return r},[p1,q1]=pick(A,a,ei,1),[p2,q2]=pick(B,b,ej,-1),u=sub(q1,p1),v=sub(q2,p2),r=sub(p1,p2),A1=dot(u,u),E=dot(v,v),F=dot(v,r),C=dot(u,r),BB=dot(u,v),D=A1*E-BB*BB,s=clamp((BB*F-C*E)/D,0,1),t=clamp((BB*s+F)/E,0,1);return{n:en,c:[[mul(add(mad(p1,u,s),mad(p2,v,t)),.5),-se]]}}
    const fl=sb>sa+.002,[X,x,k,Y,y]=fl?[B,b,kb,A,a]:[A,a,ka,B,b],n=x.n[k],L=X.h.f[k].l;let m=1e9,q=0;for(let i=0;i<y.n.length;i++){const t=dot(y.n[i],n);if(t<m){m=t;q=i}}
    let poly=Y.h.f[q].l.map(i=>y.v[i]);for(let i=0;i<L.length&&poly.length;i++){const p=x.v[L[i]],r=x.v[L[(i+1)%L.length]],pn=nrm(cross(sub(r,p),n)),d=dot(pn,p)+1e-4,o=[];for(let j=0;j<poly.length;j++){const s=poly[j],t=poly[(j+1)%poly.length],ds=dot(pn,s)-d,dt=dot(pn,t)-d;if(ds<=0)o.push(s);if((ds>0)!=(dt>0))o.push(mad(s,sub(t,s),ds/(ds-dt)))}poly=o}
    const d0=dot(n,x.v[L[0]]);let c=[];for(const p of poly){const d=d0-dot(n,p);if(d>=-.012)c.push([mad(p,n,d*.5),d])}if(!c.length)return null;
    if(c.length>4){const o=[];let i0=0;c.forEach((p,i)=>{if(p[1]>c[i0][1])i0=i});o.push(c[i0]);const far=f=>{let bi=0,bv=-1;c.forEach((p,i)=>{const v=f(p);if(v>bv){bv=v;bi=i}});o.push(c[bi])};far(p=>len(sub(p[0],o[0][0])));far(p=>len(cross(sub(p[0],o[0][0]),sub(o[1][0],o[0][0]))));const sg=dot(cross(sub(o[2][0],o[0][0]),sub(o[1][0],o[0][0])),n);far(p=>-Math.sign(sg)*dot(cross(sub(p[0],o[0][0]),sub(o[1][0],o[0][0])),n));c=[...new Set(o)]}
    return{n:fl?mul(n,-1):n,c}}
  step(dt){const G=this.g,bs=this.b,live=[];for(const b of bs){if(b.im&&!b.asleep){b.v[2]-=G*dt*(b.e.float?0:1);const k=1-.05*dt,kw=1-.6*dt;b.v=mul(b.v,k);b.w=mul(b.w,kw);const s=len(b.v);if(s>30)b.v=mul(b.v,30/s);const w=len(b.w);if(w>40)b.w=mul(b.w,40/w)}}
    const so=[...bs].sort((a,b)=>a.lo[0]-b.lo[0]),cs=[],nc=new Map();this.now=new Map();
    for(let i=0;i<so.length;i++){const a0=so[i];for(let j=i+1;j<so.length;j++){const b0=so[j];if(b0.lo[0]>a0.hi[0])break;if(a0.lo[1]>b0.hi[1]||b0.lo[1]>a0.hi[1]||a0.lo[2]>b0.hi[2]||b0.lo[2]>a0.hi[2])continue;
      const[a,b]=a0.id<b0.id?[a0,b0]:[b0,a0];if(!a.im&&!b.im&&!(a.ghost||b.ghost))continue;if((!a.im||a.asleep)&&(!b.im||b.asleep)&&!(a.ghost||b.ghost)&&len(a.v)+len(b.v)<1e-3){const o=this.cache.get(a.id+'_'+b.id);if(o)nc.set(a.id+'_'+b.id,o);const t=this.last?.get(a.id*1e5+b.id);if(t)this.now.set(a.id*1e5+b.id,t);continue}
      const pts=[];for(const s of a.sh)for(const t of b.sh){if(s.lo[0]>t.hi[0]||t.lo[0]>s.hi[0]||s.lo[1]>t.hi[1]||t.lo[1]>s.hi[1]||s.lo[2]>t.hi[2]||t.lo[2]>s.hi[2])continue;let m;if(s.h&&t.h)m=this.hullHull(s,t);else if(s.h){m=this.ballHull(t,s);if(m)m.n=mul(m.n,-1)}else if(t.h)m=this.ballHull(s,t);else m=this.ballBall(s,t);if(m)for(const[p,d]of m.c)pts.push({n:m.n,p,d})}
      if(!pts.length)continue;if(pts.some(c=>c.d>-.004))this.now.set(a.id*1e5+b.id,[a,b]);if(a.ghost||b.ghost)continue;
      for(const[x,y]of[[a,b],[b,a]])if(x.asleep&&(y.im?!y.asleep&&len(y.v)>.15:len(y.v)>.02))this.wake(x);
      const old=this.cache.get(a.id+'_'+b.id),mu=Math.sqrt(a.fr*b.fr),re=Math.max(a.re,b.re);for(const c of pts){c.a=a;c.b=b;c.mu=mu;c.re=re;c.jn=c.j1=c.j2=0;c.la=mtv(a.m,sub(c.p,a.p));if(old)for(const o of old){const d=sub(o.la,c.la);if(dot(d,d)<4e-4&&dot(o.n,c.n)>.95){c.jn=o.jn;c.j1=o.j1;c.j2=o.j2;break}}cs.push(c)}nc.set(a.id+'_'+b.id,pts)}}
    this.cache=nc;
    const K=(b,r,n)=>{if(!b.im||b.asleep)return 0;const c=cross(r,n);return b.im+dot(c,mv(b.I,c))},vel=(b,r)=>add(b.v,cross(b.w,r)),app=(b,r,j)=>{if(!b.im||b.asleep)return;b.v=mad(b.v,j,b.im);b.w=add(b.w,mv(b.I,cross(r,j)))};
    for(const c of cs){const{a,b,n}=c;c.ra=sub(c.p,a.p);c.rb=sub(c.p,b.p);c.t1=nrm(Math.abs(n[2])<.7?cross(n,[0,0,1]):cross(n,[1,0,0]));c.t2=cross(n,c.t1);c.kn=1/(K(a,c.ra,n)+K(b,c.rb,n)||1);c.k1=1/(K(a,c.ra,c.t1)+K(b,c.rb,c.t1)||1);c.k2=1/(K(a,c.ra,c.t2)+K(b,c.rb,c.t2)||1);const vn=dot(sub(vel(b,c.rb),vel(a,c.ra)),n);c.bias=c.d<0?c.d/dt:Math.min(2.5,.14/dt*Math.max(0,c.d-.003));if(vn<-.6&&c.d>-.004)c.bias=Math.max(c.bias,-vn*c.re);c.vn=vn}
    for(const c of cs){const{a,b,n}=c; // 前回の力を先に加える（速さを全部測ったあとで）
      const j=add(add(mul(n,c.jn),mul(c.t1,c.j1)),mul(c.t2,c.j2));app(a,c.ra,mul(j,-1));app(b,c.rb,j)}
    for(let it=0;it<16;it++)for(const c of cs){const{a,b,n}=c;let dv=sub(vel(b,c.rb),vel(a,c.ra));for(const[t,k,s]of[[c.t1,'k1','j1'],[c.t2,'k2','j2']]){const m=c.mu*c.jn,o=c[s];c[s]=clamp(o-dot(dv,t)*c[k],-m,m);const j=mul(t,c[s]-o);app(a,c.ra,mul(j,-1));app(b,c.rb,j)}
      dv=sub(vel(b,c.rb),vel(a,c.ra));const o=c.jn;c.jn=Math.max(0,o+(c.bias-dot(dv,n))*c.kn);const j=mul(n,c.jn-o);app(a,c.ra,mul(j,-1));app(b,c.rb,j)}
    this.contacts=cs;for(const b of bs)b.busy=false;for(const{a,b}of cs){if(a.im&&!a.asleep&&a.still<.5)b.busy=true;if(b.im&&!b.asleep&&b.still<.5)a.busy=true}
    for(const b of bs){if(b.asleep||(!b.im&&!len(b.v)&&!len(b.w)))continue;b.p=mad(b.p,b.v,dt);const w=len(b.w);if(w>1e-5){b.q=qm(qa(mul(b.w,1/w),w*dt),b.q);const l=Math.hypot(...b.q);b.q=b.q.map(x=>x/l)}
      if(b.im&&!b.e.lock){if(dot(b.v,b.v)<.004&&dot(b.w,b.w)<.02){b.still+=dt;if(b.still>.6&&!b.busy){b.asleep=true;b.v=[0,0,0];b.w=[0,0,0]}}else b.still=0}this.pose(b)}
    const ev=[];for(const[k,v]of this.now)if(!this.last?.has(k))ev.push(v);this.last=this.now;return ev}
  ray(o,d,max=1e3,skip){let best=null,bt=max;for(const b of this.b){if(b===skip||b.ghost)continue;for(const s of b.sh){let t;if(s.h){let t0=0,t1=bt,k=-1;const w=s.w;for(let i=0;i<w.n.length;i++){const n=w.n[i],e=dot(n,d),h=dot(n,sub(w.v[s.h.f[i].l[0]],o));if(Math.abs(e)<1e-9){if(h<0){t1=-1;break}}else{const q=h/e;if(e<0){if(q>t0){t0=q;k=i}}else t1=Math.min(t1,q)}if(t0>t1)break}if(t0<=t1&&t1>=0&&k>=0)t={t:t0,n:w.n[k]}}
      else{const r=sub(o,s.o),B=dot(r,d),C=dot(r,r)-s.r*s.r,D=B*B-C;if(D>0){const q=-B-Math.sqrt(D);if(q>0)t={t:q,n:nrm(sub(mad(o,d,q),s.o))}}}if(t&&t.t<bt){bt=t.t;best={t:t.t,n:t.n,b,e:b.e,p:mad(o,d,t.t)}}}}return best}
}

// ===== 音（その場で合成） =====
let ac=null;const Sound={on:true,unlock(){try{ac=ac||new(window.AudioContext||window.webkitAudioContext)();ac.resume()}catch(e){}},play(k,vol=1){if(!ac||!this.on||ac.state!='running')return;const t=ac.currentTime,g=ac.createGain();g.connect(ac.destination);
  const osc=(f0,f1,d,type='sine',v=.2,at=0)=>{const o=ac.createOscillator(),h=ac.createGain();o.type=type;o.frequency.setValueAtTime(f0,t+at);o.frequency.exponentialRampToValueAtTime(f1,t+at+d);h.gain.setValueAtTime(v*vol,t+at);h.gain.exponentialRampToValueAtTime(.0008,t+at+d);o.connect(h).connect(g);o.start(t+at);o.stop(t+at+d)};
  const noi=(d,f,v)=>{const b=ac.createBuffer(1,ac.sampleRate*d,ac.sampleRate),a=b.getChannelData(0);for(let i=0;i<a.length;i++)a[i]=(Math.random()*2-1)*(1-i/a.length)**3;const s=ac.createBufferSource(),q=ac.createBiquadFilter(),h=ac.createGain();q.type='bandpass';q.frequency.value=f;q.Q.value=1.2;h.gain.value=v*vol;s.buffer=b;s.connect(q).connect(h).connect(g);s.start()};
  ({hit:()=>{noi(.09,500+Math.random()*300,.7);osc(170,70,.09,'sine',.25)},coin:()=>{osc(990,990,.07,'triangle',.18);osc(1480,1480,.22,'triangle',.18,.07)},jump:()=>osc(260,560,.16,'triangle',.2),win:()=>[523,659,784,1047].forEach((f,i)=>osc(f,f,.3,'triangle',.16,i*.11)),lose:()=>{osc(330,110,.5,'triangle',.22)},beep:()=>osc(880,880,.1,'square',.06),throw:()=>noi(.2,900,.35),pop:()=>osc(500,900,.08,'sine',.25)}[k]||(()=>{}))()}};

// ===== 動き（ボタンで付けられる部品。scripts と同じ書き方） =====
const BEH={
 player:{n:'歩くプレイヤー',d:'スティックで歩き、ボタンで跳ぶ',p:[['speed','速さ',4],['jump','ジャンプ',5.5]],f:(s,g,o)=>({start(){g.cam={mode:'third',e:s,dist:6,pit:-.42};g.ui({jump:1})},update(dt){const[x,y]=g.dir(),k=1-Math.exp(-dt*12);s.vx+=(x*o.speed-s.vx)*k;s.vy+=(y*o.speed-s.vy)*k;if(Math.hypot(x,y)>.1)s.face(Math.atan2(y,x),dt*12);if(g.input.jump&&s.grounded){s.vz=o.jump;g.sound('jump')}g.input.jump=0;if(s.z<-12)g.lose('落ちちゃった！')}})},
 ball:{n:'転がるプレイヤー',d:'スティックで玉を転がす',p:[['power','力',9],['jump','ジャンプ',4.5]],f:(s,g,o)=>({start(){g.cam={mode:'third',e:s,dist:6.5,pit:-.55};g.ui({jump:1})},update(dt){const[x,y]=g.dir();s.wake();s.vx+=x*o.power*dt;s.vy+=y*o.power*dt;s.body.w=add(s.body.w,[-y*o.power*dt*2,x*o.power*dt*2,0]);if(g.input.jump&&s.grounded){s.vz=o.jump;g.sound('jump')}g.input.jump=0;if(s.z<-8)g.lose('落ちちゃった！')}})},
 fps:{n:'一人称で歩く',d:'物をつかんで投げられる',p:[['speed','速さ',2.6],['throw','投げる力',8]],f:(s,g,o)=>{let h=null,c0=null;const drop=()=>{if(h){h.body.ang=null;h=null}g.ui({act:'つかむ',act2:''})};return{start(){g.cam={mode:'first',e:s,h:.62};g.ui({jump:1,act:'つかむ'});g.cross=1},update(dt){const[x,y]=g.dir(),k=1-Math.exp(-dt*12);s.vx+=(x*o.speed-s.vx)*k;s.vy+=(y*o.speed-s.vy)*k;if(g.input.jump&&s.grounded)s.vz=3.6;g.input.jump=0;const e=g.view.eye,d=g.view.dir;
   if(h&&h.dead)drop();if(g.input.act){if(h){const m=h;drop();m.v=mad([s.vx,s.vy,s.vz],d,o.throw);g.sound('throw')}else{const r=g.ray(e,d,3,s);if(r&&r.e.body=='move'){h=r.e.ref;g.sound('pop');g.ui({act:'投げる',act2:'放す'})}}}if(g.input.act2&&h)drop();g.input.act=g.input.act2=0;
   if(h){h.wake();const t=mad(e,d,1.05+h.body.rad),q=sub(t,h.body.p);if(len(q)>2.2)drop();else{let v=mul(q,14);const l=len(v);if(l>9)v=mul(v,9/l);h.body.v=v;h.body.w=mul(h.body.w,.86)}}}}}},
 spin:{n:'回る',d:'その場で回り続ける',p:[['speed','速さ（度/秒）',90]],f:(s,g,o)=>({update(dt){if(s.body&&s.e.body=='fix')s.body.w=[0,0,o.speed*D2R];else if(!s.body||s.e.body=='ghost')s.turn(o.speed*dt)}})},
 patrol:{n:'行ったり来たり',d:'元の位置から往復する',p:[['dx','横 (m)',3],['dy','奥 (m)',0],['dz','上 (m)',0],['time','片道（秒）',3]],f:(s,g,o)=>{let p0;return{start(){p0=[...s.pos]},update(){const w=Math.PI/o.time,k=Math.cos(g.time*w)*-.5+.5,v=Math.sin(g.time*w)*.5*w,t=mad(p0,[o.dx,o.dy,o.dz],k);if(s.body&&s.e.body=='fix')s.body.v=add(mul([o.dx,o.dy,o.dz],v),mul(sub(t,s.pos),4));else s.pos=t}}}},
 chase:{n:'追いかける',d:'プレイヤーに近づいてくる',p:[['speed','速さ',2],['range','気づく距離',8]],f:(s,g,o)=>({update(dt){const p=g.player;if(!p)return;const d=sub(p.pos,s.pos);d[2]=0;const l=len(d);if(l<o.range&&l>.2){const v=mul(d,o.speed/l);s.wake();s.vx+=(v[0]-s.vx)*dt*6;s.vy+=(v[1]-s.vy)*dt*6;s.face(Math.atan2(d[1],d[0]),dt*6)}}})},
 coin:{n:'取るとポイント',d:'さわると消えて点が入る',p:[['point','点',1]],f:(s,g,o)=>({touch(t){if(t===g.player&&!s.dead){g.score+=o.point;g.sound('coin');s.destroy()}}})},
 goal:{n:'ゴール',d:'さわるとクリア',p:[['need','必要な点',0]],f:(s,g,o)=>({touch(t){if(t===g.player){if(g.score>=o.need)g.win('クリア！');else g.say('あと'+(o.need-g.score)+'点！')}}})},
 hurt:{n:'さわるとミス',d:'プレイヤーがさわると失敗',p:[],f:(s,g)=>({touch(t){if(t===g.player)g.lose('ミス！')}})},
 bounce:{n:'はね返す',d:'さわった物を上に飛ばす',p:[['power','力',9]],f:(s,g,o)=>({touch(t){if(t.body&&t.body.im){t.wake();t.vz=o.power;g.sound('jump')}}})},
 tapjump:{n:'タップで跳ねる',d:'押すとぴょんと跳ねる',p:[['power','力',4]],f:(s,g,o)=>({tap(){s.wake();s.vz=o.power;if(s.body)s.body.w=[Math.random()*6-3,Math.random()*6-3,Math.random()*4-2];g.sound('pop')}})},
 spawner:{n:'物を出し続ける',d:'名前で指定した物を複製する',p:[['name','出す物の名前','ボール'],['every','間隔（秒）',2],['max','最大数',20]],f:(s,g,o)=>{let t=0,l=[];return{update(dt){t+=dt;if(t>=o.every){t=0;l=l.filter(x=>!x.dead);if(l.length<o.max){const e=g.spawn(o.name,s.pos);if(e)l.push(e)}}}}}},
};

// ===== 実行中の世界 =====
class Ref{ // スクリプトから触る「物」
  constructor(g,e){this.g=g;this.e=e;e.ref=this;this.dead=false;this.q=qe(e.r);this.data={}}
  get name(){return this.e.name}get pos(){return this.body?sub(this.body.p,mv(this.body.m,this.body.com)):this.e.p}set pos(p){if(this.body){this.body.p=add(p,mv(this.body.m,this.body.com));this.g.phys.pose(this.body);this.wake()}this.e.p=[...p]}
  get x(){return this.pos[0]}get y(){return this.pos[1]}get z(){return this.pos[2]}
  get v(){return this.body?this.body.v:[0,0,0]}set v(v){if(this.body){this.body.v=[...v];this.wake()}}
  get vx(){return this.v[0]}get vy(){return this.v[1]}get vz(){return this.v[2]}set vx(a){if(this.body)this.body.v[0]=a}set vy(a){if(this.body)this.body.v[1]=a}set vz(a){if(this.body){this.body.v[2]=a;this.wake()}}
  get rot(){return this.body?this.body.q:this.q}set rot(q){if(this.body){this.body.q=q;const p=this.e.p;this.g.phys.pose(this.body)}else this.q=q}
  get yaw(){const m=qM(this.rot);return Math.atan2(m[3],m[0])}get forward(){const m=qM(this.rot);return[m[0],m[3],m[6]]}
  turn(d){this.rot=qm(qa([0,0,1],d*D2R),this.rot)}face(a,k=1){let d=a-this.yaw;d=Math.atan2(Math.sin(d),Math.cos(d));this.turn(d*Math.min(1,k)/D2R)}
  wake(){if(this.body)this.g.phys.wake(this.body)}push(x,y,z){this.wake();if(this.body)this.body.v=add(this.body.v,[x,y,z])}
  get grounded(){return(this.g.phys.contacts||[]).some(c=>(c.b===this.body&&c.n[2]>.5)||(c.a===this.body&&c.n[2]<-.5))}
  dist(o){return len(sub(o.pos||o,this.pos))}look(max=5,ang=0,h=0){const a=this.yaw+ang*D2R,r=this.g.phys.ray(add(this.pos,[0,0,h]),[Math.cos(a),Math.sin(a),0],max,this.body);return r?{dist:r.t,who:r.e.ref}:{dist:max,who:null}}
  color(c){this.e.parts.forEach(p=>p.c=c)}destroy(){this.g.kill(this)}}
class Game{
  constructor(proj,ui){this.proj=proj;this.uiFn=ui;const d=structuredClone(proj);this.set=d.set;this.time=0;this.score=0;this.input={x:0,y:0,jump:0,act:0,act2:0};this.look=[0,0];this.cam={mode:'edit'};this.view={eye:[0,0,0],dir:[0,1,0]};this.ents=[];this.runs=[];this.over=null;this.cross=0;this.phys=new Physics(d.set.g??9.8);this.tmpl={};this.err=null;this.yaw=0;this.pit=0;
    for(const e of d.ents)if(e.hide)this.tmpl[e.name]=e;for(const e of d.ents)if(!e.hide)this.make(e);this.player=this.ents.find(r=>(r.e.beh||[]).some(b=>['player','ball','fps'].includes(b.k)))||null;if(this.player){this.yaw=Math.PI/2-this.player.yaw}for(const r of[...this.runs])this.call(r,'start')}
  make(e){const r=new Ref(this,e);if(e.body!='none'){const b=makeBody(e);if(b){r.body=this.phys.add(b);b.ref=r}}this.ents.push(r);r.runs=[];for(const b of e.beh||[]){const B=BEH[b.k];if(B){const o={};for(const[k,,v]of B.p)o[k]=b[k]??v;r.runs.push(B.f(r,this,o))}}if(e.code&&e.code.trim()){const f=compile(e.code);if(f.err)this.fail(e,f.err);else try{r.runs.push(f.fn(r,this))}catch(x){this.fail(e,x.message)}}for(const u of r.runs){u.ref=r;this.runs.push(u)}return r}
  fail(e,m){if(!this.err){this.err=`${e.name}: ${m}`;this.uiFn({error:this.err})}}
  call(u,k,a){if(!u[k]||u.off||u.ref.dead)return;try{u[k](a)}catch(x){u.off=true;this.fail(u.ref.e,x.message)}}
  spawn(name,p,opt){const t=this.tmpl[name]||this.proj.ents.find(e=>e.name==name);if(!t){this.fail({name:'spawn'},`「${name}」が見つかりません`);return null}if(this.ents.length>400)return null;const e=structuredClone(t);delete e.ref;e.hide=false;if(p)e.p=[...p];Object.assign(e,opt||{});const r=this.make(e);for(const u of r.runs)this.call(u,'start');return r}
  kill(r){if(r.dead)return;r.dead=true;if(r.body)this.phys.remove(r.body);this.ents=this.ents.filter(x=>x!==r);this.runs=this.runs.filter(u=>u.ref!==r)}
  find(n){return this.ents.find(r=>r.e.name==n)||null}all(n){return this.ents.filter(r=>r.e.name.startsWith(n))}ray(o,d,m,s){return this.phys.ray(o,d,m,s&&s.body)}
  sound(k,v){Sound.play(k,v)}say(t){this.uiFn({say:String(t)})}ui(o){this.uiFn(o)}win(t){if(!this.over){this.over='win';Sound.play('win');this.uiFn({over:t||'クリア！',win:1})}}lose(t){if(!this.over){this.over='lose';Sound.play('lose');this.uiFn({over:t||'ざんねん！'})}}
  dir(){const{x,y}=this.input,l=Math.max(1,Math.hypot(x,y)),c=Math.cos(this.yaw),s=Math.sin(this.yaw);return[(x*c+y*s)/l,(-x*s+y*c)/l]}
  tap(o,d){const r=this.phys.ray(o,d);if(r)for(const u of r.e.ref.runs)this.call(u,'tap')}
  step(dt){if(this.over)return;this.time+=dt;for(const u of[...this.runs])this.call(u,'update',dt);const ev=[];for(let i=0;i<2;i++)ev.push(...this.phys.step(dt/2));
    for(const[a,b]of ev){for(const[x,y]of[[a.ref,b.ref],[b.ref,a.ref]])for(const u of x.runs)this.call(u,'touch',y);}
    let m=0;for(const c of this.phys.contacts)if(c.vn<-1.2&&-c.vn>m)m=-c.vn;if(m&&this.time-(this.ht||0)>.07){this.ht=this.time;Sound.play('hit',Math.min(1,m/7))}
    for(const r of[...this.ents])if(r.z<-40&&r!==this.player)this.kill(r)}
  camera(dt){const c=this.cam;this.yaw+=this.look[0];this.pit=clamp(this.pit+this.look[1],-1.3,1.2);this.look=[0,0];if(c.mode=='first'){const p=c.e.pos,d=[Math.sin(this.yaw)*Math.cos(this.pit),Math.cos(this.yaw)*Math.cos(this.pit),Math.sin(this.pit)];this.view={eye:add(p,[0,0,c.h]),dir:d,fov:1.15,hide:c.e}}
    else if(c.mode=='third'){const P=clamp(c.pit+this.pit*.6,-1.3,.1),d=[Math.sin(this.yaw)*Math.cos(P),Math.cos(this.yaw)*Math.cos(P),Math.sin(P)],t=add(c.e.pos,[0,0,.5]);this.ct=this.ct?this.ct.map((v,i)=>v+(t[i]-v)*(1-Math.exp(-dt*9))):t;const r=this.phys.ray(this.ct,mul(d,-1),c.dist,c.e.body),D=r&&!r.b.im?Math.max(1.2,r.t-.15):c.dist;this.cd=this.cd?this.cd+(D-this.cd)*(D<this.cd?.5:.06):D;this.view={eye:mad(this.ct,d,-this.cd),dir:d,fov:.95}}
    else this.view=null;return this.view}
}
// 文字で書かれたプログラムを関数にする（eval が禁止の環境では script タグで読み込む）
let cn=0;function compile(code){const src=`let start,update,touch,tap;{\n${code.replace(/^\s*function\s+(start|update|touch|tap)\s*\(/gm,'$1=function(')}\n}return{start,update,touch,tap}`;try{return{fn:new Function('self','g',src)}}catch(e){if(e instanceof SyntaxError)return{err:'書き方のまちがい: '+e.message}}
  let err=null;const k='__pe'+cn++,h=e=>{err=e.message;e.preventDefault()};addEventListener('error',h);const s=document.createElement('script');s.textContent=`window.${k}=function(self,g){${src}}`;document.head.append(s);s.remove();removeEventListener('error',h);return window[k]?{fn:window[k]}:{err:'書き方のまちがい: '+(err||'')}}

// ===== 描画 =====
const MATS=['plain','wood','tile','stone','metal','cloth','grass','brick','glow','marble','glass','caramel'];
const SKIES={morning:{n:'朝',sun:[-.75,.35,.5],sc:[4.6,3.5,2.3],top:[.30,.50,.86],hor:[1.05,.88,.70],gnd:[.30,.24,.18],ex:1},noon:{n:'昼',sun:[-.4,-.45,.85],sc:[4.4,4.1,3.6],top:[.20,.43,.92],hor:[.72,.86,1.0],gnd:[.30,.29,.25],ex:.95},sunset:{n:'夕方',sun:[.86,.42,.2],sc:[5.2,2.3,.9],top:[.22,.24,.52],hor:[1.25,.58,.30],gnd:[.24,.16,.15],ex:1.05},night:{n:'夜',sun:[-.4,.5,.7],sc:[.42,.52,.82],top:[.02,.035,.09],hor:[.06,.09,.17],gnd:[.03,.035,.05],ex:1.5},factory:{n:'工場',sun:[-.45,-.6,.95],sc:[3.3,3.2,3.0],top:[1.02,1.04,1.08],hor:[.92,.95,1.0],gnd:[.56,.56,.55],ex:1.12},studio:{n:'スタジオ',sun:[-.5,-.6,.8],sc:[2.6,2.55,2.45],top:[.95,.96,1.0],hor:[.80,.82,.86],gnd:[.5,.49,.47],ex:.85}};
const H=`#version 300 es
precision highp float;precision highp int;precision highp sampler3D;precision highp sampler2DShadow;precision highp sampler2D;
uniform vec3 eye,sun,sc,top,hor,gnd;
float ss(float a,float b,float x){x=clamp((x-a)/(b-a),0.,1.);return x*x*(3.-2.*x);}
float h1(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
vec3 env(vec3 d,float r){vec3 c=mix(hor,top,pow(clamp(d.z,0.,1.),.55));c=mix(c,gnd,ss(.02+r*.6,-.05-r*.6,d.z));float s=max(dot(d,sun),0.);c+=sc*(.10*pow(s,6.)+.25*pow(s,60./(1.+r*20.)));return c;}
`;
const VS=H+`layout(location=0)in vec3 a;layout(location=1)in vec3 n;
layout(location=2)in vec4 r0;layout(location=3)in vec4 r1;layout(location=4)in vec4 r2;layout(location=5)in vec4 sz;layout(location=6)in vec4 co;layout(location=7)in vec4 ms;
uniform mat4 vp;uniform float box;out vec3 P,N,L,LN;out vec4 C;flat out vec4 M;
void main(){vec3 l;if(box>.5){float b=min(sz.w,.45*min(sz.x,min(sz.y,sz.z)));l=a*sz.xyz-sign(a)*b*(1.-abs(n));LN=n;}else{l=a*sz.xyz;LN=normalize(n/sz.xyz);}
 L=l;P=vec3(dot(r0.xyz,l)+r0.w,dot(r1.xyz,l)+r1.w,dot(r2.xyz,l)+r2.w);N=vec3(dot(r0.xyz,LN),dot(r1.xyz,LN),dot(r2.xyz,LN));C=co;M=ms;gl_Position=vp*vec4(P,1);}`;
const FS=H+`in vec3 P,N,L,LN;in vec4 C;flat in vec4 M;out vec4 o;uniform sampler3D nz;uniform sampler2DShadow sh;uniform mat4 svp;uniform float tx;uniform vec4 lp[8];uniform vec3 lc[8];uniform int ln;uniform float fog;
float vn(vec3 p){vec3 f=floor(p);p-=f;p=p*p*(3.-2.*p);return texture(nz,(f+p+.5)/32.).r;}
float fbm(vec3 p){return .5*vn(p)+.27*vn(p*2.03+7.1)+.15*vn(p*4.1+3.3)+.08*vn(p*8.3+1.7);}
float px;
vec2 uvb(vec3 l,vec3 n){vec3 a=abs(n);return a.z>a.x&&a.z>a.y?l.xy:a.x>a.y?l.yz:l.xz;}
void main(){vec3 v=normalize(eye-P),n=normalize(N);if(dot(n,v)<0.)n=-n;float d=length(eye-P);px=d*.0012/max(.2,dot(n,v));vec3 al=C.rgb,l=L;float ro=C.a,me=0.,hh=0.,gl=0.,alp=1.;int m=int(M.x+.5);float sd=M.y;vec3 f0=vec3(.04);
#ifdef LOW
 if(m==4){me=1.;ro=.3;f0=al;}else if(m==8)gl=1.;else if(m==9||m==11)ro=.1;else if(m==10){alp=.16;ro=.03;}else if(m==3||m==5||m==6||m==7)ro=.85;
#else
 if(m==1){l=tx>.5?l.yzx:l;vec3 t=(abs(LN.z)>.9||true)?l+vec3(sd*37.,(sd-.5)*.3,.07+sd*.2):l;float w=fbm(vec3(t.x*1.5,t.y*6.,t.z*6.)),R=length(t.yz)+w*.07+.008*vn(vec3(t.x*4.,t.yz*26.)),g=fract(R*46.),q=g<.8?pow(g/.8,2.):1.-(g-.8)/.2;q=mix(.45,q,ss(.5,.1,px*46.));float f=mix(.5,vn(vec3(t.x*22.,t.yz*600.)),ss(.9,.2,px*500.));al*=mix(1.18,.62,q*.75)*(.86+.26*f);ro=.34+.2*w;hh=.0003*q+.0002*f;}
 else if(m==2){vec2 u=uvb(l,LN)/.3+.5*step(0.,sd-2.),c=floor(u),f=abs(fract(u)-.5);float e=max(f.x,f.y),g=ss(.485,.47,e);al=mix(vec3(.32,.30,.27),al*(.88+.2*h1(vec3(c,3.+sd))),g);ro=mix(.8,.12,g);hh=.002*g;}
 else if(m==3){float q=fbm(P*3.),r=vn(P*60.);al*=.78+.34*q+.1*(r-.5);ro=.72+.2*q;hh=.0014*fbm(P*14.)+.0003*r;}
 else if(m==4){me=1.;ro=clamp(.16+.22*fbm(P*vec3(9.,9.,70.)),.08,.6);f0=al;}
 else if(m==5){vec2 u=uvb(l,LN)*900.;float w=.5+.25*(sin(u.x)*sin(u.y)>0.?abs(sin(u.x)):abs(sin(u.y)));w=mix(.62,w,ss(.6,.1,px*200.));al*=.55+.7*w;ro=.95;f0=vec3(.015);hh=.0003*w+.002*fbm(P*18.);}
 else if(m==6){float q=fbm(P*2.2),r=vn(vec3(P.xy*90.,P.z*20.));al*=mix(vec3(.7,.82,.5),vec3(1.15,1.12,.9),q)*(.55+.8*mix(.5,r,ss(.8,.2,px*70.)));ro=.95;f0=vec3(.02);hh=.006*r;}
 else if(m==7){vec2 u=uvb(l,LN)/vec2(.22,.075);u.x+=.5*mod(floor(u.y),2.);vec2 c=floor(u),f=fract(u);float g=ss(.0,.05,f.x)*ss(1.,.95,f.x)*ss(0.,.13,f.y)*ss(1.,.87,f.y);al=mix(vec3(.55,.52,.47),al*(.7+.55*h1(vec3(c,sd)))*(.8+.4*vn(P*70.)),g);ro=.88;hh=.004*g+.001*vn(P*90.);}
 else if(m==8)gl=1.;
 else if(m==9){float q=fbm(P*vec3(2.4,2.4,2.)+1.5*fbm(P*3.)),k=exp(-abs(q-.5)*55.);al=mix(al,al*vec3(.45,.43,.42),k*.7);ro=.1;}
 else if(m==10){alp=.16;ro=.03;}else if(m==11){al*=.7+.5*fbm(P*9.);ro=.06;}
 if(hh!=0.){vec3 dx=dFdx(P),dy=dFdy(P),r1=cross(dy,n),r2=cross(n,dx);float D=dot(dx,r1);if(abs(D)>1e-14){vec3 g=(r1*dFdx(hh)+r2*dFdy(hh))/D;g*=min(1.,.6/max(length(g),1e-4))*ss(.05,.004,px);n=normalize(n-g);}}
#endif
 float nv=max(dot(n,v),.02),nl=dot(n,sun),S=0.;vec4 q=svp*vec4(P+normalize(N)*.012,1);q.xyz=q.xyz*.5+.5;
 if(nl>0.){if(q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.&&q.z<1.){
#ifdef LOW
S=texture(sh,vec3(q.xy,q.z-.0006));}
#else
float an=h1(vec3(gl_FragCoord.xy,1.))*6.28;mat2 R=mat2(cos(an),sin(an),-sin(an),cos(an));for(int i=0;i<8;i++){float k=sqrt((float(i)+.5)/8.),a=float(i)*2.4;S+=texture(sh,vec3(q.xy+R*vec2(cos(a),sin(a))*k*.0014,q.z-.0006));}S/=8.;}
#endif
else S=1.;}
 vec3 amb=mix(mix(gnd,hor,.35),mix(hor,top,.5),n.z*.5+.5)*(.62+.38*n.z*.5)+sc*.035;vec3 dif=al*(1.-me)*(amb+sc*S*max(nl,0.)*.32);
 vec4 k=ro*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04);float a4=min(k.x*k.x,exp2(-9.28*nv))*k.x+k.y;vec2 ab=vec2(-1.04,1.04)*a4+k.zw;vec3 rf=reflect(-v,n);vec3 F=f0*ab.x+ab.y;vec3 sp=env(rf,ro)*F*(1.-.35*ro);
 if(nl>0.){vec3 h=normalize(v+sun);float nh=max(dot(n,h),0.),a=max(ro*ro,.006),w=nh*nh*(a*a-1.)+1.;sp+=min((f0+(1.-f0)*pow(1.-max(dot(v,h),0.),5.))*a*a/(3.14*w*w)/(4.*max(nl,.15)*max(nv,.15))*nl*S*sc,vec3(14.));}
 for(int i=0;i<ln;i++){vec3 t=lp[i].xyz-P;float D=dot(t,t);t*=inversesqrt(D);float c=max(dot(n,t),0.)*lp[i].w/(D+.05);dif+=al*(1.-me)*lc[i]*c*.32;vec3 h=normalize(v+t);sp+=lc[i]*F*c*pow(max(dot(n,h),0.),2./(ro*ro+.002))*.5;}
 vec3 c=dif+sp;if(m==11)c+=C.rgb*C.rgb*(amb+sc*S*.1)*.5;if(gl>.5)c=C.rgb*(1.6+M.w*3.);
 if(M.z>.5){float rim=pow(1.-nv,3.);c=mix(c,vec3(2.4,1.5,.3),clamp(rim*1.2+.04+.10*step(.5,fract((gl_FragCoord.x+gl_FragCoord.y)/14.)),0.,.85));}
 float fg=1.-exp(-d*fog);c=mix(c,env(vec3(-v.xy,max(-v.z,.0)),0.)*mix(1.,.62,ss(0.,-.7,-v.z)),fg);if(m==10){alp=clamp(.14+F.g*1.4,0.,1.);}o=vec4(c*(m==10?1.:1.),1)*1.;if(m==10)o=vec4(dif*.14+sp,alp);}`;
const VD=`#version 300 es
layout(location=0)in vec3 a;layout(location=1)in vec3 n;layout(location=2)in vec4 r0;layout(location=3)in vec4 r1;layout(location=4)in vec4 r2;layout(location=5)in vec4 sz;uniform mat4 vp;void main(){vec3 l=a*sz.xyz;gl_Position=vp*vec4(dot(r0.xyz,l)+r0.w,dot(r1.xyz,l)+r1.w,dot(r2.xyz,l)+r2.w,1);}`,FD=`#version 300 es
precision highp float;void main(){}`;
const VQ=`#version 300 es
out vec2 uv;void main(){uv=vec2(gl_VertexID&1,gl_VertexID>>1)*2.;gl_Position=vec4(uv*2.-1.,1,1);}`;
const FB=H+`in vec2 uv;out vec4 o;uniform vec3 fw,ri,up;uniform float grid,star;
void main(){vec2 q=uv*2.-1.;vec3 d=normalize(fw+ri*q.x+up*q.y);vec3 c=env(vec3(d.xy,max(d.z,0.)),0.)*mix(1.,.62,ss(0.,-.7,d.z));float s=dot(d,sun);c+=sc*6.*ss(.9994,.9998,s);if(star>.5&&d.z>0.){vec3 g=floor(d*190.);c+=vec3(.9)*step(.9985,h1(g))*ss(.0,.3,d.z);}
 if(grid>.5&&d.z<0.){float t=-eye.z/d.z;if(t>0.){vec2 p=(eye+d*t).xy,w=fwidth(p)*1.2,g=abs(fract(p-.5)-.5)/w,G=abs(fract(p/5.-.5)-.5)*5./w;float f=exp(-t*.035);c=mix(c,vec3(.95,.9,.8),max((1.-min(min(g.x,g.y),1.))*.22,(1.-min(min(G.x,G.y),1.))*.4)*f);}}o=vec4(c,1);}`;
const FA=H+`in vec2 uv;out vec4 o;uniform sampler2D dp;uniform vec4 pr;uniform vec2 zz;
float lz(vec2 u){float z=texture(dp,u).r*2.-1.;return 2.*zz.x*zz.y/(zz.y+zz.x-z*(zz.y-zz.x));}vec3 vp(vec2 u){float z=lz(u);return vec3((u*2.-1.)*pr.xy*z,z);}
void main(){vec3 p=vp(uv);if(p.z>zz.y*.4){o=vec4(1);return;}vec3 n=normalize(cross(dFdx(p),dFdy(p)));if(n.z>0.)n=-n;float a=h1(vec3(gl_FragCoord.xy,2.))*6.28,oc=0.;float R=.42/p.z;for(int i=0;i<10;i++){float k=(float(i)+.5)/10.,t=a+float(i)*2.4;vec2 u=uv+vec2(cos(t),sin(t))*k*R/pr.xy*.5;vec3 q=vp(u)-p;float l=length(q);oc+=max(0.,dot(q,n)/(l+.001)-.12)*ss(.55,.1,l);}o=vec4(clamp(1.-oc*.17,0.,1.));}`;
const FG=H+`in vec2 uv;out vec4 o;uniform sampler2D a;uniform vec2 dd;uniform float first;void main(){vec3 c=vec3(0);float w=0.;for(int i=-5;i<=5;i++){float g=exp(-float(i*i)/9.);vec3 q=texture(a,uv+dd*float(i)).rgb;if(first>.5)q=min(max(q-1.1,0.),vec3(8.));c+=q*g;w+=g;}o=vec4(c/w,1);}`;
const FT=H+`in vec2 uv;out vec4 o;uniform sampler2D a,b,c2,ao;uniform float ex,asp;
void main(){vec2 t=1./vec2(textureSize(ao,0));float A=0.;for(int i=0;i<4;i++)for(int j=0;j<4;j++)A+=texture(ao,uv+(vec2(i,j)-1.5)*t).r;A/=16.;vec3 c=texture(a,uv).rgb*mix(vec3(1),vec3(A),.95)+texture(b,uv).rgb*.12+texture(c2,uv).rgb*.12;c*=ex;vec2 q=uv-.5;c*=1.-.45*dot(q,q);
 c=mat3(.842479,.0423282,.0423757,.0784336,.8784686,.0784336,.0792237,.0791661,.8791430)*max(c,0.);vec3 x=clamp((log2(max(c,vec3(1e-10)))+12.47393)/16.5,0.,1.),x2=x*x,x4=x2*x2,y=15.5*x4*x2-40.14*x4*x+31.96*x4-6.868*x2*x+.4298*x2+.1191*x-.00232;
 y=pow(max(y,0.),vec3(1.25));float l=dot(y,vec3(.2126,.7152,.0722));y=l+1.38*(y-l);y=mat3(1.196879,-.0528969,-.0529716,-.0980209,1.151903,-.0980435,-.0990297,-.0989612,1.151074)*y;o=vec4(y+(h1(vec3(gl_FragCoord.xy,5.))-.5)*.01,1);}`;
class Renderer{
  constructor(cv,opt={}){this.cv=cv;const gl=this.gl=cv.getContext('webgl2',{antialias:false,alpha:false,powerPreference:'high-performance'});if(!gl)throw Error('webgl2');this.opt=opt;this.scale=Math.min(devicePixelRatio||1,1.75);
    // GPU が切れた時（スリープ明け・ドライバーの再起動・リモートデスクトップなど）は、戻ったら GPU の中の物を全部作り直す
    cv.addEventListener('webglcontextlost',e=>e.preventDefault());cv.addEventListener('webglcontextrestored',()=>{try{this.init()}catch(e){if(!gl.isContextLost())throw e}});this.init()}
  init(){const gl=this.gl,opt=this.opt;this.W=this.HH=0;this.res=[];this.ts=null;if(!gl.getExtension('EXT_color_buffer_float')&&!gl.getExtension('EXT_color_buffer_half_float'))throw Error('hdr');
    const pg=(v,f)=>{const p=gl.createProgram();for(const[t,s]of[[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]]){const q=gl.createShader(t);gl.shaderSource(q,s);gl.compileShader(q);if(!gl.getShaderParameter(q,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(q));gl.attachShader(p,q)}gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));const u={};for(let i=0,n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i<n;i++){const a=gl.getActiveUniform(p,i).name.replace('[0]','');u[a]=gl.getUniformLocation(p,a)}return{p,u}};
    this.pms=[0,1].map(l=>()=>pg(VS,l?FS.replace('es\n','es\n#define LOW\n'):FS));this.pm=this.pms[opt.low?1:0]();this.pd=pg(VD,FD);this.pb=pg(VQ,FB);this.pa=pg(VQ,FA);this.pg=pg(VQ,FG);this.pt=pg(VQ,FT);this.none=gl.createVertexArray();this.mesh=new Map();
    const t=this.nz=gl.createTexture();gl.bindTexture(gl.TEXTURE_3D,t);const a=new Uint8Array(32768);let s=12345;for(let i=0;i<a.length;i++){s=Math.imul(s^s>>>15,0x2c1b3c6d)+i|0;s^=s>>>12;a[i]=s>>>8}gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);gl.texImage3D(gl.TEXTURE_3D,0,gl.R8,32,32,32,0,gl.RED,gl.UNSIGNED_BYTE,a);this.par(gl.TEXTURE_3D,gl.LINEAR,gl.REPEAT);
    this.shadow(opt.shadow||2048)}
  // 影の細かさ
  shadow(n){const gl=this.gl;if(this.ts){gl.deleteTexture(this.ts);gl.deleteFramebuffer(this.fs)}const Z=this.Z=Math.min(n,gl.getParameter(gl.MAX_TEXTURE_SIZE));this.ts=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,this.ts);gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH_COMPONENT24,Z,Z);this.par(gl.TEXTURE_2D,gl.LINEAR,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);this.fs=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,this.fs);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,this.ts,0);gl.drawBuffers([gl.NONE])}
  // 細かさを変える: shadow = 影の絵の大きさ、msaa = ふちを滑らかにする回数、post = すき間の暗がりと光のにじみ、low = 材質の模様を省く
  quality(q){Object.assign(this.opt,q);if(this.gl.isContextLost())return;if(q.shadow)this.shadow(q.shadow);if(q.low!==undefined){this.gl.deleteProgram(this.pm.p);this.pm=this.pms[q.low?1:0]()}this.W=this.HH=0}
  par(t,f,w){const gl=this.gl;for(const k of[gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(t,k,f);for(const k of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T].concat(t==gl.TEXTURE_3D?[gl.TEXTURE_WRAP_R]:[]))gl.texParameteri(t,k,w)}
  get(p){const k=p.k=='custom'?'c'+JSON.stringify(p.prof):p.k=='mesh'?p.mesh:p.k;let m=this.mesh.get(k);if(m)return m;const gl=this.gl;let v=[],ix=[];
    if(p.k=='mesh'){ // 外から読んだ形。pos は箱の中の割合、norm は向き（どちらも整数）
      const g=p.mesh,n=g.pos.length/3;v=new Float32Array(n*6);for(let i=0;i<n;i++)for(let j=0;j<3;j++){v[i*6+j]=g.pos[i*3+j]/65534;v[i*6+3+j]=g.norm[i*3+j]/127}ix=g.index}else
    if(k=='box'){const key={};for(const x of[-1,1])for(const y of[-1,1])for(const z of[-1,1])for(let a=0;a<3;a++){key[[x,y,z,a]]=v.length/6;const n=[0,0,0];n[a]=[x,y,z][a];v.push(x/2,y/2,z/2,...n)}const K=(a,s,b,p,c,r,f)=>{const t=[0,0,0];t[a]=s;t[b]=p;t[c]=r;return key[[...t,f]]};
      for(let a=0;a<3;a++){const b=(a+1)%3,c=(a+2)%3;for(const s of[-1,1]){const q=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([p,r])=>K(a,s,b,p,c,r,a));ix.push(q[0],q[1],q[2],q[0],q[2],q[3])}for(const p of[-1,1])for(const r of[-1,1]){const A=K(a,-1,b,p,c,r,b),B=K(a,1,b,p,c,r,b),C=K(a,1,b,p,c,r,c),D=K(a,-1,b,p,c,r,c);ix.push(A,B,C,A,C,D)}}for(const x of[-1,1])for(const y of[-1,1])for(const z of[-1,1])ix.push(key[[x,y,z,0]],key[[x,y,z,1]],key[[x,y,z,2]])}
    else{const S=k=='ball'?40:36;let pr=k=='ball'?[...Array(25).keys()].map(i=>{const a=-Math.PI/2+i/24*Math.PI;return[.5*Math.cos(a),.5*Math.sin(a)]}):(p.prof||SHAPES[k]);
      const smooth=k=='ball'||k=='capsule'||k=='vase'||k=='pin';if(k=='vase'||k=='pin'){const o=[];for(let i=0;i<pr.length-1;i++){const a=pr[Math.max(0,i-1)],b=pr[i],c=pr[i+1],d=pr[Math.min(pr.length-1,i+2)];for(let t=0;t<1;t+=.2)o.push([0,1].map(j=>.5*(2*b[j]+(c[j]-a[j])*t+(2*a[j]-5*b[j]+4*c[j]-d[j])*t*t+(3*b[j]-a[j]-3*c[j]+d[j])*t**3)))}o.push(pr[pr.length-1]);pr=o.map(q=>[Math.max(0,q[0]),q[1]])}
      const n=pr.length,sg=pr.slice(1).map((q,i)=>{const a=pr[i],l=Math.hypot(q[0]-a[0],q[1]-a[1])||1;return[(q[1]-a[1])/l,-(q[0]-a[0])/l]});const row=(q,m)=>{for(let j=0;j<=S;j++){const a=j/S*2*Math.PI;v.push(q[0]*Math.cos(a),q[0]*Math.sin(a),q[1],m[0]*Math.cos(a),m[0]*Math.sin(a),m[1])}};
      for(let i=0;i<n-1;i++){const f=(a,b)=>{if(!a)return b;if(!b)return a;if(!smooth&&a[0]*b[0]+a[1]*b[1]<.55)return null;const l=Math.hypot(a[0]+b[0],a[1]+b[1])||1;return[(a[0]+b[0])/l,(a[1]+b[1])/l]},b=v.length/6;row(pr[i],f(sg[i-1],sg[i])||sg[i]);row(pr[i+1],f(sg[i],sg[i+1])||sg[i]);for(let j=0;j<S;j++){const q=b+j,r=q+S+1;ix.push(q,q+1,r,q+1,r+1,r)}}}
    const mk=()=>{const o=gl.createVertexArray();gl.bindVertexArray(o);gl.bindBuffer(gl.ARRAY_BUFFER,vb);for(let i=0;i<2;i++){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,3,gl.FLOAT,false,24,i*12)}gl.bindBuffer(gl.ARRAY_BUFFER,ib);for(let i=0;i<6;i++){gl.enableVertexAttribArray(2+i);gl.vertexAttribPointer(2+i,4,gl.FLOAT,false,96,i*16);gl.vertexAttribDivisor(2+i,1)}gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,eb);return o},vb=gl.createBuffer(),ib=gl.createBuffer(),eb=gl.createBuffer();gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,vb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(v),gl.STATIC_DRAW);const vao=mk(),big=p.k=='mesh';gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,big?ix:new Uint16Array(ix),gl.STATIC_DRAW);
    m={vao,ib,vb,eb,n:ix.length,ty:big?gl.UNSIGNED_INT:gl.UNSIGNED_SHORT,box:k=='box'?1:0,op:[],tr:[],ns:[]};this.mesh.set(k,m);return m}
  // もう使わない外からの形を、GPU から消す
  free(keep){const gl=this.gl;for(const[k,m]of this.mesh)if(typeof k=='object'&&!keep.has(k)){gl.deleteVertexArray(m.vao);for(const b of[m.vb,m.ib,m.eb])gl.deleteBuffer(b);this.mesh.delete(k)}}
  tgt(w,h,f,ty){const gl=this.gl,t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texStorage2D(gl.TEXTURE_2D,1,f||gl.RGBA16F,w,h);this.par(gl.TEXTURE_2D,f==gl.DEPTH_COMPONENT24?gl.NEAREST:gl.LINEAR,gl.CLAMP_TO_EDGE);return{t,w,h}}
  fb(c,d){const gl=this.gl,f=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,f);if(c)gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,c.t,0);if(d)gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,d.t,0);return{f,t:c?.t,w:(c||d).w,h:(c||d).h}}
  size(w,h){const gl=this.gl;for(const x of this.res||[]){if(x.r)gl.deleteRenderbuffer(x.r);if(x.t)gl.deleteTexture(x.t);if(x.f)gl.deleteFramebuffer(x.f)}this.W=w;this.HH=h;this.cv.width=w;this.cv.height=h;const c=this.tgt(w,h),d=this.tgt(w,h,gl.DEPTH_COMPONENT24);this.main=this.fb(c,d);this.dep=d;const q=k=>this.fb(this.tgt(Math.max(2,w/k|0),Math.max(2,h/k|0)));this.aoT=this.fb(this.tgt(Math.max(2,w>>1),Math.max(2,h>>1),gl.RGBA8));this.b=[q(5),q(5),q(20),q(20)];
    const S=Math.min(this.opt.msaa??4,gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA16F,gl.SAMPLES)?.[0]||0),ms=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,ms);const rs=[[gl.RGBA16F,gl.COLOR_ATTACHMENT0],[gl.DEPTH_COMPONENT24,gl.DEPTH_ATTACHMENT]].map(([f,a])=>{const r=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,r);gl.renderbufferStorageMultisample(gl.RENDERBUFFER,S,f,w,h);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,a,gl.RENDERBUFFER,r);return{r}});this.ms=ms;this.res=[{f:ms},...rs,this.main,{t:d.t},this.aoT,...this.b]}
  // list:[{e,p,q}] を view から描く
  draw(list,view,set,opt={}){const gl=this.gl,lost=gl.isContextLost(),cv=this.cv,w=Math.max(2,Math.round(cv.clientWidth*this.scale)),h=Math.max(2,Math.round(cv.clientHeight*this.scale));if(!lost&&(w!=this.W||h!=this.HH))this.size(w,h);const asp=w/h,sk=SKIES[set.sky]||SKIES.morning,sun=nrm(sk.sun);
    const ta=view.ta??Math.tan(view.fov/2)/(asp<1?Math.max(.72,Math.sqrt(asp)):1.12),f=nrm(view.dir),r=nrm(cross(f,Math.abs(f[2])>.999?[0,1,0]:[0,0,1])),u=cross(r,f),e=view.eye,N=view.near??.08,Zf=view.far??160;this.cam={eye:e,f,r:mul(r,ta*asp),u:mul(u,ta),ta,asp};
    const M4=(a,b)=>{const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)o[c*4+r]+=a[k*4+r]*b[c*4+k];return o};const vp=this.vp=M4([1/(ta*asp),0,0,0,0,1/ta,0,0,0,0,-(Zf+N)/(Zf-N),-1,0,0,-2*Zf*N/(Zf-N),0],[r[0],u[0],-f[0],0,r[1],u[1],-f[1],0,r[2],u[2],-f[2],0,-dot(r,e),-dot(u,e),dot(f,e),1]);
    if(lost)return; // カメラの計算（つかむ・名札）だけして、描くのは戻ってから
    for(const m of this.mesh.values()){m.op.length=0;m.tr.length=0;m.ns.length=0}const li=[];
    for(const{e:en,p,q,sel}of list){const m=qM(q);for(const a of en.parts){const g=this.get(a),at=a.at||[0,0,0],o=add(p,mv(m,at)),R=a.r?(z=>{const k=[];for(let i=0;i<3;i++)for(let j=0;j<3;j++)k.push(m[i*3]*z[j]+m[i*3+1]*z[3+j]+m[i*3+2]*z[6+j]);return k})(a._m&&a._r==a.r.join()?a._m:(a._r=a.r.join(),a._m=qM(qe(a.r)))):m,s=a.s||[1,1,1],c=a._c==a.c&&a._h?a._h:(a._c=a.c,a._h=hex(a.c||'#cccccc')),mi=Math.max(0,MATS.indexOf(a.m||'plain'));
      (mi==10?g.tr:a.ns?g.ns:g.op).push(R[0],R[1],R[2],o[0],R[3],R[4],R[5],o[1],R[6],R[7],R[8],o[2],s[0],s[1],s[2],a.b??Math.min(.02,Math.min(...s)*.12),c[0],c[1],c[2],a.ro??.42,mi,((en.id||1)*.6180339+(at[0]*3.1+at[1]*7.7+at[2]*1.3))%1,sel?1:0,a.pow??.5);if(mi==8&&(a.pow??.5)>0&&li.length<8)li.push([o,(a.pow??.5)*3,c])}}
    // 影
    const R=set.range||14,ct=opt.focus||mad(e,[f[0],f[1],0],R*.45),sr=nrm(cross([0,0,1],sun)),su=cross(sun,sr),tq=2*R/this.Z,sn=a=>Math.round(dot(ct,a)/tq)*tq,cx=sn(sr),cy=sn(su),cz=dot(ct,sun),sv=new Float32Array(16);[[sr,1/R,cx],[su,1/R,cy],[sun,-1/Math.max(45,R*2),cz]].forEach(([a,k,o],i)=>{for(let j=0;j<3;j++)sv[j*4+i]=a[j]*k;sv[12+i]=-o*k});sv[15]=1;
    const each=(k,fn)=>{for(const m of this.mesh.values()){const a=m[k];if(!a.length)continue;gl.bindBuffer(gl.ARRAY_BUFFER,m.ib);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(a),gl.DYNAMIC_DRAW);fn&&fn(m);gl.bindVertexArray(m.vao);gl.drawElementsInstanced(gl.TRIANGLES,m.n,m.ty,0,a.length/24)}};
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.fs);gl.viewport(0,0,this.Z,this.Z);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.clear(gl.DEPTH_BUFFER_BIT);gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(2,4);gl.useProgram(this.pd.p);gl.uniformMatrix4fv(this.pd.u.vp,false,sv);each('op');gl.disable(gl.POLYGON_OFFSET_FILL);
    const com=(p,o)=>{gl.useProgram(p.p);const U=p.u;gl.uniform3fv(U.eye,e);gl.uniform3fv(U.sun,sun);gl.uniform3fv(U.sc,sk.sc);gl.uniform3fv(U.top,sk.top);gl.uniform3fv(U.hor,sk.hor);gl.uniform3fv(U.gnd,sk.gnd);return U};
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.ms);gl.viewport(0,0,w,h);gl.clear(gl.DEPTH_BUFFER_BIT);let U=com(this.pm);gl.uniformMatrix4fv(U.vp,false,vp);gl.uniformMatrix4fv(U.svp,false,sv);gl.uniform1f(U.fog,set.fog??.004);gl.uniform1f(U.tx,0);gl.uniform1i(U.ln,li.length);if(li.length){gl.uniform4fv(U.lp,li.flatMap(l=>[...l[0],l[1]]));gl.uniform3fv(U.lc,li.flatMap(l=>l[2]))}
    gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_3D,this.nz);gl.uniform1i(U.nz,1);gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,this.ts);gl.uniform1i(U.sh,2);gl.activeTexture(gl.TEXTURE0);const bx=m=>gl.uniform1f(this.pm.u.box,m.box);each('op',bx);each('ns',bx);
    U=com(this.pb);gl.uniform3fv(U.fw,f);gl.uniform3fv(U.ri,this.cam.r);gl.uniform3fv(U.up,this.cam.u);gl.uniform1f(U.grid,opt.grid?1:0);gl.uniform1f(U.star,set.sky=='night'?1:0);gl.bindVertexArray(this.none);gl.drawArrays(gl.TRIANGLES,0,3);
    gl.useProgram(this.pm.p);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);each('tr',bx);gl.depthMask(true);gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,this.ms);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,this.main.f);gl.blitFramebuffer(0,0,w,h,0,0,w,h,gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT,gl.NEAREST);
    gl.disable(gl.DEPTH_TEST);gl.bindVertexArray(this.none);const q=(d,t)=>{gl.bindFramebuffer(gl.FRAMEBUFFER,d.f);gl.viewport(0,0,d.w,d.h);if(t)gl.bindTexture(gl.TEXTURE_2D,t);gl.drawArrays(gl.TRIANGLES,0,3)};
    if(this.opt.post===false)for(const[d,c]of[[this.aoT,1],[this.b[1],0],[this.b[3],0]]){gl.bindFramebuffer(gl.FRAMEBUFFER,d.f);gl.clearBufferfv(gl.COLOR,0,[c,c,c,1])}else{
    gl.useProgram(this.pa.p);gl.uniform1i(this.pa.u.dp,0);gl.uniform4f(this.pa.u.pr,ta*asp,ta,0,0);gl.uniform2f(this.pa.u.zz,N,Zf);q(this.aoT,this.dep.t);
    gl.useProgram(this.pg.p);U=this.pg.u;gl.uniform1i(U.a,0);const[b1,b2,b3,b4]=this.b,bl=(s,d,x,y,k)=>{gl.uniform2f(U.dd,x,y);gl.uniform1f(U.first,k);q(d,s.t)};bl(this.main,b1,.8/b1.w,0,1);bl(b1,b2,0,1/b2.h,0);bl(b2,b3,1/b3.w,0,0);bl(b3,b4,0,1/b4.h,0)}
    gl.useProgram(this.pt.p);U=this.pt.u;[[this.main.t,'a'],[this.b[1].t,'b'],[this.b[3].t,'c2'],[this.aoT.t,'ao']].forEach(([t,k],i)=>{gl.activeTexture(gl.TEXTURE3+i);gl.bindTexture(gl.TEXTURE_2D,t);gl.uniform1i(U[k],3+i)});gl.activeTexture(gl.TEXTURE0);gl.uniform1f(U.ex,sk.ex);gl.uniform1f(U.asp,asp);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,w,h);gl.drawArrays(gl.TRIANGLES,0,3)}
  ray(x,y){const c=this.cam,a=x/this.cv.clientWidth*2-1,b=1-y/this.cv.clientHeight*2;return{o:c.eye,d:nrm(add(add(c.f,mul(c.r,a)),mul(c.u,b)))}}
  project(p){const v=this.vp,w=v[3]*p[0]+v[7]*p[1]+v[11]*p[2]+v[15];if(w<=0)return null;return[((v[0]*p[0]+v[4]*p[1]+v[8]*p[2]+v[12])/w*.5+.5)*this.cv.clientWidth,(.5-(v[1]*p[0]+v[5]*p[1]+v[9]*p[2]+v[13])/w*.5)*this.cv.clientHeight]}
}
return{add,sub,mul,dot,cross,len,nrm,mad,clamp,qe,qM,mv,Physics,makeBody,Game,Renderer,Sound,BEH,MATS,SKIES,SHAPES,compile}})();
export default PE;
