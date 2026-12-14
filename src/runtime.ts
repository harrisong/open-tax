export const browserOnly = import.meta.env.MODE === 'browser';
export const assetUrl = (path: string) => `${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`;

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  if (browserOnly) return (await import('./browser/client')).request<T>(path, method, body);
  const res = await fetch(`/api${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-OpenTax-Request': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || 'Something went wrong. Please try again.');
  return result;
}

export async function localFile(href: string) {
  const result = await api<{ bytes: Uint8Array; type: string; name: string }>(`/files${href.replace(/^\/api/, '')}`);
  return { blob: new Blob([new Uint8Array(result.bytes)], { type: result.type }), name: result.name };
}
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name;
  document.body.append(anchor); anchor.click(); anchor.remove();
  // Keep the object URL alive while the browser starts its download.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
