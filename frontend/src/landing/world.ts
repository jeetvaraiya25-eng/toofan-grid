// One WebGL2 context renders the whole landing environment.
//
// Pass 1 (scene): a procedural cyclone over a stylised coast, drawn into a
// mipmapped render target at reduced resolution. Pass 2 (composite): the scene
// plus "liquid glass" panes for DOM elements marked [data-glass].
//
// The glass optics adapt the refraction model of liquid-glass-js by Armagan
// Amcalar (MIT, https://github.com/dashersw/liquid-glass-js): signed distance
// to a rounded rectangle, exponential edge / rim / base refraction falloffs,
// a corner boost, a rim ripple, Gaussian-style frosting and a vertical tint.
// That library samples a one-time html2canvas snapshot. Here the panes sample
// the live storm every frame, use the true SDF gradient as the surface normal,
// replace the 113-tap blur with mip-level frosting, and add the specular rim,
// Fresnel edge light and chromatic dispersion that the original does not have.
// See THIRD_PARTY_NOTICES.txt.
import { coast, nodes } from './geo'
import './cyclone-polish.css'

export type Camera = {
  x: number
  y: number
  half: number // world units from screen centre to top edge
  clouds: number // 0 clear sky … 1 full cyclone
  terrain: number // detail and village lights on land
  dim: number // overall darkening for text legibility
  surge: number // storm-surge tint along the coast
}
export type Light = { id: string; on: number; tone: number } // tone 0 teal, 1 amber, 2 red

const vertex = `#version 300 es
out vec2 uv;
void main(){
  uv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  gl_Position=vec4(uv*2.-1.,0.,1.);
}`

// Seamless turbulence baked once (kept from the previous storm renderer).
const bake = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
vec2 gradient(vec2 p,float period){
  vec3 q=fract(mod(p,period).xyx*vec3(.1031,.103,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.xx+q.yz)*q.zy)*2.-1.;
}
float noise(vec2 p,float period){
  vec2 i=floor(p),f=fract(p);
  vec2 k=f*f*(3.-2.*f);
  return mix(mix(dot(gradient(i,period),f),dot(gradient(i+vec2(1,0),period),f-vec2(1,0)),k.x),
             mix(dot(gradient(i+vec2(0,1),period),f-vec2(0,1)),dot(gradient(i+1.,period),f-1.),k.x),k.y);
}
void main(){
  float period=8.,a=.64;
  vec3 sum=vec3(0.);
  for(int n=0;n<8;n++){
    vec2 p=uv*period;
    float v=noise(p,period);
    sum+=a*vec3(v,noise(p+17.6,period),.14-abs(v));
    period*=2.;
    a*=.66;
  }
  color=vec4(sum+.5,1.);
}`

const NODE_MAX = 16
const COAST_N = coast.length
const scene = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D turbulence;
uniform vec2 res;
uniform vec3 cam;          // centre x, y, world units per pixel
uniform float time,clouds,terrain,dim,surge;
uniform vec2 pointer;
uniform vec2 coastline[${COAST_N}];
uniform vec4 lights[${NODE_MAX}]; // x, y, intensity, tone
mat2 turn(float a){vec2 v=vec2(cos(a),sin(a));return mat2(v.x,v.y,-v.y,v.x);}
// texture() picks the mip level from screen-space derivatives, so sheared,
// high-frequency lookups filter instead of aliasing into grain and scratches.
vec3 field(vec2 p){return texture(turbulence,p).rgb-.5;}
float lod(vec2 p,float l){return texture(turbulence,p,l).r-.5;}

// Cyclone density in world units: logarithmic spiral advection, slower at
// the rim than at the eyewall, with domain-warped turbulence on each band.
//
// Differential rotation (the core turning faster than the rim) is what makes
// the storm visibly spiral inward, but left unbounded it winds the noise into
// ever finer hairlines the longer the page is open. So the differential part
// runs in two staggered 36 s cycles that are cross-faded (a flow-map), with a
// variance-preserving blend so contrast does not pulse. The rigid part of the
// rotation stays continuous, so nothing visibly jumps.
float turb(vec2 p,float r,float twist,float spin,out float pl){
  vec2 angular=turn(twist-spin)*p;
  vec2 low=turn(twist*.86-spin*1.3+1.8)*p;
  vec3 distort=field(low*.65+.03);
  vec2 fold=angular+distort.xy*(.014+.037*r);
  vec3 bands=field(fold*.60+.1);
  vec3 vapor=field(low*1.65+bands.xy*.018);
  vec3 plumes=field(fold*2.+distort.xy*.021);
  vec3 detail=field(low*5.+.05*plumes.xy);
  // Puffs and cells rotate with the storm but are not wound by the spiral, so
  // the deck reads as clumped convective cloud rather than brushed streaks.
  vec2 body=turn(-spin*.8)*p;
  vec3 puffs=field(body*3.1+bands.xy*.06+.37);
  vec3 cells=field(body*7.4+puffs.xy*.05+.71);
  // Two broad spiral rain bands: cos(2 theta) in the wound frame, no atan seam.
  float arms=(angular.x*angular.x-angular.y*angular.y)/(r*r+1e-5);
  pl=plumes.x+.7*puffs.y;
  return .36*bands.x+.19*bands.z+.22*vapor.y+.12*plumes.x+.08*plumes.z+.04*detail.x
        +.12*puffs.x+.05*cells.x+.10*arms*smoothstep(.06,.35,r);
}
float pressure(vec2 p){
  float r=length(p);
  float core=exp(-7.*r);
  float twist=2.56*log(1.+r*6.);
  float base=time*.034;
  float diff=.05*exp(-r*5.);
  const float T=36.;
  float ph=fract(time/T);
  float wa=1.-abs(2.*ph-1.);
  float pa,pb;
  float da=turb(p,r,twist,base+ph*T*diff,pa);
  float db=turb(p,r,twist,base+fract(ph+.5)*T*diff,pb);
  float norm=inversesqrt(wa*wa+(1.-wa)*(1.-wa));
  float density=(da*wa+db*(1.-wa))*norm;
  float plume=mix(pb,pa,wa);
  float falloff=.62+.18*core-.71*r;
  float wall=smoothstep(.010,.062,r+.006*plume);
  return max(0.,wall*(falloff+density+.14*exp(-900.*(r-.06)*(r-.06))));
}

// Signed distance to the coastline polyline. Positive on land.
float shore(vec2 p){
  float best=1e9,side=1.;
  for(int i=0;i<${COAST_N - 1};i++){
    vec2 a=coastline[i],b=coastline[i+1],ab=b-a;
    float t=clamp(dot(p-a,ab)/dot(ab,ab),0.,1.);
    vec2 q=a+ab*t;
    float d=length(p-q);
    if(d<best){best=d;side=sign(ab.x*(p.y-a.y)-ab.y*(p.x-a.x));}
  }
  return best*side;
}

vec3 ground(vec2 w,float px){
  float s=shore(w+.004*lod(w*3.,0.));
  float elev=lod(w*1.7+.2,0.)+.5*lod(w*5.3,0.)+.25*lod(w*13.,0.);
  // Sea: depth gradient, slow swell and wind streaks aligned with the storm.
  vec2 swirl=turn(1.57)*normalize(w+1e-4);
  float swell=lod(w*9.+swirl*time*.004,0.)+.5*lod(w*31.-swirl*time*.01,0.);
  vec3 sea=mix(vec3(.010,.050,.090),vec3(.004,.020,.045),smoothstep(-.02,-.25,s)*terrain+.5*(1.-terrain));
  sea+=vec3(.05,.16,.22)*swell*.18;
  float shelf=fract(-s*90.);
  sea+=vec3(.08,.32,.38)*.05*terrain*smoothstep(.96,1.,shelf)*smoothstep(-.12,-.005,s);
  // Land: dark slate relief with contour lines that sharpen as we descend.
  vec3 land=mix(vec3(.030,.058,.062),vec3(.060,.092,.088),smoothstep(-.3,.4,elev));
  float c=abs(fract(elev*7.)-.5);
  land+=vec3(.20,.50,.48)*.10*terrain*(1.-smoothstep(0.,.045+px*80.,c));
  float paddy=step(.0,lod(w*60.,0.))*.012*terrain;
  land+=paddy;
  // With terrain hidden (hero), land and sea blend over a wide band so the
  // coastline never shows as a hard diagonal behind the headline.
  float soft=mix(.08,px*1.5,smoothstep(0.,.35,terrain));
  float onLand=smoothstep(-soft,soft,s);
  vec3 g=mix(sea,land,onLand*smoothstep(0.,.5,terrain));
  // Shoreline light and storm-surge flooding over low ground.
  g+=vec3(.25,.86,.80)*(.72*terrain)*exp(-abs(s)/(px*2.5+.0006))*.6;
  float flood=surge*smoothstep(.035,0.,s)*smoothstep(-.004,.006,s)*smoothstep(.1,-.2,elev);
  g=mix(g,vec3(.04,.14,.20)+.06*swell,flood*.8);
  // Village and warehouse lights pool on the ground.
  for(int i=0;i<${NODE_MAX};i++){
    vec4 l=lights[i];
    if(l.z<=0.) continue;
    float d=length(w-l.xy);
    vec3 tone=l.w<.5?vec3(.47,.94,.85):l.w<1.5?vec3(1.,.73,.42):vec3(1.,.45,.40);
    g+=tone*l.z*(exp(-d*d/(px*px*70.))*.65+exp(-d/(px*26.))*.07)*terrain;
  }
  return g;
}

void main(){
  vec2 frag=uv*res;
  vec2 w=cam.xy+(frag-res*.5)*cam.z;
  float px=cam.z;
  vec3 g=ground(w,px);
  // Cloud deck, offset by the pointer for parallax against the ground.
  vec2 p=w-pointer*.004*(1.+cam.z*900.);
  float h=pressure(p);
  vec2 sun=vec2(.8,.6);
  float light=h-pressure(p+.006*sun);
  float neighbour=pressure(p+.024*sun);
  float shade=h-neighbour;
  float illumination=clamp(.52+light*1.45+shade*1.5,0.,1.);
  illumination=illumination*illumination*(3.-2.*illumination); // soft shoulder, no clipped specks
  float glint=smoothstep(.02,.9,h+.16*illumination+.1*p.x);
  vec3 cloud=mix(vec3(.16,.235,.32),vec3(.72,.85,.93),illumination);
  cloud+=vec3(.03,.05,.07)*smoothstep(.2,.9,h); // thicker cloud scatters more light
  cloud=mix(cloud,vec3(.985,.986,.984),glint*illumination);
  float r=length(p);
  float threshold=mix(.62,.0,clouds);
  float cover=smoothstep(threshold,threshold+.32,h)*glint;
  // A turbulent, feathered boundary stays continuous even at maximum zoom.
  float wall=smoothstep(.013,.045,r+.009*field(p*3.2+time*.001).y);
  cover=max(cover,smoothstep(.0,.3,h)*exp(-r*r*120.)*.95*wall);
  // Reuse the displaced density sample for shadows instead of a fourth flow evaluation.
  float shadow=smoothstep(threshold,threshold+.4,neighbour);
  g*=1.-.55*shadow;
  vec3 result=mix(g,cloud,cover);
  // Eye: a clear but not empty well; low haze and a soft stadium wall give depth.
  float eye=1.-smoothstep(.006,.05,r);
  vec3 haze=mix(vec3(.13,.20,.27),vec3(.05,.09,.13),smoothstep(.03,0.,r))+.04*field(p*30.+time*.01).x;
  result=mix(result,haze,eye*.6*clouds);
  // Faster cirrus veil with its own drift above the deck.
  vec2 top=turn(3.9*log(1.+r*6.)-.072*time)*(p-pointer*.006);
  float veil=field(top*1.01+.31).y;
  result+=vec3(.51,.76,.88)*.17*smoothstep(.05,.42,veil)*smoothstep(.024,.09,r)*exp(-r*2.)*(.35+.65*clouds);
  result*=1.-dim;
  color=vec4(result,cover); // coverage guides the full-resolution cloud pass
}`

const PANE_MAX = 6
const composite = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D scene,detail;
uniform vec3 eye; // offset from screen centre in viewport heights, vertical world span
uniform vec4 deck; // texture span, cloud presence (-1 if unavailable), brightness, portrait composition
uniform vec2 res;
uniform float time,ratio;
uniform vec2 pointer;
uniform int count;
uniform vec4 panes[${PANE_MAX}];   // x, y, width, height in CSS px from the top left
uniform vec2 shape[${PANE_MAX}];   // corner radius in CSS px, strength 0..1

float box(vec2 p,vec2 b,float r){
  vec2 q=abs(p)-b+r;
  return length(max(q,0.))+min(max(q.x,q.y),0.)-r;
}
vec3 sample3(vec2 st,float l){return textureLod(scene,st,l).rgb;}
float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}

void main(){
  vec2 css=vec2(uv.x,1.-uv.y)*res/ratio;   // CSS px, origin top left
  vec4 low=textureLod(scene,uv,0.);
  vec3 base=low.rgb;
  // Resolve cloud relief at display resolution. The camera and pointer are shared
  // with the pressure field. A slower outer drift keeps the bands from rotating
  // as one rigid disc. The periodic angle never winds up over long sessions.
  vec2 p=((uv-.5)*vec2(res.x/res.y,1.)-eye.xy)*eye.z;
  float r=length(p);
  float nearEye=1.-smoothstep(.12,1.,eye.z);
  float a=.11*cos((time-40.)*.13)-.16*sin(time*.15-r*5.)*exp(-r*3.);
  vec2 flow=mat2(cos(a),sin(a),-sin(a),cos(a))*p;
  // Stretch the inner wall around the well, resolving smaller cells as we descend.
  float wall=smoothstep(.014,.085,r);
  flow*=mix(1.,.27+.73*wall,nearEye);
  vec2 st=vec2(.734,.534)+flow*vec2(.5625,-1.)/deck.x;
  vec2 edge=min(st,1.-st);
  float fade=smoothstep(0.,.055,min(edge.x,edge.y));
  vec3 relief=texture(detail,st).rgb;
  float front=smoothstep(.23,.94,eye.z)*smoothstep(.18,.88,deck.y);
  float mask=mix(smoothstep(.01,.5,low.a),1.,front);
  float shadeX=smoothstep(.12,.68,uv.x);
  float shadeY=smoothstep(0.,.25,min(uv.y,1.-uv.y));
  float clear=mix(shadeX*shadeY,smoothstep(.50,.68,uv.y)*shadeY,deck.w);
  relief=mix(relief,vec3(.01,.05,.095),front*.83*(1.-clear));
  base=mix(base,relief*deck.z,.60*step(0.,deck.y)*fade*mask);
  vec3 outc=base;
  float shadowAcc=0.;
  for(int i=0;i<${PANE_MAX};i++){
    if(i>=count) break;
    vec4 pane=panes[i];
    float radius=shape[i].x,k=shape[i].y;
    vec2 half_=pane.zw*.5;
    vec2 local=css-(pane.xy+half_);
    float sd=box(local,half_,radius);
    // Soft contact shadow below the slab.
    float sds=box(local-vec2(0.,14.),half_,radius);
    shadowAcc=max(shadowAcc,k*.32*exp(-max(sds,0.)/26.)*step(0.,sd));
    if(sd>1.) continue;
    vec2 e=vec2(1.,0.);
    vec2 n=normalize(vec2(box(local+e.xy,half_,radius)-box(local-e.xy,half_,radius),
                          box(local+e.yx,half_,radius)-box(local-e.yx,half_,radius))+1e-5);
    float d=max(-sd,0.);
    // liquid-glass-js falloffs (edge, rim, base) plus a corner boost and ripple.
    float edge=exp(-d*.075),rim=exp(-d*.42),body=1.-exp(-d*.02);
    vec2 cornerQ=abs(local)-(half_-radius);
    float corner=exp(-max(radius-length(max(cornerQ,0.)),0.)*.08)*step(0.,min(cornerQ.x,cornerQ.y));
    float mag=k*(30.*edge+12.*rim+4.*body+10.*corner);
    vec2 perp=vec2(-n.y,n.x);
    vec2 shift=n*mag+perp*sin(d*.28-time*.6)*2.2*rim*k;
    shift.y=-shift.y; // to texture space (y up)
    vec2 px2uv=ratio/res;
    float frost=mix(1.6,3.4,k);
    // Chromatic dispersion grows toward the rim.
    vec3 refr;
    refr.r=sample3(uv+shift*px2uv*1.07,frost).r;
    refr.g=sample3(uv+shift*px2uv,frost).g;
    refr.b=sample3(uv+shift*px2uv*.93,frost).b;
    // Extra frost taps for a smooth satin interior.
    vec2 j=vec2(3.,1.5)*px2uv;
    refr=refr*.5+.125*(sample3(uv+shift*px2uv+j,frost+.6)+sample3(uv+shift*px2uv-j,frost+.6)
          +sample3(uv+shift*px2uv+j.yx*vec2(-1,1),frost+.6)+sample3(uv+shift*px2uv-j.yx*vec2(-1,1),frost+.6));
    // Tint: vertical gradient and the ambient colour behind the pane.
    vec2 centreUV=vec2((pane.x+half_.x),res.y/ratio-(pane.y+half_.y))*px2uv;
    vec3 ambient=sample3(centreUV,7.);
    float v=clamp((local.y+half_.y)/pane.w,0.,1.);
    vec3 tint=mix(vec3(.80,.92,.98),vec3(.42,.58,.68),v);
    vec3 glass=mix(refr*1.1+.015,tint,.075+.05*k)+ambient*.10;
    // Self-darkening over bright cloud keeps white text on the glass legible.
    float luma=dot(refr,vec3(.299,.587,.114));
    glass=mix(glass,glass*.5+vec3(.01,.03,.05),smoothstep(.42,.85,luma)*.85);
    // Specular rim, Fresnel edge light and a slow travelling sheen.
    vec2 L=normalize(vec2(-.55,-.83)+pointer*vec2(.5,-.5));
    float facing=dot(n,L);
    glass+=vec3(1.)*pow(max(facing,0.),5.)*exp(-d/5.)*.55;
    glass+=vec3(.86,.97,1.)*exp(-d/1.1)*(.22+.28*max(facing,0.));
    glass+=vec3(.45,.95,.88)*exp(-d/9.)*max(-facing,0.)*.12;
    float diag=(local.x+local.y*.6)/max(pane.z,1.);
    glass+=vec3(.9,1.,1.)*.045*k*smoothstep(.08,0.,abs(fract(diag*.5-time*.035)-.5));
    glass+=(hash(css+time)-.5)*.012;
    float mask=(1.-smoothstep(-1.,1.,sd))*clamp(k*2.5,0.,1.); // fades with the element
    outc=mix(outc,glass,mask);
  }
  outc*=1.-shadowAcc;
  // Vignette and fine grain unify the frame.
  vec2 c=uv-.5;
  outc*=1.-.28*dot(c,c)*1.6;
  outc+=(hash(uv*res+fract(time))-.5)*.006;
  color=vec4(outc,1.);
}`

function compile(gl: WebGL2RenderingContext, fragment: string) {
  const p = gl.createProgram()!
  for (const [type, code] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, code)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) ?? 'Shader unavailable')
    gl.attachShader(p, s)
    gl.deleteShader(s)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p) ?? 'Program unavailable')
  return p
}

export type Pane = { x: number; y: number; w: number; h: number; r: number; k: number }

export function createWorld(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
  })
  if (!gl) return null
  const turbulence = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, turbulence)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1024, 1024, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
  const bakeTarget = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, bakeTarget)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, turbulence, 0)
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null
  const baker = compile(gl, bake)
  gl.viewport(0, 0, 1024, 1024)
  gl.useProgram(baker)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.deleteProgram(baker)
  gl.deleteFramebuffer(bakeTarget)

  const sceneProgram = compile(gl, scene)
  const compProgram = compile(gl, composite)
  const u = (p: WebGLProgram, k: string) => gl.getUniformLocation(p, k)
  const su = Object.fromEntries(
    ['turbulence', 'res', 'cam', 'time', 'clouds', 'terrain', 'dim', 'surge', 'pointer', 'coastline', 'lights'].map(
      (k) => [k, u(sceneProgram, k)],
    ),
  )
  const cu = Object.fromEntries(
    ['scene', 'detail', 'eye', 'deck', 'res', 'time', 'ratio', 'pointer', 'count', 'panes', 'shape'].map((k) => [k, u(compProgram, k)]),
  )
  gl.useProgram(sceneProgram)
  gl.uniform2fv(su.coastline, new Float32Array(coast.flat()))

  // Upload the local high cloud layer once. The procedural deck also works alone.
  const detail = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, detail)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  const image = new Image()
  let loaded = false
  image.onload = () => {
    if (gl.isContextLost()) return
    gl.bindTexture(gl.TEXTURE_2D, detail)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.generateMipmap(gl.TEXTURE_2D)
    loaded = true
  }
  image.src = '/storm.webp'

  const target = gl.createTexture()!
  const fbo = gl.createFramebuffer()!
  let tw = 0,
    th = 0
  function resizeTarget(w: number, h: number) {
    if (w === tw && h === th) return
    tw = w
    th = h
    gl!.bindTexture(gl!.TEXTURE_2D, target)
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA8, w, h, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, null)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR_MIPMAP_LINEAR)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE)
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, fbo)
    gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, target, 0)
  }
  const lightData = new Float32Array(NODE_MAX * 4)
  const paneData = new Float32Array(PANE_MAX * 4)
  const shapeData = new Float32Array(PANE_MAX * 2)

  return {
    render(o: {
      time: number
      camera: Camera
      pointer: [number, number]
      lights: Light[]
      panes: Pane[]
      width: number // canvas pixels
      height: number
      ratio: number // canvas pixels per CSS px
      compact: boolean
    }) {
      const { camera: c, width, height } = o
      // Keep the expensive density pass stable through the entire camera path.
      const q = 0.62
      const sw = Math.max(64, Math.round(width * q)),
        sh = Math.max(64, Math.round(height * q))
      resizeTarget(sw, sh)
      // Scene pass
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, fbo)
      gl!.viewport(0, 0, sw, sh)
      gl!.useProgram(sceneProgram)
      gl!.activeTexture(gl!.TEXTURE0)
      gl!.bindTexture(gl!.TEXTURE_2D, turbulence)
      gl!.uniform1i(su.turbulence, 0)
      gl!.uniform2f(su.res, sw, sh)
      gl!.uniform3f(su.cam, c.x, c.y, (c.half * 2) / sh)
      gl!.uniform1f(su.time, o.time)
      gl!.uniform1f(su.clouds, c.clouds)
      gl!.uniform1f(su.terrain, c.terrain)
      gl!.uniform1f(su.dim, c.dim)
      gl!.uniform1f(su.surge, c.surge)
      gl!.uniform2f(su.pointer, o.pointer[0], o.pointer[1])
      lightData.fill(0)
      o.lights.slice(0, NODE_MAX).forEach((l, i) => {
        const n = nodes.find((x) => x.id === l.id)
        if (!n) return
        lightData.set([n.p[0], n.p[1], l.on, l.tone], i * 4)
      })
      gl!.uniform4fv(su.lights, lightData)
      gl!.drawArrays(gl!.TRIANGLES, 0, 3)
      gl!.bindTexture(gl!.TEXTURE_2D, target)
      gl!.generateMipmap(gl!.TEXTURE_2D)
      // Composite pass
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, null)
      gl!.viewport(0, 0, width, height)
      gl!.useProgram(compProgram)
      gl!.uniform1i(cu.scene, 0)
      gl!.activeTexture(gl!.TEXTURE1)
      gl!.bindTexture(gl!.TEXTURE_2D, detail)
      gl!.uniform1i(cu.detail, 1)
      const span = c.half * 2
      const drift = 0.004 * (1 + (span / sh) * 900)
      gl!.uniform3f(cu.eye, (o.pointer[0] * drift - c.x) / span, (o.pointer[1] * drift - c.y) / span, span)
      const wide = o.compact ? 0.85 : Math.max(1.15, 0.71 * width / height)
      // Limit magnification of the cloud texture while diving into the eye.
      const detailSpan = 0.18 + span * (wide - (o.compact ? 0.18 : 0.145))
      gl!.uniform4f(cu.deck, detailSpan, loaded ? c.clouds : -1, 1 - c.dim, Number(o.compact))
      gl!.uniform2f(cu.res, width, height)
      gl!.uniform1f(cu.time, o.time)
      gl!.uniform1f(cu.ratio, o.ratio)
      gl!.uniform2f(cu.pointer, o.pointer[0], o.pointer[1])
      const panes = o.panes.slice(0, PANE_MAX)
      paneData.fill(0)
      shapeData.fill(0)
      panes.forEach((p, i) => {
        paneData.set([p.x, p.y, p.w, p.h], i * 4)
        shapeData.set([Math.min(p.r, p.w / 2, p.h / 2), p.k], i * 2)
      })
      gl!.uniform1i(cu.count, panes.length)
      gl!.uniform4fv(cu.panes, paneData)
      gl!.uniform2fv(cu.shape, shapeData)
      gl!.drawArrays(gl!.TRIANGLES, 0, 3)
    },
    dispose() {
      image.onload = null
      gl!.deleteTexture(detail)
      gl!.deleteTexture(turbulence)
      gl!.deleteTexture(target)
      gl!.deleteFramebuffer(fbo)
      gl!.deleteProgram(sceneProgram)
      gl!.deleteProgram(compProgram)
      gl!.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
