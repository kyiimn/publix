import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "../../lib/utils"
import { type UiDensity } from "../../contexts/density-context"

function Input({
  className,
  type,
  density,
  ...props
}: React.ComponentProps<"input"> & { density?: UiDensity }) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      data-density={density}
      className={cn(
        "h-(--control-h) w-full min-w-0 rounded-sm border border-input bg-popover px-(--control-px) py-0 text-[length:var(--control-font)] text-foreground shadow-2xs transition-colors outline-none file:inline-flex file:h-5 file:border-0 file:bg-transparent file:text-[length:var(--control-font)] file:font-medium file:text-foreground placeholder:text-muted-foreground/80 hover:border-foreground/35 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-1 aria-invalid:ring-destructive/30 dark:bg-background/70 dark:hover:border-foreground/35 dark:disabled:bg-muted/60",
        className
      )}
      {...props}
    />
  )
}

export { Input }
