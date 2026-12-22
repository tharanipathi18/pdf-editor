FROM python:3.11-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV PYTHONUNBUFFERED=1
ENV JAVA_HOME=""
ENV MALLOC_ARENA_MAX=2
ENV PYTHONOPTIMIZE=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    tini \
    libreoffice-writer \
    libreoffice-impress \
    python3-uno \
    fonts-liberation \
    fonts-crosextra-carlito \
    fonts-crosextra-caladea \
    fonts-dejavu \
    fonts-noto-core \
    fontconfig \
    ocrmypdf \
    tesseract-ocr \
    tesseract-ocr-eng \
    tesseract-ocr-tam \
    && fc-cache -fv \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py config.py rate_limit.py security.py jobs.py process_utils.py uno_convert.py start.sh ./
COPY routes/ ./routes/

RUN sed -i 's/\r$//' /app/start.sh /app/uno_convert.py \
    && chmod +x /app/start.sh \
    && useradd -m -u 1000 doompdf \
    && mkdir -p /opt/lo_template_profile \
    && HOME=/tmp SAL_USE_VCLPLUGIN=svp SAL_DISABLESKIA=1 soffice --headless --nologo --nodefault --nofirststartwizard -env:UserInstallation=file:///opt/lo_template_profile --terminate_after_init \
    && rm -f /opt/lo_template_profile/.parentlock \
    && find /opt/lo_template_profile -name 'javasettings_*.xml' -exec sed -i 's/<enabled[^>]*>true<\/enabled>/<enabled xsi:nil="false">false<\/enabled>/g' {} + \
    && rm -rf /tmp/* /tmp/.cache /tmp/.config \
    && chown -R doompdf:doompdf /app /opt/lo_template_profile /tmp \
    && chmod 1777 /tmp \
    && chmod -R a+rX /opt/lo_template_profile

ENV HOME=/home/doompdf
ENV PORT=8000
USER doompdf

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.environ.get('PORT', '8000') + '/health', timeout=4).read()"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/app/start.sh"]
