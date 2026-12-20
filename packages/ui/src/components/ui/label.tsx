import * as React from "react"
import { cn } from "../../lib/utils"
import { type UiDensity } from "../../contexts/density-context"

function Label({
  className,
  density,
  ...props
}: React.ComponentProps<"label"> & { density?: UiDensity }) {
  return (
    <label
      data-slot="label"
      data-density={density}
      className={cn(
        "flex items-center gap-1.5 text-[length:var(--label-font)] font-medium leading-none text-foreground/90 select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

export { Label }
