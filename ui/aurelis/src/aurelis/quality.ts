export type Quality = "Adaptive" | "Economy" | "Full"
export function stored(key:string, fallback:string) {
  try {return localStorage.getItem("aurelis."+key) ?? fallback} catch {return fallback}
}
export function saveOption(key:string,value:string) {
  try {localStorage.setItem("aurelis."+key,value)} catch { /* session only */ }
}
export function budget(quality:string,onBattery:boolean,delayed:boolean) {
  return quality==="Economy" || (quality!=="Full" && (onBattery || delayed))
}
export const visuals={
  quality:stored("quality","Adaptive"), battery:false, slow:false, calm:stored("calm","off")==="on",
  get economy(){return budget(this.quality,this.battery,this.slow)}
}
export function watchPower(){
  type Battery=EventTarget & {charging:boolean}
  const api=navigator as Navigator & {getBattery?:()=>Promise<Battery>}
  void api.getBattery?.().then(b=>{
    const update=()=>{visuals.battery=!b.charging}
    update(); b.addEventListener("chargingchange",update)
  }).catch(()=>{})
}
// Sample rAF delivery over a window with hysteresis. A hidden page is not overload.
let seen=0,late=0,previous=0,stable=0
export function observeFrame(now:number,hidden:boolean){
  if(hidden){previous=0;seen=late=0;return}
  if(previous && now-previous>24)late++
  previous=now
  if(++seen>=120){
    if(late>15){visuals.slow=true;stable=0}
    else if(late<5 && ++stable>=5)visuals.slow=false
    seen=late=0
  }
}

// Keep fractional time between refreshes (e.g. 144 Hz serving a 60 Hz canvas).
// After suspension drop missed paints instead of trying to catch up.
export function paintClock() {
  let due = 0
  return (now:number, hz:number) => {
    if(now + 0.5 < due) return false
    const step = 1000 / hz
    due = (now - due >= step ? now : due) + step
    return true
  }
}
