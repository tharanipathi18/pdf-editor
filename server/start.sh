#!/bin/sh
set -e

# Delay LibreOffice listener startup by 3s so Uvicorn binds $PORT immediately without a startup RAM/CPU spike
(
    sleep 3
    mkdir -p /tmp/lo_profile
    if [ -d /opt/lo_template_profile ]; then
        cp -a /opt/lo_template_profile/. /tmp/lo_profile/
        rm -f /tmp/lo_profile/.parentlock
    fi
    while true; do
        rm -f /tmp/lo_profile/.parentlock
        HOME=/tmp SAL_USE_VCLPLUGIN=svp SAL_DISABLESKIA=1 \
            soffice --headless --invisible --nologo --nodefault --nofirststartwizard --nolockcheck --norestore \
            --accept="socket,host=127.0.0.1,port=2002;urp;StarOffice.ServiceManager" \
            -env:UserInstallation=file:///tmp/lo_profile || true
        sleep 2
    done
) &

exec uvicorn app:app --host 0.0.0.0 --port "${PORT:-8000}"
