// Offline production + build inventory. Keep user paths out of the distributable.
import {readFileSync,writeFileSync,readdirSync,realpathSync,existsSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {execFileSync} from 'node:child_process'
const root='target/phase81/release'
const read=p=>readFileSync(p,'utf8').replace(/^\uFEFF/,'')
const rust=JSON.parse(execFileSync('cargo',['metadata','--offline','--locked','--format-version','1','--features','aurelis-universe/desktop','--filter-platform','x86_64-pc-windows-msvc'],{encoding:'utf8',maxBuffer:64*1024*1024}))
const pkgs=new Map(rust.packages.map(p=>[p.id,p]))
const edges=new Map(rust.resolve.nodes.map(p=>[p.id,p.deps.filter(d=>d.dep_kinds.some(k=>k.kind!=='dev')).map(d=>d.pkg)]))
const components=[],dependencies=[],notices=[],missing=[]
const ids=new Map()
const licenses=new Map()
function add(dir,name,version,type,license,extra) {
  const ref='pkg:'+type+'/'+name.replace('@','%40')+'@'+version
  if(ids.has(ref))return ref
  ids.set(ref,true)
  const c={type:'library',name,version,'bom-ref':ref,purl:ref}
  if(license)c.licenses=[{license:{name:license}}]
  components.push(c)
  const files=readdirSync(dir,{withFileTypes:true}).filter(f=>f.isFile() && /^(licen[cs]e|notice|copying|copyright|unlicense)([._-]|$)/i.test(f.name)).map(f=>join(dir,f.name))
  for(const path of [extra,join(dir,'LICENSES'),join(dir,'licenses')]) {
    if(path && existsSync(path) && !files.includes(path)){
      if(path===extra)files.push(path)
      else for(const f of readdirSync(path,{withFileTypes:true}))if(f.isFile())files.push(join(path,f.name))
    }
  }
  if (!files.length && type==="cargo"){
    const supplement=name.startsWith('aurelis-')?'LICENSE'
      :name.startsWith('symphonia')||name==='selectors'?'packaging/windows/licenses/mpl.txt'
      :name.startsWith('webview2-com')?'packaging/windows/licenses/webview2.txt'
      :name.startsWith('dasp_')?'packaging/windows/licenses/dasp.txt':null
    if(supplement)files.push(supplement)
  }
  const title=name+' '+version+' · '+(license||'see upstream')
  if(name==='realfft')notices.push('realfft declares MIT in Cargo.toml and README. No copyright notice or standalone license file in the crate. Authors as published: '+pkgs.get(rust.packages.find(p=>p.name===name).id).authors.join(', '))
  notices.push(title+'\nhttps://'+(type==='cargo'?'crates.io/crates/'+name+'/'+version:'www.npmjs.com/package/'+name+'/v/'+version))
  if(!files.length)missing.push(title)
  for(const f of new Set(files)){
    const text=read(f).trim()
    if(!licenses.has(text))licenses.set(text,new Set())
    licenses.get(text).add(title)
  }
  return ref
}
const seen=new Map()
function visit(id){
  if(seen.has(id))return seen.get(id)
  const p=pkgs.get(id)
  const ref=add(dirname(p.manifest_path),p.name,p.version,'cargo',p.license,p.license_file)
  seen.set(id,ref)
  const dependsOn=[...new Set(edges.get(id).map(visit))]
  dependencies.push({ref,dependsOn})
  return ref
}
const app=visit(rust.packages.find(p=>p.name==='aurelis-universe').id)
function npm(path) {
  const dir=realpathSync(path)
  if(seen.has(dir))return seen.get(dir)
  const p=JSON.parse(read(join(dir,'package.json')))
  const ref=add(dir,p.name,p.version,'npm',p.license)
  seen.set(dir,ref)
  const dependsOn=Object.keys(p.dependencies||{}).map(name=>{
    let base=dir
    while(base!==dirname(base)){
      const dep=join(base,'node_modules',name)
      if(existsSync(join(dep,'package.json')))return npm(dep)
      base=dirname(base)
    }
    throw Error(name)
  })
  dependencies.push({ref,dependsOn})
  return ref
}
const ui='ui/aurelis'
const js=Object.keys(JSON.parse(read(ui+'/package.json')).dependencies).map(n=>npm(ui+'/node_modules/'+n))
dependencies.find(p=>p.ref===app).dependsOn.push(...js)
const product = components.splice(components.findIndex(c=>c['bom-ref']===app),1)[0]
product.type='application'
writeFileSync(root+'/aurelis.cdx.json',JSON.stringify({bomFormat:'CycloneDX',specVersion:'1.5',version:1,metadata:{component:product},components,dependencies},null,2))
writeFileSync(root+'/THIRD-PARTY-NOTICES.txt',['AURELIS Universe · Windows x64','Rust runtime and build dependencies, production JavaScript packages.','WebView2 is a separate Microsoft runtime under its own terms.',...notices.sort(),...Array.from(licenses,([body,owners])=>[...owners].sort().join('\n')+'\n\n'+body)].join('\n\n'))
writeFileSync('target/phase81/license-review.txt',missing.join('\n'))
console.log(components.length,'components,',missing.length,'packages without standalone license files')
