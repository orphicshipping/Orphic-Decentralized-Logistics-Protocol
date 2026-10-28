# Security

Fixture desk sessions require both `ORPHIC_FIXTURE_API=true` and an explicit development/test process. They are disabled by default and always disabled in production or pilot deployment, including cached desk access and reset. The pilot profile rejects fixture tokens and verifies OIDC issuer, audience, tenant, and roles, but no real identity provider is configured in this repository.

Do not commit credentials, customer documents, or live journals. `.env.example` lists names only.

Booking, document custody, and a public API stay closed. The operator desk plans an enquiry and records a dry run. It does not complete a shipment.

The pilot threat model and current blocking findings are in [`docs/pilot/THREAT-MODEL.md`](docs/pilot/THREAT-MODEL.md) and [`docs/pilot/SECURITY-REVIEW.md`](docs/pilot/SECURITY-REVIEW.md). A clean dependency review, scanned immutable images, hosted secret management, and a completed recovery exercise remain release gates.
