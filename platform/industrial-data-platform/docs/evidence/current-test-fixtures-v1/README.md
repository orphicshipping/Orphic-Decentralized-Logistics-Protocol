# Current native test fixture repairs

The Julia startup test now derives exact Julia coverage from the current catalog and includes the separately pinned covariance project. Its injected startup file remains an effective negative probe in both fixed projects.

The isolation CLI test now supplies a complete v3 lock for a clean temporary source fixture. Docker launch metadata is explicitly stubbed; the unchanged schema/ACL/RLS SQL runs against a real owned loopback PostgreSQL database. All 19 original damage/repair/refusal probes remain byte-identical. No Docker process, socket, container or image qualification is exercised by this test.

The final focused run passed 24/24 with no skips, including real guarded host Julia execution and the PostgreSQL rollback/credential invariants. Full TypeScript and focused ESLint passed. Exact source/artifact hashes, attributed historical failure counts and commands are in `author-verification.json`; limits are in `scope.json`. Independent review is pending the parent reviewer. No production, admission, scientific or physical authority is established.
