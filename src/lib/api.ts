let inMemorySessionToken: string | null = null;

export function setInMemoryToken(token: string | null) {
  inMemorySessionToken = token;
}

export function getInMemoryToken(): string | null {
  return inMemorySessionToken;
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  error?: { code: string; message: string; details?: unknown };
  meta?: {
    correlationId: string;
    timestamp: string;
    page?: number;
    pageSize?: number;
    total?: number;
    totalPages?: number;
  };
}

export async function apiFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<ApiResponse<T>> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'TalentGrid');
  if (inMemorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...init,
    credentials: 'include',
    headers,
  });

  const json = (await res.json().catch(() => ({
    success: false,
    error: { code: 'PARSE_ERROR', message: `Server returned HTTP ${res.status}` },
  }))) as ApiResponse<T>;

  if (!res.ok || !json.success) {
    const err = new Error(json.error?.message || `Request failed (${res.status})`) as Error & {
      code?: string;
      status?: number;
      details?: unknown;
    };
    err.code = json.error?.code;
    err.status = res.status;
    err.details = json.error?.details;
    throw err;
  }

  return json;
}

export async function downloadAuthorizedFile(path: string, filename: string) {
  const headers = new Headers({ 'X-Requested-With': 'TalentGrid' });
  if (inMemorySessionToken) {
    headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
  }
  const res = await fetch(path, { credentials: 'include', headers });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
