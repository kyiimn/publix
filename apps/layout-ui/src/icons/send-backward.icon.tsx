import React, { forwardRef } from 'react';
import { IconProps } from './icon-props.type';

const SendBackward = forwardRef<SVGSVGElement, IconProps>(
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
                className={`lucide lucide-send-to-back ${className || ''}`}
                {...props}
            >
                <rect x="3.3303008" y="3.5637026" width="8" height="8" rx="2" />
                <path d="M 8.2338066 16.452672 a 4 4 0 0 0 4 4 h 4 a 4 4 0 0 0 4 -4 v -4 a 4 4 0 0 0 -4 -4" fill="currentColor" fillOpacity={0.35} />
            </svg>
        );
    }
);

SendBackward.displayName = 'SendBackward';

export { SendBackward };