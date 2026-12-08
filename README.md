# Skill-sync connector for Jive

The `skill-sync` system implements the `skill-files/library` provider. The library instance is `synced`. A workflow binding grants `read` for inventory and text or `write` for conditional file edits. The component opens its sealed service credential only after the connector gate checks the caller, connection reach, and permission.

Writes send the caller's required `ifHash` to skill-sync-service. The service compares it atomically and a stale write returns `conflict` with the current hash. Null requires the file to be absent. Read and write transfer UTF-8 text up to 512 KiB. Larger or binary files need another route.

Production sign-in awaits the organization connection design. The component test installs a sealed fixture credential and exercises the same gate and HTTP requests against a fake skill-sync service.
