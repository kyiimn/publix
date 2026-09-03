import { forwardRef } from 'react';
import type { SVGProps } from 'react';

export interface ColumnPlusLeftIconProps extends SVGProps<SVGSVGElement> {
    size?: string | number;
    strokeWidth?: string | number;
}

const ColumnPlusLeftIcon = forwardRef<SVGSVGElement, ColumnPlusLeftIconProps>(
    ({ size = 24, strokeWidth = 2, color = 'currentColor', ...props }, ref) => (
        <svg
            ref={ref}
            xmlns="http://www.w3.org/2000/svg"
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            {...props}
        >
            <circle cx="6" cy="12" r="4.5" />
            <path d="M6 10v4M4 12h4" />
            <rect x="14" y="3" width="7" height="18" rx="1" />
        </svg>
    )
);

ColumnPlusLeftIcon.displayName = 'ColumnPlusLeftIcon';

export { ColumnPlusLeftIcon };