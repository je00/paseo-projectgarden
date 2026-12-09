# Keep pgtool in Python and ship a self-contained Paseo plugin

Keep pgtool on Python 3.9+ and isolate platform differences behind a standard-library adapter. Python remains the only runtime prerequisite for the CLI besides Git, and the same command and plan conventions can be exercised on macOS, Linux, and Windows without a Node rewrite or platform-specific Python packages.

Use npm `prepack` to assemble the command and the three core skills in `bundled/` for the published Paseo plugin. The package can install without the monorepo layout, while the source tree keeps one authoritative copy of the command and skills. This extends the managed toolchain distribution described in [ADR 0018](0018-plugin-toolchain-footprint-and-uninstall.md) to an npm package.

## Windows consequences

- Use a Job Object for whole-suite user and kernel CPU time and `GetSystemTimes` for host CPU activity. Report `class-time` as `unsupported` on Windows because whole-job accounting cannot attribute CPU time to individual classes. Other test health metrics retain their own support rules.
- Inject the launcher directory into Paseo agent sessions and offer manual setup for external terminals. This keeps installer and uninstaller operations away from registry `PATH` and avoids changing other shells.
- Copy the skills with ownership markers so installation works without symlink privileges and cleanup can identify managed copies. The Windows uninstall guidance must direct users to pre-uninstall cleanup while the plugin is still installed.
