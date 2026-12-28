# Dropnote storage and recovery

Based on main at `621f5a2885cb85b5fd0901a15b3fcd0b8d5fe6cb`. Use a single server process per data directory. Stop the service and back up the entire volume before upgrading. Existing indexes and logs load directly. Rebuild the browser bundle together with the server and reload existing tabs. To run the source build with Compose use `docker compose -f compose.dev.yaml up -d --build` with the same project and volume. The regular Compose file still points to a published image.

## Deletion and quota

A deletion first moves data beside its original path. The atomic index rename commits the change. On an index error the original path is restored. On restart Dropnote uses the index to restore or remove staged data and clears abandoned partial transfers. Keep hidden directories in backups. A failed final purge is logged and retried on restart. Quota tracks indexed bytes and active reservations, so actual disk usage can be higher. Filesystem failures during rollback may require operator intervention. This mechanism does not replace backups or guarantee recovery after hardware failure.

A failed expiry edit restores the previous deadline. The sweep retries failed deletions independently. Existing live connections may need a reload after a failed space deletion.

## Synchronization

The first space listing scans frame headers using a 64 KiB window per log and caches revision summaries. Cold listing time still depends on history size. Every 15 seconds the relay releases logs without connected clients. For plain spaces with at least 1,024 updates and a timestamp it attempts a Yjs snapshot. Pending dependencies, concurrent reopening or a snapshot that saves no bytes leave the original in place. A leading empty timestamped frame with a negative value stores the revision offset. Use the pre-upgrade backup for a rollback since older servers ignore that offset. Revisions and change times survive compaction. Snapshots retain Yjs history needed for merging and can still grow. Encrypted logs are evicted from memory but never compacted by the server.

## Interrupted transfers

The updated browser requests confirmation with `X-Upload-Confirm: sync`. A successful upload is marked pending until the client acknowledges its synchronized list entry. On writable reconnect the client checks pending IDs against its document. After 24 hours it offers missing uploads under Files as “Recover file”. The recovered name is generic because the original name and MIME type may never have reached the document. Open the space again to refresh the list. Recovered files can be downloaded or removed normally. No automatic expiry is applied to complete, unconfirmed files. Older uploads, script clients and the short interval between a filesystem rename and index registration are outside this recovery mechanism.

## Verification

Run `npm ci`, `npm run typecheck`, `npm test` and the browser suite in [the E2E guide](../test/e2e/README.md). Storage tests cover failed writes, restart recovery, expiry isolation, reservations, snapshot replay and cancellation. The browser test simulates an interrupted upload and verifies the recovered download after reload.
