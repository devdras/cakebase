#!/usr/bin/env bash
# ==============================================================================
# Nightly Hot SQLite Backup to S3 / Cloudflare R2
# Uses `VACUUM INTO` so the live Cakebase server is NEVER stopped.
#
# Cron example (03:15 UTC daily):
#   15 3 * * * /usr/local/bin/cakebase-backup.sh >> /var/log/cakebase-backup.log 2>&1
# ==============================================================================
set -euo pipefail

DATA_DIR="${CAKEBASE_DATA_DIR:-/var/lib/cakebase}"
BACKUP_ROOT="${BACKUP_TMP_DIR:-/tmp/cakebase-backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
STAGING_DIR="${BACKUP_ROOT}/${TIMESTAMP}"

# Supports either AWS S3 / R2 via `aws s3 cp` or `rclone copy`.
BACKUP_S3_BUCKET="${BACKUP_S3_BUCKET:-}"
BACKUP_S3_ENDPOINT="${BACKUP_S3_ENDPOINT:-}"
BACKUP_RCLONE_REMOTE="${BACKUP_RCLONE_REMOTE:-}"

mkdir -p "${STAGING_DIR}"
cleanup() {
	rm -rf "${STAGING_DIR}"
}
trap cleanup EXIT

DATABASES=("app.db" "queue.db" "logs.db" "secrets.db")
BACKED_UP=0

for db_name in "${DATABASES[@]}"; do
	# Support both root-level DBs and main-branch layout
	src_path=""
	if [[ -f "${DATA_DIR}/${db_name}" ]]; then
		src_path="${DATA_DIR}/${db_name}"
	elif [[ -f "${DATA_DIR}/branches/main/${db_name}" ]]; then
		src_path="${DATA_DIR}/branches/main/${db_name}"
	fi

	if [[ -z "${src_path}" ]]; then
		echo "[backup] Skipping missing database: ${db_name}"
		continue
	fi

	out_db="${STAGING_DIR}/${db_name}"
	echo "[backup] Snapshotting ${src_path} -> ${out_db}.gz"
	sqlite3 "${src_path}" "VACUUM INTO '${out_db}'"
	gzip -9 "${out_db}"
	BACKED_UP=$((BACKED_UP + 1))
done

if [[ "${BACKED_UP}" -eq 0 ]]; then
	echo "[backup] No SQLite databases found under ${DATA_DIR}"
	exit 1
fi

ARCHIVE_NAME="cakebase-backup-${TIMESTAMP}.tar.gz"
ARCHIVE_PATH="${BACKUP_ROOT}/${ARCHIVE_NAME}"
tar -czf "${ARCHIVE_PATH}" -C "${STAGING_DIR}" .

if [[ -n "${BACKUP_RCLONE_REMOTE}" ]]; then
	echo "[backup] Uploading ${ARCHIVE_NAME} via rclone to ${BACKUP_RCLONE_REMOTE}/"
	rclone copy "${ARCHIVE_PATH}" "${BACKUP_RCLONE_REMOTE}/"
	echo "[backup] Pruning backups older than ${RETENTION_DAYS}d on ${BACKUP_RCLONE_REMOTE}"
	rclone delete --min-age "${RETENTION_DAYS}d" "${BACKUP_RCLONE_REMOTE}/"
elif [[ -n "${BACKUP_S3_BUCKET}" ]]; then
	AWS_ARGS=()
	if [[ -n "${BACKUP_S3_ENDPOINT}" ]]; then
		AWS_ARGS+=(--endpoint-url "${BACKUP_S3_ENDPOINT}")
	fi
	dest="${BACKUP_S3_BUCKET%/}/${ARCHIVE_NAME}"
	echo "[backup] Uploading ${ARCHIVE_NAME} via aws s3 cp to ${dest}"
	aws s3 cp "${AWS_ARGS[@]}" "${ARCHIVE_PATH}" "${dest}"

	# Retain last RETENTION_DAYS days (requires GNU date or BSD date fallback)
	cutoff="$(date -u -d "-${RETENTION_DAYS} days" +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -v-"${RETENTION_DAYS}"d +%Y%m%dT%H%M%SZ)"
	echo "[backup] Pruning S3 backups older than ${cutoff}"
	aws s3 ls "${AWS_ARGS[@]}" "${BACKUP_S3_BUCKET%/}/" | awk '{print $4}' | while read -r obj; do
		if [[ "${obj}" =~ ^cakebase-backup-([0-9]{8}T[0-9]{6}Z)\.tar\.gz$ ]]; then
			ts="${BASH_REMATCH[1]}"
			if [[ "${ts}" < "${cutoff}" ]]; then
				echo "[backup] Deleting expired backup: ${obj}"
				aws s3 rm "${AWS_ARGS[@]}" "${BACKUP_S3_BUCKET%/}/${obj}"
			fi
		fi
	done
else
	echo "[backup] No remote target set (BACKUP_S3_BUCKET or BACKUP_RCLONE_REMOTE); keeping local archive: ${ARCHIVE_PATH}"
	exit 0
fi

rm -f "${ARCHIVE_PATH}"
echo "[backup] Completed successfully (${BACKED_UP} databases)."
