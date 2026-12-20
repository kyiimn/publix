import * as React from "react"
import { cn } from "../../lib/utils"
import { type UiDensity } from "../../contexts/density-context"

function Textarea({
  className,
  density,
  ...props
}: React.ComponentProps<"textarea"> & { density?: UiDensity }) {
  return (
    <textarea
      data-slot="textarea"
      data-density={density}
      className={cn(
        "flex field-sizing-content min-h-14 w-full rounded-sm border border-input bg-popover px-(--control-px) py-1.5 text-[length:var(--control-font)] text-foreground shadow-2xs transition-colors outline-none placeholder:text-muted-foreground/80 hover:border-foreground/35 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-1 aria-invalid:ring-destructive/30 dark:bg-background/70 dark:hover:border-foreground/35 dark:disabled:bg-muted/60",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
