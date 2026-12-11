'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { CampaignEditor } from '@/components/campaign-editor';
import { useCan } from '@/components/hooks';
import { Notice, Spinner } from '@/components/ui';

function NewCampaign() {
  const p = useSearchParams();
  const canSend = useCan('notifications.send');
  const kind = p.get('kind') === 'RECOMMENDATION' ? 'RECOMMENDATION' : 'CUSTOM';
  const tractorId = p.get('tractor');
  const customerId = p.get('customer');
  if (!canSend) return <Notice tone="warning">You can look at messages but not write them (permission “notifications.send”).</Notice>;
  return (
    <>
      <h2 className="mb-4 text-lg font-semibold">{kind === 'RECOMMENDATION' ? 'New recommendation' : 'Write a message'}</h2>
      <CampaignEditor
        seed={{
          kind,
          tractor: tractorId ? { id: tractorId, name: p.get('tractorName') ?? 'Chosen tractor', sub: p.get('owner') } : null,
          customer: customerId ? { id: customerId, name: p.get('customerName') ?? 'Chosen customer', sub: null } : null,
        }}
      />
    </>
  );
}

export default function NewCampaignPage() {
  return <Suspense fallback={<Spinner />}><NewCampaign /></Suspense>;
}
