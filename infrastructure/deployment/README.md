# Deployment

**Not started.** Nothing is deployed anywhere. Production hosting, TLS, backups and secrets management are decided
before launch (Phase 7), not now. Local development uses `../docker/docker-compose.dev.yml` only.

The compose file is for local development: it publishes PostgreSQL on `127.0.0.1` only and must not be used as a production setup.
