import { forwardRef } from 'react';
import type { SVGProps } from 'react';

export interface ColumnMinusRightIconProps extends SVGProps<SVGSVGElement> {
    size?: string | number;
    strokeWidth?: string | number;
}

const ColumnMinusRightIcon = forwardRef<SVGSVGElement, ColumnMinusRightIconProps>(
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
            <rect x="3" y="3" width="7" height="18" rx="1" />
            <circle cx="18" cy="12" r="4.5" />
            <path d="M16 12h4" />
        </svg>
    )
);

ColumnMinusRightIcon.displayName = 'ColumnMinusRightIcon';

export { ColumnMinusRightIcon };