// The Filipinohomes watermark for Ad Branding (features/dashboard/ad-branding/page.tsx): the logo as
// one white shape drawn like an outline icon — the pin's rim solid, its red body see-through, the
// yellow circle solid, the house see-through, the text solid. The page tints it white or dark.
// The rim and the house are the same blue, so the page's automatic rule can't do this; the circle
// is found from its yellow pixels and everything inside it is solid except the house.
// Drawn at 4x the logo's size so it stays sharp as a large watermark.
//
//   node scripts/make-filipinohomes-watermark.mjs public/logos/ad-branding/filipinohomes-dark.png \
//     public/logos/ad-branding/watermark/filipinohomes.png [preview.png]
import sharp from "sharp";
const SCALE = 4;
const ss = (a,b,v)=>{const t=Math.min(1,Math.max(0,(v-a)/(b-a)));return t*t*(3-2*t)};
function hs(r,g,b){const mx=Math.max(r,g,b),c=mx-Math.min(r,g,b);let h=0;if(c)h=mx===r?((g-b)/c+6)%6:mx===g?(b-r)/c+2:(r-g)/c+4;return{h:h*60,s:mx?c/mx:0}}
const hd=(a,b)=>{const d=Math.abs(a-b);return d>180?360-d:d};
(async()=>{
  const meta = await sharp(process.argv[2]).metadata();
  const {data,info} = await sharp(process.argv[2]).resize({width:meta.width*SCALE,kernel:"lanczos3"}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const W=info.width,H=info.height;
  // The yellow circle: centre and radius from its yellow pixels.
  let x0=W,x1=0,y0=H,y1=0;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=(y*W+x)*4;if(data[i+3]<200)continue;const c=hs(data[i],data[i+1],data[i+2]);if(c.s>0.45&&c.h>45&&c.h<70){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)}}
  const cx=(x0+x1)/2,cy=(y0+y1)/2,R=Math.min(x1-x0,y1-y0)/2;
  console.log("circle",{cx,cy,R,W,H});
  const edge=1.5*SCALE/2;
  for(let i=0,p=0;i<data.length;i+=4,p++){
    const a=data[i+3]; if(!a) continue;
    const x=p%W,y=(p/W)|0;
    const c=hs(data[i],data[i+1],data[i+2]);
    const lum=(0.2126*data[i]+0.7152*data[i+1]+0.0722*data[i+2])/255;
    const wB=Math.exp(-((hd(c.h,220)/30)**2)), wR=Math.exp(-((hd(c.h,0)/30)**2)), wY=Math.exp(-((hd(c.h,58)/30)**2));
    const sat=ss(0.2,0.4,c.s);
    // Inside the circle: solid except the (blue) house.
    const inner = 1 - sat*wB/Math.max(1e-6,wB+wY+wR*0.5);
    // Outside: blue rim solid, red body cut, yellow solid; plain colours: black text solid, white cut.
    const hueSolid=(wB*1+wY*1+wR*0)/Math.max(1e-6,wB+wY+wR);
    const plain=1-ss(0.72,0.8,lum);
    const outer=sat*hueSolid+(1-sat)*plain;
    const t=ss(R+edge,R-edge,Math.hypot(x-cx,y-cy));
    const solid=t*inner+(1-t)*outer;
    data[i]=data[i+1]=data[i+2]=255; data[i+3]=Math.round(a*Math.min(1,Math.max(0,solid)));
  }
  await sharp(data,{raw:info}).png().toFile(process.argv[3]);
  if (process.argv[4]) await sharp({create:{width:W+80,height:H+80,channels:4,background:"#3b5b7a"}}).composite([{input:process.argv[3],left:40,top:40}]).png().toFile(process.argv[4]);
})();
