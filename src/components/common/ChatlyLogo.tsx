interface ChatlyLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showText?: boolean;
  className?: string;
}

export function ChatlyLogo({ size = 'md', showText = true, className = '' }: ChatlyLogoProps) {
  const iconDim = size === 'sm' ? 'w-7 h-7' : size === 'lg' ? 'w-10 h-10' : 'w-8 h-8';
  const textSize = size === 'sm' ? 'text-[15px]' : size === 'lg' ? 'text-2xl' : 'text-[18px]';

  return (
    <span className={`inline-flex items-center gap-2.5 select-none whitespace-nowrap shrink-0 ${className}`}>
      <svg
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`${iconDim} shrink-0`}
        aria-hidden="true"
      >
        <rect x="2" y="2" width="32" height="32" rx="9" fill="#2563EB" />
        <path
          d="M11 19.5C11 14.8056 14.5817 11 19 11C23.4183 11 27 14.8056 27 19.5C27 21.74 26.18 23.77 24.84 25.28L25.6 28.6L22.1 27.2C21.14 27.58 20.09 27.8 19 27.8C14.5817 27.8 11 24.1944 11 19.5Z"
          fill="#FFFFFF"
        />
        <circle cx="15.8" cy="19.5" r="1.45" fill="#141413" />
        <circle cx="19.2" cy="19.5" r="1.45" fill="#141413" />
        <circle cx="22.6" cy="19.5" r="1.45" fill="#2563EB" />
      </svg>
      {showText && (
        <span className={`${textSize} font-bold tracking-[-0.03em] font-display text-[#141413] dark:text-[#F5F4F0]`}>
          EChatly
        </span>
      )}
    </span>
  );
}
