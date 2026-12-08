import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  'squircle-control inline-flex items-center justify-center gap-1.5 whitespace-nowrap text-sm font-medium select-none transition-[background-color,color,transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-zinc-300',
  {
    variants: {
      variant: {
        // Soft light-gray primary fill instead of pure black
        default: 'bg-zinc-200/80 text-zinc-900 hover:bg-zinc-200 border border-black/[0.06]',
        subtle: 'bg-zinc-100/80 text-zinc-700 hover:bg-zinc-200/70 border border-black/[0.05]',
        outline: 'bg-white text-zinc-700 hover:bg-zinc-50 border border-black/[0.08]',
        ghost: 'text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900',
        danger: 'bg-red-50 text-red-700 hover:bg-red-100/80 border border-red-200/60',
      },
      size: {
        default: 'h-9 px-3.5',
        sm: 'h-8 px-2.5 text-[13px]',
        icon: 'h-8 w-8 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button'
    return <Comp ref={ref} className={cn(buttonVariants({ variant, size, className }))} {...props} />
  },
)
Button.displayName = 'Button'
