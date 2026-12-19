const QUEUE_KEY = 'ds_waiter_offline_queue_v1';

export function readOfflineQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineOrder(job) {
  const list = readOfflineQueue();
  list.push({ ...job, queuedAt: new Date().toISOString() });
  localStorage.setItem(QUEUE_KEY, JSON.stringify(list));
  return list.length;
}

export function writeOfflineQueue(list) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(list));
}
