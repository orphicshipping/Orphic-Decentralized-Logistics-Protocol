# Ownership

> Current database scope: PostgreSQL owns durable coordination for jobs, attempts, claims, packages, custody and closed workflows (schema owner: `src/scaling/postgres.ts`). Disposable PostgreSQL rehearsals test those mechanisms; persistence is not a future cutover and does not create a second canonical authority.

This tree is the operator workflow. It does not replace the services that already own records, execution, or acquisition.

| Concern | Owner |
|---|---|
| Canonical records, admission, rights | Existing ledger |
| Method execution | Existing execution service |
| Source acquisition | Existing intake |
| Enquiry, quote, booking dry run, margin views | This operator desk |
| Database migrations for a future cutover | Not a second authority. The local PostgreSQL rehearsal is isolated and is dropped. |

`company-logistics/` is a drawing of the product. It is not a rename of this repository and not a second copy of the ledger.

Raw feeds, customer documents, invoices, GNSS archives, and the live journal stay out of Git. Git holds code, schemas, policies, tests, and sanitized examples.
