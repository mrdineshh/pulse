import { useEffect, useState } from 'react';
import { useIntegrationSetting, useTestIntegrationSetting, useUpsertIntegrationSetting } from '../../features/admin/hooks';
import { Bell, Check } from 'lucide-react';
import { Popup } from '../../components/ui/Popup';
import { ContentLoader } from '../../components/ui/ContentLoader';

/**
 * SMTP configuration — DB-stored and KMS-encrypted, editable at runtime with no redeploy
 * (docs/01-ARCHITECTURE.md §2.9a). This is where an Admin updates outbound email settings.
 */
function SmtpCard() {
  const { data, isLoading } = useIntegrationSetting('smtp');
  const upsert = useUpsertIntegrationSetting('smtp');
  const test = useTestIntegrationSetting('smtp');

  const [host, setHost] = useState('');
  const [port, setPort] = useState('587');
  const [fromAddress, setFromAddress] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    const config = (data as any)?.config;
    if (config) {
      setHost(config.host ?? '');
      setPort(String(config.port ?? '587'));
      setFromAddress(config.from_address ?? '');
      setUsername(config.username ?? '');
    }
  }, [data]);

  const [editing, setEditing] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await upsert.mutateAsync({
      config: { host, port: Number(port), from_address: fromAddress, username, use_tls: true },
      secret: password || undefined,
    });
    setPassword('');
    setEditing(false);
  }

  const config = (data as any)?.config ?? {};
  const failed = test.isError || (test.data as any)?.success === false;

  return (
    <section className="card">
      <header>
        <h2 className="row">Outgoing e-mail</h2>
        <span className="row">
          <button type="button" className="btn small" onClick={() => test.mutate()} disabled={test.isPending}><Bell className="i w-4 h-4" />{test.isPending ? 'Sending…' : 'Send test email'}</button>
          <button type="button" className="btn small" onClick={() => setEditing(true)} disabled={isLoading}><Check className="i w-4 h-4" />Edit</button>
        </span>
      </header>
      {isLoading ? <ContentLoader compact /> : (
        <dl className="facts">
          <dt>Server</dt><dd>{config.host || 'Not set'}</dd>
          <dt>Port</dt><dd>{config.port ?? '–'}</dd>
          <dt>Secure connection</dt><dd>{config.use_tls ? 'Yes' : 'No'}</dd>
          <dt>User name</dt><dd>{config.username || '–'}</dd>
          <dt>Sends from</dt><dd>{config.from_address || '–'}</dd>
          <dt>Password</dt><dd>{(data as any)?.has_secret ? 'Saved (never shown)' : 'Not set'}</dd>
        </dl>
      )}
      {(test.data || test.isError) && <p className="row"><span className={`chip ${failed ? 'coral' : 'green'}`}>{failed ? 'Failed' : 'Sent'}</span><span className="small">{(test.data as any)?.message ?? (failed ? 'Check the server settings.' : 'Test email triggered successfully.')}</span></p>}

      {editing && (
        <Popup title="Outgoing e-mail" subtitle="Encrypted in the database. Used for task assignments and SLA breaches." onClose={() => setEditing(false)}>
          <form className="stack" onSubmit={handleSave}>
            <label className="stack" style={{ gap: 6 }}><b className="small">Server</b><input autoFocus className="field" value={host} onChange={(e) => setHost(e.target.value)} placeholder="smtp-relay.gmail.com" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Port</b><input className="field" value={port} onChange={(e) => setPort(e.target.value)} placeholder="587" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Sends from</b><input className="field" value={fromAddress} onChange={(e) => setFromAddress(e.target.value)} placeholder="notifications@econz.net" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">User name</b><input className="field" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username or SMTP Key ID" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Password</b><input type="password" className="field" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={(data as any)?.has_secret ? '•••••••• (unchanged)' : 'Enter SMTP password'} /></label>
            <button type="submit" className="btn primary" disabled={upsert.isPending}>Save settings</button>
          </form>
        </Popup>
      )}
    </section>
  );
}

/** Integrations: outgoing email (SMTP) is the only one. */
export function IntegrationsAdminPage() {
  return <div className="stack"><SmtpCard /></div>;
}
