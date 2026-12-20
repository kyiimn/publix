import * as React from "react"
import { cn } from "../../lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-12 w-full rounded-sm border border-input bg-popover px-2 py-1.5 text-xs text-foreground shadow-2xs transition-colors outline-none placeholder:text-muted-foreground/80 hover:border-foreground/35 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-1 aria-invalid:ring-destructive/30 md:text-xs dark:bg-background/70 dark:hover:border-foreground/35 dark:disabled:bg-muted/60",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
