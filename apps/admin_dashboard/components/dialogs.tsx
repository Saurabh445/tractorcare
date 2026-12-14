'use client';

import { useState, type ReactNode } from 'react';
import { Button, Field, Modal, Notice, Textarea } from '@/components/ui';

/** Asks for a written reason (kept in the audit trail), then runs the action. */
export function ReasonDialog({ title, intro, confirmLabel, danger, minLength = 3, onClose, onSubmit, pending, error }: {
  title: string;
  intro?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  minLength?: number;
  onClose: () => void;
  onSubmit: (reason: string) => void;
  pending: boolean;
  error?: string | null;
}) {
  const [reason, setReason] = useState('');
  const ok = reason.trim().length >= minLength;
  return (
    <Modal title={title} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ok) onSubmit(reason.trim()); }}>
        {intro && <p className="text-sm text-text-muted">{intro}</p>}
        <Field label="Reason" hint="Recorded in the audit log.">{(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />}</Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Back</Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} disabled={!ok} loading={pending}>{pending ? 'Working…' : confirmLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmDialog({ title, children, confirmLabel, danger, onClose, onConfirm, pending, error }: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  pending: boolean;
  error?: string | null;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-4">
        <div className="text-sm">{children}</div>
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Back</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={pending}>{pending ? 'Working…' : confirmLabel}</Button>
        </div>
      </div>
    </Modal>
  );
}
