#!/usr/bin/env sh
set -eu

guardian_source="${1:?Guardian source path is required}"
guardian_output="${2:?Guardian output directory is required}"
mkdir -p "${guardian_output}"
cc -std=c11 -O2 -Wall -Wextra -Werror "${guardian_source}" -o "${guardian_output}/orphic-process-guardian"
guardian_source_sha="$(sha256sum "${guardian_source}" | cut -d ' ' -f 1)"
guardian_binary_sha="$(sha256sum "${guardian_output}/orphic-process-guardian" | cut -d ' ' -f 1)"
printf '{"contract":"pilot.process-guardian.v1","sourceSha256":"%s","binarySha256":"%s"}\n' \
  "${guardian_source_sha}" "${guardian_binary_sha}" > "${guardian_output}/orphic-process-guardian.manifest.json"
chmod 555 "${guardian_output}/orphic-process-guardian"
chmod 444 "${guardian_output}/orphic-process-guardian.manifest.json"
