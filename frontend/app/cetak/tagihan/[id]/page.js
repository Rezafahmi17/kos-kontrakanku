'use client';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { api } from '@/lib/api';
import { rupiah, tanggal } from '@/lib/format';
import { Printer, ArrowLeft, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

export default function CetakTagihanPage() {
  const { id } = useParams();
  const [doc, setDoc] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    api(`/invoices/${id}/print`)
      .then(setDoc)
      .catch((e) => setErr(e.message));
  }, [id]);

  if (err) {
    return <div className="empty" style={{ paddingTop: 100 }}>{err}</div>;
  }
  if (!doc) {
    return <div className="empty" style={{ paddingTop: 100 }}>Memuat dokumen cetak...</div>;
  }

  return (
    <main style={{ maxWidth: 780, margin: '28px auto', padding: '0 16px' }}>
      <div className="row between mb no-print">
        <Link href="/tagihan" className="btn sec sm"><ArrowLeft size={14} /><span>Kembali</span></Link>
        <button type="button" className="btn primary sm" onClick={() => window.print()}>
          <Printer size={14} /><span>Cetak / Simpan PDF</span>
        </button>
      </div>

      <article className="card" style={{ padding: 32 }}>
        <div className="row between wrap mb" style={{ borderBottom: '2px solid #0f172a', paddingBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.4rem' }}>FAKTUR TAGIHAN SEWA</h1>
            <div className="small muted">{doc.org_name || 'SIMKOS'}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>{doc.invoice_number}</div>
            <div className="xs muted">Tanggal: {tanggal(doc.doc_date || doc.created_at)}</div>
            {doc.due_date && <div className="xs muted">Jatuh Tempo: {tanggal(doc.due_date)}</div>}
          </div>
        </div>

        <div className="grid2 mb small">
          <div>
            <div className="xs muted">Dibuat oleh</div>
            <b>{doc.creator_name}</b>
          </div>
          <div>
            <div className="xs muted">Status Dokumen</div>
            <b style={{ textTransform: 'uppercase' }}>{doc.status}</b>
          </div>
        </div>

        <div className="table-wrap mb">
          <table>
            <thead>
              <tr><th>No</th><th>Uraian Rincian</th><th>Qty</th><th>Harga Satuan</th><th>Subtotal</th></tr>
            </thead>
            <tbody>
              {(doc.items || []).map((it, idx) => (
                <tr key={it.id}>
                  <td className="small">{idx + 1}</td>
                  <td className="small">{it.item_name}</td>
                  <td className="small">{it.qty}</td>
                  <td className="small">{rupiah(it.unit_price)}</td>
                  <td className="small"><b>{rupiah(it.subtotal)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <div style={{ minWidth: 260 }}>
            <div className="row between small mb-sm">
              <span className="muted">Subtotal</span>
              <span>{rupiah(doc.subtotal_amount || doc.total_amount)}</span>
            </div>
            {Number(doc.discount_amount || 0) > 0 && (
              <div className="row between small mb-sm">
                <span className="muted">Diskon ({doc.promo_code})</span>
                <span>-{rupiah(doc.discount_amount)}</span>
              </div>
            )}
            <div className="row between" style={{ borderTop: '1px solid var(--border)', paddingTop: 8, fontWeight: 800, fontSize: '1.05rem' }}>
              <span>Total Akhir</span>
              <span>{rupiah(doc.total_amount)}</span>
            </div>
          </div>
        </div>

        <div className="row between wrap mt" style={{ borderTop: '1px dashed var(--border)', paddingTop: 16 }}>
          <div className="row gap-s xs muted">
            <ShieldCheck size={16} />
            <span>Tanda Keabsahan Digital: <code>{doc.verification_code}</code></span>
          </div>
          <div className="xs muted">
            Dokumen tercetak resmi dari data tersimpan SIMKOS.
          </div>
        </div>
      </article>
    </main>
  );
}
