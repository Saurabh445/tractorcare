import Image from 'next/image';
import Link from 'next/link';
import { BrandMark } from '@/components/icons';
import credits from '@/lib/image-credits.json';

export const metadata = { title: 'Image credits · TractorMitra' };

/** Who took each photograph shown in TractorMitra, and under which licence (the licences require this). Public page. */
export default function CreditsPage() {
  return (
    <main className="mx-auto max-w-4xl p-6 md:p-10">
      <div className="mb-8 flex items-center justify-between gap-4">
        <BrandMark name="TractorMitra" onDark={false} />
        <Link href="/" className="text-sm font-semibold text-primary hover:underline">Back to the dashboard</Link>
      </div>
      <h1 className="text-xxl font-bold text-text">Image credits</h1>
      <p className="mt-1 mb-6 text-sm text-text-muted">The photographs in the dashboard and the apps are openly licensed. Thank you to their authors. Each was cropped and resized; nothing else was changed.</p>
      <ul className="stagger grid gap-4 sm:grid-cols-2">
        {credits.images.map((c) => (
          <li key={c.id} className="shadow-card flex gap-4 rounded-xl border border-border bg-surface p-3">
            <Image src={`/images/${c.id}.jpg`} alt="" width={112} height={70} className="h-[70px] w-[112px] shrink-0 rounded-lg object-cover" />
            <div className="min-w-0 text-sm">
              <p className="font-semibold">{c.shows}</p>
              <p className="text-text-muted">
                By {c.author} ·{' '}
                {c.licenceUrl ? <a href={c.licenceUrl} className="text-primary hover:underline" target="_blank" rel="noreferrer">{c.licence}</a> : c.licence}
              </p>
              <a href={c.source} className="text-xs text-primary hover:underline" target="_blank" rel="noreferrer">Source on Wikimedia Commons</a>
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}
