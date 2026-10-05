"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { ChevronRightIcon, MoreHorizontalIcon } from "lucide-react"

import { cn } from "../../lib/utils"

/**
 * Semantic breadcrumb navigation container.
 *
 * Renders a `<nav>` with `aria-label="breadcrumb"` for assistive technology.
 *
 * @example
 * ```tsx
 * <Breadcrumb>
 *   <BreadcrumbList>
 *     <BreadcrumbItem><BreadcrumbLink href="/">Home</BreadcrumbLink></BreadcrumbItem>
 *     <BreadcrumbSeparator />
 *     <BreadcrumbItem><BreadcrumbPage>Current</BreadcrumbPage></BreadcrumbItem>
 *   </BreadcrumbList>
 * </Breadcrumb>
 * ```
 */
function Breadcrumb({ className, ...props }: React.ComponentProps<"nav">) {
  return (
    <nav
      aria-label="breadcrumb"
      data-slot="breadcrumb"
      className={cn(className)}
      {...props}
    />
  )
}

/**
 * Ordered list of breadcrumb items.
 *
 * @param className - Additional CSS classes merged onto the `<ol>`.
 */
function BreadcrumbList({ className, ...props }: React.ComponentProps<"ol">) {
  return (
    <ol
      data-slot="breadcrumb-list"
      className={cn(
        "flex flex-wrap items-center gap-1.5 text-sm wrap-break-word text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

/**
 * Single breadcrumb item wrapping a link or the current page.
 *
 * @param className - Additional CSS classes merged onto the `<li>`.
 */
function BreadcrumbItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="breadcrumb-item"
      className={cn("inline-flex items-center gap-1", className)}
      {...props}
    />
  )
}

/**
 * Clickable breadcrumb link.
 *
 * Uses Base UI's `useRender` so you can supply a custom `render` prop
 * (e.g. a router `<Link>`) while keeping the default `<a>` semantics.
 *
 * @param render - Optional render override (Base UI `useRender`).
 * @param className - Additional CSS classes. Hover transitions to foreground color.
 */
function BreadcrumbLink({
  className,
  render,
  ...props
}: useRender.ComponentProps<"a">) {
  return useRender({
    defaultTagName: "a",
    props: mergeProps<"a">(
      {
        className: cn("transition-colors hover:text-foreground", className),
      },
      props
    ),
    render,
    state: {
      slot: "breadcrumb-link",
    },
  })
}

/**
 * Non-interactive breadcrumb leaf — the current page.
 *
 * Renders `<span role="link" aria-disabled="true" aria-current="page">`.
 *
 * @param className - Additional CSS classes. Uses foreground color with normal weight.
 */
function BreadcrumbPage({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="breadcrumb-page"
      role="link"
      aria-disabled="true"
      aria-current="page"
      className={cn("font-normal text-foreground", className)}
      {...props}
    />
  )
}

/**
 * Visual separator between breadcrumb items.
 *
 * Defaults to a chevron-right icon (`lucide-react/ChevronRightIcon`).
 * The icon is automatically flipped in RTL layouts via the `cn-rtl-flip` class.
 *
 * @param children - Custom separator content; defaults to `<ChevronRightIcon />`.
 * @param className - Additional CSS classes. Child `<svg>` receives `size-3.5`.
 */
function BreadcrumbSeparator({
  children,
  className,
  ...props
}: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="breadcrumb-separator"
      role="presentation"
      aria-hidden="true"
      className={cn("[&>svg]:size-3.5", className)}
      {...props}
    >
      {children ?? <ChevronRightIcon className="cn-rtl-flip" />}
    </li>
  )
}

/**
 * Ellipsis indicator for collapsed breadcrumb items.
 *
 * @param className - Additional CSS classes. Child `<svg>` receives `size-4`.
 */
function BreadcrumbEllipsis({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="breadcrumb-ellipsis"
      role="presentation"
      aria-hidden="true"
      className={cn(
        "flex size-5 items-center justify-center [&>svg]:size-4",
        className
      )}
      {...props}
    >
      <MoreHorizontalIcon />
      <span className="sr-only">More</span>
    </span>
  )
}

export {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbPage,
  BreadcrumbSeparator,
  BreadcrumbEllipsis,
}