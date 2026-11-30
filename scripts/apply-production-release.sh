#!/usr/bin/env bash
set -euo pipefail
umask 077

release=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
served=/opt/procurenance/municipal_backend
dist=/opt/procurenance/municipal-frontend/dist
db=municipal_backend
candidate="$release/candidate"
backup="$release/before-$(date -u +%Y%m%dT%H%M%SZ)"
node_bin=$(command -v node || echo /usr/local/bin/node)
npm_bin=$(command -v npm || echo /usr/local/bin/npm)

exec 9>"$HOME/.procurenance-deploy.lock"
flock -n 9

test -s "$release/code.tar.gz"
test -s "$release/frontend.tar.gz"
test -s "$release/release-manifest.json"
test -s "$dist/index.html"
test -s "$served/index.js"

rm -rf "$candidate" "$release/frontend"
mkdir -p "$candidate/municipal_backend" "$release/frontend" "$backup/code"
tar -xzf "$release/code.tar.gz" -C "$candidate"
tar -xzf "$release/frontend.tar.gz" -C "$release/frontend"

python3 - "$release" <<'PY'
import hashlib, json, pathlib, sys
root = pathlib.Path(sys.argv[1])
m = json.loads((root / 'release-manifest.json').read_text())
for folder, key in [('candidate', 'codeHashes'), ('frontend', 'frontendHashes')]:
    for name, expected in m[key].items():
        relative = pathlib.PurePosixPath(name)
        assert not relative.is_absolute() and '..' not in relative.parts, name
        actual = hashlib.sha256((root / folder / relative).read_bytes()).hexdigest()
        assert actual == expected, f"Checksum mismatch for {name}"
(root / 'runtime-files.txt').write_text('\n'.join(m['runtimeFiles']) + '\n')
print(f"Release checksums verified ({len(m['codeHashes'])} backend, {len(m['frontendHashes'])} frontend).")
PY

# Reuse installed node_modules for candidate unit tests; detect package-lock changes.
ln -sfn "$served/node_modules" "$candidate/municipal_backend/node_modules"
lock_changed=0
if [ -f "$candidate/municipal_backend/package-lock.json" ] && [ -f "$served/package-lock.json" ]; then
  if ! cmp -s "$candidate/municipal_backend/package-lock.json" "$served/package-lock.json"; then
    lock_changed=1
  fi
fi

# Run pure offline backend unit tests in candidate directory before touching production.
(
  cd "$candidate/municipal_backend"
  unit_tests=()
  for t in \
    tests/aiDecisionSupport.test.mjs \
    tests/officialsSecurityPublicSummary.test.mjs \
    tests/financialCalculations.test.mjs \
    tests/procurementPolicy.test.mjs
  do
    [ -f "$t" ] && unit_tests+=("$t")
  done
  if [ "${#unit_tests[@]}" -gt 0 ]; then
    if ! sudo -n env NODE_ENV=test "$node_bin" --test "${unit_tests[@]}" > "$release/unit-tests.log" 2>&1; then
      tail -n 30 "$release/unit-tests.log" >&2
      exit 1
    fi
  fi
)
tail -n 10 "$release/unit-tests.log"

sql() { sudo -n mysql --batch --raw --skip-column-names "$db" -e "$1"; }
audit_boundary=$(sql 'SELECT COALESCE(MAX(sequence),0) FROM auditlogs')
max_user_id_before=$(sql 'SELECT COALESCE(MAX(id),0) FROM users')
[[ "$audit_boundary" =~ ^[0-9]+$ ]]
[[ "$max_user_id_before" =~ ^[0-9]+$ ]]
existing_creds_before=$(sql "SELECT id, email, password FROM users WHERE id <= $max_user_id_before ORDER BY id" | sha256sum)
audit_before=$(sql "SELECT * FROM auditlogs WHERE sequence <= $audit_boundary ORDER BY sequence" | sha256sum)

sudo -n mysqldump --single-transaction --hex-blob --set-gtid-purged=OFF --no-tablespaces "$db" > "$backup/database.sql"
test -s "$backup/database.sql"
if grep -Eq '^(CREATE DATABASE|USE )' "$backup/database.sql"; then
  echo 'Unexpected database directive in mysqldump; aborting.' >&2
  exit 1
fi

clone="deploy_restorecheck_$(date -u +%Y%m%d%H%M%S)_$(openssl rand -hex 3)"
[[ "$clone" =~ ^deploy_restorecheck_[0-9]{14}_[a-f0-9]{6}$ ]]
sudo -n mysql -e "CREATE DATABASE \`$clone\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
sudo -n mysql "$clone" < "$backup/database.sql"
source_tables=$(sql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$db' AND table_type='BASE TABLE'")
clone_tables=$(sudo -n mysql -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$clone' AND table_type='BASE TABLE'")
test "$source_tables" = "$clone_tables"
sudo -n mysql -e "DROP DATABASE \`$clone\`"
sha256sum "$backup/database.sql" > "$backup/database.sha256"
printf 'Backup verified via restore check (%s tables).\n' "$clone_tables"

while IFS= read -r file; do
  if [ -f "$served/$file" ]; then
    mkdir -p "$backup/code/$(dirname "$file")"
    cp -p "$served/$file" "$backup/code/$file"
  fi
done < "$release/runtime-files.txt"
cp -p "$dist/index.html" "$backup/index.html"

rollback() {
  local failed=$?
  trap - ERR
  while IFS= read -r file; do
    if [ -f "$backup/code/$file" ]; then
      sudo -n install -o root -g procurenance -m0644 "$backup/code/$file" "$served/$file"
    else
      sudo -n rm -f -- "$served/$file"
    fi
  done < "$release/runtime-files.txt"
  install -m0644 "$backup/index.html" "$dist/index.html"
  sudo -n systemctl restart procurenance || true
  printf 'Deployment failed; previous code and frontend restored. DB backup: %s/database.sql\n' "$backup" >&2
  exit "$failed"
}
trap rollback ERR

while IFS= read -r file; do
  sudo -n install -d -o root -g procurenance -m0755 "$served/$(dirname "$file")"
  sudo -n install -o root -g procurenance -m0644 "$candidate/municipal_backend/$file" "$served/$file"
done < "$release/runtime-files.txt"

if [ "$lock_changed" -eq 1 ]; then
  echo 'package-lock.json changed — installing production dependencies...'
  (cd "$served" && sudo -n "$npm_bin" ci --omit=dev --no-audit --no-fund)
fi

chmod -R a+rX "$release/frontend"
if [ -d "$release/frontend/assets" ]; then
  sudo -n cp -a "$release/frontend/assets/." "$dist/assets/"
fi
for top in "$release/frontend"/*; do
  base=$(basename "$top")
  [ "$base" = "index.html" ] && continue
  [ "$base" = "assets" ] && continue
  if [ -d "$top" ]; then
    sudo -n mkdir -p "$dist/$base"
    sudo -n cp -a "$top/." "$dist/$base/"
  else
    sudo -n cp -a "$top" "$dist/$base"
  fi
done
pending=$(mktemp "$dist/.release-index-XXXXXX")
install -m0644 "$release/frontend/index.html" "$pending"
mv "$pending" "$dist/index.html"

sudo -n systemctl restart procurenance
healthy=0
for attempt in {1..15}; do
  if curl -fsS --max-time 4 http://127.0.0.1:3000/api/public/projects > /dev/null; then
    healthy=1
    break
  fi
  sleep 1
done
test "$healthy" -eq 1
trap - ERR

if [ -s "$release/post-scripts.txt" ]; then
  cd "$served"
  while IFS= read -r cmd; do
    [ -z "$cmd" ] && continue
    echo "--- Running post-deploy script: $cmd ---"
    # shellcheck disable=SC2086
    sudo -n -u procurenance "$node_bin" $cmd
  done < "$release/post-scripts.txt"
fi

test "$(sql "SELECT id, email, password FROM users WHERE id <= $max_user_id_before ORDER BY id" | sha256sum)" = "$existing_creds_before"
test "$(sql "SELECT * FROM auditlogs WHERE sequence <= $audit_boundary ORDER BY sequence" | sha256sum)" = "$audit_before"

(
  cd "$served"
  sudo -n -u procurenance "$node_bin" --input-type=module -e '
    import "./config/env.js";
    import assert from "node:assert/strict";
    import { sequelize } from "./models/index.js";
    import { verifyChain } from "./services/auditLog.js";
    try {
      const chain = await verifyChain();
      assert.equal(chain.intact, true, JSON.stringify(chain.problems?.slice(0, 3)));
      console.log(JSON.stringify({ auditChainIntact: true, entriesChecked: chain.currentEntriesChecked }));
    } finally {
      await sequelize.close();
    }
  '
)

python3 - "$release" <<'PY'
import concurrent.futures, hashlib, json, pathlib, re, sys, urllib.request
root = pathlib.Path(sys.argv[1])
m = json.loads((root / 'release-manifest.json').read_text())
origin = 'https://procurenance.online'

with urllib.request.urlopen(origin + '/', timeout=20) as response:
    html = response.read().decode()
entry = re.search(r'/assets/index-[A-Za-z0-9_-]+\.js', (root / 'frontend/index.html').read_text()).group()
assert entry in html, f'Homepage does not reference expected bundle {entry}'

def check_asset(item):
    name, expected = item
    if name == 'index.html' or not name.startswith('assets/'):
        return
    with urllib.request.urlopen(origin + '/' + name, timeout=20) as response:
        assert hashlib.sha256(response.read()).hexdigest() == expected, name

with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    list(pool.map(check_asset, m['frontendHashes'].items()))

print(json.dumps({
    'liveBuild': entry,
    'assetsVerified': sum(1 for k in m['frontendHashes'] if k.startswith('assets/')),
    'existingCredentialsPreserved': True,
    'priorAuditRowsPreserved': True,
}, indent=2))
PY

test "$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' https://procurenance.online/api/users)" = 401
sudo -n systemctl is-active --quiet procurenance

# Keep only the 3 most recent release directories under ~/releases to prevent disk buildup.
if [ -d "$HOME/releases" ]; then
  mapfile -t old_releases < <(ls -1dt "$HOME/releases"/*/ 2>/dev/null | tail -n +4)
  for old in "${old_releases[@]}"; do
    rm -rf -- "$old"
  done
fi

printf 'LIVE PRODUCTION RELEASE VERIFIED. Backup: %s\n' "$backup"
