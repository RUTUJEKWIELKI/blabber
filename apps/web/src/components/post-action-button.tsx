import { Button } from "@blabber/ui/components/button";
import { Bookmark, Heart } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";

type Props = ComponentProps<typeof Button> & {
  action: "like" | "bookmark";
  "aria-pressed": boolean;
};

export function PostActionButton({ action, onClick, children, ...props }: Props) {
  // A pre-existing reaction or a cache refresh should never play the effect.
  const [animate, setAnimate] = useState(false);
  const pressed = props["aria-pressed"];
  const Icon = action === "like" ? Heart : Bookmark;
  const icon = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!animate) return;
    // A reduced-motion click has no keyframes, and cancelling a running
    // animation never fires animationend. Neither should replay later.
    const effect = pressed && icon.current?.getAnimations?.().find(item => "animationName" in item);
    if (!effect) {
      setAnimate(false);
      return;
    }
    let current = true;
    const finish = () => { if (current) setAnimate(false); };
    void effect.finished.then(finish, finish);
    return () => { current = false; };
  }, [animate, pressed]);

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
        <Icon ref={icon} className="size-full" strokeWidth={1.8} />
      </span>
      {children}
    </Button>
  );
}
