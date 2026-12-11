'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs, type Page, type ApiError } from '@/lib/api';
import type { NotificationFeed } from '@/lib/notifications';
import type { SessionUser } from '@/lib/permissions';

export function useSession() {
  return useQuery({
    queryKey: ['session'],
    queryFn: async () => {
      const res = await fetch('/api/auth/session', { cache: 'no-store' });
      if (!res.ok) throw new Error('Signed out');
      return (await res.json()) as SessionUser;
    },
    staleTime: 60_000,
  });
}

/**
 * The signed-in admin's notifications, newest first, with the unread count. There is no push yet, so the browser asks the
 * server every 15 seconds while the dashboard is open (and again when the tab regains focus).
 */
export function useNotifications(enabled = true) {
  return useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<NotificationFeed>('me/notifications?limit=60'),
    enabled,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });
}

export function useCan(permission: string): boolean {
  const { data } = useSession();
  return Boolean(data && (data.role === 'SUPER_ADMIN' || data.permissions.includes(permission)));
}

/** A cursor-paged list: `data.rows` is everything loaded so far. */
export function usePaged<T>(key: string, path: string, params: Record<string, string | number | undefined>) {
  const q = useInfiniteQuery({
    queryKey: [key, params],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.get<Page<T>>(`${path}${qs({ ...params, limit: 25, cursor: pageParam })}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...q, rows: q.data?.pages.flatMap((p) => p.items) ?? [] };
}

/** A write. On success, the listed query keys are refreshed. */
export function useAction<V, R = unknown>(run: (v: V) => Promise<R>, invalidate: string[] = []) {
  const qc = useQueryClient();
  return useMutation<R, ApiError, V>({
    mutationFn: run,
    onSuccess: async () => {
      await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
}
