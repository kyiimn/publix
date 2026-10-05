import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * Merge Tailwind CSS classes with conflict resolution.
 *
 * Combines `clsx` (conditional class joining) and `tailwind-merge`
 * (deduplication of conflicting Tailwind utilities), so later classes
 * win over earlier ones. This is the standard class-composition helper
 * used by all UI components.
 *
 * @param inputs - Class values; accepts strings, arrays, and conditional objects
 * @returns The merged class string with conflicting Tailwind utilities resolved
 *
 * @example
 * ```ts
 * cn('px-2 py-1', isBig && 'px-4', 'text-sm');
 * // → "py-1 px-4 text-sm" (px-2 dropped in favor of px-4)
 * ```
 */
export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs));