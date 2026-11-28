import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

const DistributeSpaceXIcon = forwardRef<SVGSVGElement, IconProps>(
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
                className={`lucide lucide-distribute-horizontal ${className || ''}`}
                {...props}
            >
                <rect x="3" y="6" width="4" height="3" rx="0.5" fill="currentColor" fillOpacity={0.35} />
                <rect x="10" y="15" width="4" height="3" rx="0.5" fill="currentColor" fillOpacity={0.35} />
                <rect x="17" y="6" width="4" height="3" rx="0.5" fill="currentColor" fillOpacity={0.35} />
            </svg>
        );
    }
);

DistributeSpaceXIcon.displayName = 'DistributeSpaceXIcon';

export { DistributeSpaceXIcon };
