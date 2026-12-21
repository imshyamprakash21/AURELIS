import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Cover } from "./Cover"
import { AurelisMark } from "./Logo"
import { environment, playback } from "./audio"
import { formatTime, type Track } from "./library"
import { Lyrics, resolutionOf } from "./NowPlaying"
import Analyser from "./Analyser"
import { readMode, intensityOf, modes, type Mode } from "./immersion"
import { Response } from "./immersion"
import { visuals } from "./quality"
import "./immersive.css"

const MODE_KEY = "aurelis.immersive.view", LEVEL_KEY = "aurelis.immersive.intensity"
const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const save = (key: string, value: string) => { try { localStorage.setItem(key,value) } catch { /* optional */ } }

export type WindowControl = {
  isFullscreen: () => Promise<boolean>
  setFullscreen: (on:boolean) => Promise<void>
}
type Props = {
  canNext: boolean; canPrev: boolean; canSeek: boolean
  track: Track; playing: boolean; closing: boolean; volume: number
  windowControl?: WindowControl
  onVolume?: (v: number) => void
  onToggle: () => void; onPrev: () => void; onNext: () => void
  onSeek: (t: number) => void; onExit: () => void; onClosed: () => void
}

const paths = {
  Celestial: "M20 12a8 8 0 1 1-8-8m6-2v6m-3-3h6M5 16c-7 5 5 3 12-2 6-4 6-7 3-6",
  Lyrical: "M4 5h16M4 10h10M4 15h16M4 20h8",
  Spectral: "M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4",
  volume: "M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6m3-9q6 6 0 12",
  muted: "M3 9h4l5-4v14l-5-4H3zM16 10l5 5m-5 0 5-5",
  expand: "M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5",
  shrink: "M9 4v5H4m16 0h-5V4M4 15h5v5m6 0v-5h5",
  intensity: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0",
  exit: "M5 5l14 14M5 19 19 5",
  prev: "M6 5v14M18 5 8 12l10 7Z",
  next: "M18 5v14M6 5l10 7-10 7Z",
  play: "M6 4l13 8-13 8Z",
  pause: "M7 5h3v14H7zM14 5h3v14h-3z",
}
function Icon({name, filled=false}: {name:keyof typeof paths; filled?:boolean}) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill={filled?"currentColor":"none"} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>
}

function useFullScreen(host: WindowControl|undefined) {
  const [full, setFull]=useState(false)
  const [failed, setFailed]=useState(false)
  const pending=useRef(false)
  useEffect(()=>{
    if (!host) {
      const changed=()=>setFull(!!document.fullscreenElement)
      document.addEventListener("fullscreenchange",changed)
      changed()
      return ()=>document.removeEventListener("fullscreenchange",changed)
    }
    let alive=true, original:boolean|undefined
    const entered=host.isFullscreen().then(async existing=>{
      if (!alive) return
      original=existing
      if (!existing) await host.setFullscreen(true)
      if (alive) setFull(true)
    }).catch(()=>{ if (alive) setFailed(true) })
    return ()=>{
      alive=false
      void entered.then(()=>{
        if (original!==undefined) return host.setFullscreen(original)
      }).catch(()=>{})
    }
  },[host])
  const toggle=async()=>{
    if (pending.current) return
    pending.current=true
    try {
      if (host) { await host.setFullscreen(!full); setFull(!full) }
      else if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
      setFailed(false)
    } catch { setFailed(true) }
    finally { pending.current=false }
  }
  return {full,toggle,failed}
}

// Keep the sleeve planar. Only translation and uniform scaling touch the
// image. A separate wash, fine dust and a moving reflection carry the light.
const Sleeve=memo(function Sleeve({track,amount,mode}:{track:Track;amount:number;mode:Mode}){
  const root=useRef<HTMLDivElement>(null)
  const level=useRef(amount)
  level.current=amount
  useEffect(()=>{
    const el=root.current!,plate=el.querySelector<HTMLElement>(".sleeve-plane")!
    const tint=el.querySelector<HTMLElement>(".sleeve-wash")!
    const light=plate.querySelector<HTMLElement>(".sleeve-light")!
    const dust=el.querySelector("canvas")!,ctx=dust.getContext("2d")
    const grains=Array.from({length:132},(_,i)=>({x:i*.61803399%1,y:i*.41421356%1,z:.2+(i*.31707%1)*.8}))
    const energy=new Response()
    let aimX=0,aimY=0,x=0,y=0,raf=0,last=0
    const pointer=(e:PointerEvent)=>{aimX=e.clientX/innerWidth-.5;aimY=e.clientY/innerHeight-.5}
    const tick=(t:number)=>{
      raf=requestAnimationFrame(tick)
      const reduced=environment.reduced
      if(document.hidden||t-last<1000/(reduced?12:visuals.economy?20:40))return
      const dt=Math.min(.09,(t-last)/1000);last=t
      const m=reduced?0:level.current
      energy.update(environment.frame,playback.playing,dt,level.current,reduced)
      x+=(aimX-x)*(1-Math.exp(-4*dt));y+=(aimY-y)*(1-Math.exp(-4*dt))
      if(ctx && el.dataset.view==="Celestial"){
        const w=el.clientWidth,h=el.clientHeight
        if(dust.width!==w || dust.height!==h){dust.width=w;dust.height=h}
        ctx.clearRect(0,0,w,h)
        const a=m*energy.phase*.025
        ctx.fillStyle="rgb("+environment.light.join(",")+")"
        for(const grain of grains){
          const u=grain.x*w+Math.cos(grain.y*14+a)*m*grain.z*22
          const v=grain.y*h+Math.sin(grain.x*12+a)*m*grain.z*18
          ctx.globalAlpha=(.14+.36*grain.z+energy.treble*.16)*Math.min(1,Math.abs(u/w-.7)*5+.06)
          ctx.beginPath();ctx.arc(u,v,.45+grain.z*.86,0,Math.PI*2);ctx.fill()
        }
      }
      const dx=m*(x*20+Math.sin(energy.phase*.69)*4),dy=m*(y*16+Math.cos(energy.phase)*3)
      plate.style.transform="translate3d("+dx.toFixed(2)+"px,"+dy.toFixed(2)+"px,0) scale("+(reduced?1:1+energy.bass*.019).toFixed(4)+")"
      tint.style.transform="translate3d("+(-dx*2).toFixed(2)+"px,"+(-dy*2).toFixed(2)+"px,0) scale("+(reduced?1:1+energy.mid*.048).toFixed(4)+")"
      tint.style.opacity=(.44+energy.energy*.32).toFixed(3)
      light.style.opacity=(.045+energy.treble*.10+energy.flash*.09).toFixed(3)
      light.style.transform="translateX("+(m*x*50+energy.mid*12).toFixed(2)+"%)"
    }
    window.addEventListener("pointermove",pointer)
    raf=requestAnimationFrame(tick)
    return ()=>{window.removeEventListener("pointermove",pointer);cancelAnimationFrame(raf)}
  },[])
  return <div ref={root} className="sleeve-scene" data-view={mode} aria-hidden="true">
    <div className="sleeve-wash">{track.native?.image&&<img key={track.id} alt="" src={track.native.image}/>}</div>
    <canvas hidden={mode!=="Celestial"}/>
    <div className="sleeve-position"><div className="sleeve-plane"><Cover track={track} large/><i className="sleeve-light"/></div></div>
  </div>
})

const NowLyrics = memo(function NowLyrics({track, seek}:{track:Track; seek:Props["onSeek"]}) {
  if (track.native && !track.native.plain && !track.native.lines?.length) {
    return <div className="imv-quiet">
      <span>{track.native.lines ? "No lyrics available" : "Looking for lyrics…"}</span>
      <h2>{track.title}</h2>
      <p>{track.artist}</p>
    </div>
  }
  return <Lyrics track={track} onSeek={seek} variant="immersive" />
},(a,b)=>a.track.id===b.track.id && a.track.native?.lines===b.track.native?.lines &&
  a.track.native?.plain===b.track.native?.plain && a.track.lyrics===b.track.lyrics && a.seek===b.seek)

function Timeline({duration,seek,enabled}:{duration:number;seek:Props["onSeek"];enabled:boolean}) {
  const input=useRef<HTMLInputElement>(null), elapsed=useRef<HTMLTimeElement>(null)
  const dragging=useRef(false)
  useLayoutEffect(()=>{
    const slider=input.current!, clock=elapsed.current!
    let raf=0, prev=-1, second=-1
    const paint=()=>{
      raf=requestAnimationFrame(paint)
      const pos=dragging.current ? slider.valueAsNumber : Math.round(playback.now()*20)/20
      if (prev===pos) return
      prev=pos
      slider.value=String(pos)
      slider.style.setProperty("--p",duration ? Math.min(100,100*pos/duration)+"%" : "0%")
      if (Math.floor(pos)!==second) {
        second=Math.floor(pos)
        clock.textContent=formatTime(pos)
        slider.setAttribute("aria-valuetext",formatTime(pos)+(duration?" of "+formatTime(duration):""))
      }
    }
    paint()
    return ()=>cancelAnimationFrame(raf)
  },[duration])
  return <div className="imv-time">
    <time ref={elapsed}/>
    <input ref={input} type="range" aria-label="Seek" disabled={!enabled||!duration} min="0" max={duration||1}
      step=".05"
      onPointerDown={e=>{
        if (e.button !== 0) return
        dragging.current=true
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerCancel={()=>{dragging.current=false}}
      onLostPointerCapture={e=>{
        if (dragging.current) seek(e.currentTarget.valueAsNumber)
        dragging.current=false
      }}
      onChange={e=>{ if (!dragging.current) seek(e.currentTarget.valueAsNumber) }}/>
    <time>{duration?formatTime(duration):"—"}</time>
  </div>
}

function Volume({value,change}:{value:number; change:(v:number)=>void}) {
  const [level,setLevel]=useState(value)
  const saved=useRef(value||.25), timer=useRef(0), requested=useRef(value)
  useEffect(()=>{ if (!timer.current) setLevel(value) },[value])
  useEffect(()=>()=>clearTimeout(timer.current),[])
  const move=(n:number)=>{
    setLevel(n)
    requested.current=n
    if (n) saved.current=n
    if (!timer.current) timer.current=window.setTimeout(()=>{
      timer.current=0
      change(requested.current)
    },40)
  }
  return <div className="imv-volume">
    <button aria-label={level?"Mute":"Unmute"} title={level?"Mute":"Unmute"} onClick={()=>move(level?0:saved.current)}><Icon name={level?"volume":"muted"}/></button>
    <input aria-label="Volume" title={Math.round(level*100)+"%"} type="range" min="0" max="100" value={Math.round(level*100)}
      style={{"--p":level*100+"%"} as React.CSSProperties} onChange={e=>move(Number(e.target.value)/100)}/>
  </div>
}

export default function Immersive(props: Props) {
  const {track,playing,closing,onExit,canPrev,canNext,canSeek,onNext,onPrev,onToggle,onVolume,volume,windowControl}=props
  const root=useRef<HTMLDivElement>(null)
  const [mode,select]=useState<Mode>(()=>readMode(read(MODE_KEY)))
  const [amount,adjust]=useState(()=>intensityOf(read(LEVEL_KEY)))
  const [panel,setPanel]=useState(false)
  const options=useRef<HTMLButtonElement>(null)
  const latest=useRef(props)
  latest.current=props
  const seek=useCallback((seconds:number)=>latest.current.onSeek(seconds),[])
  const {full,toggle,failed}=useFullScreen(windowControl)
  const choose=(m:Mode)=>{ select(m); save(MODE_KEY,m); setPanel(false) }
  const native=import.meta.env.MODE === "native"
  const source=[track.format.codec, resolutionOf(track)].filter(s=>s && s!=="—").join(" · ")

  useLayoutEffect(()=>{
    const el=root.current!, top=document.querySelector<HTMLElement>(".topbar")
    el.focus({preventScroll:true})
    if (top) top.inert=true
    let timer=0
    const wake=()=>{
      el.toggleAttribute("data-awake",true)
      window.clearTimeout(timer)
      timer=window.setTimeout(()=>{
        el.toggleAttribute("data-awake",false)
        setPanel(false)
      },3500)
    }
    wake()
    const events=["pointermove","pointerdown","keydown","wheel","focusin"] as const
    events.forEach(event=>window.addEventListener(event,wake,{passive:true,capture:true}))
    return ()=>{
      window.clearTimeout(timer)
      if (top) top.inert=false
      events.forEach(event=>window.removeEventListener(event,wake,true))
      if (!windowControl && document.fullscreenElement) void document.exitFullscreen().catch(()=>{})
    }
  },[windowControl])
  useEffect(()=>{
    if (!closing) return
    const timer=window.setTimeout(()=>latest.current.onClosed(),environment.reduced?0:340)
    return ()=>clearTimeout(timer)
  },[closing])

  // A mode switch can unmount the focused inspector or slider. Keep
  // subsequent keyboard commands in the dialog when that happens.
  useLayoutEffect(()=>{
    if (document.activeElement===document.body) root.current?.focus({preventScroll:true})
  },[mode,track.id,panel])

  function key(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
    const k=e.key.toLowerCase()
    const input=e.target instanceof HTMLInputElement
    if (k==="tab") {
      const items=root.current!.querySelectorAll<HTMLElement>("button:enabled:not([tabindex='-1']),input:enabled,[tabindex='0']")
      const first=items[0], last=items[items.length-1]
      if (e.shiftKey && (e.target===first||e.target===root.current)) { last?.focus(); e.preventDefault() }
      else if (!e.shiftKey && e.target===last) { first?.focus(); e.preventDefault() }
      return
    }
    if (k==="escape" && panel) { setPanel(false); options.current?.focus() }
    else if (k==="escape" || k==="i") onExit()
    else if (k==="f" || k==="f11") { if (!e.repeat) void toggle() }
    else if (k==="v") { if (!e.repeat) choose(modes[(modes.indexOf(mode)+1)%3]) }
    else if (["1","2","3"].includes(k)) choose(modes[Number(k)-1])
    else if (k===" " && !(e.target instanceof HTMLButtonElement && !e.target.classList.contains("ctl-play"))) { if (!e.repeat) onToggle() }
    else if (!input && (k==="arrowright"||k==="arrowleft")) {
      const forward=k==="arrowright"
      if (e.shiftKey) { if(forward?canNext:canPrev) (forward?onNext:onPrev)() }
      else if (canSeek) seek(Math.max(0, Math.min(track.duration, playback.now()+(forward?5:-5))))
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  return <div ref={root} className={`imv${closing?" is-closing":""}${panel?" panel-open":""}`}
    role="dialog" aria-modal="true" aria-label={"Immersive · "+track.title} data-mode={mode} tabIndex={-1}
    style={{"--strength":amount} as React.CSSProperties} onKeyDown={key}
    onPointerDown={e=>{ if (panel && !(e.target as Element).closest(".imv-settings")) setPanel(false) }}>
    <Sleeve mode={mode} track={track} amount={amount} key={track.id}/>
    <header className="imv-heading">
      <div className="imv-name"><AurelisMark size={29}/><b>Aurelis</b><i/>{mode}</div>
      <div className="imv-record">
        <div>
          <strong>{mode==="Celestial"?track.album:track.title}</strong>
          <span>{!native?"Simulated signal":mode==="Celestial"?source:track.artist}</span>
        </div>

      </div>
    </header>
    <div className="imv-title" aria-hidden={mode!=="Celestial"} key={track.id}>
      <h1 title={track.title}>{track.title}</h1>
      <p>{track.artist}</p>
    </div>
    <div className="imv-lyrics">
      <NowLyrics track={track} seek={seek}/>
    </div>
    {mode==="Spectral" && <div className="imv-spectrum"><Analyser variant="detail" precision/></div>}
    <div className="imv-dock" role="group" aria-label="Immersive controls">
      {failed && <span className="imv-failure" role="status">Fullscreen unavailable</span>}
      <Timeline key={track.id} duration={track.duration} seek={seek} enabled={canSeek}/>
      <div className="imv-controls">
        <div className="imv-transport">
          <button disabled={!canPrev} onClick={onPrev} aria-label="Previous track" title="Previous · Shift + ←"><Icon name="prev" filled/></button>
          <button className="ctl-play" onClick={onToggle} aria-label={playing?"Pause":"Play"} title="Play or pause · Space">
            <Icon name={playing?"pause":"play"} filled/>
          </button>
          <button disabled={!canNext} onClick={onNext} aria-label="Next track" title="Next · Shift + →"><Icon name="next" filled/></button>
        </div>
        <div className="imv-modes" role="group" aria-label="Presentation">
          {modes.map((name,i)=><button key={name} aria-pressed={mode===name} onClick={()=>choose(name)} aria-label={name}
            title={name+" · "+(i+1)+"   /   Cycle · V"} aria-keyshortcuts={String(i+1)}>
            <Icon name={name}/><span>{name}</span>
          </button>)}
        </div>
        <div className="imv-options">
          {onVolume && <Volume value={volume} change={onVolume}/>}
          <div className="imv-settings">
            <button ref={options} onClick={()=>setPanel(p=>!p)} aria-expanded={panel} aria-label="Visual intensity" title="Visual intensity"><Icon name="intensity"/></button>
            {panel && <label className="imv-level">Visual intensity <span>{Math.round(amount*100)}%</span>
              <input aria-label="Visual intensity" autoFocus type="range" min="0" max="100" value={Math.round(amount*100)}
                style={{"--p":amount*100+"%"} as React.CSSProperties}
                onChange={e=>{ const n=Number(e.target.value)/100; adjust(n); save(LEVEL_KEY,String(n)) }}/>
            </label>}
          </div>
          <button onClick={()=>void toggle()} aria-pressed={full} aria-label={full?"Windowed":"Fullscreen"} aria-keyshortcuts="F" title="Toggle fullscreen · F"><Icon name={full?"shrink":"expand"}/></button>
          <button onClick={onExit} aria-label="Exit immersive" title="Exit immersive · Esc" aria-keyshortcuts="Escape"><Icon name="exit"/></button>
        </div>
      </div>
    </div>
  </div>
}
