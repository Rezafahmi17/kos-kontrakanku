'use client';
import { useEffect, useState } from 'react';
import Badge from '@/components/Badge';
import { api, img } from '@/lib/api';
import { tanggal } from '@/lib/format';
import { useApp } from '@/components/Providers';
import { Check, X, Ban, FileText, IdCard, ExternalLink } from 'lucide-react';

export default function TenanConfirm() {
  const { toast } = useApp();
  const [list, setList] = useState([]);
  const [tab, setTab] = useState('pending');
  const load = () =>
    api(`/admin/tenants${tab ? `?status=${tab}` : ''}`)
      .then((d) => setList(Array.isArray(d) ? d : []))
      .catch((e) => toast(e.message, 'bad'));

  useEffect(() => {
    load();
  }, [tab]); // eslint-disable-line

  const setStatus = async (id, status) => {
    try {
      const d = await api(`/admin/tenants/${id}/status`, { method: 'PUT', body: { status } });
      toast(d.message);
      load();
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  return (
    <>
      <div className="row between wrap mb">
        <div>
          <h1>Persetujuan Akun Pemilik (Tenan)</h1>
          <p className="muted small">Verifikasi identitas, surat perjanjian PDF, dan kredensial pemilik sebelum mengaktifkan akun</p>
        </div>
      </div>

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
                      <a
                        href={img(t.identity_doc)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn sec sm"
                      >
                        <IdCard size={13} />
                        <span>Identitas</span>
                        <ExternalLink size={11} />
                      </a>
                    ) : (
                      <span className="muted xs">Belum ada identitas</span>
                    )}
                    {t.agreement_pdf ? (
                      <a
                        href={img(t.agreement_pdf)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn sec sm"
                      >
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
                      <button className="btn primary sm" onClick={() => setStatus(t.id, 'active')}>
                        <Check size={14} />
                        <span>Konfirmasi</span>
                      </button>
                    )}
                    {t.status === 'pending' && (
                      <button className="btn danger sm" onClick={() => setStatus(t.id, 'rejected')}>
                        <X size={14} />
                        <span>Tolak</span>
                      </button>
                    )}
                    {t.status === 'active' && (
                      <button className="btn sec sm" onClick={() => setStatus(t.id, 'suspended')}>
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
  );
}
