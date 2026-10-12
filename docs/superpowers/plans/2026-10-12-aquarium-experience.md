# Aquarium Experience Implementation Plan

**Goal:** Implement the approved slower experience curve and reconcile missed historical hands safely.
**Architecture:** Score ledger exposes cached lifetime net peaks; aquarium persists experience sources and retained size. UI renders server-authoritative progress. No change to controls/feeding quotas.
**Tech Stack:** Node.js, vanilla JS, Three.js, node:test, Chrome.

- [x] Add failing tests for experience thresholds/rewards, score peak replay, empty-ledger repair and deduplication.
- [x] Implement scores.js safe reconciliation with backup and validated replay, cached peak summaries.
- [x] Implement aquarium.js experience migration, reward calculation, continuous size curve and preserved old size; expose stable tournament IDs from room.js.
- [x] Update hand账 progress and concise rules, check mobile layout.
- [x] Run tests, cloud-history isolated replay, browser flow, bump patch, update HANDOVER and package.
- [x] Restart local service preserving data and verify version. Cloud admin access currently unavailable; do not claim deployment.
