# Base Test Budgets on Reference-Machine CPU Time

Test health uses budgets to cap total-suite and per-class runtimes while leaving headroom so minor test additions do not force baseline edits. Total CPU time sums the main process and its reaped child processes, reducing sensitivity to scheduling jitter and I/O waits compared to wall time. Even so, CPU seconds for the same suite still vary across processors and concurrency levels.

Each machine benchmarks the full suite at its own full parallel quota on the same reference commit, taking the minimum of three idle successful runs. Python computation, Git operations, and process spawning scale very differently across hardware, so synthetic microbenchmarks cannot represent a real test suite. Sampling a subset of tests is skewed by per-class ratio variance and misses command startup and scheduling overhead; comparing different commits conflates test regressions with machine ratios.

After scaling to another machine, total-suite limits add 10% headroom and per-class limits add 50% headroom. Measurements show that even idle full-suite runs fluctuate and per-class cross-machine ratios scatter far more widely than full-suite ratios. Adding headroom only on the upper bound avoids false positives on peer machines; regressions that fall within the headroom are caught on the reference machine, which enforces the unpadded budget.
