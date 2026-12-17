### Receptionist memory foundation

The storage repository is server-only and requires authenticated server context with active studio membership, `CLIENT_READ`, `AI_USE`, and client assignment access. It is not connected to generation or extraction. Expired facts retain their unique key until invalidated; updates and invalidation require the current version. Source references are scoped to the same studio and client, but are not yet required to belong to the memory's conversation. Values must not contain medical, payment or credential data; this is not automatically detectable.

Privacy integration is incomplete: before enabling memory writes, include these tables in `src/features/privacy/server/anonymization-service.ts`, `export-service.ts`, and the applicable retention workflow in `retention-service.ts`; establish a policy for source-message deletion and client merges. Source deletion currently cascades the link, not the derived memory, and soft-deleted clients are hidden rather than erased. Privacy export, erasure, retention, provenance validity and merge handling are not implemented for memory.

Migration `0043_smooth_bloodstorm.sql` is additive. A rollback requires dropping the new tables before their three supporting composite indexes, and discards all stored memory; take a verified backup and obtain approval first. Do not edit earlier migrations or apply this migration to production without the normal review and deployment process.

### Migration 0043 recovery gate

The SQL and snapshot were reconstructed locally; the original committed artifacts were not found in available Git history. Their exact historical bytes, snapshot identifier, and any prior application of 0043 in other environments are unknown. Do not apply this reconstruction to production, staging, or any shared environment until an authorized operator reconciles the original artifact, migration ledger hash, timestamp, and actual schema for every affected environment. A matching local schema is not proof of deployed-history compatibility.

For a disposable PostgreSQL test, from the project root and only when `.j001-pg` does not already exist:

```sh
mkdir .j001-pg
initdb -D .j001-pg/data --auth=trust --no-instructions
mkdir .j001-pg/socket
postgres -D .j001-pg/data -k "$PWD/.j001-pg/socket" -c listen_addresses='' -p 55439
```

In a second terminal, while that private server is running:

```sh
createdb -h "$PWD/.j001-pg/socket" -p 55439 j001_fresh
createdb -h "$PWD/.j001-pg/socket" -p 55439 j001_upgrade
node --test tests/migrations-postgres.test.mjs
pg_ctl -D .j001-pg/data stop -m fast
```

After confirming the private server has stopped, remove only the `.j001-pg` directory created for this test. Never substitute a shared database socket or an application database URL.