import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cn } from "@blabber/ui/lib/utils";
import { cva, type VariantProps } from "class-variance-authority";

const buttonVariants = cva(
  "group/button inline-flex min-h-11 max-w-full shrink-0 items-center justify-center text-center leading-tight [overflow-wrap:anywhere] rounded-full border border-transparent bg-clip-padding text-body font-semibold transition-[background-color,color,border-color,transform] duration-(--duration-fast) motion-reduce:transition-none outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:not-aria-[haspopup]:translate-y-px disabled:cursor-not-allowed disabled:hover:bg-muted disabled:hover:text-muted-foreground disabled:border-control-border disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 aria-invalid:border-destructive aria-invalid:ring-1 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-hover",
        outline:
          "border-border bg-card text-foreground hover:bg-accent aria-expanded:bg-accent aria-expanded:text-foreground",
        secondary:
          "border-border bg-card text-secondary-foreground hover:bg-accent aria-expanded:bg-accent aria-expanded:text-secondary-foreground",
        ghost:
          "text-foreground hover:bg-accent aria-expanded:bg-accent aria-expanded:text-foreground",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/15 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/5 dark:hover:bg-destructive/10 dark:focus-visible:ring-destructive/40",
        link: "rounded-none text-primary-text underline-offset-4 hover:underline",
      },
      size: {
        default:
          "gap-2 px-4 has-data-[icon=inline-end]:pr-3.5 has-data-[icon=inline-start]:pl-3.5",
        xs: "min-w-11 gap-1 px-3 text-meta has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "gap-1.5 px-4 text-sm has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        lg: "min-h-12 gap-2 px-6 text-base has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        icon: "size-11",
        "icon-xs": "size-11 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-11",
        "icon-lg": "size-12",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

/**
 * Icon-only button: the label is required (it is the accessible
 * name) and the hit area is the 44px target token via size="icon".
 */
function IconButton({
  label,
  size = "icon",
  ...props
}: Omit<ButtonPrimitive.Props, "aria-label"> &
  VariantProps<typeof buttonVariants> & { label: string }) {
  return <Button aria-label={label} size={size} {...props} />;
}

export { Button, IconButton, buttonVariants };
