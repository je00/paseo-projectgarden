# Keep Test Duration History in the Local Project Cache

Test duration trends need longer retention than the capped timing records and code health snapshots, and the snapshots contain health findings without per-suite CPU measurements. Store a compact series of observed main-branch timings beside `loc.json` and record the reference-machine ratio with each point so recalibration preserves earlier values. Keeping these machine-specific observations local avoids high-frequency writes and cross-machine synchronization in the managed plan.
