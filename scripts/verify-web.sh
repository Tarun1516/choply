#!/usr/bin/env bash
# Signed-out web smoke test only; does not establish authenticated UI coverage.
# CHOPLY_SKIP_EXPORT=1 reuses a previous build for browser-only diagnosis.
# CHOPLY_BROWSER_NO_SANDBOX=1 is opt-in for restricted Linux test hosts.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
ARTIFACTS="$ROOT/.artifacts/web-smoke"
EXPORT_DIR="$ARTIFACTS/export"
PORT=${CHOPLY_WEB_PORT:-8090}
mkdir -p "$ARTIFACTS"
LOG="$ARTIFACTS/run.log"
: > "$LOG"
export AGENT_BROWSER_SESSION="choply-verify-$$"
SERVER_PID=''
cleanup() {
  agent-browser close >>"$LOG" 2>&1 || true
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; fi
}
trap cleanup EXIT
if [ "${CHOPLY_SKIP_EXPORT:-0}" != 1 ]; then
  echo '[1/5] Exporting current web source'
  (cd "$ROOT/apps/mobile"; EXPO_PUBLIC_API_BASE_URL=http://localhost:8787/v1 CI=1 npx expo export --platform web --output-dir "$EXPORT_DIR") >>"$LOG" 2>&1 || { tail -30 "$LOG"; exit 1; }
fi
[ -f "$EXPORT_DIR/index.html" ] || { echo 'FAIL: export missing'; exit 1; }
echo '[2/5] Serving local bundle'
node - "$EXPORT_DIR" "$PORT" >>"$LOG" 2>&1 <<'JS' &
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.argv[2]),port=Number(process.argv[3]);
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2','.ttf':'font/ttf','.wasm':'application/wasm','.ico':'image/x-icon'};
http.createServer((req,res)=>{
  let f;
  try { f=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname)); }
  catch { res.writeHead(400).end(); return; }
  if(f!==root&&!f.startsWith(root+path.sep)){res.writeHead(403).end();return;}
  if(!fs.existsSync(f)||fs.statSync(f).isDirectory())f=path.join(root,'index.html');
  res.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream');
  const stream=fs.createReadStream(f);stream.on('error',()=>{res.statusCode=500;res.end();});stream.pipe(res);
}).listen(port,'127.0.0.1',()=>console.log('serving:'+port));
JS
SERVER_PID=$!
for i in $(seq 1 20); do
  kill -0 "$SERVER_PID" 2>/dev/null || { echo 'FAIL: server exited'; exit 1; }
  if curl -sf "http://127.0.0.1:$PORT/" >/dev/null; then break; fi
  sleep 0.5
done
curl -sf "http://127.0.0.1:$PORT/" >/dev/null
echo '[3/5] Opening named browser session'
FLAGS=()
if [ "${CHOPLY_BROWSER_NO_SANDBOX:-0}" = 1 ]; then FLAGS+=(--args '--no-sandbox'); fi
agent-browser "${FLAGS[@]}" open "http://127.0.0.1:$PORT/" >>"$LOG" 2>&1 || { tail -30 "$LOG"; exit 1; }
echo '[4/5] Waiting for rendered welcome controls'
# Wait for a rendered, enabled auth control rather than a fixed sleep.
agent-browser wait --fn 'Array.from(document.querySelectorAll("a,button,[role=button]")).some(e => /log in|sign in|sign up|create account/i.test(e.textContent || ""))' >>"$LOG" 2>&1 || {
  agent-browser errors >>"$LOG" 2>&1 || true
  agent-browser snapshot >>"$LOG" 2>&1 || true
  tail -40 "$LOG"; exit 1
}
agent-browser snapshot -i > "$ARTIFACTS/snapshot.txt"
agent-browser errors > "$ARTIFACTS/errors.txt"
agent-browser screenshot "$ARTIFACTS/welcome.png" >>"$LOG" 2>&1
agent-browser get url > "$ARTIFACTS/url.txt"
echo '[5/5] Checking welcome page'
node - "$ARTIFACTS" <<'JS'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=process.argv[2],snapshot=fs.readFileSync(path.join(dir,'snapshot.txt'),'utf8');
assert.match(snapshot,/log in|sign in/i,'Login control must render');
assert.match(snapshot,/sign up|create account/i,'Signup control must render');
const errors=fs.readFileSync(path.join(dir,'errors.txt'),'utf8');
assert.ok(!/Uncaught|TypeError|ReferenceError|Module not found|Unable to resolve/.test(errors),errors);
JS
echo "PASS: signed-out welcome smoke only. Artifacts: $ARTIFACTS"
