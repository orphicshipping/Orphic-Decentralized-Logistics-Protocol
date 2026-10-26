#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
secret_dir="${repo_root}/deploy/pilot/secrets"
: "${PILOT_R2_ACCESS_KEY_ID:?set PILOT_R2_ACCESS_KEY_ID to the bucket-scoped R2 access key ID}"
: "${PILOT_R2_SECRET_ACCESS_KEY:?set PILOT_R2_SECRET_ACCESS_KEY to the bucket-scoped R2 secret access key}"
: "${PILOT_R2_RESTORE_ACCESS_KEY_ID:?set PILOT_R2_RESTORE_ACCESS_KEY_ID to the recovery-bucket R2 access key ID}"
: "${PILOT_R2_RESTORE_SECRET_ACCESS_KEY:?set PILOT_R2_RESTORE_SECRET_ACCESS_KEY to the recovery-bucket R2 secret access key}"

if [[ "${PILOT_R2_ACCESS_KEY_ID}" == *replace* || "${PILOT_R2_SECRET_ACCESS_KEY}" == *replace* \
  || "${PILOT_R2_RESTORE_ACCESS_KEY_ID}" == *replace* || "${PILOT_R2_RESTORE_SECRET_ACCESS_KEY}" == *replace* ]]; then
  printf 'Refusing placeholder R2 credentials.\n' >&2
  exit 2
fi

mkdir -p "${secret_dir}"
chmod 700 "${secret_dir}"
umask 077
printf '%s' "${PILOT_R2_ACCESS_KEY_ID}" > "${secret_dir}/object_access_key"
printf '%s' "${PILOT_R2_SECRET_ACCESS_KEY}" > "${secret_dir}/object_secret_key"
printf '%s' "${PILOT_R2_RESTORE_ACCESS_KEY_ID}" > "${secret_dir}/restore_object_access_key"
printf '%s' "${PILOT_R2_RESTORE_SECRET_ACCESS_KEY}" > "${secret_dir}/restore_object_secret_key"
# Local Compose file secrets are bind mounts. The protected 0700 parent keeps
# them private on the host while 0644 lets UID 10001 read the mounted files.
chmod 644 \
  "${secret_dir}/object_access_key" "${secret_dir}/object_secret_key" \
  "${secret_dir}/restore_object_access_key" "${secret_dir}/restore_object_secret_key"
printf 'Installed R2 S3 credentials in %s; credential values were not printed.\n' "${secret_dir}"
