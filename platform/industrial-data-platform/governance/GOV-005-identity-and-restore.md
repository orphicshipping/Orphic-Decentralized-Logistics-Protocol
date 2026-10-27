# GOV-005 Identity and restore

Sessions in this profile carry `local-development` assurance. They are named fixtures for the qualification desk. They are not production identity and they do not isolate tenants beyond the workspace check.

The current policy owner lives in `governance/policy-owner.json`, outside the ledger snapshot. Restore copies the journal and blobs, then asks that facade which generation is current. Rights from an older generation do not revive. Expired rights do not revive. If the facade cannot supply an owner, the restored ledger is sealed and even a previously authorized reviewer cannot read it.
