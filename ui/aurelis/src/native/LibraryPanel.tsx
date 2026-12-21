import {useEffect,useRef,useState} from "react"
import type {Action,Change,CollectionPage,Privacy,Shelf,Transport} from "./bridge"
import {stored,saveOption,visuals} from "../aurelis/quality"
import {intensityOf} from "../aurelis/immersion"
import "./panel.css"

export type Panel = {section:"settings"|"playlists"|"queue"; song?:{index:number;title:string}}
type Props = {
  panel:Panel; close:()=>void; page:CollectionPage|null; control:(a:Action)=>unknown
  state:Transport; privacy:Privacy|null; busy:boolean; count:number; loaded:boolean
  choose:()=>void; review:()=>void; error:string; dismiss:()=>void
}
const tabs=["Audio","Library","Playback","Appearance","Immersive","Performance","Lyrics","Privacy","Integrations","About"]
export function restoreType(){
  document.documentElement.classList.toggle("large-lyrics",stored("lyrics","Standard")==="Large")
}
function Settings({state:s,control,busy,count,loaded,choose,review,privacy}:Props){
  const [tab,setTab]=useState(tabs[0])
  const [intensity,setIntensity]=useState(()=>intensityOf(stored("immersive.intensity","")))
  const [,refresh]=useState(0)
  const choices=(selected:string,values:string[],act:(value:string)=>void)=><div className="options7">
    {values.map(value=><button key={value} aria-pressed={selected===value} onClick={()=>{act(value);refresh(n=>n+1)}}>{value}</button>)}
  </div>
  const active=s.status==="playing"||s.status==="paused"
  return <div className="settings7">
    <nav aria-label="Settings">{tabs.map(t=><button key={t} aria-current={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</nav>
    <section key={tab}><h3>{tab==="About"?"AURELIS Universe":tab}</h3>
    {tab==="Audio" && <>
      <strong>{s.device||"Windows default output"}</strong>
      <p>{s.rate && s.channels ? s.rate.toLocaleString()+" Hz · "+s.channels+" channels · f32 stream" : "Stream configuration appears during playback."}</p>
      <label>Player volume · {Math.round(s.volume*100)}%
        <input type="range" min="0" max="100" value={Math.round(s.volume*100)} onChange={e=>control({type:"volume",value:e.target.valueAsNumber/100})}/></label>
      <p>Change the default output in Windows Sound settings. Reopening restarts the stream at the current position and may briefly interrupt playback.</p>
      <button disabled={!active} onClick={()=>control({type:"reopen"})}>Reopen default output</button>
    </>}
    {tab==="Library" && <><strong>{loaded?count+" local tracks":"No folder selected"}</strong>
      <p>One folder and its subfolders at a time. Switching folders replaces the queue and stops playback. A rescan keeps a compatible active queue.</p>
      <button disabled={busy} onClick={choose}>Choose folder</button>
      <button disabled={busy||!loaded} onClick={()=>control({type:"rescan"})}>{busy?"Scanning…":"Rescan"}</button></>}
    {tab==="Playback" && <><strong>{s.queueLength} in queue</strong>
      <p>Turn off continuous playback to stop at the end of each track and keep the queue. This setting lasts until you exit. Windows media keys follow the active session.</p>
      <button role="switch" aria-checked={s.autoAdvance} onClick={()=>control({type:"autoAdvance",enabled:!s.autoAdvance})}>Continuous playback {s.autoAdvance?"on":"off"}</button>
      <button disabled={!active} onClick={()=>control({type:"stop"})}>Stop playback</button>
      <p>Space · Play or pause<br/>Left / right · Seek five seconds in the player<br/>I · Enter or leave Immersive</p></>}
    {tab==="Appearance" && <><p>Respect the system motion preference or reduce motion for this player.</p>
      {choices(visuals.calm?"Reduced":"System",["System","Reduced"],v=>{visuals.calm=v==="Reduced";saveOption("calm",visuals.calm?"on":"off")})}</>}
    {tab==="Immersive" && <><label>Visual intensity · {Math.round(intensity*100)}%
      <input type="range" min="0" max="100" value={Math.round(intensity*100)} onChange={e=>{const v=e.target.valueAsNumber/100;setIntensity(v);saveOption("immersive.intensity",String(v))}}/></label>
      <p>Applies when Immersive opens. Use 1, 2 and 3 to switch between Celestial, Lyrical and Spectral.</p></>}
    {tab==="Performance" && <><p>Adaptive slows visual updates on battery when reported, or when frames arrive late. Audio processing stays independent.</p>
      {choices(visuals.quality,["Adaptive","Economy","Full"],v=>{visuals.quality=v;saveOption("quality",v)})}</>}
    {tab==="Lyrics" && <><p>Text size in Now Playing. Place a matching .elrc or .lrc beside the audio file for synchronized lyrics.</p>
      {choices(stored("lyrics","Standard"),["Standard","Large"],v=>{saveOption("lyrics",v);restoreType()})}</>}
    {tab==="Privacy" && <><p>Listening activity stays on this device. Collection and history are managed separately for each music folder.</p>
      {loaded && privacy ? <><button role="switch" aria-checked={privacy.enabled} disabled={privacy.fault} onClick={()=>control({type:"collect",enabled:!privacy.enabled})}>Collection {privacy.enabled?"on":"off"}</button>
      <button onClick={review}>Review history &amp; privacy</button></>:<strong>Choose a folder to manage its history.</strong>}</>}
    {tab==="Integrations" && <><strong>Discord Rich Presence</strong>
      <p>Optional for this session. Shares the playing title or filename, artist, album and timing with Discord desktop. Discord may publish it on your profile. No online artwork lookup.</p>
      <button role="switch" aria-checked={s.sharing} onClick={()=>control({type:"presence",enabled:!s.sharing})}>{s.sharing?"Disable sharing":"Enable sharing…"}</button>
      {s.sharing && <p>Enabled for this session. Publication depends on Discord and your account settings.</p>}</>}
    {tab==="About" && <><strong>0.1.3 · Private Windows candidate</strong><p>Local playback powered by Rust and WebView2. License notices and a software inventory accompany the installer.</p></>}
    </section>
  </div>
}
export default function LibraryPanel(props:Props){
  const {panel,close,page:p,control,state,error,dismiss}=props
  const [confirm,setConfirm]=useState(false),[name,setName]=useState("")
  const ref=useRef<HTMLDialogElement>(null)
  const settings=panel.section==="settings"
  function load(view:Shelf,offset=0,list?:number|null,edit?:Change){
    setConfirm(false);setName("");dismiss()
    control({type:"collection",request:{view,list,offset,revision:p?.revision,edit}})
  }
  useEffect(()=>{
    const el=ref.current!;el.showModal()
    if(panel.section!=="settings")control({type:"collection",request:{view:panel.section,offset:panel.section==="queue"?(state.cursor??0):0}})
    return ()=>el.close()
  },[control,panel])
  const queue=p?.view==="queue",lists=p?.view==="playlists"
  const first=queue?(state.cursor??-1)+1:0
  const mutate=(edit:Change)=>p && load(p.view,p.offset,p.list,edit)
  const song=panel.song
  return <dialog ref={ref} className="panel7" aria-label={settings?"Settings":"Library manager"} onCancel={e=>{e.preventDefault();close()}}>
    <header><h2>{settings?"Settings":queue?"Play queue":lists?"Playlists":p?.name||"Playlist"}</h2><button onClick={close}>Close ×</button></header>
    {error && <p role="alert">{error} <button onClick={dismiss}>Dismiss</button></p>}
    {settings?<Settings {...props}/>:p && <>
      <div className="tools7">
        {!queue && !lists && <button onClick={()=>load("playlists",p.list??0)}>‹ Playlists</button>}
        {!queue && p.editable && <form onSubmit={e=>{e.preventDefault();if(name.trim())mutate({op:lists?"create":"rename",name:name.trim()})}}>
          <input aria-label="Playlist name" placeholder={lists?"New playlist name":"New name"} value={name} onChange={e=>setName(e.target.value)} maxLength={64}/>
          <button disabled={!name.trim()}>{lists?"Create":"Rename"}</button></form>}
        {!lists && !queue && <><button disabled={!p.total} onClick={()=>mutate({op:"start"})}>Play playlist</button>
          <button disabled={!p.total} onClick={()=>mutate({op:"append"})}>Queue all</button>
          {p.editable && (confirm?<><button onClick={()=>mutate({op:"delete",confirmed:true})}>Confirm deletion</button><button onClick={()=>setConfirm(false)}>Cancel</button></>:<button onClick={()=>setConfirm(true)}>Delete…</button>)}</>}
        {queue && <button disabled={p.total<=first} onClick={()=>mutate({op:"clear"})}>Clear upcoming</button>}
      </div>
      {song && !lists && (queue||p.editable) && <button className="add7" onClick={()=>mutate({op:queue?"enqueue":"add",index:song.index})}>＋ {queue?"Queue":"Add"} {song.title}</button>}
      {song && lists && <p>Choose or create a playlist for {song.title}.</p>}
      {!queue && !p.editable && <p>Playlist storage is protected. Check the library folder.</p>}
      <section key={p.view+p.offset} className="rows7">
      {!p.total && <p>{lists?"Create a playlist to start collecting tracks.":"Use the ＋ next to a song in Library to add tracks."}</p>}
      {p.rows.map((r,k)=>{
        const at=p.offset+k,canEdit=queue?at>=first:p.editable
        return <div key={at} aria-current={queue && state.cursor===at}>
          <span>{at+1}</span>
          <button className="track7" disabled={r.index===null} onClick={()=>{
            if(lists)load("tracks",0,at)
            else if(queue)mutate({op:"jump",at})
            else if(r.index!==null)control({type:"play",index:r.index})
          }}>{r.name}<small>{r.detail}</small></button>
          {!lists && canEdit && <>
            <button aria-label={"Move up "+r.name} disabled={at===first} onClick={()=>load(p.view,at-1,p.list,{op:"move",at,to:at-1})}>↑</button>
            <button aria-label={"Move down "+r.name} disabled={at+1===p.total} onClick={()=>load(p.view,at+1,p.list,{op:"move",at,to:at+1})}>↓</button>
            <button onClick={()=>mutate({op:"remove",at})}>Remove</button></>}
        </div>
      })}</section>
      <footer><button disabled={!p.offset} onClick={()=>load(p.view,p.offset-1,p.list)}>Previous</button>
        <span>{p.total?p.offset+1:0}–{p.offset+p.rows.length} of {p.total}</span>
        <button disabled={p.offset+p.rows.length>=p.total} onClick={()=>load(p.view,p.offset+p.rows.length,p.list)}>Next</button></footer>
    </>}
  </dialog>
}
