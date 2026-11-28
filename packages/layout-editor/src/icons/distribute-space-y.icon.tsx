import { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

const DistributeSpaceYIcon = forwardRef<SVGSVGElement, IconProps>(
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
                className={`lucide lucide-distribute-vertical ${className || ''}`}
                {...props}
            >
                <rect x="6" y="3" width="3" height="4" rx="0.5" fill="currentColor" fillOpacity={0.35} />
                <rect x="15" y="10" width="3" height="4" rx="0.5" fill="currentColor" fillOpacity={0.35} />
                <rect x="6" y="17" width="3" height="4" rx="0.5" fill="currentColor" fillOpacity={0.35} />
            </svg>
        );
    }
);

DistributeSpaceYIcon.displayName = 'DistributeSpaceYIcon';

export { DistributeSpaceYIcon };
