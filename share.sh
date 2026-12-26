#!/bin/bash
# Opens Skyview to your phone through ngrok.   ./share.sh  starts it,   ./share.sh stop  ends it
cd "$(dirname "$0")" || exit 1
P=.share; mkdir -p $P
stop() { for f in web tunnel; do [ -f $P/$f.pid ] && kill "$(cat $P/$f.pid)" 2>/dev/null; rm -f $P/$f.pid; done; }
stop; [ "$1" = stop ] && { echo "Sharing stopped."; exit; }
[ -f dist/index.html ] || npx vite build || exit 1
nohup node node_modules/vite/bin/vite.js preview > $P/web.log 2>&1 & echo $! > $P/web.pid
nohup ngrok http 127.0.0.1:4173 --log stdout --log-format logfmt > $P/tunnel.log 2>&1 & echo $! > $P/tunnel.pid
for _ in $(seq 20); do U=$(grep -oE 'url=https://[^ ]+' $P/tunnel.log | head -1 | cut -c5-); [ -n "$U" ] && { echo "Open on your phone: $U"; exit; }; sleep 0.5; done
echo "The link did not start:"; grep -E 'err=|ERR_' $P/tunnel.log | tail -3; stop; exit 1
