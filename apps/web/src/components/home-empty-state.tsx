export default function HomeEmptyState({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`border-y border-border ${compact ? "py-7" : "mt-8 py-8 sm:py-10"}`}>
      <h2 className="text-base font-semibold">Your feed starts here</h2>
      <p className="mt-2 max-w-prose text-sm leading-6 text-muted-foreground">
        Write a short post, follow a few people, and their updates will show up in one calm place.
      </p>
    </div>
  );
}
