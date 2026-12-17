import { Button } from "@blabber/ui/components/button";
import { Bookmark, Heart } from "lucide-react";
import { useState, type ComponentProps } from "react";

type Props = ComponentProps<typeof Button> & {
  action: "like" | "bookmark";
  "aria-pressed": boolean;
};

export function PostActionButton({ action, onClick, children, ...props }: Props) {
  // A pre-existing reaction or a cache refresh should never play the effect.
  const [animate, setAnimate] = useState(false);
  const pressed = props["aria-pressed"];
  const Icon = action === "like" ? Heart : Bookmark;

  return (
    <Button
      {...props}
      onClick={event => {
        setAnimate(!pressed);
        onClick?.(event);
      }}
    >
      <span
        aria-hidden="true"
        className="post-action-icon relative inline-flex size-[18px] shrink-0"
        data-action={action}
        data-animate={(animate && pressed) || undefined}
      >
        <Icon className="size-full" strokeWidth={1.8} onAnimationEnd={() => setAnimate(false)} />
      </span>
      {children}
    </Button>
  );
}
