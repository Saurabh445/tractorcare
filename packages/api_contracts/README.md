# API contract

`openapi.json` is **generated** from the backend code; never edit it by hand.

```powershell
npm run openapi:export     # from the repo root; needs the database running
```

The output is deterministic (identical on repeated runs), contains no hostnames or secrets, and is committed so the
admin dashboard and the Flutter apps can generate their clients without running the backend.

Today it describes the two health endpoints. It grows as backend modules are added (Phase 3 onward). Re-export and commit it
in the same change as any API change.

The client generators (TypeScript for the dashboard, Dart for the apps) are chosen in the spike at the start of Phases 3 and 4.
