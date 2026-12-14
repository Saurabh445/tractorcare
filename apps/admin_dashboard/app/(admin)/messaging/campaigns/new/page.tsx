'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { CampaignEditor } from '@/components/campaign-editor';
import { useCan } from '@/components/hooks';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, Notice, Spinner } from '@/components/ui';
import { HANDOFF_KEY, type Handoff } from '@/components/usage-workspace';
import { CATEGORY_LABEL, MESSAGE_TEMPLATES, type MessageTemplate } from '@/lib/messaging';

/** A hand-over older than this is treated as stale (the selection may no longer match what the admin had in mind). */
const HANDOFF_MAX_AGE_MS = 2 * 60 * 60 * 1000;

function NewCampaign() {
  const p = useSearchParams();
  const canSend = useCan('notifications.send');
  const fromUsage = p.get('from') === 'usage';
  const [handoff, setHandoff] = useState<Handoff | null | 'missing'>(fromUsage ? null : 'missing');
  const [choice, setChoice] = useState<{ template: MessageTemplate | null } | null>(null);

  useEffect(() => {
    if (!fromUsage) return;
    try {
      const raw = sessionStorage.getItem(HANDOFF_KEY);
      const h = raw ? (JSON.parse(raw) as Handoff) : null;
      setHandoff(h && h.tractors?.length && Date.now() - h.at < HANDOFF_MAX_AGE_MS ? h : 'missing');
    } catch {
      setHandoff('missing');
    }
  }, [fromUsage]);

  if (!canSend) return <Notice tone="warning">You can look at messages but not write them (permission “notifications.send”).</Notice>;

  // ------------------------------------------------------------------ from Tractor usage analytics: pick a template first
  if (fromUsage) {
    if (handoff === null) return <Spinner label="Loading the selected tractors…" />;
    if (handoff === 'missing') {
      return <Notice tone="warning">The selected tractors are no longer available (the selection is kept for this browser tab only, for two hours). <Link href="/usage" className="font-semibold underline">Go back to usage analytics</Link> and select them again.</Notice>;
    }
    if (!choice) return <ChooseTemplate handoff={handoff} onChoose={(template) => setChoice({ template })} />;
    const t = choice.template;
    return (
      <>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{t ? t.name : 'Custom message'}</h2>
          <Button variant="ghost" small onClick={() => setChoice(null)}>← Choose another template</Button>
        </div>
        <CampaignEditor
          key={t?.key ?? 'custom'}
          seed={{
            kind: t?.kind ?? 'CUSTOM',
            template: t,
            source: handoff.source,
            tractors: handoff.tractors.map((x) => ({ id: x.id, name: x.name, sub: x.customer })),
          }}
        />
      </>
    );
  }

  // ------------------------------------------------------------------ the usual ways in (Recommendations, Tractors page)
  const kind = p.get('kind') === 'RECOMMENDATION' ? 'RECOMMENDATION' : 'CUSTOM';
  const tractorId = p.get('tractor');
  const customerId = p.get('customer');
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

function ChooseTemplate({ handoff, onChoose }: { handoff: Handoff; onChoose: (t: MessageTemplate | null) => void }) {
  const n = handoff.tractors.length;
  return (
    <div className="space-y-5" data-testid="choose-template">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">Send a notification to</p>
            <p className="mt-1 text-lg font-semibold"><span className="tabular-nums">{n.toLocaleString('en-IN')}</span> selected tractor{n === 1 ? '' : 's'} · <span className="tabular-nums">{handoff.customers.toLocaleString('en-IN')}</span> unique customer{handoff.customers === 1 ? '' : 's'}</p>
            <p className="text-sm text-text-muted">Chosen in {handoff.source}. The exact recipients are worked out and shown before anything is sent.</p>
          </div>
          <Link href="/usage" className="text-sm font-semibold text-primary hover:underline">Change the selection</Link>
        </div>
      </Card>
      <div>
        <h2 className="mb-1 text-[15px] font-semibold">Start from a standard template</h2>
        <p className="mb-3 text-sm text-text-muted">Each fills in the message with {'{customer}'}, {'{tractor}'}, {'{hours}'} and {'{due}'}, which are replaced with each tractor&apos;s own records. You can edit everything before sending.</p>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {MESSAGE_TEMPLATES.map((t) => (
            <button key={t.key} type="button" onClick={() => onChoose(t)} data-testid={`template-${t.key}`}
              className="shadow-card group flex flex-col rounded-lg border border-border bg-surface p-4 text-left transition-[border-color,box-shadow] hover:border-primary hover:shadow-[0_0_0_1px_var(--color-primary)]">
              <span className="flex items-start justify-between gap-2">
                <span className="font-semibold">{t.name}</span>
                <Badge tone={t.kind === 'RECOMMENDATION' ? 'brand' : 'info'}>{t.kind === 'RECOMMENDATION' ? 'Recommendation' : 'Message'}</Badge>
              </span>
              <span className="mt-1 text-xs text-text-muted">{CATEGORY_LABEL[t.category]} · {t.kind === 'RECOMMENDATION' ? 'one per tractor, needs approval' : 'one per customer'}</span>
              <span className="mt-2 text-sm text-text-muted">{t.description}</span>
              <span className="mt-3 rounded-md bg-background px-3 py-2 text-xs"><strong className="block text-text">{t.title}</strong>{t.body}</span>
            </button>
          ))}
        </div>
      </div>
      <div>
        <h2 className="mb-2 text-[15px] font-semibold">Or write your own</h2>
        <button type="button" onClick={() => onChoose(null)} data-testid="template-custom"
          className="shadow-card flex w-full items-center gap-3 rounded-lg border border-dashed border-border-strong bg-surface p-4 text-left hover:border-primary">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-subtle text-primary"><Icon name="megaphone" size={18} /></span>
          <span><span className="block font-semibold">Custom message</span><span className="text-sm text-text-muted">Your own title and text, a picture, a button, the category and priority; send now or schedule it.</span></span>
        </button>
      </div>
    </div>
  );
}

export default function NewCampaignPage() {
  return <Suspense fallback={<Spinner />}><NewCampaign /></Suspense>;
}
