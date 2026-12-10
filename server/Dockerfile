FROM python:3.11-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV PYTHONUNBUFFERED=1
ENV JAVA_HOME=""
ENV MALLOC_ARENA_MAX=2
ENV PYTHONOPTIMIZE=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-writer \
    libreoffice-impress \
    python3-uno \
    fonts-liberation \
    fonts-crosextra-carlito \
    fonts-crosextra-caladea \
    fonts-dejavu \
    fonts-noto-core \
    fontconfig \
    && fc-cache -fv \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py uno_convert.py start.sh ./

RUN sed -i 's/\r$//' /app/start.sh /app/uno_convert.py \
    && chmod +x /app/start.sh \
    && useradd -m -u 1000 doompdf \
    && mkdir -p /opt/lo_template_profile \
    && HOME=/tmp SAL_USE_VCLPLUGIN=svp SAL_DISABLESKIA=1 soffice --headless --nologo --nodefault --nofirststartwizard -env:UserInstallation=file:///opt/lo_template_profile --terminate_after_init \
    && rm -f /opt/lo_template_profile/.parentlock \
    && find /opt/lo_template_profile -name 'javasettings_*.xml' -exec sed -i 's/<enabled[^>]*>true<\/enabled>/<enabled xsi:nil="false">false<\/enabled>/g' {} + \
    && chown -R doompdf:doompdf /app /opt/lo_template_profile /tmp \
    && chmod 1777 /tmp \
    && chmod -R a+rX /opt/lo_template_profile

ENV HOME=/home/doompdf
ENV PORT=8000
USER doompdf

EXPOSE 8000
CMD ["/app/start.sh"]
