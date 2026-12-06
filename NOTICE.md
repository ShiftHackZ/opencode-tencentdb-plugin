# Reused integration code

This independent OpenCode plugin reuses the Tencent memory clients, MCP schemas,
project indexing helpers, and native service lifecycle from ShiftHackZ/ellmsha-AionUi.
They are included as source under `vendor/integration`, with adaptations at the host
boundary. Source revisions and original file hashes are in `vendor/provenance.json`.
Original eLLMsha material is AGPL-3.0-only. See `LICENSE`.

TencentDB Agent Memory is separately MIT licensed. Its notice is retained in
`vendor/TENCENT-LICENSE`. The pinned Tencent fork includes the existing memory
retrieval, rule mutation, and model callback changes. The plugin adds no dependency
on the eLLMsha application, its backend, or its user profile.

Node and runtime package dependencies retain their upstream licenses.
