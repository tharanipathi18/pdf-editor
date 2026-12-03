#!/bin/sh
set -e

LO_PROFILE_DIR="/dev/shm/lo_profile"
if ! mkdir -p "$LO_PROFILE_DIR" 2>/dev/null; then
    LO_PROFILE_DIR="/tmp/lo_profile"
    mkdir -p "$LO_PROFILE_DIR"
fi

if [ -d /opt/lo_template_profile ]; then
    cp -a /opt/lo_template_profile/. "$LO_PROFILE_DIR/"
    rm -f "$LO_PROFILE_DIR/.parentlock"
fi

# Run a persistent headless LibreOffice listener in the background and auto-restart on crash
(
    while true; do
        HOME=/tmp SAL_USE_VCLPLUGIN=svp SAL_DISABLESKIA=1 \
            soffice --headless --invisible --nologo --nodefault --nofirststartwizard --norestore \
            --accept="socket,host=127.0.0.1,port=2002;urp;StarOffice.ServiceManager" \
            -env:UserInstallation="file://$LO_PROFILE_DIR" || true
        sleep 2
    done
) &

exec uvicorn app:app --host 0.0.0.0 --port "${PORT:-8000}"
