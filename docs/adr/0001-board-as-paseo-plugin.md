# Build the Board as a Paseo Plugin Without a Separate Web UI

Because sessions are started and monitored inside Paseo, the Owner needs to inspect requirements and dispatch a session with a single click in the same app. Paseo plugin screens can only use the host SDK's built-in primitives and cannot embed an external web page, so the board UI is rewritten entirely as a Paseo plugin; once feature parity is reached, the legacy web board and its local HTTP server are removed from `pgtool`, leaving `pgtool` focused on state derivation and structured data output.

## Considered Options

- **Keep the web board and shell out to the Paseo CLI to dispatch sessions**: avoids rewriting the UI, but keeps the board outside Paseo and forces switching to a separate browser on mobile.
- **Make the plugin the primary UI while keeping a read-only web overview and chart views**: simplifies rich charting, but doubles UI maintenance. The Owner rejected maintaining two interfaces.

## Consequences

- Users without Paseo have CLI commands (`pg status`, `pg next`) and no graphical board; this remains true after public release.
- Charts are built from basic primitives: daily merges use bar charts and codebase size trends use narrow per-day area bars rather than sloped line charts.
- The plugin introduces TypeScript and Paseo's plugin toolchain into the repository, adding another language and check section.
