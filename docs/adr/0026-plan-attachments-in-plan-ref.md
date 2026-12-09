# Store attachments in the plan ref

Requirements and steps can refer to images, mockups, and reference files. Store formal attachments under `assets/` in the managed plan repository and sync them with the plan in a single `refs/pg/plan` update. A reader who fetches a plan commit receives the exact resources its pages reference, including when collaborators edit the same plan concurrently. The code repository remains separate, as described in [ADR 0002](0002-external-plan-store.md).

A second ref (`refs/pg/assets`) would need atomic coordination for every writer and reader. Git LFS or external object storage would introduce a separate upload, retention, and authentication lifecycle. A single plan ref grows as files change, so drafts stay on the device, each formal file is capped at 5 MiB, reviews flag plans at 100 MiB, and an explicit compaction command can reclaim historical blobs.
