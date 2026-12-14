import { useEffect, useState, type AnchorHTMLAttributes } from 'react';
import { ExternalLink, LoaderCircle, TriangleAlert } from 'lucide-react';
import { browserOnly, localFile, saveBlob } from './runtime';

export function DownloadLink({ href = '', children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!browserOnly) return <a href={href} {...props}>{children}</a>;
  return <><button type="button" className={props.className || 'text-button'} aria-label={props['aria-label']} disabled={busy} onClick={async () => {
    setBusy(true); setError('');
    try { const { blob, name } = await localFile(href); saveBlob(blob, name); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }}>{busy ? <LoaderCircle className="spin" size={16} /> : children}</button>{error && <span className="file-error" role="alert">{error}</span>}</>;
}

export function PdfPreview({ href, title }: { href: string; title: string }) {
  const [url, setUrl] = useState(''); const [error, setError] = useState('');
  useEffect(() => {
    if (!browserOnly) return;
    let stopped = false, objectUrl = '';
    setUrl(''); setError('');
    localFile(href).then(({ blob }) => {
      if (stopped) return;
      objectUrl = URL.createObjectURL(blob); setUrl(objectUrl);
    }).catch((e) => { if (!stopped) setError(e.message); });
    return () => { stopped = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [href]);
  const source = browserOnly ? url : href;
  return <div className="pdf-container">{error ? <div className="inline-error" role="alert"><TriangleAlert size={17} />{error}</div> : source ? <><iframe src={`${source}#toolbar=1&navpanes=0`} title={title} /><a href={source} target="_blank" rel="noreferrer">Open PDF in a new tab <ExternalLink size={13} /></a></> : <div className="empty"><LoaderCircle className="spin" /><p>Generating your PDF on this device…</p></div>}</div>;
}
