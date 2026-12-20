import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "../../lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-6 w-full min-w-0 rounded-sm border border-input bg-popover px-2 py-0 text-xs text-foreground shadow-2xs transition-colors outline-none file:inline-flex file:h-4 file:border-0 file:bg-transparent file:text-xs file:font-medium file:text-foreground placeholder:text-muted-foreground/80 hover:border-foreground/35 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-1 aria-invalid:ring-destructive/30 md:text-xs dark:bg-background/70 dark:hover:border-foreground/35 dark:disabled:bg-muted/60",
        className
      )}
      {...props}
    />
  )
}

export { Input }
