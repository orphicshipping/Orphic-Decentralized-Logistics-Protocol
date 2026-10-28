Independent bounded review of fixed SWPC capture

Verdict: no unresolved material finding in the frozen two-file candidate. Three confirmed findings in the initial candidate were corrected and independently re-probed under normal Python and python -O. This is an offline producer review, with no claim about current NOAA availability or successful live retrieval.

Scope and authority: read-only review of python/public_source_capture.py and its offline tests in /workspace/orphic-public-swpc-capture/platform/industrial-data-platform, based on 2e6c7edac0e64b6b06158a8e888be605799e6c04 and local AGENTS.md. No production/test edits, commits, dependency changes, network requests, services, Docker, native workers or GPU work were performed. Private probes and this report were written only under /tmp.

Final commit: 2c4c7860727670c0c7b99318d24df9e1365cac2d. Its HEAD and unchanged working-file hashes were independently checked after commit against /tmp/orphic-swpc-capture-committed-verification.json.

Frozen identity verified against /tmp/orphic-swpc-capture-author-freeze.json:
- python/public_source_capture.py: f8992fc8d59c6c41a7bd46eaab0d4bd18abe64b86c22177414637b64f30989a5
- python/tests/test_public_source_capture.py: 73631eba6ae8a1f665027c14606c6aadef488914ccfb7f23299c92c090127b99

Initial production identity: e49c041b205c22cb5407457d6f816b80da237e550079852413574a5381642126. The initial source was an uncommitted author candidate; its complete source bytes were not archived by this reviewer. Its hash, private repro scripts and observed tool outputs are retained. These were candidate defects, not claims about an existing shipped vulnerability. The initial and final output text files are verbatim transcriptions of session tool results, rather than separately captured raw stdout files.

Confirmed findings before correction:
1. Parent-directory TOCTOU: swapping an intermediate path component to a symlink after resolve() but before the original os.open(parent) caused successful publication in the alternate directory. The original O_NOFOLLOW protected only the final component. Final lines 237-251 walk every component by directory fd with O_NOFOLLOW; the same injected race now raises NotADirectoryError and creates no output in either directory.
2. Temporary-name substitution: replacing the original closed temporary filename with a symlink immediately before os.link() raised a custody error but left the attacker symlink at the output path. Final lines 282-315 link from a verified still-open inode, then check custody and clean up the published own inode. The adapted race now raises CaptureError and leaves no output; the attacker target is unchanged. The final parent must also be caller-owned and deny group/other writes; a world-writable parent was independently refused.
3. Duplicate Content-Encoding: identity followed by gzip was accepted because get() inspected only the first header. Final lines 198-200 use get_all() and reject duplicate codings. The exact duplicate case now raises CaptureError without accepting the body.

Fresh independent evidence:
- /tmp/swpc_output_review_probe.py and /tmp/swpc_header_deadline_review_probe.py established the initial defects, each under normal Python and -O.
- /tmp/swpc_output_fixed_review_probe.py passed the injected parent race, temporary substitution and writable-parent refusal on the frozen source under normal Python and -O.
- /tmp/swpc_header_fixed_review_probe.py passed duplicate-coding refusal and a shortened 0.07-second dribble deadline on the frozen source under normal Python and -O. Observed deadline times were 0.0704 and 0.0703 seconds; both restored the prior SIGALRM handler and inactive timer.
- The initial 18-method repository suite was independently run normally and with -O: each had 17 passes and one incorrect escaping-fixture expectation. The author corrected the fixture. The final 21-method suite passes are author-reported; they were not redundantly rerun after the requested narrow final verification.

Requirement coverage: source inspection plus offline suite/probes cover the fixed source URL/ID and CLI without endpoint/account/header switches; default verified TLS/proxy construction; redirect/status/URL/media/coding/framing refusal; 32 KiB streamed raw byte bound; strict finite unambiguous UTF8 JSON and bounded fixed-header rows; exact raw bytes/digest and no science inference; conservative retained-observation envelope refusal; draft.retentionRequest without auto-submission; deadline/handler/timer behavior; and exclusive complete 0600 single-link output in an ordinary private parent. Every safety check uses executable conditions rather than assert and the failure vectors were checked with optimization enabled.

Limits: live HTTP/TLS/proxy behavior was deliberately not exercised. Output custody assumes the caller's own uid is trusted, as ordinary filesystem permissions do. Linux /proc/self/fd hardlink support is required; unsupported environments fail closed. This review authorizes no source admission, retention, scientific conclusion or runtime deployment.
