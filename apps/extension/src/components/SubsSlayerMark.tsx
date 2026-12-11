interface SubsSlayerMarkProps {
  size?: number;
  className?: string;
}

/**
 * Official SubsSlayer slashed infinity emblem (`docs/logo/logo-8-recurring-infinity.svg`)
 * scaled crisply for extension surfaces with explicit intrinsic dimensions.
 */
export function SubsSlayerMark({ size = 24, className }: SubsSlayerMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 600 600"
      width={size}
      height={size}
      aria-hidden="true"
      className={className}
    >
      <path
        d="M212 214 C156 214 116 252 116 300 C116 348 156 386 212 386 C258 386 282 354 300 328 C318 354 342 386 388 386 C444 386 484 348 484 300 C484 252 444 214 388 214 C342 214 318 246 300 272 C282 246 258 214 212 214 Z"
        fill="none"
        stroke="#050505"
        strokeWidth="68"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M212 214 C156 214 116 252 116 300 C116 348 156 386 212 386 C258 386 282 354 300 328 C318 354 342 386 388 386 C444 386 484 348 484 300 C484 252 444 214 388 214 C342 214 318 246 300 272 C282 246 258 214 212 214 Z"
        fill="none"
        stroke="#9E1118"
        strokeWidth="38"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M24 300 C150 285 450 285 576 300 C450 315 150 315 24 300 Z"
        fill="#27272A"
        stroke="#050505"
        strokeWidth="12"
        strokeLinejoin="round"
      />
    </svg>
  );
}
