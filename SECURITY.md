# Security policy

This repository is a governed development/pilot platform. Production release, live booking, payments and physical control remain unqualified. A passing source check or dependency audit is not a release certificate.

The [backend security policy](platform/industrial-data-platform/SECURITY.md) and [pilot threat model](platform/industrial-data-platform/docs/pilot/THREAT-MODEL.md) define its scoped identity, tenant, custody and execution boundaries. The nearest scoped policy applies to its component. Fixture desk APIs require explicit nonproduction opt-in and are always disabled in production and pilot deployments.

Report a suspected vulnerability through an established private contact with Orphic Systems. If the repository's private vulnerability-reporting channel is enabled, use that channel. Do not put credentials, customer records, live journals or an actionable private exploit in a public issue. Repository administrators still need to configure a named security contact and private reporting availability; this policy does not assert that those settings are enabled.

Include the affected revision, configuration, reachable input, expected boundary, observed behavior and a minimal sanitized reproduction. Keep source observations, inferred consequences and unverified assumptions distinct. Reviewers should preserve tenant isolation, deny-by-default execution and exact evidence custody while reproducing findings in disposable local resources.

We make no unmeasured response-time or production-support commitment. Current images require their own retained dependency/SBOM scans, runtime qualification and recovery evidence. Account-level GitHub settings and hosted scan status are separate from the presence of configuration files here.
