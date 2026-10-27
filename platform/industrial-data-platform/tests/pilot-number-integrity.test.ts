import assert from "node:assert/strict"
import test from "node:test"
import { parseStrictJson } from "../src/pilot/strict-json"
import { parsePilotRequestBytes } from "../src/pilot/request-json"
import { isFoundationError } from "../src/foundation/canonical"

test("nonzero scientific JSON observations cannot become exact zero before retention",()=>{
  for(const token of ["1e-9999","-1e-9999","0.0001e-9999","-2e-324"]){
    assert.throws(()=>parseStrictJson(`{"observed":${token}}`),/underflow/)
    assert.throws(()=>parsePilotRequestBytes(new TextEncoder().encode(`{"observation":{"id":"partial","value":${token}}}`)),(error:unknown)=>isFoundationError(error)&&error.code==="pilot-json")
  }
})

test("explicit zero, signed zero, absence and representable subnormal evidence remain distinct",()=>{
  const parsed=parseStrictJson('{"zero":0e-9999,"negativeZero":-0.000e-9999,"small":5e-324,"missing":null}') as Record<string,unknown>
  assert.equal(parsed.zero,0);assert.ok(Object.is(parsed.negativeZero,-0))
  assert.equal(parsed.small,Number.MIN_VALUE);assert.equal(parsed.missing,null)
  assert.equal(Object.hasOwn(parsed,"absent"),false)
})
