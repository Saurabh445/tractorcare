'use client';

import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MessagingNav } from '@/components/messaging';
import { PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import type { Overview } from '@/lib/messaging';

export default function MessagingLayout({ children }: { children: ReactNode }) {
  const overview = useQuery({ queryKey: ['msg-overview'], queryFn: () => api.get<Overview>('admin/messaging/overview'), refetchInterval: 30_000 });
  return (
    <>
      <PageHeader
        title="Recommendations & messages"
        subtitle="Personal maintenance reminders and product advice for each customer's tractor, and messages you write yourself. Track what was delivered, read and acted on."
      />
      <MessagingNav pending={overview.data?.pendingSuggestions} />
      {children}
    </>
  );
}
