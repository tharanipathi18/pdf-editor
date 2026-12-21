"""
In-memory per-IP sliding-window rate limiter and proxy-safe client IP resolver.
"""

from collections import deque
import ipaddress
import logging
import math
import threading
import time
from typing import Any, Deque, Dict, List, Optional

from fastapi import HTTPException, Request

import config

logger = logging.getLogger("doompdf")


def _parse_trusted_proxy_networks(raw: str) -> List[Any]:
    networks: List[Any] = []
    for entry in (raw or "").split(","):
        cleaned = entry.strip()
        if not cleaned:
            continue
        try:
            networks.append(ipaddress.ip_network(cleaned, strict=False))
        except ValueError:
            logger.warning("Ignoring invalid RATE_LIMIT_TRUSTED_PROXIES entry: %s", cleaned)
    return networks


class SlidingWindowRateLimiter:
    """Thread-safe in-memory per-IP sliding-window rate limiter for single-instance backends."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: Dict[tuple[str, str], Deque[float]] = {}

    def clear(self) -> None:
        with self._lock:
            self._buckets.clear()

    def check_and_record(self, tier: str, client_ip: str, limit: int, window_s: int) -> Optional[int]:
        """Return None when allowed, or Retry-After seconds when over limit."""
        now = time.monotonic()
        cutoff = now - window_s
        key = (tier, client_ip)
        with self._lock:
            bucket = self._buckets.get(key)
            if bucket is None:
                if len(self._buckets) >= config.RATE_LIMIT_MAX_CLIENTS:
                    # Prune expired buckets cleanly before admitting new clients
                    for existing_key, q in list(self._buckets.items()):
                        while q and q[0] <= cutoff:
                            q.popleft()
                        if not q:
                            self._buckets.pop(existing_key, None)
                    if len(self._buckets) >= config.RATE_LIMIT_MAX_CLIENTS:
                        oldest_key = next(iter(self._buckets))
                        self._buckets.pop(oldest_key, None)
                bucket = deque()
                self._buckets[key] = bucket

            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= limit:
                retry_after = max(1, int(math.ceil(bucket[0] + window_s - now)))
                return retry_after

            bucket.append(now)
            return None


RATE_LIMITER = SlidingWindowRateLimiter()


def resolve_client_ip(request: Optional[Request]) -> str:
    """Resolve client IP safely without blindly trusting arbitrary X-Forwarded-For headers."""
    if request is None:
        return "local"
    peer_host = request.client.host if (request.client and request.client.host) else "unknown"
    if not config.RATE_LIMIT_TRUST_PROXY:
        return peer_host

    trusted_nets = _parse_trusted_proxy_networks(config.RATE_LIMIT_TRUSTED_PROXIES)
    if trusted_nets:
        try:
            peer_ip_obj = ipaddress.ip_address(peer_host)
        except ValueError:
            return peer_host
        if not any(peer_ip_obj in net for net in trusted_nets):
            return peer_host

    xff = request.headers.get("x-forwarded-for", "")
    valid_ips: List[Any] = []
    for raw_part in xff.split(","):
        candidate = raw_part.strip()
        if not candidate:
            continue
        try:
            valid_ips.append(ipaddress.ip_address(candidate))
        except ValueError:
            continue

    if not valid_ips:
        return peer_host

    if trusted_nets:
        for ip_obj in reversed(valid_ips):
            if not any(ip_obj in net for net in trusted_nets):
                return str(ip_obj)
        return str(valid_ips[0])

    idx = max(0, len(valid_ips) - config.RATE_LIMIT_PROXY_HOPS)
    return str(valid_ips[idx])


def enforce_rate_limit(request: Optional[Request], tier: str) -> None:
    """Enforce per-IP rate limit for expensive endpoints and return HTTP 429 on excess."""
    if not config.RATE_LIMIT_ENABLED:
        return
    limit = (
        config.RATE_LIMIT_CONVERSION_REQUESTS
        if tier == "conversion"
        else config.RATE_LIMIT_PROCESSING_REQUESTS
    )
    client_ip = resolve_client_ip(request)
    retry_after = RATE_LIMITER.check_and_record(tier, client_ip, limit, config.RATE_LIMIT_WINDOW_S)
    if retry_after is not None:
        logger.warning("Rate limit exceeded: tier=%s retry_after=%ss", tier, retry_after)
        raise HTTPException(
            status_code=429,
            detail="Too many requests. Please wait and try again.",
            headers={"Retry-After": str(retry_after)},
        )


def reset_rate_limiter() -> None:
    """Clear in-memory rate limit counters (useful in test suites)."""
    RATE_LIMITER.clear()
