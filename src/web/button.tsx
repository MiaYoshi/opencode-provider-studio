import type { ComponentProps } from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { twMerge } from "tailwind-merge"
// shadcn/ui Button with the Studio variants. See docs/shadcn-license.md.
const buttonVariants = cva(
  "ts-button inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-medium transition-colors disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: { primary: "primary", outline: "outline-button", ghost: "ghost", danger: "danger" },
      size: { default: "px-3", icon: "size-9" },
    },
    defaultVariants: { variant: "outline", size: "default" },
  },
)
export function Button({
  className,
  asChild,
  variant = "outline",
  size = "default",
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Tag = asChild ? Slot : "button"
  return (
    <Tag
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={twMerge(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
}
