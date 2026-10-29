import assert from "node:assert/strict"
import test from "node:test"
import { NextRequest } from "next/server"
import { contentSecurityPolicy } from "../src/pilot/content-security-policy"
import { middleware } from "../src/middleware"

test("production scripts require a nonce and refuse inline event attributes",()=>{
  const policy=contentSecurityPolicy("AAAAAAAAAAAAAAAAAAAAAA==")
  const script=policy.split(";").find(s=>s.trim().startsWith("script-src "))!
  assert.match(script,/'nonce-AAAAAAAAAAAAAAAAAAAAAA=='/)
  assert.ok(!script.includes("unsafe-inline")&&!script.includes("unsafe-eval"))
  assert.match(policy,/script-src-attr 'none'/);assert.match(policy,/object-src 'none'/)
  assert.match(contentSecurityPolicy("AAAAAAAAAAAAAAAAAAAAAA==",true),/unsafe-eval/)
  for(const value of ["","attacker","AAAAAAAAAAAAAAAAAAAAAA==' 'unsafe-inline","AAAAAAAAAAAAAAAAAAAAAA==\r\nx: y"])assert.throws(()=>contentSecurityPolicy(value))
})

test("middleware ignores supplied nonce/CSP and binds independent request and response nonces",()=>{
  const request=new NextRequest("http://local.test/",{headers:{"x-nonce":"attacker","content-security-policy":"script-src * 'unsafe-inline'"}})
  const responses=[middleware(request),middleware(request)]
  const nonces=responses.map(response=>{
    const policy=response.headers.get("content-security-policy")!
    const nonce=policy.match(/'nonce-([^']+)'/)![1]
    assert.match(nonce,/^[A-Za-z0-9+/]{22}==$/)
    assert.equal(response.headers.get("x-middleware-request-x-nonce"),nonce)
    assert.equal(response.headers.get("x-middleware-request-content-security-policy"),policy)
    assert.ok(!policy.includes("attacker"));return nonce
  })
  assert.notEqual(nonces[0],nonces[1])
})
