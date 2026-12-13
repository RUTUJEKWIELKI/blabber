import { Loader2 } from "lucide-react";

export default function Loader() {
  return (
    <div className="flex min-h-32 items-center justify-center gap-3 py-8 text-muted-foreground" role="status">
      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      <span className="text-sm">Checking your session...</span>
    </div>
  );
}
