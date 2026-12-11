'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Badge, Button, Card, DataTable, ErrorBox, KeyValues, Notice, PageHeader, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, rupees, statusTone, words } from '@/lib/format';

interface Detail {
  id: string; invoiceNo: string; status: string; bookingId: string; bookingNo: string; issuedAt: string;
  customer: { name: string; phone: string | null; address: string | null }; tractor: { name: string; registrationNumber: string | null }; mechanic: { name: string; phone: string | null } | null;
  issuer: { note: string | null; taxId: string | null; address: string | null; brandName: string; legalName: string | null };
  subtotal: string; discountTotal: string; taxTotal: string; grandTotal: string;
  lines: { lineNo: number; itemType: string; description: string; hsnSac: string | null; quantity: string; unitPrice: string; discount: string; taxRate: string; taxAmount: string; lineTotal: string }[];
  payments: { id: string; method: string; status: string; amount: string; isSimulated: boolean; paidAt: string | null }[];
}

export default function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get<Detail>(`admin/invoices/${id}`) });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const i = q.data;
  return (
    <>
      <p className="mb-2 text-sm print:hidden"><Link href="/invoices" className="text-primary hover:underline">← Invoices</Link></p>
      <PageHeader title={i.invoiceNo} subtitle={<><Badge tone={statusTone(i.status)}>{words(i.status)}</Badge> <span className="ml-2">Issued {dateTime(i.issuedAt)} · booking <Link className="text-primary hover:underline" href={`/bookings/${i.bookingId}`}>{i.bookingNo}</Link></span></>} actions={<Button variant="secondary" className="print:hidden" onClick={() => window.print()}>Print</Button>} />
      {(!i.issuer.legalName || !i.issuer.taxId) && <div className="mb-4 print:hidden"><Notice tone="warning">{i.issuer.note ?? 'The business name, address and tax number are not set yet.'} Set them under Settings → Invoicing before invoices go to real customers.</Notice></div>}
      <Card>
        <div className="mb-6 grid gap-6 sm:grid-cols-2">
          <div><p className="text-xs font-semibold uppercase text-text-muted">From</p><p className="font-semibold">{i.issuer.legalName ?? i.issuer.brandName}</p>{i.issuer.address && <p className="text-sm">{i.issuer.address}</p>}{i.issuer.taxId && <p className="text-sm">Tax ID: {i.issuer.taxId}</p>}</div>
          <div><p className="text-xs font-semibold uppercase text-text-muted">Billed to</p><p className="font-semibold">{i.customer.name}</p>{i.customer.phone && <p className="text-sm">{i.customer.phone}</p>}{i.customer.address && <p className="text-sm">{i.customer.address}</p>}</div>
        </div>
        <KeyValues items={[['Tractor', `${i.tractor.name}${i.tractor.registrationNumber ? ` · ${i.tractor.registrationNumber}` : ''}`], ['Serviced by', i.mechanic?.name ?? null]]} />
        <div className="mt-6">
          <DataTable rows={i.lines} rowKey={(l) => String(l.lineNo)} empty="" columns={[
            { header: '#', cell: (l) => l.lineNo },
            { header: 'Description', cell: (l) => <>{l.description}<span className="block text-xs text-text-muted">{words(l.itemType)}{l.hsnSac ? ` · HSN/SAC ${l.hsnSac}` : ''}</span></> },
            { header: 'Qty', align: 'right', cell: (l) => l.quantity },
            { header: 'Rate', align: 'right', cell: (l) => rupees(l.unitPrice) },
            { header: 'Tax %', align: 'right', cell: (l) => l.taxRate },
            { header: 'Tax', align: 'right', cell: (l) => rupees(l.taxAmount) },
            { header: 'Amount', align: 'right', cell: (l) => rupees(l.lineTotal) },
          ]} />
        </div>
        <dl className="ml-auto mt-4 w-full max-w-[20rem] space-y-1 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{rupees(i.subtotal)}</dd></div>
          {Number(i.discountTotal) > 0 && <div className="flex justify-between"><dt>Discount</dt><dd className="tabular-nums">−{rupees(i.discountTotal)}</dd></div>}
          <div className="flex justify-between"><dt>Tax</dt><dd className="tabular-nums">{rupees(i.taxTotal)}</dd></div>
          <div className="flex justify-between border-t border-border pt-2 text-base font-bold"><dt>Total</dt><dd className="tabular-nums">{rupees(i.grandTotal)}</dd></div>
        </dl>
      </Card>
      <div className="mt-6 print:hidden"><Card title="Payments">
        <DataTable rows={i.payments} rowKey={(p) => p.id} empty="No payment yet." columns={[
          { header: 'Method', cell: (p) => <>{words(p.method)}{p.isSimulated && <span className="ml-2"><Badge tone="warning">Simulated</Badge></span>}</> },
          { header: 'Status', cell: (p) => <Badge tone={statusTone(p.status)}>{words(p.status)}</Badge> },
          { header: 'Paid', cell: (p) => dateTime(p.paidAt) },
          { header: 'Amount', align: 'right', cell: (p) => rupees(p.amount) },
        ]} />
      </Card></div>
    </>
  );
}
