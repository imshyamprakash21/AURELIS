import type { Point } from "./orbits"

// Keep a full-sized, directly interactive planet for every song in the layer.
// Leave room in the thumbnail cache for search results and the current song.
export const planeSize = (w:number,h:number) =>
  Math.max(200,Math.min(320,Math.floor(w*h/6400)))

const TAU = 2*Math.PI
const samples = 512
type Lane = {rx:number;ry:number;dy:number; count:number; arc:Float32Array; length:number}
type Member = { point:Point; lane:Lane; slot:number; diameter:number }

// Equal angle gaps make planets pile up at the ends of a wide ellipse.
// Invert the arc-length table once per lane, on layout changes only.
function lane(rx:number,ry:number,dy:number):Lane {
  const cumulative = new Float64Array(samples+1)
  const arc=new Float32Array(samples+1)
  for(let i=1;i<=samples;i++){
    const a=(i-.5)*TAU/samples
    cumulative[i]=cumulative[i-1]+TAU/samples*Math.hypot(rx*Math.sin(a),ry*Math.cos(a))
  }
  const length=cumulative[samples]
  for(let i=0,k=1;i<samples;i++){
    const d=i*length/samples
    while(cumulative[k]<d)k++
    arc[i]=(k-1+(d-cumulative[k-1])/(cumulative[k]-cumulative[k-1]))*TAU/samples
  }
  arc[samples]=TAU
  return {rx,ry,dy,count:0,arc,length}
}

export class PlanetarySystem {
  lanes:Lane[]=[]
  members:Member[]=[]
  zoom=1
  constructor(w:number,h:number,points:Point[],search:boolean){
    const n=points.length
    const rail=search ? Math.min(325,w*.3)+w*.05 : 0
    this.width=w;this.height=h;this.search=search
    this.cx=(w-rail)/2
    const offset=Math.max(0,Math.min(24,(752-h)*.15))
    this.cy=h/2+offset
    const top=Math.min(165,Math.max(151,h*.27))
    const bottom=Math.min(107,h*.17)
    const reach=Math.min(78,Math.sqrt(Math.max(1,(w-rail-65)*(h-top-bottom))*.785/n))
    const pad=reach*.45
    const outerY=Math.max(86,this.cy-top-pad)
    const outerX=Math.max(122,(w-rail)/2-28-pad)
    const innerY=Math.min(outerY*.75,45+pad)
    const innerX=Math.min(outerX*.58,Math.max(126,innerY*1.91))
    // Select the number of rings that allows the largest common diameter.
    // Each extra ring adds circumference but reduces radial clearance.
    const arcPerRing=(lane(innerX,innerY,0).length+lane(outerX,outerY,0).length)/2
    const room=(d:number)=>Math.min((outerY-innerY)/(d-1),arcPerRing*d/n)
    let depth=2
    while(room(depth+1)>room(depth))depth++
    const gap=(outerY-innerY)/(depth-1)
    for(let j=0;j<depth;j++){
      const t=j/(depth-1),dy=((top-bottom)*.5-offset)*t
      this.lanes.push(lane(innerX+(outerX-innerX)*t,innerY+t*(outerY-innerY)+dy,dy))
    }
    // Distribute the entire layer, keeping the arc distance uniform to
    // within one slot, even when the search rail is open.
    for(let j=0;j<n;j++){
      let best=this.lanes[0]
      for(const ring of this.lanes)if(ring.length/(ring.count+1)>best.length/(best.count+1))best=ring
      best.count++
    }
    // Sorting is separate from focus priority. Hovering never changes slots.
    const order=points.slice().sort((a,b)=>a.data.seed-b.data.seed||a.data.index-b.data.index)
    let at=0
    for(let i=0;i<this.lanes.length;i++){
      const ring=this.lanes[i]
      for(let j=0;j<ring.count;j++){
        const point=order[at++]
        const variation=((point.data.seed*7919)%1)
        const size=Math.min(74,gap,ring.length/ring.count)
        this.members.push({point,lane:ring,slot:(j+.31+i*.427)/ring.count,
          diameter:size*(point.data.kind==="track" ? .79+variation*.134 : .60)})
      }
    }
  }
  width:number
  height:number
  search:boolean
  cx:number
  cy:number

  project(angle:number,zoom:number,time:number,focus:string,hover:string,current:number){
    const z=this.zoom=zoom<=1 ? .55+.45*zoom : 1+Math.min(.035,36/this.width)*(zoom-1)
    for(const {point:p,lane:r,slot,diameter} of this.members){
      const turn=slot+angle/TAU+time*(.0014+.0015*(1-r.rx/this.width))
      const u=(turn-Math.floor(turn))*samples
      const k=Math.floor(u)
      const a=r.arc[k]+(r.arc[k+1]-r.arc[k])*(u-k)
      const b=p.data
      const hot=focus===b.key||hover===b.key
      const playing=b.index===current && b.kind==="track"
      p.x=this.cx+Math.cos(a)*r.rx*z
      p.y=this.cy+(r.dy+Math.sin(a)*r.ry)*z
      p.angle=a
      p.radius=diameter*.5*z*(hot?1.34:playing?1.12:1)*(zoom>1?1+(zoom-1)*.105:1)
      p.opacity=hot||playing||b.match?1:this.search ? .42 : focus ? .74 : .97
      p.visible=true
      p.label=false
    }
  }
}
