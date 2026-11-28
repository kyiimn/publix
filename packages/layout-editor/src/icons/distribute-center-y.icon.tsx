import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

const DistributeCenterYIcon = forwardRef<SVGSVGElement, IconProps>(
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
                className={`lucide lucide-distribute-center-y ${className || ''}`}
                {...props}
            >
                <path d="M3 12h18" strokeDasharray="2 2" />
                <rect x="6" y="2" width="3" height="4" rx="0.5" fill="currentColor" fillOpacity={0.35} />
                <rect x="15" y="9" width="3" height="6" rx="0.5" fill="currentColor" fillOpacity={0.35} />
                <rect x="6" y="18" width="3" height="4" rx="0.5" fill="currentColor" fillOpacity={0.35} />
            </svg>
        );
    }
);

DistributeCenterYIcon.displayName = 'DistributeCenterYIcon';

export { DistributeCenterYIcon };
