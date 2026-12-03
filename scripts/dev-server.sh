#!/bin/sh
# Starts or stops the dev server in the background, by the PID it recorded (never by name):
#   scripts/dev-server.sh start|stop [pid-file] [log-file]
set -eu
pidfile="${2:-.wrangler/dev.pid}"
logfile="${3:-.wrangler/dev.log}"
mkdir -p "$(dirname "$pidfile")"
case "${1:-}" in
	start)
		nohup node node_modules/vite/bin/vite.js dev >"$logfile" 2>&1 &
		echo $! >"$pidfile"
		;;
	stop)
		[ -f "$pidfile" ] && kill "$(cat "$pidfile")" 2>/dev/null || true
		rm -f "$pidfile"
		;;
	*) echo "start or stop" >&2; exit 1 ;;
esac
