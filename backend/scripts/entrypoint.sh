#!/bin/sh
set -e

echo "[startup] Applying saved TACACS+ configuration..."
python /app/scripts/tacacs_startup.py

echo "[startup] Applying saved RADIUS configuration..."
python /app/scripts/radius_startup.py

echo "[startup] Starting Supervisor..."
exec /usr/bin/supervisord -n -c /etc/supervisor/conf.d/supervisord.conf
