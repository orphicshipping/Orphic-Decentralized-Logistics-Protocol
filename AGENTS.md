# Engineering scope

Build the freight decision on the existing ledger, intake, and execution services. Do not copy those authorities into a second tree.

Business rules live in `src/logistics`. The operator pages call those functions. A provider adapter may translate an external payload. It does not approve a quote or admit a source.

Unknown money is missing. A booking without execution authority is a dry run. Production release stays NO-GO until the release evidence exists.

Do not commit secrets, raw customer documents, or the live journal.
