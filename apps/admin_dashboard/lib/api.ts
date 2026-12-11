/** Browser-side client for the dashboard's own server (`/api/bff`). No tokens here: the session is a cookie. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly errors?: { field?: string; message: string }[],
    readonly context?: Record<string, string | number | boolean>,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/bff/${path.replace(/^\//, '')}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined' && window.location.pathname !== '/login') window.location.assign('/login');
    const errors = Array.isArray(json?.errors) ? (json.errors as { field?: string; message: string }[]) : undefined;
    const detail = (json?.detail as string | undefined) ?? (json?.message as string | undefined) ?? `Something went wrong (${res.status}).`;
    throw new ApiError(res.status, (json?.code as string | undefined) ?? 'ERROR', errors?.length ? `${detail} ${errors.map((e) => e.message).join('; ')}` : detail, errors, json?.context as Record<string, string | number | boolean> | undefined);
  }
  return json as T;
}

/** Uploads a picture as the raw request body (the backend checks the real bytes, so the type here is only a hint). */
async function upload<T>(path: string, file: File): Promise<T> {
  const res = await fetch(`/api/bff/${path.replace(/^\//, '')}`, {
    method: 'PUT',
    headers: { 'content-type': file.type, 'x-file-name': encodeURIComponent(file.name) },
    body: file,
    cache: 'no-store',
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const detail = (json?.detail as string | undefined) ?? (json?.message as string | undefined) ?? `The picture could not be saved (${res.status}).`;
    throw new ApiError(res.status, (json?.code as string | undefined) ?? 'ERROR', detail);
  }
  return json as T;
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Sends a spreadsheet as the raw request body (POST). The server reads the real bytes; the type here only routes it. */
async function uploadWorkbook<T>(path: string, file: File): Promise<T> {
  const res = await fetch(`/api/bff/${path.replace(/^\//, '')}`, {
    method: 'POST',
    headers: { 'content-type': XLSX, 'x-file-name': encodeURIComponent(file.name) },
    body: file,
    cache: 'no-store',
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const detail = (json?.detail as string | undefined) ?? (json?.message as string | undefined) ?? `The file could not be read (${res.status}).`;
    throw new ApiError(res.status, (json?.code as string | undefined) ?? 'ERROR', detail);
  }
  return json as T;
}

export const api = {
  upload,
  uploadWorkbook,
  get: <T,>(path: string) => request<T>('GET', path),
  post: <T,>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  patch: <T,>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T,>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T,>(path: string) => request<T>('DELETE', path),
};

export const qs = (params: Record<string, string | number | boolean | undefined | null>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

/** An offset-paged list (the Tractor Intelligence endpoints): page numbers, with the total. */
export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
