import React, { useMemo, useEffect } from 'react';
import { motion } from 'motion/react';

/**
 * DoomsdayDomeBackground
 * Clean obsidian canvas with animated vector orbital rings,
 * faint cyber dot-matrix grid, subtle mouse-tracking spotlight,
 * and delicate drifting particles.
 * ZERO static green blobs or rectangular boxes.
 */
export default function DoomsdayDomeBackground() {
  // Mouse position tracker for dynamic spotlight without static glow blobs
  useEffect(() => {
    const handlePointerMove = (e) => {
      document.documentElement.style.setProperty('--mouse-x', `${e.clientX}px`);
      document.documentElement.style.setProperty('--mouse-y', `${e.clientY}px`);
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    return () => window.removeEventListener('pointermove', handlePointerMove);
  }, []);

  // Minimal drifting particles
  const particles = useMemo(() => {
    return Array.from({ length: 16 }, (_, i) => ({
      id: i,
      left: `${(i * 6.2 + 3) % 94}%`,
      top: `${(i * 7.5 + 12) % 85}%`,
      size: `${(i % 3) + 1.5}px`,
      delay: `${(i * 0.45) % 5}s`,
      duration: `${7 + (i % 4) * 2}s`,
      opacity: 0.15 + (i % 4) * 0.08,
    }));
  }, []);

  return (
    <div className="fixed inset-0 pointer-events-none select-none overflow-hidden z-0 bg-[#0B0E0D]">
      
      {/* 1. Faint Cyber Dot-Matrix Grid Background */}
      <div 
        className="absolute inset-0 opacity-[0.12]"
        style={{
          backgroundImage: 'radial-gradient(rgba(16, 185, 129, 0.45) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />

      {/* 2. Subtle Mouse-Tracking Spotlight (replaces static green blob) */}
      <div 
        className="absolute inset-0 transition-opacity duration-300 pointer-events-none"
        style={{
          background: 'radial-gradient(600px circle at var(--mouse-x, 50vw) var(--mouse-y, 30vh), rgba(16, 185, 129, 0.06), transparent 40%)',
        }}
      />

      {/* 3. Animated Vector Orbital Rings & Forcefield Dome */}
      <svg
        className="absolute top-0 left-1/2 -translate-x-1/2 w-[1400px] max-w-[190vw] h-[650px] pointer-events-none"
        viewBox="0 0 1400 650"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="orbitEmeraldGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.5" />
            <stop offset="40%" stopColor="#10B981" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Breathing / Pulsing Orbital Group */}
        <motion.g
          animate={{
            scale: [1, 1.012, 1],
            opacity: [0.45, 0.65, 0.45],
          }}
          transition={{
            repeat: Infinity,
            duration: 18,
            ease: "linear",
          }}
          style={{ transformOrigin: "700px 100px" }}
        >
          {/* Latitude Curved Rings with pathLength Draw-In */}
          <motion.ellipse
            cx="700"
            cy="50"
            rx="220"
            ry="60"
            stroke="url(#orbitEmeraldGrad)"
            strokeWidth="1"
            strokeDasharray="4 6"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 0.4 }}
            transition={{ duration: 1.2, ease: "easeOut" }}
          />

          <motion.ellipse
            cx="700"
            cy="90"
            rx="380"
            ry="110"
            stroke="url(#orbitEmeraldGrad)"
            strokeWidth="1"
            strokeDasharray="5 7"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 0.5 }}
            transition={{ duration: 1.2, delay: 0.1, ease: "easeOut" }}
          />

          <motion.ellipse
            cx="700"
            cy="140"
            rx="540"
            ry="170"
            stroke="url(#orbitEmeraldGrad)"
            strokeWidth="1.2"
            strokeDasharray="6 8"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 0.6 }}
            transition={{ duration: 1.2, delay: 0.2, ease: "easeOut" }}
          />

          <motion.ellipse
            cx="700"
            cy="200"
            rx="680"
            ry="240"
            stroke="url(#orbitEmeraldGrad)"
            strokeWidth="1.2"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 0.35 }}
            transition={{ duration: 1.2, delay: 0.3, ease: "easeOut" }}
          />

          {/* Main Outer Orbital Boundary Shield Path with pathLength draw-in */}
          <motion.path
            d="M -50 620 C 150 150, 450 10, 700 10 C 950 10, 1250 150, 1450 620"
            stroke="#10B981"
            strokeWidth="1.5"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 0.55 }}
            transition={{ duration: 1.2, ease: "easeOut" }}
          />

          <motion.path
            d="M -50 620 C 150 150, 450 10, 700 10 C 950 10, 1250 150, 1450 620"
            stroke="#34D399"
            strokeWidth="1"
            strokeDasharray="14 20"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 0.4 }}
            transition={{ duration: 1.2, delay: 0.15, ease: "easeOut" }}
          />

          {/* Longitude Meridian Lines */}
          <motion.path
            d="M 700 10 L 700 620"
            stroke="url(#orbitEmeraldGrad)"
            strokeWidth="1"
            strokeDasharray="4 4"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1.2, delay: 0.2, ease: "easeOut" }}
          />
          <motion.path
            d="M 700 10 C 650 180, 520 400, 420 620"
            stroke="url(#orbitEmeraldGrad)"
            strokeWidth="1"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1.2, delay: 0.25, ease: "easeOut" }}
          />
          <motion.path
            d="M 700 10 C 750 180, 880 400, 980 620"
            stroke="url(#orbitEmeraldGrad)"
            strokeWidth="1"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1.2, delay: 0.25, ease: "easeOut" }}
          />
        </motion.g>

        {/* Slow Rotating Geometric Tech Core at the Apex */}
        <motion.g
          animate={{ rotate: 360 }}
          transition={{ repeat: Infinity, duration: 40, ease: "linear" }}
          style={{ transformOrigin: "700px 10px" }}
        >
          <circle cx="700" cy="10" r="16" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />
          <circle cx="700" cy="10" r="28" stroke="#232D29" strokeWidth="1" strokeDasharray="6 6" opacity="0.4" />
        </motion.g>
      </svg>

      {/* 4. Drifting Emerald Particles */}
      {particles.map((p) => (
        <div
          key={p.id}
          className="absolute rounded-full bg-[#10B981]"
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
