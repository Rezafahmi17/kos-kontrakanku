'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApp } from '@/components/Providers';
import { waktu } from '@/lib/format';
import { ShieldCheck, AlertTriangle, Archive, History, Search, CheckCircle2, XCircle, Bell } from 'lucide-react';

export default function AuditKepatuhanPage() {
  const { toast } = useApp();
  const [tab, setTab] = useState('changes');
  const [busy, setBusy] = useState(false);

  const [filter, setFilter] = useState({ table_name: '', record_id: '', action: '', from: '', to: '' });
  const [changes, setChanges] = useState([]);
  const [chainRes, setChainRes] = useState(null);

  const [tlForm, setTlForm] = useState({ doc_type: 'rental_invoices', doc_id: '' });
  const [timeline, setTimeline] = useState(null);

  const [actFilter, setActFilter] = useState({ action: '', from: '', to: '' });
  const [activities, setActivities] = useState([]);
  const [decisions, setDecisions] = useState([]);

  const [errors, setErrors] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [notices, setNotices] = useState([]);

  const [retDays, setRetDays] = useState(90);
  const [archives, setArchives] = useState({ audit_archives: [], activity_archives: [] });

  const loadChanges = async () => {
    const sp = new URLSearchParams();
    Object.entries(filter).forEach(([k, v]) => { if (v) sp.set(k, v); });
    const d = await api(`/audit/changes?${sp.toString()}`);
    setChanges(d || []);
  };

  const loadAll = async () => {
    try {
      const [ch, act, dec, err, al, nt, arc] = await Promise.all([
        api('/audit/changes?limit=50'),
        api('/audit/activities'),
        api('/audit/decisions'),
        api('/audit/errors'),
        api('/audit/alerts'),
        api('/audit/security-notices?scope=all'),
        api('/audit/archives'),
      ]);
      setChanges(ch || []);
      setActivities(act || []);
      setDecisions(dec || []);
      setErrors(err || []);
      setAlerts(al || []);
      setNotices(nt || []);
      setArchives(arc || { audit_archives: [], activity_archives: [] });
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const verifyChain = async () => {
    setBusy(true);
    try {
      const d = await api('/audit/verify-chain');
      setChainRes(d);
      toast(d.valid ? `Rantai hash utuh (${d.checked_count} baris diperiksa)` : `Rantai hash rusak pada baris #${d.broken_id}`, d.valid ? 'ok' : 'bad');
    } catch (e) {
      toast(e.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const searchTimeline = async (e) => {
    e.preventDefault();
    if (!tlForm.doc_id.trim()) return toast('Masukkan ID dokumen', 'bad');
    try {
      const sp = new URLSearchParams(tlForm).toString();
      const d = await api(`/audit/timeline?${sp}`);
      setTimeline(d);
    } catch (err) {
      toast(err.message, 'bad');
    }
  };

  const searchActivities = async (e) => {
    e.preventDefault();
    try {
      const sp = new URLSearchParams();
      Object.entries(actFilter).forEach(([k, v]) => { if (v) sp.set(k, v); });
      const d = await api(`/audit/activities?${sp.toString()}`);
      setActivities(d || []);
    } catch (err) {
      toast(err.message, 'bad');
    }
  };

  const runDetection = async () => {
    setBusy(true);
    try {
      const d = await api('/audit/detect-suspicious', { method: 'POST', body: {} });
      toast(`Deteksi selesai: ${d.detected} peringatan baru ditemukan`);
      const al = await api('/audit/alerts');
      setAlerts(al || []);
    } catch (e) {
      toast(e.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const runArchive = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api('/audit/archive', { method: 'POST', body: { retention_days: Number(retDays) } });
      toast(d.message);
      await loadAll();
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="row between wrap mb">
        <div>
          <h1>Audit, Log &amp; Kepatuhan</h1>
          <p className="muted small">Jejak perubahan otomatis, rantai hash SHA-256, deteksi anomali, arsip retensi, dan linimasa dokumen</p>
        </div>
        <button type="button" className="btn primary sm" disabled={busy} onClick={verifyChain}>
          <ShieldCheck size={15} /><span>Verifikasi Rantai Hash</span>
        </button>
      </div>

      {chainRes && (
        <div className="card mb" style={{ borderColor: chainRes.valid ? '#16a34a' : '#dc2626', background: chainRes.valid ? '#f0fdf4' : '#fef2f2' }}>
          <div className="row gap-s">
            {chainRes.valid ? <CheckCircle2 size={18} color="#16a34a" /> : <XCircle size={18} color="#dc2626" />}
            <div>
              <b className="small">{chainRes.valid ? 'Keutuhan Rantai Hash Terverifikasi' : `Gangguan Keutuhan Terdeteksi pada Baris #${chainRes.broken_id}`}</b>
              <div className="xs muted">
                {chainRes.valid
                  ? `Seluruh ${chainRes.checked_count} baris log audit cocok dengan hash SHA-256 berantai.`
                  : chainRes.broken_reason}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="tabs mb">
        <button type="button" className={tab === 'changes' ? 'on' : ''} onClick={() => setTab('changes')}>Audit Perubahan</button>
        <button type="button" className={tab === 'timeline' ? 'on' : ''} onClick={() => setTab('timeline')}>Linimasa Dokumen</button>
        <button type="button" className={tab === 'activity' ? 'on' : ''} onClick={() => setTab('activity')}>Aktivitas &amp; Keputusan</button>
        <button type="button" className={tab === 'security' ? 'on' : ''} onClick={() => setTab('security')}>Error &amp; Keamanan</button>
        <button type="button" className={tab === 'archive' ? 'on' : ''} onClick={() => setTab('archive')}>Retensi &amp; Arsip</button>
      </div>

      {tab === 'changes' && (
        <div className="card">
          <form className="grid3 mb-sm" style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); loadChanges(); }}>
            <div className="field">
              <label>Tabel</label>
              <select value={filter.table_name} onChange={(e) => setFilter({ ...filter, table_name: e.target.value })}>
                <option value="">Semua Tabel</option>
                <option value="rental_invoices">rental_invoices</option>
                <option value="properties">properties</option>
                <option value="rooms">rooms</option>
                <option value="users">users</option>
              </select>
            </div>
            <div className="field">
              <label>ID Data</label>
              <input value={filter.record_id} onChange={(e) => setFilter({ ...filter, record_id: e.target.value })} placeholder="Mis. 12" />
            </div>
            <div className="field">
              <label>Aksi</label>
              <select value={filter.action} onChange={(e) => setFilter({ ...filter, action: e.target.value })}>
                <option value="">Semua Aksi</option>
                <option value="INSERT">INSERT</option>
                <option value="UPDATE">UPDATE</option>
                <option value="DELETE">DELETE</option>
              </select>
            </div>
            <div className="field"><label>Dari Tanggal</label><input type="date" value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} /></div>
            <div className="field"><label>Sampai Tanggal</label><input type="date" value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })} /></div>
            <div className="row gap-s" style={{ alignItems: 'flex-end' }}>
              <button type="submit" className="btn primary sm"><Search size={14} /><span>Saring Audit</span></button>
            </div>
          </form>

          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>ID</th><th>Waktu</th><th>Pelaku</th><th>Tabel / ID</th><th>Aksi</th><th>Hash</th></tr>
              </thead>
              <tbody>
                {changes.map((c) => (
                  <tr key={c.id}>
                    <td className="xs muted">#{c.id}</td>
                    <td className="xs">{waktu(c.created_at)}</td>
                    <td className="small">{c.actor_name}</td>
                    <td className="small"><b>{c.table_name}</b> #{c.record_id || '-'}</td>
                    <td className="small">{c.action}</td>
                    <td className="xs muted"><code>{String(c.row_hash || '').slice(0, 14)}...</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {changes.length === 0 && <div className="empty">Belum ada baris audit sesuai filter.</div>}
          </div>
        </div>
      )}

      {tab === 'timeline' && (
        <div className="card">
          <div className="row gap-s mb-sm"><History size={16} className="muted" /><h3>Penelusuran Riwayat Satu Dokumen</h3></div>
          <form className="grid3 mb-sm" style={{ gap: 10 }} onSubmit={searchTimeline}>
            <div className="field">
              <label>Jenis Dokumen</label>
              <select value={tlForm.doc_type} onChange={(e) => setTlForm({ ...tlForm, doc_type: e.target.value })}>
                <option value="rental_invoices">Tagihan Sewa (rental_invoices)</option>
                <option value="properties">Properti (properties)</option>
                <option value="rooms">Kamar (rooms)</option>
              </select>
            </div>
            <div className="field">
              <label>ID Dokumen</label>
              <input value={tlForm.doc_id} onChange={(e) => setTlForm({ ...tlForm, doc_id: e.target.value })} placeholder="Masukkan ID dokumen" />
            </div>
            <div className="row gap-s" style={{ alignItems: 'flex-end' }}>
              <button type="submit" className="btn primary sm">Telusuri Linimasa</button>
            </div>
          </form>

          {timeline && (
            timeline.events.length === 0 ? (
              <div className="empty">{timeline.message || 'Belum ada riwayat kejadian untuk dokumen ini.'}</div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Waktu</th><th>Sumber</th><th>Kejadian</th><th>Pelaku</th><th>Ringkasan</th></tr></thead>
                  <tbody>
                    {timeline.events.map((ev, idx) => (
                      <tr key={`${ev.source}-${ev.ref_id}-${idx}`}>
                        <td className="xs">{waktu(ev.event_time)}</td>
                        <td className="xs muted">{ev.source}</td>
                        <td className="small"><b>{ev.event_type}</b></td>
                        <td className="small">{ev.actor_name}</td>
                        <td className="small">{ev.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </div>
      )}

      {tab === 'activity' && (
        <>
          <div className="card mb">
            <h3 className="mb-sm">Log Aktivitas Pengguna</h3>
            <form className="grid3 mb-sm" style={{ gap: 10 }} onSubmit={searchActivities}>
              <div className="field"><label>Kata Kunci Aksi</label><input value={actFilter.action} onChange={(e) => setActFilter({ ...actFilter, action: e.target.value })} placeholder="login / export / update" /></div>
              <div className="field"><label>Dari</label><input type="date" value={actFilter.from} onChange={(e) => setActFilter({ ...actFilter, from: e.target.value })} /></div>
              <div className="field"><label>Sampai</label><input type="date" value={actFilter.to} onChange={(e) => setActFilter({ ...actFilter, to: e.target.value })} /></div>
              <div className="row gap-s"><button type="submit" className="btn primary sm">Cari Log</button></div>
            </form>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Waktu</th><th>Pengguna</th><th>Halaman</th><th>Aksi</th><th>IP</th></tr></thead>
                <tbody>
                  {activities.map((a) => (
                    <tr key={a.id}>
                      <td className="xs">{waktu(a.created_at)}</td>
                      <td className="small">{a.user_name}</td>
                      <td className="xs muted">{a.page_path || '-'}</td>
                      <td className="small"><b>{a.action}</b></td>
                      <td className="xs muted">{a.ip_address || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {activities.length === 0 && <div className="empty">Belum ada log aktivitas.</div>}
            </div>
          </div>

          <div className="card">
            <h3 className="mb-sm">Jejak Keputusan Dokumen (Permanen)</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Waktu</th><th>Dokumen</th><th>Keputusan</th><th>Pelaku</th><th>Alasan</th></tr></thead>
                <tbody>
                  {decisions.map((d) => (
                    <tr key={d.id}>
                      <td className="xs">{waktu(d.decided_at)}</td>
                      <td className="small"><b>{d.doc_type}</b> #{d.doc_id}</td>
                      <td className="small">{d.decision}</td>
                      <td className="small">{d.actor_name}</td>
                      <td className="small muted">{d.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {decisions.length === 0 && <div className="empty">Belum ada catatan keputusan dokumen.</div>}
            </div>
          </div>
        </>
      )}

      {tab === 'security' && (
        <>
          <div className="card mb">
            <div className="row between wrap mb-sm">
              <div className="row gap-s"><AlertTriangle size={16} className="muted" /><h3>Peringatan Aktivitas Mencurigakan</h3></div>
              <button type="button" className="btn primary sm" disabled={busy} onClick={runDetection}>Jalankan Deteksi</button>
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Waktu</th><th>Aturan</th><th>Tingkat</th><th>Ringkasan</th></tr></thead>
                <tbody>
                  {alerts.map((a) => (
                    <tr key={a.id}>
                      <td className="xs">{waktu(a.created_at)}</td>
                      <td className="small"><b>{a.rule_code}</b></td>
                      <td className="small">{a.severity}</td>
                      <td className="small">{a.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {alerts.length === 0 && <div className="empty">Tidak ada aktivitas mencurigakan yang terdeteksi.</div>}
            </div>
          </div>

          <div className="card mb">
            <h3 className="mb-sm">Log Kesalahan Terstruktur</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Waktu</th><th>Tingkat</th><th>Lokasi</th><th>Pesan</th></tr></thead>
                <tbody>
                  {errors.map((er) => (
                    <tr key={er.id}>
                      <td className="xs">{waktu(er.created_at)}</td>
                      <td className="small"><b>{er.severity}</b></td>
                      <td className="xs muted">{er.location}</td>
                      <td className="small">{er.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {errors.length === 0 && <div className="empty">Belum ada log kesalahan tercatat.</div>}
            </div>
          </div>

          <div className="card">
            <div className="row gap-s mb-sm"><Bell size={16} className="muted" /><h3>Pemberitahuan Keamanan Pengguna</h3></div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Waktu</th><th>Pengguna</th><th>Kejadian</th><th>Pesan</th></tr></thead>
                <tbody>
                  {notices.map((n) => (
                    <tr key={n.id}>
                      <td className="xs">{waktu(n.created_at)}</td>
                      <td className="small">{n.user_name || `#${n.user_id}`}</td>
                      <td className="small"><b>{n.event_type}</b></td>
                      <td className="small muted">{n.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {notices.length === 0 && <div className="empty">Belum ada pemberitahuan keamanan.</div>}
            </div>
          </div>
        </>
      )}

      {tab === 'archive' && (
        <div className="card">
          <div className="row gap-s mb-sm"><Archive size={16} className="muted" /><h3>Retensi &amp; Arsip Log Lama</h3></div>
          <form className="row gap-s wrap mb-sm" onSubmit={runArchive}>
            <div className="field" style={{ maxWidth: 200 }}>
              <label>Retensi (Hari)</label>
              <input type="number" min="1" value={retDays} onChange={(e) => setRetDays(e.target.value)} />
            </div>
            <button type="submit" className="btn primary sm" disabled={busy}>Arsipkan Log Lama</button>
          </form>
          <div className="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>Waktu Asli</th><th>Diarsipkan</th><th>Tabel / ID</th><th>Aksi</th><th>Pelaku</th></tr></thead>
              <tbody>
                {(archives.audit_archives || []).map((a) => (
                  <tr key={a.id}>
                    <td className="xs muted">#{a.id}</td>
                    <td className="xs">{waktu(a.created_at)}</td>
                    <td className="xs muted">{waktu(a.archived_at)}</td>
                    <td className="small"><b>{a.table_name}</b> #{a.record_id}</td>
                    <td className="small">{a.action}</td>
                    <td className="small">{a.actor_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(archives.audit_archives || []).length === 0 && <div className="empty">Belum ada log audit yang dipindahkan ke arsip.</div>}
          </div>
        </div>
      )}
    </>
  );
}
