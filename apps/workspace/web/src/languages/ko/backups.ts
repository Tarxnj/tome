export default {
	"Unfinished runs": "미완료 실행",
	"Pending approvals": "승인 대기",
	"These records don’t show which runs or approvals can resume.":
		"이 기록만으로는 어떤 실행이나 승인 요청을 재개할 수 있는지 알 수 없습니다.",
	"Work can resume when you open this copy. Pending approvals still need your decision.":
		"이 사본을 열면 작업이 재개될 수 있습니다. 대기 중인 승인 요청에는 여전히 결정이 필요합니다.",
	"Check external actions before retrying. They may have already run.":
		"외부 작업을 다시 시도하기 전에 확인하세요. 이미 실행되었을 수 있습니다.",
	"Original master.key verified.": "원본 master.key를 확인했습니다.",
	"Imported chats are history only. Runs and pending approvals stay on the original host.":
		"가져온 채팅에는 기록만 포함됩니다. 실행 및 대기 중인 승인 요청은 원래 호스트에 남습니다.",
	"Merge {file} into this workspace, including saved tools and skills.":
		"저장된 도구와 스킬을 포함해 {file} 파일을 이 작업 공간에 병합합니다.",
	"WebDAV folder URL": "WebDAV 폴더 URL",
	"WebDAV username": "WebDAV 사용자 이름",
	"WebDAV password": "WebDAV 비밀번호",
	"Backup machine": "백업할 컴퓨터",
	"Select an SSH machine": "SSH 컴퓨터 선택",
	"Configure an SSH machine on this computer first.": "먼저 이 컴퓨터에서 SSH 컴퓨터를 설정하세요.",
	"Remote folder": "원격 폴더",
	"Backup source": "백업 원본",
	"Remote destination": "원격 대상",
	"Local folder": "로컬 폴더",
	"Cloud folder (WebDAV)": "클라우드 폴더(WebDAV)",
	"SSH machine": "SSH 컴퓨터",
	"Remote backups": "원격 백업",
	"Save an encrypted copy in a private cloud folder or on another computer. Use Restore a workspace to recover it.":
		"비공개 클라우드 폴더나 다른 컴퓨터에 암호화된 사본을 저장하세요. ‘작업 공간 복원’으로 복구할 수 있습니다.",
	"Every {minutes} min · Keep {count} revisions": "{minutes}분마다 · 버전 {count}개 보관",
	"Change schedule": "일정 변경",
	"Turn off remote backups": "원격 백업 끄기",
	"Use a dedicated, private folder that already exists. Back up external project folders separately.":
		"이미 있는 비공개 전용 폴더를 사용하세요. 외부 프로젝트 폴더는 별도로 백업하세요.",
	"Recovery passphrase": "복구 암호문",
	"Repeat passphrase": "암호문 다시 입력",
	"Use at least 16 characters. Save the passphrase offline. You need it to recover your files. Keep master.key separately to recover saved sign-ins.":
		"16자 이상으로 설정하세요. 파일 복구에 필요하므로 암호문을 오프라인에 보관하세요. 저장된 로그인 정보를 복구하려면 master.key도 따로 보관하세요.",
	"The passphrases do not match.": "암호문이 일치하지 않습니다.",
	"Minutes between backups": "백업 간격(분)",
	"Revisions to keep": "보관할 버전 수",
	"After a successful save, tome verifies the latest revision before removing older revisions beyond this limit.":
		"저장에 성공하면 tome은 최신 버전을 확인한 다음 제한을 초과한 이전 버전을 삭제합니다.",
	"Start remote backups": "원격 백업 시작",
	"Save schedule": "일정 저장",
	"Set up remote backups": "원격 백업 설정",
	"Restore without saved sign-ins": "저장된 로그인 정보 없이 복원",
	"The new copy will use a fresh master.key. Sign in again and reconnect your apps. Encrypted bot links and exchanges will be removed from the copy.":
		"사본은 새 master.key를 사용합니다. 다시 로그인하고 앱을 연결하세요. 암호화된 봇 연결과 대화 내역은 사본에서 제거됩니다.",
	"Credential storage": "자격 증명 저장소",
	"The system keychain holds the key that unlocks saved sign-ins on this computer.":
		"이 컴퓨터에 저장한 로그인 정보의 잠금을 해제하는 키가 시스템 키체인에 있습니다.",
	"A private file on this computer holds the key that unlocks saved sign-ins.":
		"저장된 로그인 정보를 여는 키가 이 컴퓨터의 비공개 파일에 있습니다.",
	"Use private file": "비공개 파일 사용",
	"Use system keychain": "시스템 키체인 사용",
	"For recovery, stop this host and save an offline copy of the key.":
		"복구에 대비해 이 호스트를 중지하고 키 사본을 오프라인에 보관하세요.",
	folder: "폴더",
	"Move the key into the system keychain?": "키를 시스템 키체인으로 옮길까요?",
	"Move the key back to a private file?": "키를 다시 비공개 파일로 옮길까요?",
	"Your keychain must be unlocked when tome starts. Keep an offline copy of master.key before switching, especially on a computer that runs unattended.":
		"tome을 시작할 때 키체인이 잠겨 있으면 안 됩니다. 특히 무인 컴퓨터에서는 전환 전에 master.key 사본을 오프라인에 보관하세요.",
	"The key will live beside the database. Anyone with a copy of both can read saved sign-ins.":
		"키가 데이터베이스 옆에 저장됩니다. 둘 다 복사한 사람은 저장된 로그인 정보를 읽을 수 있습니다.",
	"Moving key…": "키 옮기는 중…",
	"Move key": "키 이동",
	". Have the original key and copies of any external projects ready.": ". 원래 키와 외부 프로젝트 사본을 준비하세요.",
	"Automatic backups": "자동 백업",
	"Back up now": "지금 백업",
	"Backing up…": "백업 중…",
	"Backup created without verification.": "검증 없이 백업을 만들었습니다.",
	"Backup deleted.": "백업을 삭제했습니다.",
	"Backup folder": "백업 폴더",
	"Backup verified.": "백업을 검증했습니다.",
	"Checking backup settings…": "백업 설정 확인 중…",
	"Checking backups…": "백업 확인 중…",
	"Choose a private folder outside tome. Keep master.key and external projects separately. You need the key to recover your data. Reinstall project dependencies after recovery. Installed node_modules folders are skipped.":
		"tome 외부의 비공개 폴더를 선택하고 master.key와 외부 프로젝트는 따로 보관하세요. 데이터 복구에 키가 필요합니다. node_modules 폴더는 건너뛰므로 복구 후 프로젝트 의존성을 다시 설치하세요.",
	"Choose a revision": "버전 선택",
	"Choose a valid JSON archive.": "유효한 JSON 보관 파일을 선택하세요.",
	"Choose its private folder on this computer. Keep the key separate from the backup drive.":
		"이 컴퓨터에서 키가 있는 비공개 폴더를 선택하세요. 키는 백업 드라이브와 별도로 보관하세요.",
	"Choose JSON archive": "JSON 보관 파일 선택",
	"Choose the folder containing": "다음 항목이 포함된 폴더 선택:",
	"Could not recover this workspace.": "이 작업 공간을 복구할 수 없습니다.",
	"Create backup": "백업 만들기",
	"Database backups": "데이터베이스 백업",
	"Delete backup": "백업 삭제",
	"Delete this backup?": "이 백업을 삭제할까요?",
	Download: "다운로드",
	"Download backup": "백업 다운로드",
	"Download started.": "다운로드를 시작했습니다.",
	"Export JSON": "JSON 내보내기",
	"External projects are outside the backup. Choose each project’s copy on this computer.":
		"외부 프로젝트는 백업에 포함되지 않습니다. 이 컴퓨터에서 각 프로젝트의 사본을 선택하세요.",
	"External projects to back up separately (": "별도로 백업할 외부 프로젝트(",
	"Find backups": "백업 찾기",
	"Finding backups…": "백업 찾는 중…",
	"Folder with the original master.key": "원본 master.key가 있는 폴더",
	"here. This workspace stays open.": "여기에 생성합니다. 이 작업 공간은 열려 있습니다.",
	"I stopped the original host and will keep it off. Running both copies can repeat actions.":
		"원래 호스트를 중지했으며 계속 꺼 두겠습니다. 두 사본을 함께 실행하면 작업이 반복될 수 있습니다.",
	"Import archive": "보관 파일 가져오기",
	"Import complete. Added {conversations} conversations and {agents} agents.":
		"가져오기 완료. 채팅 {conversations}개와 에이전트 {agents}개를 추가했습니다.",
	"Locate your backup": "백업 위치 지정",
	Merge: "병합",
	"Move conversations, agents, tools and skills as JSON. Store exports privately. Only import files you trust.":
		"채팅, 에이전트, 도구, 스킬을 JSON으로 옮기세요. 내보낸 파일은 비공개로 보관하고 신뢰하는 파일만 가져오세요.",
	"New folder for {path}": "{path}의 새 폴더",
	"No backups yet.": "아직 백업이 없습니다.",
	"Reading the saved database…": "저장된 데이터베이스 읽는 중…",
	"Reconnect files": "파일 다시 연결",
	"Restore a workspace": "작업 공간 복원",
	"Restore revision {revision}": "버전 {revision} 복원",
	"Restored to a separate folder. This workspace is unchanged.":
		"별도 폴더에 복원했습니다. 이 작업 공간은 변경되지 않았습니다.",
	"Restoring and checking files…": "파일 복원 및 확인 중…",
	"Review backup": "백업 검토",
	"Review pending actions and keep the original host off. Stop this host, then open the restored copy with the folder above.":
		"대기 중인 작업을 확인하고 원래 호스트는 꺼 두세요. 이 호스트를 중지한 후 위 폴더에서 복원한 사본을 여세요.",
	Revision: "버전",
	"Save a verified database copy with run records. Keep master.key, attachments and project files separately.":
		"실행 기록이 포함된 검증된 데이터베이스 사본을 저장합니다. master.key, 첨부 파일, 프로젝트 파일은 별도로 보관하세요.",
	"Save chats, attachments and files inside tome to another drive every five minutes. Keep the last 48 revisions.":
		"tome의 채팅, 첨부 파일, 파일을 5분마다 다른 드라이브에 저장하고 최근 48개 버전을 보관합니다.",
	"Save the restored workspace in": "복원된 작업 공간 저장 위치",
	"Saved revision": "저장된 버전",
	"Saved revision {revision} on {date} · {bytes} of new data": "{date}에 버전 {revision} 저장 · 새 데이터 {bytes}",
	"Set up automatic backups": "자동 백업 설정",
	"Start automatic backups": "자동 백업 시작",
	"Step {step} of 3 · {task}": "{step}/3단계 · {task}",
	"This removes the selected snapshot from the host. The current workspace stays intact.":
		"호스트에서 선택한 스냅샷을 삭제합니다. 현재 작업 공간은 그대로 유지됩니다.",
	"tome creates a private folder named": "tome이 만드는 비공개 폴더 이름:",
	"Turn off automatic backups": "자동 백업 끄기",
	"Use the host CLI for archives of 28 MiB or larger.": "28MiB 이상의 보관 파일에는 호스트 CLI를 사용하세요.",
	"Verified revision {revision} on {date}. All saved content was readable.":
		"{date}에 버전 {revision}을 검증했습니다. 저장된 내용을 모두 읽을 수 있습니다.",
	"Verify backup": "백업 검증",
	"Verifying backup…": "백업 검증 중…",
	"Waiting for a backup": "백업 대기 중",
	"Workspace archive": "작업 공간 보관 파일",
	"Your chats are included. Save these folders separately. Choose their new locations during recovery.":
		"채팅은 포함됩니다. 이 폴더는 별도로 백업하고 복구할 때 새 위치를 선택하세요.",
};
