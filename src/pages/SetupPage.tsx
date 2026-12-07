import { useId, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Button } from '@/components/Button';
import { FeedbackBanner } from '@/components/FeedbackBanner';
import { GlassHeader } from '@/components/GlassHeader';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/context/AuthContext';
import { settingsRepository } from '@/db/settingsRepository';
import {
  databaseBackupService,
  formatBackupSize,
  parseBackupFile,
} from '@/services/databaseBackupService';
import { bootstrapShop } from '@/services/shopSetupService';
import type { OrganizationDto } from '@/types/organization';
import { text } from '@/theme';

type PendingBackup = {
  file: File;
  text: string;
  adminCount: number;
  productCount: number;
  userCount: number;
  saleCount: number;
  shopName: string | null;
};

function isBackupFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.json') || file.type === 'application/json' || file.type === 'text/json';
}

function shopNameFromTables(tables: ReturnType<typeof parseBackupFile>): string | null {
  const orgRow = tables.settings.find((row) => row.key === settingsRepository.keys.organization);
  if (!orgRow || typeof orgRow.value !== 'string') return null;
  try {
    const org = JSON.parse(orgRow.value) as OrganizationDto;
    return typeof org.name === 'string' && org.name.trim() ? org.name.trim() : null;
  } catch {
    return null;
  }
}

async function readPendingBackup(file: File): Promise<PendingBackup> {
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Error('That file is not valid JSON. Export a backup from Settings on the other device.');
  }
  const tables = parseBackupFile(parsed);
  const adminCount = tables.users.filter((user) => user.role === 'ADMIN').length;
  const hasShopData =
    tables.products.length > 0 ||
    tables.sales.length > 0 ||
    tables.settings.some((row) => row.key === settingsRepository.keys.organization);
  if (adminCount < 1 && !hasShopData) {
    throw new Error('This backup is empty. Export a shop backup from Settings on the other device.');
  }
  return {
    file,
    text,
    adminCount,
    productCount: tables.products.length,
    userCount: tables.users.length,
    saleCount: tables.sales.length,
    shopName: shopNameFromTables(tables),
  };
}

export function SetupPage() {
  const { hydrated, setupComplete, refreshSetup } = useAuth();
  const navigate = useNavigate();
  const fileInputId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [shopName, setShopName] = useState('');
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminPin, setAdminPin] = useState('');
  const [adminPin2, setAdminPin2] = useState('');
  const [agentUsername, setAgentUsername] = useState('agent');
  const [agentPin, setAgentPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [pending, setPending] = useState<PendingBackup | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);

  if (!hydrated) return null;
  if (setupComplete) return <Navigate to="/" replace />;

  const finishSetup = async () => {
    const status = await refreshSetup();
    if (!status.setupComplete) {
      throw new Error('Setup did not finish — no admin user was found on this device.');
    }
    navigate('/', { replace: true });
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (adminPin !== adminPin2) {
      setFormError('Admin PINs do not match');
      return;
    }
    setLoading(true);
    setFormError(null);
    try {
      await bootstrapShop({
        shopName,
        adminUsername,
        adminDisplayName: 'Shop Admin',
        adminPin,
        agentUsername: agentUsername || undefined,
        agentDisplayName: 'Sales Agent',
        agentPin: agentPin || undefined,
      });
      await finishSetup();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Setup failed');
    } finally {
      setLoading(false);
    }
  };

  const acceptFile = async (file: File | null | undefined) => {
    if (!file) return;
    if (!isBackupFile(file)) {
      setRestoreError('Choose a .json backup file exported from Nuta.');
      setPending(null);
      return;
    }
    try {
      const next = await readPendingBackup(file);
      setRestoreError(null);
      setRestoreNotice(null);
      setPending(next);
    } catch (e) {
      setPending(null);
      setRestoreError(e instanceof Error ? e.message : 'Could not read that backup file.');
    }
  };

  const clearPending = () => {
    setPending(null);
    setRestoreError(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const busy = loading || restoring;

  const onRestoreConfirm = async () => {
    if (!pending || restoring) return;
    setRestoring(true);
    setRestoreError(null);
    setRestoreNotice(null);
    try {
      await databaseBackupService.restoreFromFileContents(pending.text);
      const status = await refreshSetup();
      if (status.setupComplete) {
        navigate('/', { replace: true });
        return;
      }
      // Older backups (v1) often have products/settings but no users.
      if (pending.shopName) setShopName(pending.shopName);
      setPending(null);
      setRestoreNotice(
        `Restored ${pending.productCount} products and ${pending.saleCount} sales. Create an admin PIN below to finish setup, then activate this device.`,
      );
      setRestoring(false);
    } catch (e) {
      setRestoreError(e instanceof Error ? e.message : 'Restore failed');
      setRestoring(false);
    }
  };

  const onDragOver = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!busy) setDragOver(true);
  };

  const onDragLeave = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);
    if (busy) return;
    void acceptFile(event.dataTransfer.files?.[0]);
  };

  return (
    <Screen header={<GlassHeader title="Business setup" />}>
      <div className="hero hero-compact">
        <p style={text.title1}>Set up this device</p>
        <p style={text.callout}>Create an admin PIN and optional sales agent. Works fully offline after activation.</p>
      </div>

      <section className="setup-restore" aria-labelledby="setup-restore-title">
        <p id="setup-restore-title" style={text.headline}>
          Already have this shop elsewhere?
        </p>
        <p className="hint">
          Restore a backup JSON file to bring over products, sales, and users. You will still need an activation code
          for this device.
        </p>

        <input
          id={fileInputId}
          ref={fileRef}
          type="file"
          accept="application/json,.json,text/json"
          className="file-input-visually-hidden"
          aria-label="Choose backup JSON file"
          disabled={busy}
          onChange={(e) => {
            void acceptFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {!pending ? (
          <label
            htmlFor={fileInputId}
            className={`setup-dropzone${dragOver ? ' setup-dropzone-active' : ''}${busy ? ' setup-dropzone-disabled' : ''}`}
            onDragOver={onDragOver}
            onDragEnter={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
          >
            <span className="setup-dropzone-title" style={text.subheadline}>
              Drop backup here
            </span>
            <span className="hint">or tap to choose a .json file</span>
          </label>
        ) : (
          <div className="setup-restore-pending">
            <div className="setup-restore-file">
              <p style={text.body}>{pending.file.name}</p>
              <p className="hint">
                {formatBackupSize(pending.file.size)} · {pending.productCount} products · {pending.saleCount} sales ·{' '}
                {pending.userCount} users
              </p>
            </div>
            {pending.adminCount < 1 ? (
              <p className="hint">
                Older backup — no login users included. We will restore shop data, then you create an admin PIN below.
              </p>
            ) : (
              <p className="hint">This replaces any data already on this device with the backup.</p>
            )}
            {restoreError ? <FeedbackBanner variant="error" message={restoreError} /> : null}
            <div className="setup-restore-actions">
              <Button title="Choose another" variant="ghost" disabled={busy} onClick={clearPending} />
              <Button
                title={restoring ? 'Restoring…' : 'Restore backup'}
                variant="secondary"
                disabled={busy}
                onClick={() => void onRestoreConfirm()}
              />
            </div>
          </div>
        )}

        {!pending && restoreError ? <FeedbackBanner variant="error" message={restoreError} /> : null}
        {!pending && restoreNotice ? <FeedbackBanner variant="success" message={restoreNotice} /> : null}
      </section>

      <div className="setup-divider" role="separator" aria-label="Or set up fresh">
        <span style={text.caption}>{restoreNotice ? 'Create admin to finish' : 'Or set up fresh'}</span>
      </div>

      <form className="stack" onSubmit={onSubmit}>
        <TextField label="Business name" value={shopName} onChange={(e) => setShopName(e.target.value)} required />
        <TextField label="Admin username" value={adminUsername} onChange={(e) => setAdminUsername(e.target.value)} required />
        <TextField
          label="Admin PIN"
          type="password"
          inputMode="numeric"
          value={adminPin}
          onChange={(e) => setAdminPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
          required
        />
        <TextField
          label="Confirm admin PIN"
          type="password"
          inputMode="numeric"
          value={adminPin2}
          onChange={(e) => setAdminPin2(e.target.value.replace(/\D/g, '').slice(0, 8))}
          required
        />
        <TextField label="Agent username (optional)" value={agentUsername} onChange={(e) => setAgentUsername(e.target.value)} />
        <TextField
          label="Agent PIN (optional)"
          type="password"
          inputMode="numeric"
          value={agentPin}
          onChange={(e) => setAgentPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
        />
        {formError ? <FeedbackBanner variant="error" message={formError} /> : null}
        <Button title={loading ? 'Saving…' : 'Continue'} type="submit" disabled={busy} />
      </form>
    </Screen>
  );
}
