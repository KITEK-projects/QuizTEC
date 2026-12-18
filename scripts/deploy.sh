#!/usr/bin/env bash
# Run from a checked-out release. Configuration and quizzes live outside the runner.
set -euo pipefail
home="${QUIZTEC_HOME:-/srv/quiztec}"
test -f "$home/.env"
test -d "$home/quizzes"
compose=(docker compose --project-name quiztec --project-directory "$home" --env-file "$home/.env" -f "$PWD/compose.yaml")
image="quiztec-quiztec"
# Keep the build context in the checkout while resolving mounts relative to the installation.
override=$(mktemp)
trap 'rm -f "$override"' EXIT
printf 'services:\n  quiztec:\n    build:\n      context: "%s"\n    image: %s:latest\n' "$PWD" "$image" > "$override"
compose+=(-f "$override")
old=$("${compose[@]}" ps -q quiztec)
if [[ -n "$old" ]]; then
  docker tag "$(docker inspect --format '{{.Image}}' "$old")" "$image:previous"
fi
"${compose[@]}" build quiztec
if [[ -n "$old" ]]; then
  "${compose[@]}" exec -T quiztec sh -ec 'if [ "${DB_TYPE:-sqlite}" = sqlite ]; then node scripts/backup.mjs; fi'
fi
if ! "${compose[@]}" up -d --no-deps --no-build --wait --wait-timeout 90 quiztec; then
  if [[ -n "$old" ]]; then
    docker tag "$image:previous" "$image:latest"
    "${compose[@]}" up -d --no-deps --no-build --force-recreate --wait quiztec
  fi
  exit 1
fi
