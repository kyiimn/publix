import { forwardRef } from 'react';
import type { SVGProps } from 'react';

export interface RowPlusBottomIconProps extends SVGProps<SVGSVGElement> {
    size?: string | number;
    strokeWidth?: string | number;
}

const RowPlusBottomIcon = forwardRef<SVGSVGElement, RowPlusBottomIconProps>(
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
            <rect x="3" y="3" width="18" height="7" rx="1" />
            <circle cx="12" cy="18" r="4.5" />
            <path d="M12 16v4M10 18h4" />
        </svg>
    )
);

RowPlusBottomIcon.displayName = 'RowPlusBottomIcon';

export { RowPlusBottomIcon };