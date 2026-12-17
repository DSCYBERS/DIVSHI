import { Skeleton } from "@/components/ui/skeleton";

export default function AutopilotLoading() {
  return (
    <div className="mx-auto max-w-6xl px-6 py-8" role="status" aria-label="Loading autopilot">
      <span className="sr-only">Loading autopilot...</span>
      <Skeleton className="h-9 w-72" />
      <Skeleton className="mt-3 h-4 w-full max-w-2xl" />
      <div className="mt-5 grid gap-3 md:grid-cols-2">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
      <Skeleton className="mt-5 h-16 w-full rounded-2xl" />
      <div className="mt-6 grid gap-4 lg:grid-cols-12">
        <div className="space-y-2.5 lg:col-span-5">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-20 w-full rounded-xl" style={{ animationDelay: `${i * 80}ms` }} />
          ))}
        </div>
        <Skeleton className="h-80 w-full rounded-2xl lg:col-span-7" />
      </div>
    </div>
  );
}
