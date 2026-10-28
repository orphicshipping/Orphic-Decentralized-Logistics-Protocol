import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { GET, POST } from "../src/app/api/[...path]/route"
import { API_PATHS } from "../src/foundation/http"
import { getDesk, loadDeskView, resetDesk } from "../src/foundation/desk"
import { isFoundationError } from "../src/foundation/canonical"
import DeskPage from "../src/app/desk/page"
import RetrievePage from "../src/app/retrieve/page"
import PathPage from "../src/app/path/page"

function withMode(mode: string | undefined, pilot: string | undefined, optIn: string | undefined, run: () => Promise<void>) {
  const names = ["NODE_ENV", "PILOT_DEPLOYMENT", "ORPHIC_FIXTURE_API"] as const
  const old = names.map(n => process.env[n])
  for (const [i,n] of names.entries()) { const v = [mode,pilot,optIn][i]; if (v === undefined) delete process.env[n]; else Reflect.set(process.env,n,v) }
  return run().finally(() => names.forEach((n,i) => { if (old[i] === undefined) delete process.env[n]; else Reflect.set(process.env,n,old[i]) }))
}

test("fixture GET/POST paths fail closed before parameter or body access", async () => {
  for (const mode of [undefined, "production", "development", "test", "invalid"])
    for (const pilot of [undefined, "false", "true"])
      for (const optIn of [undefined, "false", "true"]) {
        if ((mode === "development" || mode === "test") && pilot !== "true" && optIn === "true") continue
        await withMode(mode,pilot,optIn,async () => {
          for (const route of [...API_PATHS, "/unknown", "/unknown/nested"])
            for (const dispatch of [GET,POST]) {
              const req = new Request(`http://local.test${route}`, { method: dispatch === GET ? "GET" : "POST" })
              const context = { get params(): Promise<{path: string[]}> { throw new Error("must not parse fixture route") } }
              const result = await dispatch(req,context)
              assert.equal(result.status,404,`${mode}/${pilot}/${optIn}/${route}`)
              assert.equal(result.headers.get("cache-control"),"no-store")
            }
        })
      }
})

test("disabled desk access cannot return a cached fixture or delete/create local data", async () => {
  const owned = fs.mkdtempSync(path.join(os.tmpdir(),"orphic-fixture-boundary-")), oldCwd = process.cwd()
  const key = Symbol.for("huron.desk"), oldSlot = Reflect.get(globalThis,key)
  fs.mkdirSync(path.join(owned,"data")); fs.writeFileSync(path.join(owned,"data","sentinel"),"keep")
  try {
    process.chdir(owned)
    Reflect.set(globalThis,key,{foundation:{fixtureSentinel:true}})
    await withMode("production","false","true",async () => {
      for (const access of [getDesk,loadDeskView,resetDesk]) assert.throws(access,e => isFoundationError(e) && e.code === "fixture-disabled")
      assert.equal(fs.readFileSync(path.join(owned,"data","sentinel"),"utf8"),"keep")
      assert.equal(fs.existsSync(path.join(owned,"data","desk")),false)
    })
    await withMode("development",undefined,"true",async () => assert.deepEqual(getDesk(),{fixtureSentinel:true}))
  } finally { process.chdir(oldCwd); if (oldSlot === undefined) Reflect.deleteProperty(globalThis,key); else Reflect.set(globalThis,key,oldSlot); fs.rmSync(owned,{recursive:true,force:true}) }
})

test("all fixture-backed pages return Next404 before reading fixture state",async () => {
  await withMode("production",undefined,"true",async () => {
    for (const page of [DeskPage,RetrievePage,PathPage]) assert.throws(page,e => e instanceof Error && e.message.includes("NEXT_HTTP_ERROR_FALLBACK;404"))
  })
})
