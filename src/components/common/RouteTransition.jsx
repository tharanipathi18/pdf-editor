import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

const SLAT_INDICES = [0, 1, 2, 3, 4, 5];

export default function RouteTransition() {
  const { pathname } = useLocation();
  const prevPathRef = useRef(pathname);
  const [transitionKey, setTransitionKey] = useState(0);

  useEffect(() => {
    if (prevPathRef.current === pathname) return undefined;
    prevPathRef.current = pathname;

    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return undefined;
    }

    const frame = requestAnimationFrame(() => {
      setTransitionKey((k) => k + 1);
    });

    const clearTimer = setTimeout(() => {
      setTransitionKey(0);
    }, 640);

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(clearTimer);
    };
  }, [pathname]);

  if (!transitionKey) return null;

  return (
    <div
      key={transitionKey}
      aria-hidden="true"
      className="fixed inset-0 z-[100] pointer-events-none grid grid-cols-6"
    >
      {SLAT_INDICES.map((idx) => (
        <div
          key={idx}
          style={{ animationDelay: `${idx * 40}ms` }}
          className="route-slat h-full w-full bg-[var(--acc)]"
        />
      ))}
    </div>
  );
}
