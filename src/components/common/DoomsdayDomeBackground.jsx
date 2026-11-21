import React, { useMemo } from 'react';

/**
 * DoomsdayDomeBackground
 * Minimal, architectural forcefield energy dome inspired by Doctor Doom / Latveria
 * Renders an ambient SVG dome grid with glowing perimeter pulse and drifting particles.
 */
export default function DoomsdayDomeBackground() {
  // Generate a small, deterministic array of minimal ambient particles
  const particles = useMemo(() => {
    return Array.from({ length: 18 }, (_, i) => ({
      id: i,
      left: `${(i * 5.5 + 4) % 94}%`,
      top: `${(i * 7 + 10) % 85}%`,
      size: `${(i % 3) + 2}px`,
      delay: `${(i * 0.45) % 5}s`,
      duration: `${6 + (i % 4) * 2}s`,
      opacity: 0.2 + (i % 5) * 0.12,
    }));
  }, []);

  return (
    <div className="fixed inset-0 pointer-events-none select-none overflow-hidden z-0">
      
      {/* 1. Deep Obsidian Radial Base with Emerald Ambient Glow */}
      <div 
        className="absolute inset-0"
        style={{
          background: 'radial-gradient(ellipse 90% 60% at 50% -10%, rgba(16, 185, 129, 0.15) 0%, rgba(11, 14, 13, 0.95) 65%, #0B0E0D 100%)'
        }}
      />

      {/* 2. Vector Minimal Forcefield Dome Arc */}
      <svg
        className="absolute top-0 left-1/2 -translate-x-1/2 w-[1400px] max-w-[190vw] h-[650px] opacity-45"
        viewBox="0 0 1400 650"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        style={{ animation: 'dome-arc-glow 8s ease-in-out infinite' }}
      >
        <defs>
          {/* Emerald Gradient for Dome Lines */}
          <linearGradient id="domeLineGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.65" />
            <stop offset="40%" stopColor="#10B981" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
          </linearGradient>

          {/* Radial Glow Gradient for Apex Node */}
          <radialGradient id="apexGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.9" />
            <stop offset="30%" stopColor="#34D399" stopOpacity="0.7" />
            <stop offset="70%" stopColor="#10B981" stopOpacity="0.3" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Latitude Concentric Rings (Horizontal Dome Curves) */}
        <ellipse cx="700" cy="50" rx="220" ry="60" stroke="url(#domeLineGrad)" strokeWidth="1" strokeDasharray="4 6" opacity="0.4" />
        <ellipse cx="700" cy="90" rx="380" ry="110" stroke="url(#domeLineGrad)" strokeWidth="1" strokeDasharray="5 7" opacity="0.5" />
        <ellipse cx="700" cy="140" rx="540" ry="170" stroke="url(#domeLineGrad)" strokeWidth="1.2" strokeDasharray="6 8" opacity="0.6" />
        <ellipse cx="700" cy="200" rx="680" ry="240" stroke="url(#domeLineGrad)" strokeWidth="1.2" opacity="0.4" />
        <ellipse cx="700" cy="280" rx="820" ry="320" stroke="url(#domeLineGrad)" strokeWidth="1" opacity="0.3" />

        {/* Main Outer Forcefield Boundary Shield */}
        <path
          d="M -50 620 C 150 150, 450 10, 700 10 C 950 10, 1250 150, 1450 620"
          stroke="#10B981"
          strokeWidth="2.5"
          opacity="0.75"
        />
        <path
          d="M -50 620 C 150 150, 450 10, 700 10 C 950 10, 1250 150, 1450 620"
          stroke="#34D399"
          strokeWidth="1"
          strokeDasharray="16 24"
          opacity="0.9"
        />

        {/* Longitude Meridian Lines (Vertical Ribs radiating from Dome Apex) */}
        <path d="M 700 10 L 700 620" stroke="url(#domeLineGrad)" strokeWidth="1" strokeDasharray="4 4" opacity="0.5" />
        <path d="M 700 10 C 650 180, 520 400, 420 620" stroke="url(#domeLineGrad)" strokeWidth="1" opacity="0.4" />
        <path d="M 700 10 C 750 180, 880 400, 980 620" stroke="url(#domeLineGrad)" strokeWidth="1" opacity="0.4" />
        <path d="M 700 10 C 580 180, 320 400, 160 620" stroke="url(#domeLineGrad)" strokeWidth="1" opacity="0.35" />
        <path d="M 700 10 C 820 180, 1080 400, 1240 620" stroke="url(#domeLineGrad)" strokeWidth="1" opacity="0.35" />

        {/* Apex Emitter Crown */}
        <circle cx="700" cy="10" r="45" fill="url(#apexGlow)" />
        <circle cx="700" cy="10" r="12" fill="#FFFFFF" opacity="0.8" />
        <circle cx="700" cy="10" r="22" stroke="#10B981" strokeWidth="1.5" strokeDasharray="3 3" />
      </svg>

      {/* 3. Subtle Cybernetic Hexagonal Grid Ambient Overlay */}
      <div 
        className="absolute inset-0 opacity-[0.035]"
        style={{
          backgroundImage: `radial-gradient(circle, #10B981 1px, transparent 1px)`,
          backgroundSize: '32px 32px'
        }}
      />

      {/* 4. Floating Emerald Nanotech Particles */}
      {particles.map((p) => (
        <div
          key={p.id}
          className="absolute rounded-full bg-[#10B981] shadow-xs shadow-emerald-400"
          style={{
            left: p.left,
            top: p.top,
            width: p.size,
            height: p.size,
            opacity: p.opacity,
            animation: `particle-drift ${p.duration} ease-in-out infinite`,
            animationDelay: p.delay,
          }}
        />
      ))}
    </div>
  );
}
