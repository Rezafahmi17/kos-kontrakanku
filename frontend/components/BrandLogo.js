'use client';
import { useId } from 'react';

export function BrandMark({ size = 34, accent = '#2563eb', dark = false }) {
  const uid = useId().replace(/:/g, '');
  const gradId = `simkos-g-${uid}`;
  const startColor = dark ? accent : '#0f172a';
  const endColor = dark ? '#1d4ed8' : accent;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{
        display: 'block',
        flexShrink: 0,
        borderRadius: Math.round(size * 0.28),
        boxShadow: dark
          ? `0 6px 16px -4px ${accent}99`
          : '0 4px 12px -3px rgba(15, 23, 42, 0.28)',
      }}
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={startColor} />
          <stop offset="100%" stopColor={endColor} />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="11" fill={`url(#${gradId})`} />
      <rect x="0.75" y="0.75" width="38.5" height="38.5" rx="10.25" stroke="rgba(255,255,255,0.16)" strokeWidth="1.5" />
      <path
        d="M9 19.2L20 10L31 19.2"
        stroke="#FFFFFF"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12.8 19.6H27.2V29.2C27.2 29.86 26.66 30.4 26 30.4H22.6V24.6C22.6 23.16 21.44 22 20 22C18.56 22 17.4 23.16 17.4 24.6V30.4H14C13.34 30.4 12.8 29.86 12.8 29.2V19.6Z"
        fill="#FFFFFF"
      />
      <circle cx="20" cy="16.2" r="1.7" fill="#93C5FD" />
    </svg>
  );
}

export default function BrandLogo({ size = 34, dark = false, accent = '#2563eb' }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 10,
        fontWeight: 800,
        fontSize: size >= 36 ? '1.22rem' : '1.14rem',
        letterSpacing: '-0.035em',
        lineHeight: 1,
        userSelect: 'none',
      }}
    >
      <BrandMark size={size} dark={dark} accent={accent} />
      <span className="brand-wordmark" style={{ color: dark ? '#ffffff' : '#0f172a' }}>
        SIM<span style={{ color: dark ? '#93c5fd' : '#2563eb' }}>KOS</span>
      </span>
    </span>
  );
}
