/** The support heart: a filled shape that glows and beats (see .heart in shell.css). */
export function Heart({ size = 16 }: { size?: number }) {
  return (
    <svg className="heart" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 14.2S2 10.6 2 6.3A3.3 3.3 0 0 1 8 4.4a3.3 3.3 0 0 1 6 1.9c0 4.3-6 7.9-6 7.9z" fill="currentColor" />
    </svg>
  );
}
