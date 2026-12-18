'use client';
import { useEffect, useState } from 'react';
import { api, getApiBase, getToken } from '@/lib/api';
import { useApp } from '@/components/Providers';
import { rupiah, tanggal } from '@/lib/format';
import { BarChart3, Download, Printer, RefreshCw, TrendingUp, Filter } from 'lucide-react';

function InteractiveBarChart({ data }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  if (!data || data.length === 0) {
    return <div className="empty">Belum ada data grafik untuk filter yang dipilih.</div>;
  }
  const maxVal = Math.max(...data.map((d) => Number(d.total_amount || 0)), 1);
  const w = Math.max(360, data.length * 90);
  const h = 210;
  const padB = 34;
  const padT = 24;
  const chartH = h - padB - padT;

  return (
    <div style={{ width: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', minWidth: Math.min(w, 520), height: 220, display: 'block' }}>
        {data.map((d, i) => {
          const val = Number(d.total_amount || 0);
          const barH = Math.max(6, (val / maxVal) * chartH);
          const bw = Math.min(48, w / data.length - 20);
          const x = i * (w / data.length) + (w / data.length - bw) / 2;
          const y = padT + chartH - barH;
          const isHover = hoverIdx === i;
          return (
            <g
              key={d.period_ym}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              onClick={() => setHoverIdx(isHover ? null : i)}
              style={{ cursor: 'pointer' }}
            >
              <rect
                x={x}
                y={y}
                width={bw}
                height={barH}
                rx={6}
                fill={isHover ? '#1d4ed8' : '#2563eb'}
                opacity={hoverIdx !== null && !isHover ? 0.55 : 1}
              />
              <text x={x + bw / 2} y={y - 6} textAnchor="middle" fontSize="10" fill="#334155" fontWeight="600">
                {val >= 1000000 ? `${(val / 1000000).toFixed(1)}jt` : `${Math.round(val / 1000)}rb`}
              </text>
              <text x={x + bw / 2} y={h - 10} textAnchor="middle" fontSize="11" fill="#64748b">
                {d.period_ym}
              </text>
            </g>
          );
        })}
      </svg>
      {hoverIdx !== null && data[hoverIdx] && (
        <div className="xs muted mt-sm">
          Periode <b>{data[hoverIdx].period_ym}</b>: <b>{rupiah(data[hoverIdx].total_amount)}</b> ({data[hoverIdx].tx_count} transaksi)
        </div>
      )}
    </div>
  );
}

export default function LaporanPage() {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);

  const [filters, setFilters] = useState({
    from: '',
    to: '',
    category: '',
    status: '',
    sort_by: 'doc_date',
    sort_dir: 'desc',
  });

  const [dashViews, setDashViews] = useState({ kpi: {}, monthly_chart: [], property_ranking: [] });
  const [txReport, setTxReport] = useState({ role: '', summary: { count: 0, total_amount: 0, avg_amount: 0 }, rows: [] });
  const [ranking, setRanking] = useState([]);
  const [crosstab, setCrosstab] = useState({ periods: [], rows: [], period_totals: {}, grand_total: 0 });
  const [summaries, setSummaries] = useState({ rows: [], elapsed_ms: 0 });

  const today = new Date().toISOString().slice(0, 10);
  const [cmpForm, setCmpForm] = useState({
    p1_from: '2026-01-01',
    p1_to: '2026-06-30',
    p2_from: '2026-07-01',
    p2_to: today,
  });
  const [cmpRes, setCmpRes] = useState(null);

  const buildQs = () => {
    const sp = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => { if (v) sp.set(k, v); });
    return sp.toString();
  };

  const loadReports = async () => {
    try {
      const qs = buildQs();
      const chartSp = new URLSearchParams();
      if (filters.category) chartSp.set('category', filters.category);
      if (filters.from) chartSp.set('from_ym', filters.from.slice(0, 7));
      if (filters.to) chartSp.set('to_ym', filters.to.slice(0, 7));
      const chartQs = chartSp.toString() ? `?${chartSp.toString()}` : '';
      const [dv, tx, rk, ct, sm] = await Promise.all([
        api(`/reports/dashboard-views${chartQs}`),
        api(`/reports/transactions?${qs}`),
        api(`/reports/ranking?${qs}`),
        api('/reports/crosstab'),
        api('/reports/summaries'),
      ]);
      setDashViews(dv);
      setTxReport(tx);
      setRanking(rk);
      setCrosstab(ct);
      setSummaries(sm);
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  useEffect(() => {
    loadReports();
  }, []);

  const refreshSummaries = async () => {
    setBusy(true);
    try {
      const d = await api('/reports/summaries/refresh', { method: 'POST' });
      toast(`${d.message} (${d.rows} baris, ${d.elapsed_ms} ms)`);
      await loadReports();
    } catch (e) {
      toast(e.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const runCompare = async (e) => {
    e.preventDefault();
    try {
      const sp = new URLSearchParams(cmpForm).toString();
      const d = await api(`/reports/compare?${sp}`);
      setCmpRes(d);
    } catch (e2) {
      toast(e2.message, 'bad');
    }
  };

  const downloadCsv = async () => {
    try {
      const qs = buildQs();
      const res = await fetch(`${getApiBase()}/api/reports/transactions/export?${qs}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!res.ok) throw new Error('Gagal mengunduh CSV');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'laporan-transaksi-simkos.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  return (
    <>
      <div className="row between wrap mb">
        <div>
          <h1>Laporan &amp; Analitik</h1>
          <p className="muted small">Ringkasan dari view basis data, grafik interaktif, rekap peringkat, tabel silang, dan ekspor CSV</p>
        </div>
        <div className="row gap-s no-print">
          <button type="button" className="btn sec sm" onClick={downloadCsv}>
            <Download size={14} /><span>Unduh CSV</span>
          </button>
          <button type="button" className="btn primary sm" onClick={() => window.print()}>
            <Printer size={14} /><span>Cetak Laporan</span>
          </button>
        </div>
      </div>

      {/* KPI dari PostgreSQL View (Fitur 47) */}
      <div className="stats mb">
        <div className="stat">
          <div className="xs muted">Properti Aktif</div>
          <div className="n">{dashViews.kpi?.total_properties || 0}</div>
        </div>
        <div className="stat">
          <div className="xs muted">Kamar Terisi / Total</div>
          <div className="n">{dashViews.kpi?.occupied_rooms || 0} / {dashViews.kpi?.total_rooms || 0}</div>
        </div>
        <div className="stat">
          <div className="xs muted">Total Pendapatan Tagihan</div>
          <div className="n">{rupiah(dashViews.kpi?.total_invoice_revenue || 0)}</div>
        </div>
        <div className="stat">
          <div className="xs muted">Tagihan Sesuai Hak ({txReport.role})</div>
          <div className="n">{rupiah(txReport.summary?.total_amount || 0)}</div>
          <div className="xs muted">{txReport.summary?.count || 0} dokumen</div>
        </div>
      </div>

      {/* Penyaring dinamis aman (Fitur 45, 51, 103) */}
      <form className="card mb no-print" onSubmit={(e) => { e.preventDefault(); loadReports(); }}>
        <div className="row gap-s mb-sm"><Filter size={16} className="muted" /><h3>Penyaring Laporan Dinamis</h3></div>
        <div className="grid3" style={{ gap: 10 }}>
          <div className="field"><label>Dari Tanggal</label><input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></div>
          <div className="field"><label>Sampai Tanggal</label><input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></div>
          <div className="field">
            <label>Kategori</label>
            <select value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
              <option value="">Semua Kategori</option>
              <option value="kos">Kos</option>
              <option value="kontrakan">Kontrakan</option>
              <option value="umum">Umum</option>
            </select>
          </div>
          <div className="field">
            <label>Status</label>
            <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="">Semua Status</option>
              <option value="draft">Draft</option>
              <option value="submitted">Submitted</option>
              <option value="approved">Approved</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          <div className="field">
            <label>Urutkan Berdasarkan</label>
            <select value={filters.sort_by} onChange={(e) => setFilters({ ...filters, sort_by: e.target.value })}>
              <option value="doc_date">Tanggal Dokumen</option>
              <option value="total_amount">Total Nominal</option>
              <option value="invoice_number">Nomor Dokumen</option>
              <option value="status">Status</option>
            </select>
          </div>
          <div className="field">
            <label>Arah Urutan</label>
            <select value={filters.sort_dir} onChange={(e) => setFilters({ ...filters, sort_dir: e.target.value })}>
              <option value="desc">Terbesar / Terbaru (DESC)</option>
              <option value="asc">Terkecil / Terlama (ASC)</option>
            </select>
          </div>
        </div>
        <button type="submit" className="btn primary sm">Terapkan Penyaring</button>
      </form>

      {/* Grafik Interaktif (Fitur 103) */}
      <div className="card mb">
        <div className="row gap-s mb-sm"><BarChart3 size={16} className="muted" /><h3>Grafik Pendapatan Bulanan (Interaktif)</h3></div>
        <InteractiveBarChart data={dashViews.monthly_chart} />
      </div>

      {/* Laporan Gabungan Beberapa Tabel (Fitur 45 & 53) */}
      <div className="card mb">
        <h3 className="mb-sm">Laporan Transaksi Gabungan ({txReport.rows.length} baris)</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Nomor</th><th>Tanggal</th><th>Properti / Kategori</th><th>Pembuat</th><th>Item</th><th>Status</th><th>Total</th></tr>
            </thead>
            <tbody>
              {txReport.rows.map((r) => (
                <tr key={r.id}>
                  <td className="small"><code>{r.invoice_number}</code></td>
                  <td className="small muted">{tanggal(r.doc_date)}</td>
                  <td className="small"><b>{r.property_name}</b> <span className="xs muted">({r.category})</span></td>
                  <td className="small">{r.creator_name}</td>
                  <td className="small">{r.item_count}</td>
                  <td className="small">{r.status}</td>
                  <td className="small"><b>{rupiah(r.total_amount)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
          {txReport.rows.length === 0 && <div className="empty">Tidak ada transaksi pada rentang filter ini.</div>}
        </div>
      </div>

      <div className="grid2 mb">
        {/* Rekap & Peringkat (Fitur 46) */}
        <div className="card">
          <h3 className="mb-sm">Rekap &amp; Peringkat per Kategori</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Peringkat</th><th>Kategori</th><th>Jumlah</th><th>Rata-rata</th><th>Total</th></tr></thead>
              <tbody>
                {ranking.map((r) => (
                  <tr key={r.category}>
                    <td className="small"><b>#{r.rank_no}</b></td>
                    <td className="small">{r.category}</td>
                    <td className="small">{r.tx_count}</td>
                    <td className="small muted">{rupiah(r.avg_amount)}</td>
                    <td className="small"><b>{rupiah(r.total_amount)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Perbandingan Antarperiode (Fitur 48) */}
        <div className="card">
          <div className="row gap-s mb-sm"><TrendingUp size={16} className="muted" /><h3>Perbandingan Antarperiode</h3></div>
          <form onSubmit={runCompare}>
            <div className="grid2" style={{ gap: 8 }}>
              <div className="field"><label>Periode 1 Mulai</label><input type="date" value={cmpForm.p1_from} onChange={(e) => setCmpForm({ ...cmpForm, p1_from: e.target.value })} /></div>
              <div className="field"><label>Periode 1 Selesai</label><input type="date" value={cmpForm.p1_to} onChange={(e) => setCmpForm({ ...cmpForm, p1_to: e.target.value })} /></div>
              <div className="field"><label>Periode 2 Mulai</label><input type="date" value={cmpForm.p2_from} onChange={(e) => setCmpForm({ ...cmpForm, p2_from: e.target.value })} /></div>
              <div className="field"><label>Periode 2 Selesai</label><input type="date" value={cmpForm.p2_to} onChange={(e) => setCmpForm({ ...cmpForm, p2_to: e.target.value })} /></div>
            </div>
            <button type="submit" className="btn sec sm">Bandingkan</button>
          </form>
          {cmpRes && (
            <div className="mt small">
              <div>Periode 1: <b>{rupiah(cmpRes.period_1.total)}</b> ({cmpRes.period_1.count} dok)</div>
              <div>Periode 2: <b>{rupiah(cmpRes.period_2.total)}</b> ({cmpRes.period_2.count} dok)</div>
              <div>
                Selisih: <b>{rupiah(cmpRes.diff)}</b>{' '}
                ({cmpRes.pct_change !== null ? `${cmpRes.pct_change}%` : cmpRes.zero_base_note})
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Tabel Silang Kategori x Periode (Fitur 49) */}
      <div className="card mb">
        <h3 className="mb-sm">Tabel Silang per Kategori &amp; Periode</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Kategori</th>
                {crosstab.periods.map((p) => <th key={p}>{p}</th>)}
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {crosstab.rows.map((r) => (
                <tr key={r.category}>
                  <td className="small"><b>{r.category}</b></td>
                  {crosstab.periods.map((p) => <td key={p} className="small">{rupiah(r.cells[p] || 0)}</td>)}
                  <td className="small"><b>{rupiah(r.row_total)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
          {crosstab.rows.length === 0 && <div className="empty">Belum ada data tabel silang.</div>}
        </div>
      </div>

      {/* Tabel Ringkasan Cepat Terjadwal (Fitur 50) */}
      <div className="card">
        <div className="row between wrap mb-sm">
          <div>
            <h3>Tabel Ringkasan Bulanan Cepat</h3>
            <p className="xs muted">Membaca tabel pre-agregasi <code>report_monthly_summaries</code> ({summaries.elapsed_ms} ms)</p>
          </div>
          <button type="button" className="btn sec sm no-print" disabled={busy} onClick={refreshSummaries}>
            <RefreshCw size={14} /><span>Perbarui Ringkasan</span>
          </button>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Periode</th><th>Kategori</th><th>Jumlah</th><th>Rata-rata</th><th>Total</th></tr></thead>
            <tbody>
              {(summaries.rows || []).map((s) => (
                <tr key={`${s.period_ym}-${s.category}`}>
                  <td className="small"><b>{s.period_ym}</b></td>
                  <td className="small">{s.category}</td>
                  <td className="small">{s.tx_count}</td>
                  <td className="small muted">{rupiah(s.avg_amount)}</td>
                  <td className="small"><b>{rupiah(s.total_amount)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
          {(summaries.rows || []).length === 0 && <div className="empty">Klik Perbarui Ringkasan untuk mengisi tabel ringkasan.</div>}
        </div>
      </div>
    </>
  );
}
