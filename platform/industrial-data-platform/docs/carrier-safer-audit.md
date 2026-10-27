# Retained DOT SAFER extraction

`carrier.safer-extract` is an original native Node operation for extracting a
bounded table-label profile from supplied retained HTML. It uses the existing
tenant-bound request, worker, artifact and review services. No DOT request,
Python wrapper, browser, linked page or external plugin is executed.

## Uploaded source identity and coverage

The uploaded
`API-written-in-Python-to-fetch-data-from-the-Department-of-Transportation-s-master.zip`
has SHA-256
`b37a191c1621a3f24167628514248817e9ee9af42236879c801bd845e28c88ab`:
17,535 compressed bytes, 15 regular files and 45,809 extracted bytes. The exact
source remains outside the application under `/workspace/donor-wave6-20261027/dot`.
All regular-file byte counts and SHA-256 values were checked against the archive
manifest. All eight Python files were structurally parsed without importing them.
No Git revision or current remote equivalence is inferred from the ZIP.

The root MIT license, copyright 2017 Arthur, has SHA-256
`cadc7ad1a941e99d6d2d879b2adbcf862e5c7a9b8772cef83de784d7e3207bc0`.
The local implementation is original; no donor implementation, credentials,
customer snapshot or Python environment is copied into the application.

The 497-line `safer/html.py` extraction/normalization path received deep review,
together with `safer/api.py`, `crawler.py`, `search.py`, the `Company` constructor
and the result-to-fetch methods in `results.py`. Repetitive property accessors,
README usage, package metadata, configuration, exception declarations and the two
CI workflows received structural/interface review. This accounts for all 15
files without claiming identical line-by-line depth or a donor test result.
Embedded example commands and publishing instructions were treated as source
material and were not executed.

## Mechanisms retained and strengthened

The donor identifies a company by USDOT and distinguishes its reported USDOT
status from operating-authority status. It retrieves and parses company-snapshot
HTML, selected classifications, inspections, crashes and review information.
Those mechanisms are useful for a freight counterparty evidence record, while
the successful scrape itself establishes no approval or live regulatory validity.

Concrete donor limitations informed the native contract:

- `process_company_snapshot` selects the seventh table and numeric row/cell
  positions. Extra layout tables or a source markup change can shift meanings.
  The native operation finds supported labels within table rows and preserves
  each candidate rather than relying on page-wide table positions.
- `process_extracted_text` turns text containing the substring `none` into null.
  That can erase a legitimate name. Local absent markers are field-specific and
  exact; `NONE SUCH TRUCKING` remains a name.
- `process_final_dictionary` unconditionally resets four safety-review fields
  to `None`, after extraction. `Company.__init__` also binds its safety-rating
  date from `safety_review_date`. The local method retains independently labelled
  dates and never substitutes review date for rating date.
- Failed integer conversions lose their original reason in several fields;
  grouped conversions can leave mixed strings and integers. Local count zero,
  absence, invalid formatting, unsafe integers and conflicting candidates are
  distinct, with the original normalized token and exact cell binding retained.
- The HTTP session performs requests without a timeout in `api.py`; search and
  company wrappers perform additional fetches. None of those network or browser
  side effects is part of this local extraction contract.
- The supplied tree has no donor test suite. Its workflow runs pylint and its
  publishing workflow uses a release token; neither was executed here.

## Native input and output

The exact request has `contract`, `tenantId`, `operationId`,
`inputObservationIds`, `sourceObservationIds`, `conflictsWith`, `partial`,
`documentLocator`, `retrievedAt`, `expectedUsdot` and `rawDocumentHtml`.
Input references must equal the complete sorted source/conflict union. HTML is
bounded to 40 KiB of exact UTF-8 Unicode scalar text; the retained request has a
separate 58 KiB bound, including JSON escaping. Expected USDOT is null or the
canonical positive 1–9 digit grammar `^[1-9][0-9]{0,8}$`; it stays a string.
No leading-zero or floating-point identity coercion is performed.

The supported field set includes USDOT, entity/name/status, power-unit and driver
counts, and independently labelled service/review/form/update dates. It does not
claim to implement every donor field. Inspection/crash matrices, classifications,
addresses, telephone numbers and unlabelled review tables are not inferred.
Unrecognized header labels remain visible. Raw document bytes remain retained
by the existing intake service; the extractor returns their digest and byte count.

Every field keeps its candidates, normalized text, explicit absence/invalid
reason, table/row/cell location, original character and UTF-8 byte range and raw
cell SHA-256. Equal repeated values retain multiple bindings; contradictory
values or a known/unknown mixture cannot overwrite one another. Unsupported
counts, dates and identities remain unavailable. Source `None` for a date means
`NONE_REPORTED`, not a verified absence of an order.

Expected-identity comparison yields `MATCHED_DECLARATION`, `MISMATCH`, `UNBOUND`
or `UNRESOLVED`. A match compares the supplied number only: it authenticates
neither the document nor the carrier, and creates no approval. Retrieval time
is explicit caller metadata; date labels are calendar days without an inferred
timezone, effective instant, expiry policy or current-state claim.

## HTML and authority boundaries

The parser is a small inert tokenizer for ordinary labelled table cells. It
supports bounded comments, quoted tags, inline formatting and optional td/th/tr
closes. Script comment/escape syntax and nested templates are conservatively
refused rather than approximating browser script states. Script/style/template/raw-text containers are not executed or used to
manufacture records. Source URLs, event-handler attributes and image references
are never fetched. Unknown/malformed markup, depth/token/occurrence/byte excess
and unsupported Unicode/entity input are refused or explicitly held; no silent
truncation occurs. This profile is not a browser DOM or general HTML sanitizer.

The receipt remains `UNADMITTED`, with exact input/result digests and complete
declared lineage. `carrierApproved`, `operatingAuthorityVerified`,
`safetyRatingVerified`, `sourceIdentityAuthenticated`,
`measurementSupportEstablished`, `authoritative` and `executionAuthorized` are
false. Reported `ACTIVE` or authorization text is preserved without turning it
into evidence of insurance, commercial rights, permitted cargo or booking power.

## Verification

Focused tests cover source custody through CRLF/Unicode, exact cell byte ranges,
inline text, explicit zero versus absence, grouping and invalid counts,
duplicate/conflicting fields, identity holds, real calendar validation, inserted
layout tables, nested tables, raw-text containers and inert source references.
They also cover optional closes, no-match pages, partial/conflict lineage,
malformed/oversized HTML and prototype/accessor/cycle/nonfinite/authority guards.
Application registration, capture/API custody, isolated worker dispatch and the
operator workbench are verified by the coordinating integration checks.

Independent Chromium review identified malformed raw-text end tags, template
end-tag text inside script/comment contexts and HTML script double-escape states
that could otherwise expose hidden source text. The first two now use literal
end tags and context-aware inert-template skipping; script comment/escape syntax
is outside the accepted profile and is refused. Regression cases exercise those
exact counterexamples. No general HTML/browser equivalence is claimed.
