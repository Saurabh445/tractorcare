# Local storage (git-ignored)

Everything in this folder except this file is ignored by git.

- `backups/`: database backups and safety copies taken before risky operations (for example the `tractor_dev` dump and the
  superseded migrations from the 2026-12-07 database-name correction).
- Uploaded files (photos, documents) will be stored here in development from Phase 3B (`STORAGE_ROOT`).

Treat it as private: backups contain whatever was in the database when they were taken. Never copy it into a commit,
a screenshot, or an external service.
