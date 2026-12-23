import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { Spinner } from './spinner';

const buttonVariants = cva(
  // Κάτω από 360 px ένα μακρύ κείμενο πάει σε δύο γραμμές αντί να βγει από την οθόνη.
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold max-[22.4rem]:whitespace-normal max-[22.4rem]:leading-[1.15] ring-offset-background transition active:scale-[0.98] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:opacity-90',
        secondary: 'bg-foreground/7 text-foreground hover:bg-foreground/12',
        ghost: 'text-foreground hover:bg-foreground/7',
        destructive: 'bg-destructive text-destructive-foreground hover:opacity-90',
        outline: 'border border-foreground/15 text-foreground hover:bg-foreground/5',
      },
      size: {
        // 44 px: το μικρότερο που πετυχαίνει άνετα ένα δάχτυλο.
        default: 'h-11 px-5 text-[15px]',
        // Μικρό μόνο με ποντίκι· σε οθόνη αφής γίνεται κι αυτό 44.
        sm: 'h-9 px-4 text-sm tap:min-h-11',
        lg: 'h-13 px-6 text-[17px]',
        icon: 'h-11 w-11',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, disabled, children, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        disabled={asChild ? undefined : disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {asChild ? (
          children
        ) : (
          <>
            {loading && <Spinner />}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = 'Button';

// buttonVariants είναι το καθιερωμένο shadcn/ui pattern (variant helper δίπλα
// στο component). Το fast-refresh warning είναι αναμενόμενο εδώ και ακίνδυνο.
// eslint-disable-next-line react-refresh/only-export-components
export { Button, buttonVariants };
