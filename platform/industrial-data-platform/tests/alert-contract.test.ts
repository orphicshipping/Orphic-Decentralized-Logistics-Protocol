import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, writeFileSync, symlinkSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { alertToken,readAlertFeed } from "../src/pilot/alert-controller";
import { assessAlert, fixedLocalAlertUrl, validateAlertRule, validateTelemetrySample } from "../src/pilot/alert-contract";
import { rule, sample } from "./alert-fixtures";
const now = new Date("2026-10-29T12:00:01.000Z");
test("threshold equality is not crossing; uncertainty cannot turn into clearance", () => {
    const r = rule(), s = sample();
    assert.equal(assessAlert(r, s, now).status, "ALERT");
    s.value = 8;
    assert.equal(assessAlert(r, s, now).status, "NO_ALERT");
    s.partial = true;
    assert.equal(assessAlert(r, s, now).status, "HELD");
    s.partial = false;
    s.conflictsWith = ["contradiction"];
    assert.equal(assessAlert(r, s, now).status, "HELD");
    s.conflictsWith = [];
    s.value = null;
    assert.deepEqual(assessAlert(r, s, now).reasons, ["MISSING_VALUE"]);
    assert.equal(assessAlert(r, s, now).priorAlertsCleared, false);
});
test("future/stale support and incompatible declared units cannot invent an alert clearance", () => {
    const r = rule(), s = sample();
    assert.equal(assessAlert(r, s, new Date("2026-10-29T12:01:00.001Z")).status, "HELD");
    assert.equal(assessAlert(r, s, new Date("2026-10-29T11:59:59.999Z")).status, "HELD");
    s.unit = "Fahrenheit";
    assert.throws(() => assessAlert(r, s, now));
});
test("bounds, JSON metadata and independent acknowledgement identity fail closed", () => {
    const r = rule();
    r.receiverServiceId = r.controllerServiceId;
    assert.throws(() => validateAlertRule(r));
    for (const value of [NaN, Infinity, 1e13]) {
        const s = sample();
        s.value = value;
        assert.throws(() => validateTelemetrySample(s));
    }
    for (const field of ["threshold", "maxAttempts", "backoffMs", "deliveryDeadlineMs", "retentionMs"]) {
        const bad = { ...rule(), [field]: null };
        assert.throws(() => validateAlertRule(bad));
    }
    let invoked = false;
    assert.throws(() => validateAlertRule({ ...rule(), get extra() { invoked = true; return 1; } }));
    assert.equal(invoked, false);
    assert.throws(() => validateTelemetrySample({ ...sample(), dispatchAuthorized: true }));
});
test("local transport accepts only fixed literal loopback paths", () => {
    assert.equal(fixedLocalAlertUrl("http://127.0.0.1:4317/alerts", "/alerts").pathname, "/alerts");
    for (const url of ["https://example.com/alerts", "http://localhost:4317/alerts", "http://127.0.0.1:4317/alerts?url=https://example.com", "http://user@127.0.0.1:4317/alerts", "http://127.0.0.1:4317/other"]) {
        assert.throws(() => fixedLocalAlertUrl(url, "/alerts"));
    }
});
test("local controller credentials are private bounded regular files", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "orphic-alert-files-")), token = path.join(dir, "token"), link = path.join(dir, "link");
    try {
        writeFileSync(token, "synthetic-token", { mode: 0o600 });
        assert.equal(alertToken(token), "synthetic-token");
        symlinkSync(token, link);
        assert.throws(() => alertToken(link));
        chmodSync(token, 0o644);
        assert.throws(() => alertToken(token));
        chmodSync(token, 0o600);
        writeFileSync(token, "x".repeat(8193));
        assert.throws(() => alertToken(token));
        writeFileSync(token, "one\ntwo");
        assert.throws(() => alertToken(token));
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("feed decoding preserves finite values and rejects ambiguous raw evidence",()=>{
 const dir=mkdtempSync(path.join(tmpdir(),"orphic-alert-feed-")),file=path.join(dir,"feed")
 try {
  const value=JSON.stringify([sample()]);writeFileSync(file,value);assert.deepEqual(readAlertFeed(file),[sample()]);
  writeFileSync(file,value.replace('"value":9','"value":1e-9999'));assert.throws(()=>readAlertFeed(file),/underflows/);
  writeFileSync(file,value.replace('"value":9','"value":9,"value":0'));assert.throws(()=>readAlertFeed(file),/Duplicate/);
  writeFileSync(file,Buffer.from([0xff]));assert.throws(()=>readAlertFeed(file));
 }finally{rmSync(dir,{recursive:true,force:true})}
})
