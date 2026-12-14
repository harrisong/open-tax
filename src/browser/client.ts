import PrivateWorker from './worker?worker&inline';

let worker: Worker | undefined;
let fatalError: string | undefined;
let nextId = 0;
const pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();

export function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  if (fatalError) return Promise.reject(new Error(fatalError));
  if (!worker) {
    // Blob workers inherit the page's connect-src 'none' CSP. Vite embeds the
    // complete engine and IRS templates, so startup needs no worker downloads.
    worker = new PrivateWorker();
    worker.onmessage = ({ data }) => {
      const call = pending.get(data.id);
      if (!call) return;
      pending.delete(data.id);
      if (data.error) call.reject(new Error(data.error)); else call.resolve(data.result);
    };
    worker.onerror = () => {
      fatalError = 'The private calculation worker stopped. Reload the app and open your latest encrypted backup.';
      pending.forEach((call) => call.reject(new Error(fatalError)));
      pending.clear();
    };
  }
  return new Promise<T>((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve: (result) => resolve(result as T), reject });
    worker!.postMessage({ id, path, method, body });
  });
}
