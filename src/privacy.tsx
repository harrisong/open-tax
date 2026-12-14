import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, FolderOpen, LockKeyhole, LoaderCircle, MonitorDown, WifiOff, X } from 'lucide-react';
import type { Workspace } from '../shared/schema';
import { api, assetUrl, saveBlob } from './runtime';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function PrivacyControls({ workspace, onRestore, onSaved }: { workspace: Workspace; onRestore: (w: Workspace) => void; onSaved: (hash: string) => void }) {
  const [dialog, setDialog] = useState<'save' | 'open' | null>(null);
  const [offline, setOffline] = useState(false);
  const [install, setInstall] = useState<InstallPrompt | null>(null);
  useEffect(() => {
    let stopped = false;
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register(assetUrl('sw.js'), { scope: import.meta.env.BASE_URL }).then(() => navigator.serviceWorker.ready).then(() => { if (!stopped) setOffline(true); }).catch(() => { /* Private browsing can disable offline installation; the current tab still works. */ });
    }
    const prompt = (event: Event) => { event.preventDefault(); setInstall(event as InstallPrompt); };
    window.addEventListener('beforeinstallprompt', prompt);
    return () => { stopped = true; window.removeEventListener('beforeinstallprompt', prompt); };
  }, []);
  return <><section className="privacy-bar" aria-label="Private browser workspace"><div className="privacy-message"><LockKeyhole size={21} /><div><strong>Private by design. No tax-data uploads.</strong><p>Your return stays in this tab. Save an encrypted backup before closing or reloading.</p></div></div><div className="privacy-actions"><span className="offline-status" role="status">{offline ? <><WifiOff size={13} />Offline ready</> : 'Browser-only mode'}</span>{install && <button className="button" onClick={async () => { await install.prompt(); await install.userChoice; setInstall(null); }}><MonitorDown size={14} />Install app</button>}<button className="button" onClick={() => setDialog('open')}><FolderOpen size={14} />Open backup</button><button className="button primary" onClick={() => setDialog('save')}><LockKeyhole size={14} />Save encrypted backup</button></div></section>{dialog && <BackupDialog mode={dialog} workspace={workspace} onClose={() => setDialog(null)} onRestore={onRestore} onSaved={onSaved} />}</>;
}

function BackupDialog({ mode, workspace, onClose, onRestore, onSaved }: { mode: 'save' | 'open'; workspace: Workspace; onClose: () => void; onRestore: (w: Workspace) => void; onSaved: (hash: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [password, setPassword] = useState(''); const [confirmation, setConfirmation] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => dialog.close(); }, []);
  const submit = async () => {
    setError('');
    if (mode === 'save' && password !== confirmation) { setError('The passwords do not match.'); return; }
    if (mode === 'open' && !file) { setError('Choose an encrypted .opentax backup.'); return; }
    if (file && file.size > 30_000_000) { setError('Choose a backup smaller than 30 MB.'); return; }
    setBusy(true);
    try {
      if (mode === 'save') {
        const result = await api<{ text: string; hash: string }>('/backup', 'POST', { revision: workspace.taxReturn.revision, password });
        saveBlob(new Blob([result.text], { type: 'application/octet-stream' }), 'opentax-2025-encrypted.opentax');
        onSaved(result.hash);
      } else {
        const next = await api<Workspace>('/restore', 'POST', { revision: workspace.taxReturn.revision, text: await file!.text(), password });
        onRestore(next);
      }
      onClose();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return <dialog ref={ref} className="modal" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}><div className="modal-heading"><div><h2>{mode === 'save' ? 'Save an encrypted backup' : 'Open an encrypted backup'}</h2><p>{mode === 'save' ? 'A private file you keep. No account. No cloud copy.' : 'Unlock your return on this device, even offline.'}</p></div><button className="icon-button" aria-label="Close backup dialog" disabled={busy} onClick={onClose}><X size={20} /></button></div><form onSubmit={(e) => { e.preventDefault(); void submit(); }}><div className="modal-body">{mode === 'open' && <><label className="field"><span>Encrypted backup file</span><input type="file" accept=".opentax" required onChange={(e) => setFile(e.target.files?.[0] || null)} /></label><p className="backup-note">Opening a backup replaces the current tab’s return. Save your current work first. Restored returns require fresh approval.</p></>}<label className="field"><span>Backup password</span><input type="password" required autoComplete={mode === 'save' ? 'new-password' : 'off'} minLength={mode === 'save' ? 12 : 1} maxLength={1024} value={password} onChange={(e) => setPassword(e.target.value)} /></label>{mode === 'save' && <><label className="field"><span>Confirm backup password</span><input type="password" required autoComplete="new-password" minLength={12} maxLength={1024} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} /></label><p className="backup-note">Use at least 12 characters. Keep the password somewhere safe: OpenTax cannot recover it. The file uses AES-256-GCM encryption; the password never leaves this device.</p></>}{error && <div className="inline-error" role="alert">{error}</div>}</div><div className="modal-actions"><button type="button" className="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={16} /> : mode === 'save' ? <ArrowDownToLine size={16} /> : <FolderOpen size={16} />}{mode === 'save' ? 'Download encrypted backup' : 'Unlock and open'}</button></div></form></dialog>;
}
