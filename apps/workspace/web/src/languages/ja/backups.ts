export default {
	"Unfinished runs": "未完了の実行",
	"Pending approvals": "承認待ち",
	"These records don’t show which runs or approvals can resume.":
		"この記録からは、どの処理や承認待ちのリクエストを再開できるか判断できません。",
	"Work can resume when you open this copy. Pending approvals still need your decision.":
		"このコピーを開くと作業が再開することがあります。承認待ちのリクエストには引き続き判断が必要です。",
	"Check external actions before retrying. They may have already run.":
		"外部での操作はすでに完了している可能性があります。再試行する前に確認してください。",
	"Original master.key verified.": "元の master.key を確認しました。",
	"Imported chats are history only. Runs and pending approvals stay on the original host.":
		"インポートしたチャットには履歴のみが含まれます。実行中の処理や承認待ちのリクエストは元のホストに残ります。",
	"Merge {file} into this workspace, including saved tools and skills.":
		"保存したツールとスキルを含め、{file} をこのワークスペースに統合します。",
	"WebDAV folder URL": "WebDAV フォルダーの URL",
	"WebDAV username": "WebDAV ユーザー名",
	"WebDAV password": "WebDAV パスワード",
	"Backup machine": "バックアップ先のマシン",
	"Select an SSH machine": "SSH マシンを選択",
	"Configure an SSH machine on this computer first.": "まずこのコンピューターで SSH マシンを設定してください。",
	"Remote folder": "リモートフォルダー",
	"Backup source": "バックアップ元",
	"Remote destination": "リモートの保存先",
	"Local folder": "ローカルフォルダー",
	"Cloud folder (WebDAV)": "クラウドフォルダー（WebDAV）",
	"SSH machine": "SSH マシン",
	"Remote backups": "リモートバックアップ",
	"Save an encrypted copy in a private cloud folder or on another computer. Use Restore a workspace to recover it.":
		"非公開のクラウドフォルダーや別のコンピューターに暗号化したコピーを保存します。「ワークスペースを復元」で復元できます。",
	"Every {minutes} min · Keep {count} revisions": "{minutes} 分ごと · {count} 版を保持",
	"Change schedule": "スケジュールを変更",
	"Turn off remote backups": "リモートバックアップをオフにする",
	"Use a dedicated, private folder that already exists. Back up external project folders separately.":
		"既存の専用非公開フォルダーを使用してください。外部プロジェクトのフォルダーは別途バックアップしてください。",
	"Recovery passphrase": "復元用パスフレーズ",
	"Repeat passphrase": "パスフレーズを再入力",
	"Use at least 16 characters. Save the passphrase offline. You need it to recover your files. Keep master.key separately to recover saved sign-ins.":
		"16 文字以上にしてください。ファイルの復元に必要なため、パスフレーズはオフラインで保管してください。保存済みのログイン情報を復元するには master.key も別に保管してください。",
	"The passphrases do not match.": "パスフレーズが一致しません。",
	"Minutes between backups": "バックアップの間隔（分）",
	"Revisions to keep": "保持する版の数",
	"After a successful save, tome verifies the latest revision before removing older revisions beyond this limit.":
		"保存後、tome は最新版を確認してから上限を超えた古い版を削除します。",
	"Start remote backups": "リモートバックアップを開始",
	"Save schedule": "スケジュールを保存",
	"Set up remote backups": "リモートバックアップを設定",
	"Restore without saved sign-ins": "保存済みのログイン情報を除いて復元",
	"The new copy will use a fresh master.key. Sign in again and reconnect your apps. Encrypted bot links and exchanges will be removed from the copy.":
		"コピーでは新しい master.key を使います。再度ログインしてアプリを接続してください。暗号化されたボットの連携とやり取りはコピーから削除されます。",
	"Credential storage": "認証情報の保存先",
	"The system keychain holds the key that unlocks saved sign-ins on this computer.":
		"このコンピューターの保存済みログイン情報を解除する鍵は、システムのキーチェーンにあります。",
	"A private file on this computer holds the key that unlocks saved sign-ins.":
		"保存済みのログイン情報を解除する鍵は、このコンピューターの非公開ファイルにあります。",
	"Use private file": "非公開ファイルを使用",
	"Use system keychain": "システムのキーチェーンを使用",
	"For recovery, stop this host and save an offline copy of the key.":
		"復元に備え、このホストを停止して鍵のコピーをオフラインで保管してください。",
	folder: "フォルダー",
	"Move the key into the system keychain?": "システムのキーチェーンに鍵を移動しますか？",
	"Move the key back to a private file?": "鍵を非公開ファイルに戻しますか？",
	"Your keychain must be unlocked when tome starts. Keep an offline copy of master.key before switching, especially on a computer that runs unattended.":
		"tome の起動時にキーチェーンのロックを解除しておく必要があります。特に無人運用のコンピューターでは、切り替え前に master.key のコピーをオフラインで保管してください。",
	"The key will live beside the database. Anyone with a copy of both can read saved sign-ins.":
		"データベースと同じ場所に鍵を保存します。両方のコピーを持つ人は保存済みのログイン情報を読み取れます。",
	"Moving key…": "鍵を移動中…",
	"Move key": "鍵を移動",
	". Have the original key and copies of any external projects ready.":
		"。元の鍵と外部プロジェクトのコピーをご用意ください。",
	"Automatic backups": "自動バックアップ",
	"Back up now": "今すぐバックアップ",
	"Backing up…": "バックアップ中…",
	"Backup created without verification.": "未検証のバックアップを作成しました。",
	"Backup deleted.": "バックアップを削除しました。",
	"Backup folder": "バックアップフォルダー",
	"Backup verified.": "バックアップを検証しました。",
	"Checking backup settings…": "バックアップ設定を確認中…",
	"Checking backups…": "バックアップを確認中…",
	"Choose a private folder outside tome. Keep master.key and external projects separately. You need the key to recover your data. Reinstall project dependencies after recovery. Installed node_modules folders are skipped.":
		"tome の外にある非公開フォルダーを選び、master.key と外部プロジェクトは別に保管してください。データの復元には鍵が必要です。node_modules は除外されるため、復元後に依存関係を再インストールしてください。",
	"Choose a revision": "版を選択",
	"Choose a valid JSON archive.": "有効な JSON アーカイブを選択してください。",
	"Choose its private folder on this computer. Keep the key separate from the backup drive.":
		"このコンピューター上の非公開フォルダーを選んでください。鍵はバックアップドライブと別に保管してください。",
	"Choose JSON archive": "JSON アーカイブを選択",
	"Choose the folder containing": "次の項目を含むフォルダーを選択：",
	"Could not recover this workspace.": "ワークスペースを復元できませんでした。",
	"Create backup": "バックアップを作成",
	"Database backups": "データベースのバックアップ",
	"Delete backup": "バックアップを削除",
	"Delete this backup?": "このバックアップを削除しますか？",
	Download: "ダウンロード",
	"Download backup": "バックアップをダウンロード",
	"Download started.": "ダウンロードを開始しました。",
	"Export JSON": "JSON をエクスポート",
	"External projects are outside the backup. Choose each project’s copy on this computer.":
		"外部プロジェクトはバックアップに含まれません。このコンピューター上で各プロジェクトのコピーを選択してください。",
	"External projects to back up separately (": "個別のバックアップが必要な外部プロジェクト（",
	"Find backups": "バックアップを検索",
	"Finding backups…": "バックアップを検索中…",
	"Folder with the original master.key": "元の master.key があるフォルダー",
	"here. This workspace stays open.": "に作成します。このワークスペースは開いたままです。",
	"I stopped the original host and will keep it off. Running both copies can repeat actions.":
		"元のホストを停止しました。二重実行を防ぐため、元のホストは停止したままにします。",
	"Import archive": "アーカイブをインポート",
	"Import complete. Added {conversations} conversations and {agents} agents.":
		"インポート完了。チャット {conversations} 件とエージェント {agents} 件を追加しました。",
	"Locate your backup": "バックアップの場所を指定",
	Merge: "統合",
	"Move conversations, agents, tools and skills as JSON. Store exports privately. Only import files you trust.":
		"チャット、エージェント、ツール、スキルを JSON で移します。書き出したファイルは非公開にし、信頼できるファイルだけを読み込んでください。",
	"New folder for {path}": "{path} の新しいフォルダー",
	"No backups yet.": "バックアップはまだありません。",
	"Reading the saved database…": "保存したデータベースを読み込み中…",
	"Reconnect files": "ファイルを再接続",
	"Restore a workspace": "ワークスペースを復元",
	"Restore revision {revision}": "版 {revision} を復元",
	"Restored to a separate folder. This workspace is unchanged.":
		"別のフォルダーに復元しました。このワークスペースは変更されていません。",
	"Restoring and checking files…": "ファイルを復元して確認中…",
	"Review backup": "バックアップの内容を確認",
	"Review pending actions and keep the original host off. Stop this host, then open the restored copy with the folder above.":
		"保留中の操作を確認し、元のホストは停止したままにしてください。このホストを停止し、上のフォルダーから復元したコピーを開きます。",
	Revision: "版",
	"Save a verified database copy with run records. Keep master.key, attachments and project files separately.":
		"実行記録を含むデータベースの検証済みコピーを保存します。master.key、添付ファイル、プロジェクトファイルは別途保管してください。",
	"Save chats, attachments and files inside tome to another drive every five minutes. Keep the last 48 revisions.":
		"tome 内のチャット、添付ファイル、ファイルを 5 分ごとに別のドライブに保存し、直近 48 版を保持します。",
	"Save the restored workspace in": "ワークスペースの復元先",
	"Saved revision": "保存済みの版",
	"Saved revision {revision} on {date} · {bytes} of new data": "{date} に版 {revision} を保存 · 新規データ {bytes}",
	"Set up automatic backups": "自動バックアップを設定",
	"Start automatic backups": "自動バックアップを開始",
	"Step {step} of 3 · {task}": "ステップ {step}/3 · {task}",
	"This removes the selected snapshot from the host. The current workspace stays intact.":
		"選択したスナップショットをホストから削除します。現在のワークスペースには影響しません。",
	"tome creates a private folder named": "tome は次の名前で非公開フォルダーを作成します：",
	"Turn off automatic backups": "自動バックアップをオフにする",
	"Use the host CLI for archives of 28 MiB or larger.": "28 MiB 以上のアーカイブはホストの CLI を使用してください。",
	"Verified revision {revision} on {date}. All saved content was readable.":
		"{date} に版 {revision} を検証しました。すべての保存内容を読み取れました。",
	"Verify backup": "バックアップを検証",
	"Verifying backup…": "バックアップを検証中…",
	"Waiting for a backup": "バックアップ待ち",
	"Workspace archive": "ワークスペースのアーカイブ",
	"Your chats are included. Save these folders separately. Choose their new locations during recovery.":
		"チャットは含まれています。これらのフォルダーは別に保存し、復元時に新しい場所を指定してください。",
};
