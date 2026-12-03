FROM python:3.11-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-writer \
    fonts-liberation \
    fonts-crosextra-carlito \
    fonts-crosextra-caladea \
    fonts-dejavu-core \
    fonts-noto-core \
    fontconfig \
    && fc-cache -fv \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py .

RUN useradd -m -u 1000 doompdf \
    && mkdir -p /opt/lo_template_profile \
    && HOME=/tmp SAL_USE_VCLPLUGIN=svp SAL_DISABLESKIA=1 soffice --headless --nologo --nodefault --nofirststartwizard -env:UserInstallation=file:///opt/lo_template_profile --terminate_after_init \
    && rm -f /opt/lo_template_profile/.parentlock \
    && chown -R doompdf:doompdf /app /opt/lo_template_profile /tmp \
    && chmod 1777 /tmp \
    && chmod -R a+rX /opt/lo_template_profile

ENV HOME=/home/doompdf
USER doompdf

EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn app:app --host 0.0.0.0 --port ${PORT:-8000}"]
