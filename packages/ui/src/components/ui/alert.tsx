import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"

/**
 * Status-aware variant classes for {@link Alert}.
 *
 * `success` / `warning` / `info` / `destructive` map to the semantic status
 * tokens — never raw Tailwind palette colors.
 *
 * @param options - Variant configuration; `variant` defaults to `"default"` (info).
 * @returns The composed `class-variance-authority` class string for the variant.
 * @example
 * alertVariants({ variant: "destructive" }); // includes "border-destructive/50"
 */
const alertVariants = cva(
  "relative grid w-full grid-cols-[0_1fr] items-start gap-x-2 gap-y-0.5 rounded-md border p-3 text-[length:var(--control-font)] has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] [&>svg]:size-4 [&>svg]:translate-y-0.5",
  {
    variants: {
      variant: {
        default: "border-info/50 bg-info/10 text-info",
        success: "border-success/50 bg-success/10 text-success",
        warning: "border-warning/50 bg-warning/10 text-warning",
        destructive: "border-destructive/50 bg-destructive/10 text-destructive",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

/**
 * Inline status banner for in-form errors and status feedback.
 *
 * Replaces hand-rolled status banners; `success` / `warning` / `info` /
 * `destructive` variants drive the status color from semantic tokens.
 *
 * @param props - Element props; `variant` selects the status style (default `"default"`).
 * @returns A `<div>` with `role="alert"` and `data-slot="alert"`.
 * @example
 * <Alert variant="destructive"><AlertTitle>오류</AlertTitle><AlertDescription>필드를 확인하세요.</AlertDescription></Alert>
 */
function Alert({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>): React.ReactElement {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant, className }))}
      {...props}
    />
  )
}

/**
 * Title line of an {@link Alert}.
 *
 * @param props - Element props for the title `<div>`.
 * @returns A `<div>` with `data-slot="alert-title"`.
 */
function AlertTitle({
  className,
  ...props
}: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div
      data-slot="alert-title"
      className={cn("col-start-2 font-medium", className)}
      {...props}
    />
  )
}

/**
 * Description body of an {@link Alert}.
 *
 * @param props - Element props for the description `<div>`.
 * @returns A `<div>` with `data-slot="alert-description"`.
 */
function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "col-start-2 text-[length:var(--control-font)] [&_p]:leading-relaxed",
        className
      )}
      {...props}
    />
  )
}

export { Alert, AlertTitle, AlertDescription, alertVariants }
