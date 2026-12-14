'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { BrandMark } from '@/components/icons';
import { Button, Field, Input } from '@/components/ui';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    // Admins sign in with an email address. This is checked here, in plain words, instead of by the browser's own
    // `type="email"` pop-up (which fired for anything without an "@", such as a number or a username, and never said
    // that an email is what this screen wants).
    const address = email.trim();
    if (!address) return setError('Enter the email address of your admin account.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      return setError(`"${address}" is not an email address. Admins sign in with the email address of their account, for example name@company.com. A number or a username does not work here.`);
    }
    if (!password) return setError('Enter your password.');
    setBusy(true);
    try {
      const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: address, password }) });
      if (res.ok) {
        window.location.assign('/');
        return;
      }
      const json = (await res.json().catch(() => null)) as { detail?: string; message?: string; retryAfterSeconds?: number } | null;
      setError(json?.detail ?? json?.message ?? 'Sign-in failed. Check your email and password.');
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen bg-surface lg:grid-cols-[1fr_1.1fr]">
      {/* The form first, on plain white; the photograph beside it on large screens, untouched (no tint or text on it). */}
      <section className="flex flex-col px-6 py-8 sm:px-12">
        <BrandMark name="TractorMitra" sub="Operations centre" />
        <div className="flex flex-1 items-center">
          <form onSubmit={submit} noValidate className="w-full max-w-[24rem] space-y-5 py-10">
            <div>
              <h1 className="text-[22px] font-semibold tracking-tight text-text">Sign in</h1>
              <p className="mt-1 text-sm text-text-muted">For the TractorMitra operations team.</p>
            </div>
            {error && <div role="alert" className="rounded-md border border-danger/20 bg-danger-subtle px-3 py-2 text-sm text-danger">{error}</div>}
            <Field label="Email" hint="The email address of your admin account.">{(id) => <Input id={id} type="text" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />}</Field>
            <Field label="Password">{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
            <Button type="submit" variant="brand" disabled={busy} className="w-full py-2.5">{busy ? 'Signing in…' : 'Sign in'}</Button>
          </form>
        </div>
        <p className="text-xs text-text-muted">Photo: Samsule2, CC BY-SA 4.0. <Link href="/credits" className="underline hover:text-text">Image credits</Link></p>
      </section>
      <section className="relative hidden border-l border-border lg:block">
        <Image src="/images/workshop.jpg" alt="A tractor in a workshop for repair" fill priority sizes="55vw" className="object-cover" />
      </section>
    </main>
  );
}
