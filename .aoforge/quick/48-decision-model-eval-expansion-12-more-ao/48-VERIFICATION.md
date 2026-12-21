---
quick: 48
status: passed
---
# Quick 48 verification
- run.cjs --check: 15 use cases, fixtures ok (includes privacy scan): PASS
- lib tests: 143/143 pass; rename/reconcile/doc-refs guards: 72/72 pass
- REPORT.md generated region (lines 109-692) matches `run.cjs --report results/q48-final` (only trailing blank line differs): PASS
- 15 recommendation sections each with verdict, Why, Caveat, suspected label errors; Setup covers agent-written labels, probe-length, tev1 2,048 limit, repeat 1 (flips not measured), determinism 112/112: PASS
- Grep of fixtures/REPORT/README: no emails (only me@example.com placeholder), /Users/, private IPs, 8080: PASS
- scripts/eval81, eval82, package.json unchanged since 6ec5a1d2: PASS
- Not run (per instructions): models/Ollama. Note: privacy scan's private-name kind is machine-dependent.
