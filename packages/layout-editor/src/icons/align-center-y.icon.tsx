import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

const AlignCenterYIcon = forwardRef<SVGSVGElement, IconProps>(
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
                className={`lucide lucide-align-center-vertical ${className || ''}`}
                {...props}
            >
                <path d="M3 12h18" strokeDasharray="2 2" />
                <rect x="4" y="3" width="6" height="18" rx="0.5" fill="currentColor" fillOpacity={0.35} />
                <rect x="12" y="6" width="6" height="12" rx="0.5" fill="currentColor" fillOpacity={0.35} />
            </svg>
        );
    }
);

AlignCenterYIcon.displayName = 'AlignCenterYIcon';

export { AlignCenterYIcon };
