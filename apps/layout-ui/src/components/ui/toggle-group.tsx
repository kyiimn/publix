import * as React from "react"
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group"
import { Toggle as TogglePrimitive } from "@base-ui/react/toggle"
import { type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"
import { toggleVariants } from "@/components/ui/toggle"

const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants> & { orientation?: "horizontal" | "vertical" }
>({
  size: "default",
  variant: "default",
  orientation: "horizontal",
})

const ToggleGroup = React.forwardRef<
  HTMLDivElement,
  ToggleGroupPrimitive.Props & VariantProps<typeof toggleVariants> & {
    orientation?: "horizontal" | "vertical"
  }
>(({ className, variant, size, orientation = "horizontal", children, ...props }, ref) => (
  <ToggleGroupPrimitive
    ref={ref}
    className={cn(
      "flex items-stretch",
      orientation === "horizontal" && "[&>*:first-child]:rounded-l-md [&>*:last-child]:rounded-r-md [&>*:not(:first-child)]:rounded-l-none [&>*:not(:last-child)]:rounded-r-none",
      orientation === "vertical" && "flex-col [&>*:first-child]:rounded-t-md [&>*:last-child]:rounded-b-md [&>*:not(:first-child)]:rounded-t-none [&>*:not(:last-child)]:rounded-b-none",
      className,
    )}
    orientation={orientation}
    {...props}
  >
    <ToggleGroupContext.Provider value={{ variant, size, orientation }}>
      {children}
    </ToggleGroupContext.Provider>
  </ToggleGroupPrimitive>
))

ToggleGroup.displayName = "ToggleGroup"

const ToggleGroupItem = React.forwardRef<
  HTMLButtonElement,
  TogglePrimitive.Props & VariantProps<typeof toggleVariants>
>(({ className, children, variant, size, ...props }, ref) => {
  const context = React.useContext(ToggleGroupContext)

  return (
    <TogglePrimitive
      ref={ref}
      className={cn(
        toggleVariants({
          variant: context.variant || variant,
          size: context.size || size,
        }),
        context.variant === "outline" && context.orientation === "horizontal" && "[&:not(:first-child)]:border-l-0",
        context.variant === "outline" && context.orientation === "vertical" && "[&:not(:first-child)]:border-t-0",
        "rounded-none",
        className,
      )}
      {...props}
    >
      {children}
    </TogglePrimitive>
  )
})

ToggleGroupItem.displayName = "ToggleGroupItem"

export { ToggleGroup, ToggleGroupItem }
