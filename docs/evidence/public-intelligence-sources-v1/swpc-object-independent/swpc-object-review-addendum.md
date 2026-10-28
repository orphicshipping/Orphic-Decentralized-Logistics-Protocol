Independent review addendum: known SWPC object rows

No material finding in the bounded follow-up committed as 555498e44e3b149e753f60c28e98676ba1543b83, based on 2c4c7860727670c0c7b99318d24df9e1365cac2d. This addendum supplements /tmp/swpc-review-report.md; it does not replace that report.

The two-file diff adds the known list-of-objects product form to the raw-body validator. Object rows require a nonempty time_tag string of at most 128 UTF8 bytes and permit only time_tag, Kp, a_running and station_count. Optional cells retain missing/null/zero differences. The common scalar checks still reject nested values, booleans, nonfinite numbers and invalid Unicode; parsing still rejects duplicate keys. Object arrays contain at most 128 records and mixed representations are rejected. The legacy table branch, raw preservation, envelope, endpoint, TLS, deadline and publication code are unchanged.

Frozen working-file hashes matched /tmp/orphic-swpc-object-variant-freeze.json before review and /tmp/orphic-swpc-object-variant-committed-verification.json after commit:
- Production: 16cdb635f4f6b6ed4f400444693ffcd07115fa9ad9e89959f7ab8d7c8bdc0350
- Tests: 86918b4e7e782064414f3f4eb73235842b86517b123de3bcb23ce8072e9135fc

Fresh independent evidence:
- The three new repository test methods each passed under normal Python and python -O (six total method executions). The complete 24-method suites were deliberately not repeated; their normal/optimized passes are author-reported.
- /tmp/swpc-object-review-probe.py passed five acceptance and eighteen refusal vectors under normal Python and -O. Boundary checks cover 128 versus 129 records, 128 versus 130 UTF8 bytes in time_tag, missing required tags in later rows, escaped duplicate keys, unknown null fields, mixed rows, nested cells, bool cells and nonfinite values. Accepted payloads preserve the exact original UTF8 bytes, digest, supplied retrieval time and raw-label interpretation without adding observedAt.
- The retained baseline source rejects the supplied object example with the original header-schema error; the frozen source accepts that same offline example. Both result files are captured stdout JSON, not transcribed summaries.

Proof inventory: /tmp/swpc-object-review-inventory.json. Baseline and frozen production bytes, frozen test bytes, the private probe and both captured result files are retained under /tmp. Unlike the earlier uncommitted-candidate review, this follow-up retains exact before/after source bytes.

Scope limits: no reviewer source/test edits, network calls, services, Docker, native workers or GPU work. The sample record came from the parent task's reported live fetch; this reviewer made no live HTTP request. This review verifies only the explicit object-shape addition and makes no statement about scientific meaning, timestamp timezone, source admission, retention or deployment authorization.
