import fs from "node:fs";
import { identity, object } from "../logistics/economic-contract";
import { parseStrictJson } from "./strict-json";
import { readBoundedBody } from "../platform/transport";
import { alertDigest, alertError, fixedLocalAlertUrl, validateTelemetrySample } from "./alert-contract";
export type AlertControllerConfig = {
    api: string;
    receiver: string;
    tokenFile: string;
    receiverTokenFile: string;
    tenantId: string;
    ruleId: string;
    pollMs: number;
};
function boundedLocalFile(filename: string, maximum: number, privateFile = false): Buffer {
    const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > maximum || (privateFile && (stat.mode & 0o077) !== 0))
            alertError("A bounded regular local file with the required permissions is needed.");
        const buffer = Buffer.alloc(maximum + 1), length = fs.readSync(fd, buffer, 0, buffer.length, 0);
        if (length > maximum)
            alertError("Local file exceeds its byte budget.");
        return buffer.subarray(0, length);
    }
    finally {
        fs.closeSync(fd);
    }
}
export function alertToken(filename: string): string {
    const value = boundedLocalFile(filename, 8192, true).toString("utf8").trim();
    if (!value || /[\r\n]/.test(value))
        alertError("Invalid token file.");
    return value;
}
export function loadAlertControllerConfig(env: NodeJS.ProcessEnv = process.env): AlertControllerConfig {
    if (env.PILOT_LOCAL_REHEARSAL !== "true")
        alertError("This alert transport is qualified for explicit local rehearsal only.");
    const api = fixedLocalAlertUrl(env.PILOT_ALERT_API ?? "", "/api/pilot/alerts").href, receiver = fixedLocalAlertUrl(env.PILOT_ALERT_RECEIVER ?? "", "/alerts").href;
    const tokenFile = env.PILOT_ALERT_TOKEN_FILE ?? "", receiverTokenFile = env.PILOT_ALERT_RECEIVER_TOKEN_FILE ?? "";
    alertToken(tokenFile);
    alertToken(receiverTokenFile);
    return { api, receiver, tokenFile, receiverTokenFile, tenantId: identity(env.PILOT_TENANT_ID), ruleId: identity(env.PILOT_ALERT_RULE_ID), pollMs: 1000 };
}
export async function alertApi(config: Pick<AlertControllerConfig, "api" | "tokenFile" | "tenantId" | "ruleId">, body: Record<string, unknown>, signal: AbortSignal) {
    fixedLocalAlertUrl(config.api, "/api/pilot/alerts");
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
    const response = await fetch(config.api, { method: "POST", redirect: "error", headers: { authorization: `Bearer ${alertToken(config.tokenFile)}`, "x-tenant-id": config.tenantId, "content-type": "application/json" }, body: JSON.stringify({ ...body, ruleId: config.ruleId }), signal: deadline });
    const bytes = await readBoundedBody(response.body, "alert-api", 256 * 1024, deadline);
    if (!response.ok)
        alertError(`Alert API refused with status ${response.status}.`, response.status);
    return object(JSON.parse(bytes.toString("utf8")));
}
export async function dispatchAlertOnce(config: AlertControllerConfig, signal: AbortSignal) {
    fixedLocalAlertUrl(config.api, "/api/pilot/alerts");
    fixedLocalAlertUrl(config.receiver, "/alerts");
    const lease = await alertApi(config, { operation: "claim" }, signal);
    if (lease.claimed !== true)
        return { state: "idle" };
    const binding = { occurrenceId: lease.occurrenceId, attempt: lease.attempt, leaseToken: lease.leaseToken };
    // The fixed receiver protocol deduplicates by occurrenceId/messageDigest.
    // HTTP success is never an acknowledgement: only its separate signed callback
    // to the broker can install ACKNOWLEDGED under the exact current fence.
    try {
        const response = await fetch(config.receiver, { method: "POST", redirect: "error", headers: { authorization: `Bearer ${alertToken(config.receiverTokenFile)}`, "content-type": "application/json", "idempotency-key": String(lease.occurrenceId) }, body: JSON.stringify({ contract: "pilot.alert-delivery.v1", tenantId: config.tenantId, ruleId: config.ruleId, ...lease }), signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]) });
        await response.body?.cancel();
    }
    catch { /* Persist ambiguity; never infer non-delivery or an ACK. */ }
    if (signal.aborted)
        return { state: "UNKNOWN" };
    const outcome = await alertApi(config, { operation: "outcome", ...binding }, signal);
    return { state: outcome.acknowledged === true ? "ACKNOWLEDGED" : "UNKNOWN" };
}
export function readAlertFeed(filename: string) {
    const values = parseStrictJson(new TextDecoder("utf-8", { fatal:true }).decode(boundedLocalFile(filename,1024*1024)));
    if (!Array.isArray(values) || values.length > 256) alertError("At most 256 telemetry records per local feed.");
    return values.map(validateTelemetrySample);
}
/** A bounded append-only local feed. The database's sequence is the durable
 * cursor: restart resumes from the committed nextSequence, not local memory. */
export async function collectAlertFeedOnce(config: AlertControllerConfig, filename: string, signal: AbortSignal) {
    fixedLocalAlertUrl(config.api, "/api/pilot/alerts");
    const samples = readAlertFeed(filename);
    for (let i = 0; i < samples.length; i++)
        if (samples[i]!.sequence !== i || samples[i]!.tenantId !== config.tenantId)
            alertError("A contiguous tenant-bound feed is required.");
    const status = await alertApi(config, { operation: "status" }, signal), next = status.nextSequence;
    if (typeof next !== "number" || !Number.isSafeInteger(next) || next < 0 || next > samples.length)
        alertError("Feed does not cover its durable cursor.");
    let prefix: string | null = null;
    for (const sample of samples.slice(0, next))
        prefix = alertDigest({ previous: prefix, sample });
    if (prefix !== status.prefixDigest)
        alertError("The local feed prefix differs from its durable intake commitment.");
    let committed = 0;
    for (const sample of samples.slice(next, next + 16)) {
        const intake = new URL(config.api);
        intake.pathname = "/api/pilot/observations";
        const response = await fetch(intake, { method: "POST", redirect: "error", headers: { authorization: `Bearer ${alertToken(config.tokenFile)}`, "x-tenant-id": config.tenantId, "content-type": "application/json" }, body: JSON.stringify({ observation: sample }), signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]) });
        if (!response.ok)
            alertError("Telemetry retention failed closed.", response.status);
        const ref = object(JSON.parse((await readBoundedBody(response.body, "telemetry-intake", 8192, signal)).toString("utf8")));
        await alertApi(config, { operation: "ingest", revision: status.revision, observation: { observationId: ref.observationId, observationDigest: ref.observationDigest } }, signal);
        committed++;
    }
    return { committed, nextSequence: next + committed };
}
