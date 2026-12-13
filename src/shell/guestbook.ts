const API_URL = (import.meta.env.VITE_BACKEND_URL || 'https://guestbook-orpin.vercel.app').replace(/\/+$/, '');
const TIMEOUT_MS = 8000;

export type GuestbookEntry = { id: string; name: string; message: string; date: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const toEntry = (value: unknown, index: number): GuestbookEntry | null => {
  if (!isRecord(value)) return null;
  const { id, name, message, date } = value;
  if (typeof name !== 'string' || typeof message !== 'string') return null;
  return {
    id: typeof id === 'string' || typeof id === 'number' ? String(id) : `entry-${index}`,
    name,
    message,
    date: typeof date === 'string' ? date : '',
  };
};

const request = async (path: string, init?: RequestInit) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(`${API_URL}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { Accept: 'application/json', ...(init?.headers ?? {}) },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('the guestbook server did not answer');
    }
    throw new Error('could not reach the guestbook server');
  } finally {
    clearTimeout(timer);
  }
};

export const fetchEntries = async (limit = 20): Promise<GuestbookEntry[]> => {
  const response = await request(`/api/entries?limit=${limit}`);
  if (!response.ok) throw new Error(`the guestbook server answered ${response.status}`);
  const payload = (await response.json()) as unknown;
  const list = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.entries)
      ? payload.entries
      : isRecord(payload) && Array.isArray(payload.data)
        ? payload.data
        : [];
  return list.map(toEntry).filter((entry): entry is GuestbookEntry => entry !== null);
};

export const postEntry = async (name: string, message: string) => {
  const response = await request('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, message }),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const detail = typeof data.error === 'string' ? data.error : `status ${response.status}`;
    throw new Error(detail);
  }
};
