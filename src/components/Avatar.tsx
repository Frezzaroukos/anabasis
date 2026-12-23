import { useState } from 'react';
import { User } from 'lucide-react';
import { assetUrl } from '@/lib/api/client';
import { cn } from '@/lib/utils';

/** Η φωτογραφία κάποιου, αλλιώς το πρώτο γράμμα του ονόματός του. */
export function Avatar({
  name,
  url,
  className,
}: {
  name?: string | null;
  url?: string | null;
  className?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const letter = [...(name ?? '').trim()][0]?.toLocaleUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[hsl(250_32%_54%)] font-display font-bold text-white ring-2 ring-[hsl(var(--glass-edge))]',
        className,
      )}
    >
      {url && broken !== url ? (
        <img
          src={assetUrl(url)}
          alt=""
          onError={() => setBroken(url)}
          className="h-full w-full object-cover"
        />
      ) : (
        (letter ?? <User className="h-1/2 w-1/2" strokeWidth={2.2} />)
      )}
    </span>
  );
}
