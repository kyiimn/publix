import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

const DistributeCenterXIcon = forwardRef<SVGSVGElement, IconProps>(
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
                className={`lucide lucide-distribute-center-x ${className || ''}`}
                {...props}
            >
                <path d="M12 3v18" strokeDasharray="2 2" />
                <rect x="2" y="6" width="4" height="3" rx="0.5" fill="currentColor" fillOpacity={0.35} />
                <rect x="9" y="15" width="6" height="3" rx="0.5" fill="currentColor" fillOpacity={0.35} />
                <rect x="18" y="6" width="4" height="3" rx="0.5" fill="currentColor" fillOpacity={0.35} />
            </svg>
        );
    }
);

DistributeCenterXIcon.displayName = 'DistributeCenterXIcon';

export { DistributeCenterXIcon };
