import { FoundationError, hashCanonical } from "../foundation/canonical";
import { exact, identity, instant, inspectEconomicJson, object } from "../logistics/economic-contract";
export type AlertRule = {
    contract: "pilot.alert-rule.v1";
    ruleId: string;
    sourceId: string;
    metric: string;
    unit: string;
    comparison: "ABOVE" | "BELOW";
    threshold: number;
    maxAgeMs: number;
    deliveryDeadlineMs: number;
    maxAttempts: number;
    backoffMs: number;
    retentionMs: number;
    controllerServiceId: string;
    receiverServiceId: string;
    enabled: boolean;
};
export type TelemetrySample = {
    contract: "pilot.telemetry-sample.v1";
    id: string;
    tenantId: string;
    sourceId: string;
    sequence: number;
    metric: string;
    unit: string;
    value: number | null;
    observedAt: string;
    receivedAt: string;
    partial: boolean;
    conflictsWith: string[];
};
const ruleKeys = ["contract", "ruleId", "sourceId", "metric", "unit", "comparison", "threshold", "maxAgeMs", "deliveryDeadlineMs", "maxAttempts", "backoffMs", "retentionMs", "controllerServiceId", "receiverServiceId", "enabled"];
export const alertDigest = (value: unknown) => `sha256:${hashCanonical(value)}`;
export function alertError(message: string, http = 400): never { throw new FoundationError("alert-boundary", message, http); }
export function alertInteger(value: unknown, lo: number, hi: number): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < lo || value > hi)
    alertError("Bounded integer required."); return value; }
export function validateAlertRule(value: unknown): AlertRule {
    inspectEconomicJson(value);
    const r = object(value);
    exact(r, ruleKeys);
    if (r.contract !== "pilot.alert-rule.v1" || !["ABOVE", "BELOW"].includes(String(r.comparison)) || typeof r.enabled !== "boolean")
        alertError("Invalid alert rule.");
    for (const k of ["ruleId", "sourceId", "metric", "unit", "controllerServiceId", "receiverServiceId"])
        identity(r[k]);
    if (r.controllerServiceId === r.receiverServiceId)
        alertError("Dispatch and acknowledgement service identities must differ.");
    if (typeof r.threshold !== "number" || !Number.isFinite(r.threshold) || Math.abs(r.threshold) > 1e12)
        alertError("Finite bounded threshold required.");
    alertInteger(r.maxAgeMs, 1, 86400000);
    alertInteger(r.deliveryDeadlineMs, 1000, 3600000);
    alertInteger(r.maxAttempts, 1, 8);
    alertInteger(r.backoffMs, 100, 60000);
    alertInteger(r.retentionMs, 60000, 90 * 86400000);
    if ((r.retentionMs as number) < (r.deliveryDeadlineMs as number))
        alertError("Retention must cover the delivery deadline.");
    return structuredClone(r) as AlertRule;
}
export function validateTelemetrySample(value: unknown): TelemetrySample {
    inspectEconomicJson(value);
    const s = object(value);
    exact(s, ["contract", "id", "tenantId", "sourceId", "sequence", "metric", "unit", "value", "observedAt", "receivedAt", "partial", "conflictsWith"]);
    if (s.contract !== "pilot.telemetry-sample.v1" || typeof s.partial !== "boolean" || !Array.isArray(s.conflictsWith) || s.conflictsWith.length > 16)
        alertError("Invalid telemetry support.");
    for (const k of ["id", "tenantId", "sourceId", "metric", "unit"])
        identity(s[k]);
    alertInteger(s.sequence, 0, 1000000000);
    if (s.value !== null && (typeof s.value !== "number" || !Number.isFinite(s.value) || Math.abs(s.value) > 1e12))
        alertError("Finite bounded telemetry or explicit null required.");
    const observed = instant(s.observedAt), received = instant(s.receivedAt);
    if (observed > received)
        alertError("Observation follows declared receipt.");
    s.conflictsWith.forEach(identity);
    if (new Set(s.conflictsWith).size !== s.conflictsWith.length)
        alertError("Duplicate conflict identity.");
    return structuredClone(s) as TelemetrySample;
}
/** Each occurrence has its own finding. A later NO_ALERT never closes earlier alerts. */
export function assessAlert(ruleValue: unknown, sampleValue: unknown, now: Date) {
    const rule = validateAlertRule(ruleValue), sample = validateTelemetrySample(sampleValue);
    if (rule.sourceId !== sample.sourceId || rule.metric !== sample.metric || rule.unit !== sample.unit)
        alertError("Exact source, metric and unit binding required.");
    const reasons: string[] = [];
    const at = now.getTime();
    if (!Number.isFinite(at))
        alertError("Invalid assessment clock.");
    if (sample.value === null)
        reasons.push("MISSING_VALUE");
    if (sample.partial)
        reasons.push("PARTIAL_SUPPORT");
    if (sample.conflictsWith.length)
        reasons.push("CONFLICTING_SUPPORT");
    if (Date.parse(sample.receivedAt) > at)
        reasons.push("FUTURE_RECEIPT");
    if (at - Date.parse(sample.observedAt) > rule.maxAgeMs)
        reasons.push("STALE_SUPPORT");
    const crossing = sample.value !== null && (rule.comparison === "ABOVE" ? sample.value > rule.threshold : sample.value < rule.threshold);
    return { status: reasons.length ? "HELD" : crossing ? "ALERT" : "NO_ALERT", reasons, authoritative: false, physicalActionAuthorized: false, priorAlertsCleared: false } as const;
}
export function fixedLocalAlertUrl(raw: string, path: string): URL {
    const u = new URL(raw);
    if (u.protocol !== "http:" || u.hostname !== "127.0.0.1" || !u.port || u.pathname !== path || u.search || u.hash || u.username || u.password)
        alertError("Only the configured literal loopback endpoint and exact path are supported.");
    return u;
}
