'use client';

import type { ReactNode } from 'react';
import { IntelNav } from '@/components/intelligence';
import { PageHeader } from '@/components/ui';

export default function IntelligenceLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <PageHeader title="Tractor Intelligence" subtitle="The brands, models, oil and coolant figures, filters and service intervals the apps build every tractor's profile from. Every record keeps the file, worksheet and row it came from." />
      <IntelNav />
      {children}
    </>
  );
}
