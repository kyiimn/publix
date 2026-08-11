import { forwardRef } from 'react';
import type { SVGProps } from 'react';

export interface RowPlusTopIconProps extends SVGProps<SVGSVGElement> {
    size?: string | number;
    strokeWidth?: string | number;
}

const RowPlusTopIcon = forwardRef<SVGSVGElement, RowPlusTopIconProps>(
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
            <circle cx="12" cy="6" r="4.5" />
            <path d="M12 4v4M10 6h4" />
            <rect x="3" y="14" width="18" height="7" rx="1" />
        </svg>
    )
);

RowPlusTopIcon.displayName = 'RowPlusTopIcon';

export { RowPlusTopIcon };