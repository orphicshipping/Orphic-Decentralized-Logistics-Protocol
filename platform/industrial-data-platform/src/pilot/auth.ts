import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose"

import { FoundationError } from "../foundation/canonical"

export type PilotIdentityConfig = {
  issuer: string
  audience: string
  jwksUrl: string
  tenantClaim: string
  rolesClaim: string
}

export type PilotPrincipal = {
  subject: string
  tenantId: string
  roles: string[]
  serviceId: string | null
  assurance: "oidc-verified"
  workflowPlanId?: string
  alertRuleId?: string
  acquisitionPlanId?: string
}

// Resolvers retain jose's public-key cache, refresh cooldown and in-flight
// request sharing. Only configured key-server identities are retained; every
// token still undergoes signature, issuer, audience, tenant and role checks.
const remoteResolvers = new Map<string,ReturnType<typeof createRemoteJWKSet>>()
const MAX_REMOTE_RESOLVERS = 16
function remoteResolver(config: PilotIdentityConfig): ReturnType<typeof createRemoteJWKSet> {
  const identity = new URL(config.jwksUrl).href
  let resolver = remoteResolvers.get(identity)
  if (resolver) remoteResolvers.delete(identity)
  else resolver = createRemoteJWKSet(new URL(identity))
  remoteResolvers.set(identity,resolver)
  if (remoteResolvers.size > MAX_REMOTE_RESOLVERS) remoteResolvers.delete(remoteResolvers.keys().next().value!)
  return resolver
}

export async function authenticatePilotRequest(
  request: Request,
  config: PilotIdentityConfig,
  requiredRoles: string[],
  verificationKey?: CryptoKey | Uint8Array | JWTVerifyGetKey,
): Promise<PilotPrincipal> {
  const authorization = request.headers.get("authorization")
  if (!authorization?.startsWith("Bearer ")) throw new FoundationError("unauthenticated", "A bearer token is required.", 401)
  const token = authorization.slice(7).trim()
  if (!token || token.startsWith("local.")) throw new FoundationError("fixture-token-refused", "Local fixture tokens are refused by the pilot profile.", 401)
  const key = verificationKey ?? remoteResolver(config)
  let payload
  try {
    payload = (await jwtVerify(token, key, {
      issuer: config.issuer,
      audience: config.audience,
      algorithms: ["RS256", "ES256", "EdDSA"],
      clockTolerance: 5,
      maxTokenAge: "15m",
    })).payload
  } catch {
    throw new FoundationError("unauthenticated", "The bearer token could not be verified.", 401)
  }
  if (Object.hasOwn(payload, "alert_rule") && (typeof payload.alert_rule !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(payload.alert_rule))) {
    throw new FoundationError("identity-scope", "The verified alert rule scope is malformed.", 403)
  }
  if (Object.hasOwn(payload, "acquisition_plan") && (typeof payload.acquisition_plan !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(payload.acquisition_plan))) {
    throw new FoundationError("identity-scope", "The verified acquisition plan scope is malformed.", 403)
  }
  if (Object.hasOwn(payload, "workflow_plan") && (typeof payload.workflow_plan !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(payload.workflow_plan))) {
    throw new FoundationError("identity-scope", "The verified workflow plan scope is malformed.", 403)
  }
  const subject = typeof payload.sub === "string" ? payload.sub : ""
  const tenantId = claimString(payload[config.tenantClaim])
  const roles = claimStrings(payload[config.rolesClaim])
  const requestedTenant = request.headers.get("x-tenant-id")?.trim() ?? ""
  if (!subject || !tenantId || !requestedTenant) throw new FoundationError("unauthenticated", "The verified identity needs subject and tenant claims plus an x-tenant-id request boundary.", 401)
  if (tenantId !== requestedTenant) throw new FoundationError("tenant-mismatch", "The verified tenant does not match the requested tenant.", 403)
  if (requiredRoles.some((role) => !roles.includes(role))) throw new FoundationError("forbidden", "The verified identity lacks a required pilot role.", 403)
  return {
    subject,
    tenantId,
    roles,
    serviceId: claimString(payload.client_id) || claimString(payload.azp) || null,
    assurance: "oidc-verified",
    ...(typeof payload.alert_rule === "string" ? { alertRuleId: payload.alert_rule } : {}),
    ...(typeof payload.workflow_plan === "string" ? { workflowPlanId: payload.workflow_plan } : {}),
    ...(typeof payload.acquisition_plan === "string" ? { acquisitionPlanId: payload.acquisition_plan } : {}),
  }
}

function claimString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function claimStrings(value: unknown): string[] {
  if (typeof value === "string") return value.split(/[ ,]/).map((item) => item.trim()).filter(Boolean)
  if (Array.isArray(value)) return [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0))]
  return []
}
