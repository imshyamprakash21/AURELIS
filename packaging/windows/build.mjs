// Run with Node 24 from the repository root after building the native release.
import {existsSync,mkdirSync,copyFileSync,readFileSync,writeFileSync} from "node:fs"
import {join,resolve} from "node:path"
import {execFileSync} from "node:child_process"
import {createHash} from "node:crypto"
const root="target/phase81",out=root+"/release"
const version=JSON.parse(execFileSync('cargo',['metadata','--offline','--locked','--no-deps','--format-version','1'],{encoding:'utf8'})).packages.find(p=>p.name==='aurelis-universe').version
if(!readFileSync('packaging/windows/INSTALL.txt','utf8').startsWith('AURELIS Universe '+version+' '))throw Error('Check kit version in INSTALL.txt')
const tools=process.env.WIX_TOOLS||root+"/wix/tools"
const test=process.argv.includes("--test-upgrade")
const hash=p=>createHash("sha256").update(readFileSync(p)).digest("hex").toUpperCase()
const run=(file,args)=>execFileSync(file,args,{stdio:"inherit"})
if(!existsSync(join(tools,"candle.exe")))throw Error("Set WIX_TOOLS to the WiX v3 bin directory")
mkdirSync(out,{recursive:true})
copyFileSync("target/release/aurelis-universe.exe",out+"/aurelis-universe.exe")
copyFileSync("LICENSE",out+"/LICENSE.txt")
const license=readFileSync("LICENSE","utf8").replace(/[\\{}]/g,"\\$&").replace(/\r?\n/g,"\\par ")
writeFileSync(root+"/license.rtf","{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Segoe UI;}}\\f0\\fs18 "+license+"}","ascii")
run(process.execPath,["packaging/windows/inventory.mjs"])
function build(version,dest){
  const [title,upgrade,player,menu]=test?
    ["AURELIS Validation 7","CA349475-39D3-458C-823D-7302D2B607E6","9A0F3B99-5BCE-414D-B3D0-F11910532F80","25A87DBA-2334-4C5F-B8D8-27997804018A"]:
    ["AURELIS Universe","50A01E64-7CD3-44F1-A09D-576E72A30506","4EB8578D-8665-4F06-85D0-6BB2AED2BB25","548E125F-28C3-490C-8888-87BB2ED81DCE"]
  const obj=root+"/Aurelis.wixobj"
  run(join(tools,"candle.exe"),["-nologo","-arch","x64","-dTitle="+title,"-dUpgrade="+upgrade,"-dPlayerGuid="+player,"-dMenuGuid="+menu,"-dVersion="+version,"-out",obj,"packaging/windows/Aurelis.wxs"])
  run(join(tools,"light.exe"),["-nologo","-ext","WixUIExtension","-out",dest,"-pdbout",root+"/Aurelis.wixpdb",obj])
}
if(test){
  build("0.1.0",root+"/previous-test.msi")
  build(version,root+"/current-test.msi")
}else{
  const msi="AURELIS-"+version+"-x64.msi"
  build(version,out+"/"+msi)
  const files=[msi,"aurelis-universe.exe","LICENSE.txt","aurelis.cdx.json","THIRD-PARTY-NOTICES.txt"]
  if(process.argv.includes("--offline-kit")){
    const runtime="MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
    run("powershell.exe",["-NoProfile","-Command","$s=Get-AuthenticodeSignature target/phase81/"+runtime+"; if($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,'){throw 'Unverified Microsoft runtime'}"])
    writeFileSync(root+"/Runtime-SHA256.txt",hash(root+"/"+runtime)+"  "+runtime+"\r\n")
    const zip="AURELIS-"+version+"-offline-x64.zip"
    run("tar.exe",["-a","-cf",out+"/"+zip,"-C",resolve(out),msi,"-C",resolve(root),runtime,"Runtime-SHA256.txt","-C",resolve("packaging/windows"),"INSTALL.txt"])
    files.push(zip)
  }
  const sums=files.sort().map(f=>hash(out+"/"+f)+"  "+f).join("\r\n")+"\r\n"
  writeFileSync(out+"/SHA256SUMS.txt",sums)
  console.log(sums)
}
