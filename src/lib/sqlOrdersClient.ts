import { auth } from '../firebase';
import { apiUrl } from './apiClient';
import type { OrderRecord, PrintJob } from '../types';

async function getBearerHeaders(): Promise<Record<string, string>> {
  await auth.authStateReady().catch(() => {});
  const user = auth.currentUser;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (user) {
    try {
      const token = await user.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // Caller will receive 401 if token retrieval fails
    }
  }
  return headers;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T | null> {
  try {
    const resp = await fetch(apiUrl(path), init);
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!resp.ok || !contentType.includes('application/json')) return null;
    return (await resp.json()) as T;
  } catch {
    return null;
  }
}

export async function sqlFetchOrders(options?: {
  orderType?: string;
  limit?: number;
}): Promise<OrderRecord[] | null> {
  const user = auth.currentUser;
  if (!user) return null;
  const params = new URLSearchParams();
  if (options?.orderType) params.set('orderType', options.orderType);
  if (options?.limit) params.set('limit', String(options.limit));
  const qs = params.toString() ? `?${params.toString()}` : '';
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return null;
  const data = await fetchJson<{ ok?: boolean; orders?: OrderRecord[] }>(`/api/sql/orders${qs}`, {
    method: 'GET',
    headers,
  });
  return data?.ok && Array.isArray(data.orders) ? data.orders : null;
}

export async function sqlUpsertOrder(
  orderId: string,
  order: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(`/api/sql/orders/${encodeURIComponent(orderId)}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(order),
  });
  return Boolean(data?.ok);
}

export async function sqlPatchOrder(
  orderId: string,
  patch: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(`/api/sql/orders/${encodeURIComponent(orderId)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(patch),
  });
  return Boolean(data?.ok);
}

export async function sqlDeleteOrder(orderId: string): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(`/api/sql/orders/${encodeURIComponent(orderId)}`, {
    method: 'DELETE',
    headers,
  });
  return Boolean(data?.ok);
}

export async function sqlAddOrderEvent(
  orderId: string,
  eventId: string,
  eventData: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(
    `/api/sql/orders/${encodeURIComponent(orderId)}/events`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...eventData, id: eventId }),
    },
  );
  return Boolean(data?.ok);
}

export async function sqlFetchPublicOrderTracking(
  orderId: string,
): Promise<Record<string, unknown> | null> {
  if (!orderId) return null;
  const data = await fetchJson<{ ok?: boolean; tracking?: Record<string, unknown> }>(
    `/api/sql/orders/${encodeURIComponent(orderId)}/tracking`,
    { method: 'GET' },
  );
  return data?.ok && data.tracking ? data.tracking : null;
}

export async function sqlFetchRiderAssignments(
  riderId?: string,
): Promise<Record<string, unknown>[] | null> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return null;
  const qs = riderId ? `?riderId=${encodeURIComponent(riderId)}` : '';
  const data = await fetchJson<{ ok?: boolean; assignments?: Record<string, unknown>[] }>(
    `/api/sql/rider-assignments${qs}`,
    { method: 'GET', headers },
  );
  return data?.ok && Array.isArray(data.assignments) ? data.assignments : null;
}

export async function sqlUpsertRiderAssignment(
  assignmentId: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(
    `/api/sql/rider-assignments/${encodeURIComponent(assignmentId)}`,
    {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
    },
  );
  return Boolean(data?.ok);
}

export async function sqlPatchRiderAssignment(
  assignmentId: string,
  payload: Record<string, unknown>,
  orderPatch?: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(
    `/api/sql/rider-assignments/${encodeURIComponent(assignmentId)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ ...payload, ...(orderPatch ? { orderPatch } : {}) }),
    },
  );
  return Boolean(data?.ok);
}

export async function sqlFetchPrintJobs(limit = 60): Promise<PrintJob[] | null> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return null;
  const data = await fetchJson<{ ok?: boolean; printJobs?: PrintJob[] }>(
    `/api/sql/print-jobs?limit=${limit}`,
    { method: 'GET', headers },
  );
  return data?.ok && Array.isArray(data.printJobs) ? data.printJobs : null;
}

export async function sqlUpsertPrintJob(
  jobId: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(
    `/api/sql/print-jobs/${encodeURIComponent(jobId)}`,
    {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
    },
  );
  return Boolean(data?.ok);
}
