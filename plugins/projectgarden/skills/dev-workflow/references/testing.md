# Writing tests

Test code size and duration may only get better (the projectgarden-rules skill, “Eight rules”, rule 3, ratchet baselines). Each project sets each metric to off, warn or block; see the projectgarden-rules skill, `references/code-health.md` “Code health”.

## What to test
- One behavior, one test. Cases that differ only in input and expectation go in a table-driven test, not copy-and-edit (`ratio`).
- Test behavior (command output, exit code, files, outbound requests), not implementation details: a test that must change when the implementation is rewritten tests details.
- When a rule is deleted, delete its tests in the same commit.
- An acceptance test's "removing the guard turns it red" checks only the few places being guarded, not once per branch.

## How to write them
- Test for real against a temporary instance where you can. Write fake backends to answer the way the real thing does, noting next to each which real response it mirrors. Fake data includes edge values: 0, empty, missing field, first time.
- Write only to temporary directories, and after the run check nothing was left in the real environment. On a dev machine, run only the groups the change touches; full checks, long sweeps and load tests go on the check machine.
- A test environment you set up repeatedly (changing auth, rules, routing): one command to set up, one to tear down, with the values to restore recorded in the command.
- Use fakes over real things where possible (fake backend, fake browser protocol, temp directory). Reserve real browsers, real processes and the network for the few tests that truly need them, and say why (`slow-count` keeps a baseline for tests that start subprocesses).
- Wait for a condition (poll with a cap), don't sleep a fixed time. Where you can only wait for "nothing happened", write `# wait: <reason>` on that line (`sleep`).
- Put shared setup in a base class or helper with no tests. Don't inherit from a class with `test_` methods, and don't leave another module's TestCase names in a module, so nothing runs twice (`twice`).
- Single test classes and test files have duration and line caps. Registered items are compared against the baseline and the allowed growth ratio (`class-time`, `file-lines`).
- A package's test lines ÷ code lines must not exceed its baseline: if a new feature's tests run long, merge them or delete old ones first. New guards for guardrails, outbound sending, spending and account changes get written regardless; relax the baseline with a reason (`ratio`).
- Deleting or merging tests must not reduce coverage (the package's line coverage, the guard modules' branch coverage).
- Each test file runs on its own and passes in any order; tests set up the state they need themselves (`alone`, `flaky`). Each suite's total duration stays within the CPU budget (`total-time`).
- A test file whose baseline keeps getting relaxed: split it into several files by behavior instead of relaxing again.

## Relaxing
When a test truly must be slower, bigger or use more real browsers: change the project's test baseline file and end the commit message with the trailer `test-baseline: <reason>` (the commit-style skill).
