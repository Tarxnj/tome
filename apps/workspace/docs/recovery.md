# Set up automatic backups

Use a private drive that supports atomic directory renames. Keep the original host and the recovery host on the same operating system and tome version. Only the host can change these settings.

## Choose what to save

The recovered host uses a private key file. You can opt into the system keychain again on the destination. Review optional features before enabling them. Discord bots are paused during relocation to avoid replying from two hosts.

| Item                                                                                                                  | How to keep it                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Chats, saved work, waiting runs, provider settings and account credentials                                            | The backup includes the host database. Treat a recovered workspace as signed in.                                |
| Files and projects in tome's workspace, attachments, isolated workspaces, host extensions, modules and appearance CSS | The backup includes these paths. Reinstall dependencies in project `node_modules` directories after recovery.   |
| Projects outside tome's data folder                                                                                   | Back up these files separately. The encrypted database keeps their folder names.                                |
| `master.key`                                                                                                          | Save an [exported recovery key](credential-storage.md) separately. A keychain reference cannot unlock a backup. |
| Browser profiles, device pairings, invitations, remote machine settings and diagnostics                               | Set these up again on the new host.                                                                             |
| Active browsers, terminals and processes                                                                              | Start new processes as needed.                                                                                  |

A database snapshot records a committed SQLite state. Files can change independently. For a coordinated project checkpoint, pause external edits before you choose **Back up now**. Inspect any unfinished external action before resuming. If a service accepted a request before tome saved its result, a retry can repeat that request.

## After a power outage

If the original disk still works, [restart the host with its existing data](desktop-and-cli.md#resume-work-after-a-power-outage) first. A backup reflects the time of the last successful save. Restoring it can take you further back.

The default SQLite setting (`NORMAL`) can lose recent saves if the machine loses power. A task may wait again for a reply you already sent. Check the chat and the destination of any unfinished action, such as a sent message or upload, before you retry. For stronger protection, start the host with `TOME_SQLITE_SYNCHRONOUS=FULL`. This syncs each database commit and can slow down writes. A request can still reach another service before tome saves its result.

## Start on the original computer

1. Find the [host data folder](desktop-and-cli.md#data-and-backup). Use [`tome keychain export`](credential-storage.md#before-switching) on the stopped host to save the original key away from the backup drive. In file mode you can also copy `master.key` directly. In system keychain mode the file beside the database is only a reference.
2. Open **Settings → Data & Backup → Automatic backups**. Choose **Set up automatic backups**.
3. Choose an existing private folder outside your projects and tome's data folder. Select **Start automatic backups**.
4. Wait for a saved revision and check the time. If **External projects to back up separately** appears, copy those projects to your own backup storage.

While the host runs, tome checks every five minutes. It also checks when it starts. Use **Back up now** to save sooner. An unchanged backup keeps its revision number. The displayed byte count covers new file content written during that check. It excludes the encrypted index and storage overhead.

The host keeps the newest 48 revisions in `tome-recovery` under the folder you chose. Before deleting older revisions, tome checks that it can read the newest one with your key. If the check fails, tome leaves the older copies in place. Use a filesystem with hard links to share unchanged blocks across revisions. A filesystem without hard links can require a separate copy of unchanged blocks. **Turn off automatic backups** stops future checks and leaves existing revisions in place.

## Check the saved copy

Choose **Verify backup** on the host. tome checks the displayed revision with its current key. It reads and authenticates every distinct saved block, so this can take time on a large drive. A successful check shows the revision and time. A new revision or a failed save clears the verification message. After reconnecting the drive, you can verify the older copy. A warning about the last failed save remains until a save succeeds. Choose **Back up now** to include recent changes.

To test the separate copy of your key, use this read-only command on either computer. You can leave the original host running for this check.

```sh
tome recover /media/backup --check --key-file /private/master.key
```

The command checks the latest revision. Add `--revision 12` for a particular one. It never restores files or starts a host. A successful check confirms that the key opens the stored content. The full recovery step also checks SQLite and the project folders on the destination.

## Recover on another computer

**Stop the original host and keep it stopped.** Never start two hosts from one recovered task history. Only restore a backup you trust. The copy can include signed-in accounts, scheduled tasks and executable extensions.

### From the desktop

1. On the new computer, open **Settings → Data & Backup → Restore a workspace**. Choose the folder that contains `tome-recovery`, then **Find backups**. For a mounted drive outside your home folder, type its absolute path.
2. Choose a revision. Select the separate private folder containing the original `master.key` and choose **Review backup**. The host reads the key locally. You never need to paste or upload it. If the latest saved database is damaged, go back and choose an older revision. If you switch drives or the backup changes after review, review the revision again before restoring.
3. Check the date. Choose an existing parent folder outside the backup drive, your active data and your projects. For each external project, choose its separately restored folder. Check each project yourself. tome cannot verify that you chose the right checkout.
4. Confirm that you stopped the original host. Choose **Restore revision**. tome verifies the saved files and database and creates a new private folder named `tome-restored-<revision>`. It refuses to overwrite a folder or merge two workspaces.
5. Review the recovered files and any unfinished external actions. [Stop the host](desktop-and-cli.md#restart-update-or-remove) running on this computer. Start the recovered copy with `tome --data-dir "<restored-folder>" --open`, substituting the complete path shown on screen. Use that same folder on subsequent starts. The desktop connects to an already running host on its configured port.
6. Open **Activity**, check pending requests and reconnect devices. Set up a new backup location on this host.

If you cancel during transfer, tome removes the partial copy. If a restart interrupts the final checks, the host refuses to open the incomplete folder. Choose a new folder and restore again. If the connection drops at the end, check the new folder before you retry. It might already be complete.

### From a terminal

1. Mount the backup drive. Bring the original `master.key` separately.
2. Choose a new local data folder outside the backup folder. Its parent must exist and the new folder must not exist. Use a host that understands the original absolute path format.
3. If you have external projects, restore their files first. Create the [folder map](#reconnect-external-projects) below.
4. Run the command with your own paths. Pass the folder that contains `tome-recovery`. Add `--revision 12` to select revision 12 instead of the latest. Add `--projects /private/folders.json` if you created a folder map.

   ```sh
   tome recover /media/backup "$HOME/tome-restored" --key-file /private/master.key --source-stopped
   ```

   Recovery checks the encrypted files, rewrites local paths and checks SQLite integrity. It leaves the new host stopped. The recovered data folder contains a copy of the key. Keep it private.

5. Review the restored files and any pending external actions. When ready, start the new host.

   ```sh
   tome --data-dir "$HOME/tome-restored" --open
   ```

6. Open **Activity**. Review waiting actions in their chats. A relocated file request gets a new approval ID. Check its destination before approving. Check a project, an attachment and your connected accounts.
7. Pair your devices again. Create new invitations and review access before enabling remote work. Select a new backup folder on the new host.

## Reconnect external projects

Use a private JSON file. Map each original absolute folder name to its restored directory. Include every external folder exactly once. The command reports missing names if you omit the map.

```json
{
	"/home/sam/work/site": "/home/sam/projects/site"
}
```

Each destination must exist outside the old host, new host and backup folders. Keep the key outside each project. Pick a different directory for each project. The command reconnects those folders. It never downloads them or checks that their contents match the original. Review the checkout before starting the new host.

## If a backup stops

- After a sudden stop, hidden `.writing-` and `.retired-` folders can remain on the drive. Only `rev-` folders hold published revisions. You can leave the hidden folders in place and retry the backup.
- If a drive is missing, mount the original drive and select **Back up now**. The host keeps the last complete revision.
- If a file changed during the backup, let the edit finish and retry. Move symbolic links and special files outside the included folders.
- If a Git worktree points outside the workspace, finish and integrate the worktree or move the complete repository into the workspace. Both ends of a linked worktree must be present.
- If the new host reports an invalid key or damaged data, check the key and try an earlier revision. Keep the original drive intact.
- Use [a single database snapshot](desktop-and-cli.md#data-and-backup) for a separate SQLite file. Use [an offline workspace copy](desktop-and-cli.md#copy-a-stopped-workspace) for a self-contained move that includes the key.
