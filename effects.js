// Pixel centers are in document coordinates, including the dither pattern.
const bayer=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5]
const byte=x=>Math.round(Math.max(0,Math.min(255,x)))

export function gradient(out,src,w,selection,[x0,y0],[x1,y1],from,to,{steps,radial,dither,preserve}){
  const dx=x1-x0,dy=y1-y0,len2=dx*dx+dy*dy
  if(!len2){out.set(src);return false}
  const colors=new Uint32Array(steps)
  for(let k=0;k<steps;k++){
    const t=k/(steps-1)
    for(let s=8;s<32;s+=8)
      colors[k]|=Math.round((from>>>s&255)*(1-t)+(to>>>s&255)*t)<<s
  }
  const [l,top,width,height]=selection?.box??[0,0,w,src.length/w]
  for(let y=top;y<top+height;y++)for(let x=l;x<l+width;x++){
    const j=y*w+x
    if(selection&&!selection.bits[j]||preserve&&!(src[j]&255))continue
    const u=x-x0,v=y-y0
    const t=radial?Math.sqrt((u*u+v*v)/len2):(u*dx+v*dy)/len2
    const offset=dither?(bayer[(y&3)*4+(x&3)]+.5)/16:.5
    const k=Math.floor(Math.min(1,Math.max(0,t))*(steps-1)+offset)
    out[j]=colors[k]|(preserve?src[j]&255:255)
  }
  return true
}

export function adjustColors(out,src,selection,{Effect,Hue,Saturation,Brightness,Contrast}){
  const contrast=259*(255+Contrast*2)/(255*(259-Contrast*2))
  const offset=127.5*(1-contrast)+Brightness*2.55
  const channel=c=>byte(c*contrast+offset)
  for(let j=0;j<src.length;j++){
    const p=src[j],alpha=p&255
    if(!alpha||selection&&!selection.bits[j]){out[j]=p;continue}
    let r=p>>>24,g=p>>>16&255,b=p>>>8&255
    if(Effect==='Invert'){r=255-r;g=255-g;b=255-b}
    if(Effect==='Grayscale')r=g=b=.2126*r+.7152*g+.0722*b
    if(Effect==='Sepia'){
      const red=.393*r+.769*g+.189*b,green=.349*r+.686*g+.168*b
      b=.272*r+.534*g+.131*b;r=Math.min(255,red);g=Math.min(255,green)
    }
    if(Hue){
      const max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min
      if(delta){
        const sector=max===r?(g-b)/delta:max===g?2+(b-r)/delta:4+(r-g)/delta
        const hue=(sector+Hue/60+6)%6
        const x=delta*(1-Math.abs(hue%2-1))+min
        r=hue<1||hue>=5?max:hue<2||hue>=4?x:min
        g=hue<1||hue>=3&&hue<4?x:hue<3?max:min
        b=hue<2?min:hue<3||hue>=5?x:max
      }
    }
    if(Saturation){
      const gray=.2126*r+.7152*g+.0722*b,k=Saturation/100
      r+=(r-gray)*k;g+=(g-gray)*k;b+=(b-gray)*k
    }
    r=channel(r);g=channel(g);b=channel(b)
    if(Effect==='Posterize'){
      r=Math.round(r/85)*85;g=Math.round(g/85)*85;b=Math.round(b/85)*85
    }
    out[j]=(r<<24)|(g<<16)|(b<<8)|alpha
  }
}
