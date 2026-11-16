const KEY = 'postula.client.v1';
let tabId: string | null = null;

/** Anonymous id for this browser (scopes uploads); a per-tab id when storage is blocked. */
export function getClientId(): string {
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return (tabId ??= crypto.randomUUID());
  }
}
