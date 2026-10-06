import React, { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

const BringToFront = forwardRef<SVGSVGElement, IconProps>(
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
                className={`lucide lucide-bring-to-front ${className || ''}`}
                {...props}
            >
                <rect x="7" y="7" width="10" height="10" rx="4"
                    fill="currentColor"
                    fillOpacity={0.35}
                />
                <path d="M4 10a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2" />
                <path d="M14 20a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2" />
            </svg>
        );
    }
);

BringToFront.displayName = 'BringToFront';

export { BringToFront };