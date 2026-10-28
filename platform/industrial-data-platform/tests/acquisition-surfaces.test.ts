import assert from "node:assert/strict"
import test from "node:test"
import { prepareSurfaceRead } from "../src/pilot/surface-read"

test("acquisition uses the existing exact source controller for ui/export/MCP and cannot become an object/graph/dossier or arbitrary URL read",()=>{
  for(const surface of ["ui","export","mcp"]){const plan=prepareSurfaceRead({surface,source:{kind:"acquisition",planId:"synthetic-huron-usgs"}});assert.equal(plan.path,"/api/pilot/acquisition?planId=synthetic-huron-usgs");assert.equal(plan.purpose,"acquisition-status-inspection");assert.equal(plan.reviewer,false);assert.equal(plan.requiresRelease,false)}
  for(const surface of ["object","graph","dossier"])assert.throws(()=>prepareSurfaceRead({surface,source:{kind:"acquisition",planId:"synthetic-huron-usgs"}}))
  for(const source of [{kind:"acquisition",planId:"../../etc"},{kind:"acquisition",planId:"safe",url:"http://169.254.169.254"},{kind:"acquisition",planId:"safe",leaseToken:"forged"}])assert.throws(()=>prepareSurfaceRead({surface:"export",source}))
  assert.throws(()=>prepareSurfaceRead({surface:"ui",source:{kind:"acquisition",planId:"safe"}},true))
})
