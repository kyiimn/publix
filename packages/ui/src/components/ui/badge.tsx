import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"

/**
 * Status-aware variant classes for {@link Badge}.
 *
 * `success` / `warning` / `info` map to the semantic status tokens
 * (`--success` / `--warning` / `--info`) — never raw Tailwind palette colors.
 *
 * @param options - Variant configuration; `variant` defaults to `"default"`.
 * @returns The composed `class-variance-authority` class string for the variant.
 * @example
 * badgeVariants({ variant: "success" }); // includes "text-success"
 */
const badgeVariants = cva(
  "inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-sm border px-1.5 text-[11px] font-medium",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        destructive: "border-destructive/30 bg-destructive/12 text-destructive",
        success: "border-success/30 bg-success/12 text-success",
        warning: "border-warning/30 bg-warning/12 text-warning",
        info: "border-info/30 bg-info/12 text-info",
        outline: "border-border bg-transparent text-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

/**
 * Inline status/count chip with status-aware variants.
 *
 * Replaces hand-rolled status chips — use the `success` / `warning` / `info` /
 * `destructive` variants instead of raw Tailwind palette classes.
 *
 * @param props - Element props; `variant` selects the status style (default `"default"`).
 * @returns A `<span>` styled as a badge with `data-slot="badge"`.
 * @example
 * <Badge variant="success">완료</Badge>
 */
function Badge({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>): React.ReactElement {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant, className }))}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
