import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--background)] disabled:pointer-events-none disabled:opacity-50 active:translate-y-px",
  {
    variants: {
      variant: {
        default:
          "btn-ruby-slash bg-[var(--primary)] text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]",
        outline:
          "border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-elevated)]",
        ghost:
          "bg-transparent text-[var(--foreground)] hover:bg-[var(--surface-elevated)]",
        danger:
          "border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-text)] hover:opacity-90",
      },
      size: {
        default: "min-h-11 px-4 py-2",
        sm: "min-h-11 md:min-h-9 rounded-md px-3 text-xs",
        lg: "min-h-11 rounded-md px-6",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", onClick, ...props }, ref) => {
    const [slashing, setSlashing] = React.useState(false);
    const timerRef = React.useRef<number | null>(null);

    React.useEffect(() => {
      return () => {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
      };
    }, []);

    function handleClick(event: React.MouseEvent<HTMLButtonElement>) {
      if ((variant ?? "default") === "default" && !props.disabled) {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        setSlashing(false);
        window.requestAnimationFrame(() => {
          setSlashing(true);
          timerRef.current = window.setTimeout(() => {
            setSlashing(false);
          }, 300);
        });
      }
      onClick?.(event);
    }

    return (
      <button
        ref={ref}
        type={type}
        onClick={handleClick}
        className={cn(
          buttonVariants({ variant, size, className }),
          slashing && "is-slashing",
        )}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";
