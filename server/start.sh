#!/bin/sh
set -e

HOST="${HOST:-0.0.0.0}"
PORT="${PORT:-8000}"
WORKERS="${UVICORN_WORKERS:-1}"

exec uvicorn app:app --host "$HOST" --port "$PORT" --workers "$WORKERS"
