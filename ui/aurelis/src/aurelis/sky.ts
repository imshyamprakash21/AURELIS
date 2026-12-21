import {visuals} from "./quality"
import { environment, playback } from "./audio"
import { Response, scenePose, type Mode } from "./immersion"

// Coordinates in viewport heights, with positive Y down. The disk and its
// spherical shadow occlude the far side of the inclined rings.
const skyVS = `#version 300 es
void main(){
  vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2);
  gl_Position=vec4(2.*p-1.,0.,1.);
}`

const common = `
uniform vec2 size;
uniform vec4 pose;
uniform vec3 lightColor, bodyColor, shadowColor;
uniform vec4 energy;
uniform float phase, pulse;
#define bass energy.x
#define mids energy.y
#define treble energy.z
#define rms energy.w
vec2 rotate2(vec2 q){return mat2(.976,.218,-.218,.976)*q;}
`
// Bake the three noise fields once. Motion, stage changes and palette
// transitions then need only one filtered lookup per fragment.
const cloudsFS = `#version 300 es
precision highp float;
uniform sampler2D dust;
out vec4 color;
float n(vec2 p){ return texture(dust, p/256.).r-.5; }
float clouds(vec2 p) {
  mat2 m=mat2(1.68,1.21,-1.21,1.68);
  float x=0., weight=.5;
  for(int i=0;i<7;i++){
    x+=n(p)*weight;
    p=m*p;
    weight*=.59;
  }
  return x;
}
void main(){
  vec2 p=(gl_FragCoord.xy/1536.-vec2(.5,.72))*vec2(11.2,25.6)+vec2(0.,.2);
  float warp=clouds(p*.62+14.7);
  float fog=clouds(p*1.63+vec2(warp*1.6,warp*1.9));
  float wisps=clouds(p*vec2(1.6,4.)+vec2(4.+warp,fog+warp*1.9));
  color=vec4(.5+vec3(warp,fog,wisps)*.8,1.);
}`

const skyFS = `#version 300 es
precision highp float;
${common}
uniform sampler2D dust;
out vec4 color;
uniform sampler2D atmosphere;
float n(vec2 p){ return texture(dust,p/256.).r-.5; }
float line(float d, float w) { return 1.-smoothstep(0.,w,abs(d)); }
void main(){
  vec2 uv=gl_FragCoord.xy/size;
  uv.y=1.-uv.y;
  vec2 v=(uv-pose.xy)*vec2(size.x/size.y,1.);
  float px=1./size.y, r=pose.z;
  float dist=length(v);
  vec2 dir=v/max(dist,.0001);
  vec2 plane=rotate2(v);
  float t=.08*sin(phase*.06);
  vec3 ice=mix(vec3(.65,.77,.92),lightColor,.34);
  vec3 pearl=mix(lightColor,vec3(1.,.98,.91),.52);
  vec3 shade=mix(vec3(.033,.048,.076),shadowColor,.32);
  vec3 tint=mix(bodyColor,lightColor,.31);
  vec3 sky=vec3(.008,.014,.029)+shade*.34;
  // The dusty stream bends toward the horizon. Only its illumination
  // and slow drift change with the music. It carries no frequency data.
  vec3 layers=(texture(atmosphere,plane*.25+vec2(.5+t*.09,.72+t*.012)).rgb-.5)*1.25;
  float warp=layers.r, fog=layers.g, wisps=layers.b;
  float stream=abs(plane.y+.043*sin(plane.x*5.+.8)+.15*warp+.07*fog);
  float veil=max(0.,.47+fog+wisps*.7);
  float field=exp(-stream*(6.1-1.1*bass))*(.25+1.9*veil*veil);
  float fade=1.-smoothstep(.12,.83,dist);
  vec3 cloud=mix(ice*.55,tint,smoothstep(-.5,.35,-plane.x+fog));
  sky+=cloud*field*(.30+.14*mids)*(.60+.40*fade);
  sky+=tint*(.1+.06*rms)*max(.0,.45+warp+fog)*fade;
  // Backlit filaments within the existing dust layer. Keep the centre
  // darker in the low-horizon Spectral pose for the lyric and scale.
  float filament=max(0.,wisps+.48*fog-.055);
  sky+=ice*(.036*veil+.22*filament*fade);
  sky*=1.-.34*smoothstep(.5,1.,r)*(1.-smoothstep(.04,.34,length(uv-vec2(.5,.2))));
  vec2 sunDir=vec2(-.732,-.681);
  float side=clamp(.5+.5*dot(dir,sunDir),0.,1.);
  float glow=pow(side,3.)+.08;
  float edge=dist-r;
  float corona=max(edge,0.)/r;
  float scatter=exp(-corona*(3.9-.7*bass));
  sky+=tint*glow*scatter*(.56+.45*bass+fog*.4);
  sky+=pearl*pow(side,8.)*exp(-corona*18.)*(.58+treble*.3);
  sky+=lightColor*.23*exp(-corona*41.);
  // Soft relief and a fine grazing edge on the dark hemisphere.
  float z=sqrt(max(0.,1.-dist*dist/(r*r)));
  vec3 rock=vec3(.009,.012,.024)+shadowColor*(.035+(.14+.25*side)*(1.-z));
  rock+=tint*pow(1.-z,3.)*glow*(.40+fog*.22);
  rock+=ice*.035*max(0.,.42+wisps+warp)*side;
  sky=mix(rock,sky,smoothstep(-px,px,edge));
  sky+=pearl*(.19+glow)*line(edge,1.85*px);
  sky+=lightColor*(.12+.48*glow)*exp(-abs(edge)*132.);
  // Two trains of narrow inclined arcs with a sparse outer filament.
  float a=length(plane*vec2(1.,4.5))/r;
  float front=smoothstep(-.002,.002,plane.y);
  float seen=max(front,smoothstep(-px,px,edge));
  float ring=(line(a-1.73,px*3.8/r)*.38+line(a-1.76,px*2.7/r)*.18+
     line(a-2.35,px*3.2/r)*.27+line(a-2.84,px*3.0/r)*.12);
  ring+=.07*exp(-abs(a-1.746)*22.)*(1.3+wisps);
  sky+=lightColor*ring*seen*pose.w*(.33+.5*abs(dir.x)+treble*.32);
  // The glint is local to the limb. Transients never flash the full screen.
  vec2 delta=v-sunDir*r;
  float s=length(delta);
  float streak=exp(-abs(delta.y)*550.-abs(delta.x)*13.);
  sky+=pearl*(1.+pulse*.55)*(1.12*exp(-s*125.)+.35*exp(-s*26.)+.43*streak);
  sky*=1.-.48*smoothstep(.32,.80,length(uv-.5));
  sky*=1.-.7*smoothstep(.43,.98,uv.y);
  sky+=n(gl_FragCoord.xy)*.015;
  color=vec4(sky,1.);
}`

const dustVS = `#version 300 es
precision highp float;
${common}
out vec4 tint;
float hash(float x) {
  vec3 a=fract(vec3(x)*vec3(.1031,.11369,.13787));
  a+=dot(a,a.yzx+19.19);
  return fract((a.x+a.y)*a.z);
}
void main(){
  float id=float(gl_VertexID)+11.;
  float a=hash(id), b=hash(id+4212.), c=hash(id+8173.);
  float aspect=size.x/size.y;
  float rate=.5+.5*c;
  vec2 uv=vec2(fract(a+phase*.0018*rate),fract(b-phase*.0007*rate));
  vec2 v=(uv-pose.xy)*vec2(aspect,1.);
  float visible=step(pose.z,length(v));
  float radius=.6+1.65*pow(c,5.);
  float brightness=.34+.33*c;
  if(gl_VertexID>1500){
    float ring=1.735+(a-.5)*(.031+.40*pow(c,3.));
    if(gl_VertexID>2850) ring=2.35+(a-.5)*.052;
    float theta=b*6.283185+phase*.035/ring;
    vec2 local=vec2(cos(theta),sin(theta)/4.5)*ring*pose.z;
    local.y+=(hash(id+15.)-.5)*.017*c;
    v=vec2(.976*local.x+.218*local.y,-.218*local.x+.976*local.y);
    visible=max(step(0.,local.y),step(pose.z,length(v)))*pose.w;
    uv=pose.xy+v/vec2(aspect,1.);
    radius=.8+1.3*a*a;
    brightness=.255+treble*.36;
  }
  float sparkle=pow(max(0.,sin(id+phase*rate)),6.);
  tint=vec4(mix(vec3(.74,.84,.97),lightColor,b),visible*(brightness+sparkle*(.21+.38*treble))*(1.-.6*smoothstep(.47,.93,uv.y)));
  gl_PointSize=max(1.25,radius*clamp(size.y/820.,.95,1.6)+pulse*1.2*c);
  gl_Position=vec4(uv*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
}`

const dustFS = `#version 300 es
precision mediump float;
in vec4 tint;
out vec4 color;
void main(){
  float d=length(gl_PointCoord-.5);
  color=vec4(tint.rgb,tint.a*(1.-smoothstep(.04,.5,d)));
}`

function renderer(gl: WebGL2RenderingContext) {
  function program(vs: string, fs: string) {
    const p = gl.createProgram()!
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, src)
      gl.compileShader(shader)
      gl.attachShader(p, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const error = gl.getProgramInfoLog(p)
      gl.deleteProgram(p)
      throw Error(error ?? "Could not link the atmosphere shader")
    }
    const uniform = (name: string) => gl.getUniformLocation(p, name)
    return { p, size:uniform("size"), pose:uniform("pose"), phase:uniform("phase"),
      light:uniform("lightColor"), body:uniform("bodyColor"), deep:uniform("shadowColor"),
      energy:uniform("energy"), pulse:uniform("pulse") }
  }
  const sky = program(skyVS, skyFS), stars = program(dustVS, dustFS)
  const grain = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, grain)
  // Static tile for spatial texture, independent of the playback clock.
  const tile = new Uint8Array(256*256)
  let seed = 2718
  for (let i=0;i<tile.length;i++) {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0
    tile[i] = seed >>> 24
  }
  gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,256,256,0,gl.RED,gl.UNSIGNED_BYTE,tile)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
  const bake=program(skyVS,cloudsFS)
  const field=gl.createTexture(), fb=gl.createFramebuffer()
  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D,field)
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1536,1536,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb)
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,field,0)
  gl.viewport(0,0,1536,1536)
  gl.useProgram(bake.p)
  gl.drawArrays(gl.TRIANGLES,0,3)
  gl.bindFramebuffer(gl.FRAMEBUFFER,null)
  gl.deleteFramebuffer(fb)
  gl.deleteProgram(bake.p)
  gl.useProgram(sky.p)
  gl.uniform1i(gl.getUniformLocation(sky.p,"atmosphere"),1)
  gl.activeTexture(gl.TEXTURE0)
  const passes = [sky,stars]
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE)
  function rgb(location: WebGLUniformLocation|null, rgb: number[]) {
    gl.uniform3f(location,rgb[0]/255,rgb[1]/255,rgb[2]/255)
  }
  return {
    draw(pose: Float32Array, e: Response) {
      const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight
      gl.viewport(0,0,w,h)
      for (const pass of passes) {
        gl.useProgram(pass.p)
        gl.uniform2f(pass.size,w,h)
        gl.uniform4fv(pass.pose,pose)
        gl.uniform1f(pass.phase,e.phase)
        gl.uniform4f(pass.energy,e.bass,e.mid,e.treble,e.energy)
        gl.uniform1f(pass.pulse,e.flash)
        rgb(pass.light,environment.light)
        rgb(pass.body,environment.mid)
        rgb(pass.deep,environment.deep)
        if (pass === sky) {
          gl.disable(gl.BLEND)
          gl.drawArrays(gl.TRIANGLES,0,3)
        } else {
          gl.enable(gl.BLEND)
          gl.drawArrays(gl.POINTS,0,3400)
        }
      }
    },
    dispose() {
      gl.deleteProgram(sky.p)
      gl.deleteProgram(stars.p)
      gl.deleteTexture(grain)
      gl.deleteTexture(field)
    }
  }
}

export function mountSky(canvas: HTMLCanvasElement, settings: { mode: Mode; amount: number }) {
  const gl = canvas.getContext("webgl2", {
    alpha:false, antialias:false, depth:false, stencil:false, powerPreference:"low-power",
  })
  let gpu: ReturnType<typeof renderer> | undefined
  let dirty = true
  function init() {
    if (gl) {
      try { gpu=renderer(gl) }
      catch (err) { console.warn("Using the static sky",err) }
    }
    canvas.style.visibility=gpu ? "visible" : "hidden"
    dirty=true
  }
  const lost=(e:Event) => { e.preventDefault(); gpu=undefined; canvas.style.visibility="hidden" }
  canvas.addEventListener("webglcontextlost",lost)
  canvas.addEventListener("webglcontextrestored",init)
  const e=new Response()
  let width=0, height=0, mode=settings.mode
  const pose = new Float32Array(scenePose(mode,innerWidth<800))
  let target = scenePose(mode,innerWidth<800)
  let last=0, raf=0, next=0, colorStamp=-1
  const resize=()=>{
    width=canvas.clientWidth
    height=canvas.clientHeight
    if (!width || !height) return
    const scale=Math.min(devicePixelRatio,1.5,Math.sqrt(1_440_000/(width*height)))
    canvas.width=Math.round(width*scale)
    canvas.height=Math.round(height*scale)
    target=scenePose(mode,width<800)
    dirty=true
  }
  const obs=new ResizeObserver(resize)
  obs.observe(canvas)
  // Defer GPU allocation until a visible frame (including React Strict Mode).
  function tick(t:number) {
    raf=requestAnimationFrame(tick)
    if (document.hidden || t<next-1 || !width || !height) return
    if (!last) init()
    const reduced=environment.reduced
    if (settings.mode!==mode) { mode=settings.mode; target=scenePose(mode,width<800); dirty=true }
    const dt=last ? Math.min(.1,(t-last)/1000) : .016
    last=t
    const hz=reduced? 15 : visuals.economy ? 20 : mode==="Spectral" ? 24 : 36
    next=t-next>1000/hz ? t+1000/hz : next+1000/hz
    e.update(environment.frame,playback.playing,dt,settings.amount,reduced)
    const k=reduced ? 1 : 1-Math.exp(-dt*7)
    for (let i=0;i<4;i++) {
      if (Math.abs(pose[i]-target[i])>.0001) {
        pose[i]+=(target[i]-pose[i])*k
        dirty=true
      }
    }
    const c=environment.light, m=environment.mid
    const stamp=Math.round(c[0]+c[1]*2+c[2]*3+m[0]*4+m[1]*5+m[2]*6)
    const live=e.energy+e.bass+e.mid+e.treble+e.flash
    if (!dirty && live<.002 && colorStamp===stamp) return
    colorStamp=stamp
    dirty=false
    if (gpu) gpu.draw(pose,e)
    else canvas.parentElement?.style.setProperty("--sky-response",String(.2*e.mid+.18*e.bass+.1*e.flash))
  }
  raf=requestAnimationFrame(tick)
  return ()=>{
    cancelAnimationFrame(raf)
    obs.disconnect()
    canvas.removeEventListener("webglcontextlost",lost)
    canvas.removeEventListener("webglcontextrestored",init)
    gpu?.dispose()
  }
}
