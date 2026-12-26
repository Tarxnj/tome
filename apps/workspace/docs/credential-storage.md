# Keep the workspace key safe

The host uses one random 32-byte key to protect saved sign-ins and encrypted recovery revisions. Choose where that key lives in **Settings → Data & Backup → Credential storage** on the host. You can change storage while the host runs. Paired phones and guests cannot move or export the key from this screen.

| Setting                | Choose it when                                                                             | What stays in the data folder                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Private file (default) | The machine runs unattended or before login.                                               | The key in `master.key`, with owner-only file permissions on POSIX systems.          |
| System keychain        | You sign in to this computer and can unlock its credential store whenever the host starts. | A reference in `master.key`. The key is stored under the OS account that enabled it. |

The native option uses Linux Secret Service, the macOS Keychain or Windows Credential Manager through [the keyring binding](https://github.com/Brooooooklyn/keyring-node). On Linux, run tome in the desktop session that owns the unlocked Secret Service. Headless hosts can stay in file mode without a keychain daemon. Test a restart under the account that will actually run tome.

Changing this setting moves the same key. Existing sessions, sign-ins and encrypted backups continue to use it. It does not encrypt your chats, projects or the entire database. Protect those files separately. Trusted local programs that can use the same keychain or control the host can still access sensitive data.

## Before switching

1. Find the [data directory](desktop-and-cli.md#data-and-backup) used by your host. The installed application and a checkout have different defaults.
2. [Stop the host](desktop-and-cli.md#restart-update-or-remove), including the background service if active. Mount an existing, private recovery folder outside the workspace on separate storage.
3. Export the key once. Replace the example path with that private folder.

   ```sh
   tome keychain export /media/private-recovery
   ```

   The command creates `/media/private-recovery/master.key`. It refuses to overwrite another file. Keep this recovery key offline, separate from your backups. Anyone with both can open the backed-up data. Never paste it into chat, email or a support report.

4. Start the host, choose **Use system keychain** and confirm **Move key**. The host reads the stored key back and checks it before replacing the file with a reference.
5. Restart once. Check a saved connection and [verify a backup with the exported key](recovery.md#check-the-saved-copy).

To move back, choose **Use private file** and confirm. The host verifies the key and writes the private file before removing the keychain entry. A failure may require unlocking the store. Check the current setting before trying again.

## Manage a stopped host

Use `--data-dir <path>` on each command if the launcher default is not your workspace. The commands take a host lock. Status reports the configured storage location. Use export or a normal startup to check that the key is readable.

| Command                            | Effect                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| `tome keychain status`             | Show the configured storage location without revealing the key.                             |
| `tome keychain enable`             | Move the key from its file to the signed-in user's credential store.                        |
| `tome keychain disable`            | Move the key to a private file. Requires the current keychain entry.                        |
| `tome keychain export <directory>` | Save a separate recovery key from either storage mode.                                      |
| `tome keychain recover <key-file>` | Check an original recovery key against the reference and return the workspace to file mode. |

## If the host cannot unlock the key

Sign in to the original OS account, unlock the keychain and start the host from the original data directory. The lookup uses that directory's real path. If you moved it, try moving it back.

During startup the host checks that the key belongs to this workspace. On the first upgrade of an older workspace it tries to unlock an existing saved secret before recording the key identity. If this check fails, keep the original database and key together. A missing or unrelated key should never be replaced with a new one to fix an unlock error.

If the reference still exists but the keychain is inaccessible, stop the host and run `tome keychain recover /media/private-recovery/master.key`. This requires the original exported key and leaves any inaccessible system entry alone. If the reference file is missing, restore the original `master.key` in the data directory from your private copy. A different workspace's key cannot unlock these credentials.

For another machine, use [encrypted recovery](recovery.md) with the exported key or [copy a stopped workspace](desktop-and-cli.md#copy-a-stopped-workspace) while the original store is available. The destination starts in file mode. Protect the entire copy and choose the system keychain again on the new computer if appropriate.

## Remove a managed installation

Stop the host, then run one of these commands from an interactive terminal. Check the data path in the confirmation before continuing.

- `tome uninstall` keeps your data in place and leaves the key in its current location.
- `tome uninstall --backup` stores a private copy of the key in the saved folder. Unlock the keychain first. Anyone who can read that folder may be able to use your saved accounts.
- `tome uninstall --erase` checks keychain access, erases the managed data and then deletes the keychain entry. It does not copy a key from the keychain to disk. If the OS refuses the final deletion, the terminal reports that the entry still needs attention.

These commands leave separately exported recovery keys, other backups and external projects alone.
