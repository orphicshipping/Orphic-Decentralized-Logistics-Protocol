import { createHash } from "node:crypto"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { FoundationError } from "../foundation/canonical"

const CONTRACT="pilot.process-guardian.v1"
const source=fileURLToPath(new URL("../../native/process-guardian.c",import.meta.url))
const packaged=fileURLToPath(new URL("../../bin/orphic-process-guardian",import.meta.url))
let selected: string | null=null

function sha(file:string):string { return createHash("sha256").update(fs.readFileSync(file)).digest("hex") }
function safeFile(file:string):void {
  const stat=fs.lstatSync(file)
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>1024*1024||(stat.mode&0o022)!==0) throw new Error("Unsafe guardian artifact.")
}
function environment():NodeJS.ProcessEnv {
  const env:NodeJS.ProcessEnv={NODE_ENV:"production"}
  for(const name of ["PATH","HOME","LANG","LC_ALL","TMPDIR"] as const) if(process.env[name]!=null) env[name]=process.env[name]
  return env
}
function verify(binary:string, sourceSha256:string):void {
  safeFile(binary)
  safeFile(`${binary}.manifest.json`)
  if(fs.statSync(`${binary}.manifest.json`).size>4096) throw new Error("Oversized guardian artifact manifest.")
  const manifest=JSON.parse(fs.readFileSync(`${binary}.manifest.json`,"utf8")) as Record<string,unknown>
  if(manifest.contract!==CONTRACT||manifest.sourceSha256!==sourceSha256||manifest.binarySha256!==sha(binary)) throw new Error("Guardian artifact binding mismatch.")
  const check=spawnSync(binary,["--probe"],{env:environment(),encoding:"utf8",timeout:2000,maxBuffer:4096})
  if(check.status!==0) throw new Error("The guardian's native isolation probe failed.")
  const probe=JSON.parse(check.stdout) as Record<string,unknown>
  if(probe.contract!==CONTRACT||probe.subreaper!==true||probe.childSeccomp!==true||probe.protectedGuardian!==true) throw new Error("The native guardian did not establish process custody.")
}

/** Production images contain the compiled guardian and its exact-source/binary
 * manifest. Trusted local development can compile that same small source once;
 * there is no weaker process-group fallback when the host lacks its controls.
 */
export function processGuardianCommand(maximumRuntimeMs=60_000):{file:string;args:string[]} {
  if(process.platform!=="linux") throw new FoundationError("worker-isolation-unavailable","Kernel execution requires the Linux process guardian.",503)
  if(!Number.isSafeInteger(maximumRuntimeMs)||maximumRuntimeMs<1||maximumRuntimeMs>900_000) throw new FoundationError("worker-process-limit","The guardian needs a bounded positive runtime no greater than 15 minutes.")
  try {
    if(!selected) {
      const sourceSha256=sha(source),override=process.env.PILOT_PROCESS_GUARDIAN_BIN
      if(override) {
        if(!path.isAbsolute(override)||!/^[a-f0-9]{64}$/.test(process.env.PILOT_PROCESS_GUARDIAN_SHA256??"")||sha(override)!==process.env.PILOT_PROCESS_GUARDIAN_SHA256) throw new Error("Guardian override requires its exact binary identity.")
        verify(override,sourceSha256);selected=override
      } else if(fs.existsSync(packaged)) { verify(packaged,sourceSha256);selected=packaged }
      else {
        if(process.env.PILOT_DEPLOYMENT==="true"||process.env.PILOT_KERNEL_SOCKET?.startsWith("/run/orphic-kernel/")) throw new Error("The production image has no packaged guardian.")
        const parent=path.join(os.tmpdir(),`orphic-process-guardian-${process.getuid?.()??"local"}`)
        fs.mkdirSync(parent,{recursive:true,mode:0o700})
        const stat=fs.lstatSync(parent)
        if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0||stat.uid!==process.getuid?.()) throw new Error("Unsafe local guardian build directory.")
        const directory=path.join(parent,`${process.arch}-${sourceSha256}`),binary=path.join(directory,"orphic-process-guardian")
        if(!fs.existsSync(binary)) {
          const work=fs.mkdtempSync(path.join(parent,"build-"))
          try {
            const output=path.join(work,"orphic-process-guardian")
            const compilation=spawnSync("cc",["-std=c11","-O2","-Wall","-Wextra","-Werror",source,"-o",output],{env:environment(),encoding:"utf8",timeout:30_000,maxBuffer:64*1024})
            if(compilation.status!==0) throw new Error("The local native guardian could not be compiled.")
            fs.chmodSync(output,0o555)
            fs.writeFileSync(`${output}.manifest.json`,JSON.stringify({contract:CONTRACT,sourceSha256,binarySha256:sha(output)}),{mode:0o444})
            try { fs.renameSync(work,directory) } catch(error) { if(!fs.existsSync(binary)) throw error }
          } finally { fs.rmSync(work,{recursive:true,force:true}) }
        }
        verify(binary,sourceSha256);selected=binary
      }
    }
    return {file:selected,args:["--max-runtime-ms",String(maximumRuntimeMs),"--"]}
  } catch {
    throw new FoundationError("worker-isolation-unavailable","The exact-source native process guardian is unavailable or failed its isolation probe.",503)
  }
}
