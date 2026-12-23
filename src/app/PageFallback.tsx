import { Spinner } from '@/components/ui/spinner';

/** Διακριτικό placeholder όσο φορτώνει το κομμάτι μιας σελίδας. */
export function PageFallback() {
  return (
    <div className="flex animate-in fade-in items-center justify-center py-20 duration-300">
      <Spinner className="h-6 w-6 border-border border-t-primary text-primary" />
    </div>
  );
}
