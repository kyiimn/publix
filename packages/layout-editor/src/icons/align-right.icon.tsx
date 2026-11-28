import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

const AlignRightIcon = forwardRef<SVGSVGElement, IconProps>(
    ({ color = 'currentColor', size = 24, strokeWidth = 2, className, ...props }, ref) => {
        return (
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
                className={`lucide lucide-align-right ${className || ''}`}
                {...props}
            >
                <path d="M19 3v18" strokeDasharray="2 2" />
                <rect x="6" y="6" width="13" height="3" rx="0.5" fill="currentColor" fillOpacity={0.35} />
                <rect x="11" y="15" width="8" height="3" rx="0.5" fill="currentColor" fillOpacity={0.35} />
            </svg>
        );
    }
);

AlignRightIcon.displayName = 'AlignRightIcon';

export { AlignRightIcon };
