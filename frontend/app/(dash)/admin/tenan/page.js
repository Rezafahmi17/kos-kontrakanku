'use client';
import { useEffect, useState } from 'react';
import Badge from '@/components/Badge';
import { api, img } from '@/lib/api';
import { tanggal, waktu } from '@/lib/format';
import { useApp } from '@/components/Providers';
import { Check, X, Ban, FileText, IdCard, ExternalLink, History } from 'lucide-react';

const ACTION_TEXT = {
  active: 'Aktifkan / Konfirmasi Akun',
  rejected: 'Tolak Pendaftaran Akun',
  suspended: 'Nonaktifkan Akun',
  pending: 'Kembalikan ke Menunggu',
};

export default function TenanConfirm() {
  const { toast } = useApp();
  const [section, setSection] = useState('tenants');
  const [list, setList] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [logs, setLogs] = useState([]);
  const [tab, setTab] = useState('pending');

  const [modal, setModal] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const loadTenants = () =>
    api(`/admin/tenants${tab ? `?status=${tab}` : ''}`)
      .then((d) => setList(Array.isArray(d) ? d : []))
      .catch((e) => toast(e.message, 'bad'));

  const loadCustomers = () =>
    api('/admin/customers')
      .then((d) => setCustomers(Array.isArray(d) ? d : []))
      .catch((e) => toast(e.message, 'bad'));

  const loadLogs = () =>
    api('/admin/status-logs')
      .then((d) => setLogs(Array.isArray(d) ? d : []))
      .catch((e) => toast(e.message, 'bad'));

  useEffect(() => {
    if (section === 'tenants') loadTenants();
    if (section === 'customers') loadCustomers();
    if (section === 'logs') loadLogs();
  }, [section, tab]); // eslint-disable-line

  const openModal = (kind, u, status) => {
    setModal({ kind, user: u, status });
    setReason('');
  };

  const submitStatus = async (e) => {
    e.preventDefault();
    if (!reason.trim()) {
      toast('Alasan perubahan status wajib diisi', 'bad');
      return;
    }
    setBusy(true);
    try {
      const endpoint =
        modal.kind === 'tenant'
          ? `/admin/tenants/${modal.user.id}/status`
          : `/admin/customers/${modal.user.id}/status`;
      const d = await api(endpoint, { method: 'PUT', body: { status: modal.status, reason: reason.trim() } });
      toast(d.message);
      setModal(null);
      setReason('');
      if (modal.kind === 'tenant') loadTenants();
      else loadCustomers();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="row between wrap mb">
        <div>
          <h1>Kelola &amp; Status Akun Pengguna</h1>
          <p className="muted small">Verifikasi pendaftar tenan serta aktifkan atau nonaktifkan akun dengan alasan tercatat</p>
        </div>
      </div>

      <div className="tabs mb" style={{ maxWidth: 560 }}>
        <button type="button" className={section === 'tenants' ? 'on' : ''} onClick={() => setSection('tenants')}>
          Pemilik (Tenan)
        </button>
        <button type="button" className={section === 'customers' ? 'on' : ''} onClick={() => setSection('customers')}>
          Penyewa (Customer)
        </button>
        <button type="button" className={section === 'logs' ? 'on' : ''} onClick={() => setSection('logs')}>
          Riwayat Status Akun
        </button>
      </div>

      {section === 'tenants' && (
        <>
          <div className="tabs" style={{ maxWidth: 540 }}>
            {[
              ['pending', 'Menunggu'],
              ['active', 'Aktif'],
              ['rejected', 'Ditolak'],
              ['suspended', 'Dinonaktifkan'],
              ['', 'Semua'],
            ].map(([k, l]) => (
              <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                {l}
              </button>
            ))}
          </div>

          <div className="card table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nama Pemilik</th>
                  <th>Kontak</th>
                  <th>Dokumen Verifikasi</th>
                  <th>Properti</th>
                  <th>Tanggal Daftar</th>
                  <th>Status</th>
                  <th>Tindakan</th>
                </tr>
              </thead>
              <tbody>
                {list.map((t) => (
                  <tr key={t.id}>
                    <td><b>{t.name}</b></td>
                    <td className="small">
                      <div>{t.email}</div>
                      <div className="muted xs">{t.phone || '-'}</div>
                    </td>
                    <td>
                      <div className="row gap-s wrap">
                        {t.identity_doc ? (
                          <a href={img(t.identity_doc)} target="_blank" rel="noopener noreferrer" className="btn sec sm">
                            <IdCard size={13} />
                            <span>Identitas</span>
                            <ExternalLink size={11} />
                          </a>
                        ) : (
                          <span className="muted xs">Belum ada identitas</span>
                        )}
                        {t.agreement_pdf ? (
                          <a href={img(t.agreement_pdf)} target="_blank" rel="noopener noreferrer" className="btn sec sm">
                            <FileText size={13} />
                            <span>Perjanjian PDF</span>
                            <ExternalLink size={11} />
                          </a>
                        ) : (
                          <span className="muted xs">Belum ada PDF</span>
                        )}
                      </div>
                    </td>
                    <td><span className="badge muted">{t.properties} unit</span></td>
                    <td className="small muted">{tanggal(t.created_at)}</td>
                    <td><Badge s={t.status} /></td>
                    <td>
                      <div className="row gap-s">
                        {t.status !== 'active' && (
                          <button className="btn primary sm" onClick={() => openModal('tenant', t, 'active')}>
                            <Check size={14} />
                            <span>{t.status === 'suspended' ? 'Aktifkan' : 'Konfirmasi'}</span>
                          </button>
                        )}
                        {t.status === 'pending' && (
                          <button className="btn danger sm" onClick={() => openModal('tenant', t, 'rejected')}>
                            <X size={14} />
                            <span>Tolak</span>
                          </button>
                        )}
                        {t.status === 'active' && (
                          <button className="btn sec sm" onClick={() => openModal('tenant', t, 'suspended')}>
                            <Ban size={14} />
                            <span>Nonaktifkan</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length === 0 && <div className="empty">Tidak ada data pemilik properti pada filter ini.</div>}
          </div>
        </>
      )}

      {section === 'customers' && (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nama Penyewa</th>
                <th>Email</th>
                <th>No. HP / WhatsApp</th>
                <th>Tanggal Daftar</th>
                <th>Status</th>
                <th>Tindakan</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b></td>
                  <td className="small">{c.email}</td>
                  <td className="small">{c.phone || '-'}</td>
                  <td className="small muted">{tanggal(c.created_at)}</td>
                  <td><Badge s={c.status} /></td>
                  <td>
                    {c.status === 'active' ? (
                      <button className="btn danger sm" onClick={() => openModal('customer', c, 'suspended')}>
                        <Ban size={14} />
                        <span>Nonaktifkan</span>
                      </button>
                    ) : (
                      <button className="btn primary sm" onClick={() => openModal('customer', c, 'active')}>
                        <Check size={14} />
                        <span>Aktifkan Kembali</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {customers.length === 0 && <div className="empty">Belum ada akun penyewa terdaftar.</div>}
        </div>
      )}

      {section === 'logs' && (
        <div className="card table-wrap">
          <div className="row gap-s mb">
            <History size={18} className="muted" />
            <h3>Riwayat Perubahan Status Akun</h3>
          </div>
          <table>
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Akun Target</th>
                <th>Perubahan Status</th>
                <th>Alasan</th>
                <th>Pelaku (Admin)</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="small muted">{waktu(l.created_at)}</td>
                  <td className="small">
                    <b>{l.target_name}</b>
                    <div className="muted xs">{l.target_email} ({l.target_role})</div>
                  </td>
                  <td>
                    <div className="row gap-xs">
                      <Badge s={l.old_status} />
                      <span>&rarr;</span>
                      <Badge s={l.new_status} />
                    </div>
                  </td>
                  <td className="small">{l.reason}</td>
                  <td className="small"><b>{l.actor_name}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
          {logs.length === 0 && <div className="empty">Belum ada riwayat perubahan status akun.</div>}
        </div>
      )}

      {modal && (
        <div className="overlay" onClick={() => setModal(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submitStatus}>
            <h2>{ACTION_TEXT[modal.status]}</h2>
            <p className="muted small mt-sm mb">
              Akun: <b>{modal.user.name}</b> ({modal.user.email})
            </p>
            <div className="field">
              <label>Alasan Perubahan Status (Wajib)</label>
              <textarea
                required
                rows={3}
                placeholder="Tuliskan alasan perubahan status akun..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <div className="row gap-s mt">
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
              <button type="button" className="btn sec" onClick={() => setModal(null)}>
                Batal
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
