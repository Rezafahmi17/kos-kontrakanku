'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApp } from '@/components/Providers';
import { waktu } from '@/lib/format';
import { Sparkles, Send, Database, Search, FileText, CheckCircle2, XCircle, BarChart2 } from 'lucide-react';

export default function AsistenAiPage() {
  const { user, toast } = useApp();
  const [tab, setTab] = useState('ask');
  const [busy, setBusy] = useState(false);

  const [question, setQuestion] = useState('');
  const [askRes, setAskRes] = useState(null);

  const [sqlQ, setSqlQ] = useState('');
  const [sqlRes, setSqlRes] = useState(null);
  const [semQ, setSemQ] = useState('');
  const [semRes, setSemRes] = useState(null);

  const [sumForm, setSumForm] = useState({ doc_type: 'report', doc_id: 'lap-1', title: 'Laporan Hunian', content: '' });
  const [sumRes, setSumRes] = useState(null);
  const [clsText, setClsText] = useState('');
  const [labelReport, setLabelReport] = useState({ total_classified: 0, acceptance_rate_pct: 0, recent: [] });

  const [usage, setUsage] = useState({ daily_by_user: [], recent_calls: [] });
  const [pendingActions, setPendingActions] = useState([]);
  const [evalData, setEvalData] = useState({ documented_cases: 0, comparison: null, runs: [] });

  const isManager = ['super_admin', 'tenant'].includes(user?.role);

  const loadGovernance = async () => {
    try {
      const [u, lr, ev] = await Promise.all([
        api('/ai/usage-report'),
        api('/ai/labels/report'),
        api('/ai/eval/compare'),
      ]);
      setUsage(u || { daily_by_user: [], recent_calls: [] });
      setLabelReport(lr || { total_classified: 0, acceptance_rate_pct: 0, recent: [] });
      setEvalData(ev || { documented_cases: 0, comparison: null, runs: [] });
      if (isManager) {
        const pa = await api('/ai/pending-actions');
        setPendingActions(pa || []);
      }
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  useEffect(() => {
    loadGovernance();
  }, [user?.role]);

  const sendAsk = async (e) => {
    e.preventDefault();
    if (!question.trim()) return;
    setBusy(true);
    try {
      const d = await api('/ai/ask', { method: 'POST', body: { question } });
      setAskRes(d);
      await loadGovernance();
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const runTextToSql = async (e) => {
    e.preventDefault();
    if (!sqlQ.trim()) return;
    setBusy(true);
    try {
      const d = await api('/ai/text-to-sql', { method: 'POST', body: { question: sqlQ } });
      setSqlRes(d);
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const runSemanticSearch = async (e) => {
    e.preventDefault();
    if (!semQ.trim()) return;
    setBusy(true);
    try {
      const d = await api(`/ai/semantic/search?q=${encodeURIComponent(semQ)}`);
      setSemRes(d);
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const runSummarize = async (e) => {
    e.preventDefault();
    if (!sumForm.content.trim()) return toast('Isi teks dokumen dulu', 'bad');
    setBusy(true);
    try {
      const d = await api('/ai/summarize', { method: 'POST', body: sumForm });
      setSumRes(d);
      toast(d.reused ? 'Menggunakan ringkasan tersimpan (dokumen belum berubah)' : 'Ringkasan baru dibuat');
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const flagSummary = async (id) => {
    try {
      const d = await api(`/ai/summaries/${id}/flag`, { method: 'POST', body: { note: 'Ditandai kurang tepat dari antarmuka' } });
      setSumRes((prev) => (prev ? { ...prev, summary: d.summary } : prev));
      toast('Ringkasan ditandai kurang tepat');
    } catch (err) {
      toast(err.message, 'bad');
    }
  };

  const runClassify = async (e) => {
    e.preventDefault();
    if (!clsText.trim()) return;
    setBusy(true);
    try {
      await api('/ai/classify', { method: 'POST', body: { text: clsText } });
      setClsText('');
      toast('Usulan kategori & sentimen berhasil dibuat');
      await loadGovernance();
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const reviewLabel = async (item, accept) => {
    try {
      await api(`/ai/labels/${item.id}/review`, {
        method: 'POST',
        body: accept
          ? { final_category: item.suggested_category, final_sentiment: item.suggested_sentiment }
          : { final_category: 'umum', final_sentiment: 'netral' },
      });
      toast(accept ? 'Usulan AI diterima' : 'Label dikoreksi oleh petugas');
      await loadGovernance();
    } catch (err) {
      toast(err.message, 'bad');
    }
  };

  const decideAction = async (id, decision) => {
    const reason = decision === 'approved' ? 'Disetujui petugas setelah verifikasi' : 'Ditolak oleh petugas';
    try {
      await api(`/ai/pending-actions/${id}/decide`, { method: 'POST', body: { decision, reason } });
      toast(`Usulan #${id} ${decision === 'approved' ? 'disetujui & dijalankan' : 'ditolak'}`);
      await loadGovernance();
    } catch (err) {
      toast(err.message, 'bad');
    }
  };

  const runEval = async () => {
    setBusy(true);
    try {
      const d = await api('/ai/eval/run', { method: 'POST', body: { version_label: 'simkos-nlp-v1.1' } });
      toast(`Evaluasi selesai: ${d.passed_cases}/${d.total_cases} lulus (${d.avg_score}%)`);
      await loadGovernance();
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
          <h1>Asisten &amp; Tata Kelola AI</h1>
          <p className="muted small">Tanya jawab terbatas hak akses, penyamaran PII, Teks-ke-SQL aman, pencarian semantik, dan evaluasi mutu</p>
        </div>
      </div>

      <div className="tabs mb">
        <button type="button" className={tab === 'ask' ? 'on' : ''} onClick={() => setTab('ask')}>Tanya Jawab</button>
        <button type="button" className={tab === 'query' ? 'on' : ''} onClick={() => setTab('query')}>Teks ke SQL &amp; Semantik</button>
        <button type="button" className={tab === 'doc' ? 'on' : ''} onClick={() => setTab('doc')}>Ringkas &amp; Label</button>
        <button type="button" className={tab === 'gov' ? 'on' : ''} onClick={() => setTab('gov')}>Biaya, Persetujuan &amp; Evaluasi</button>
      </div>

      {tab === 'ask' && (
        <div className="card">
          <div className="row gap-s mb-sm"><Sparkles size={16} className="muted" /><h3>Asisten Konteks Data Pribadi</h3></div>
          <p className="xs muted mb-sm">Data sensitif (NIK, HP, email, nama) otomatis disamarkan sebelum diproses, lalu dipulihkan pada jawaban akhir dengan rujukan sumber.</p>
          <form className="row gap-s wrap mb-sm" onSubmit={sendAsk}>
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Tanyakan tagihan saya, denda keterlambatan, atau ringkasan hunian..."
              style={{ flex: 1, minWidth: 240 }}
            />
            <button type="submit" className="btn primary sm" disabled={busy}><Send size={14} /><span>Kirim</span></button>
          </form>

          {askRes && (
            <div style={{ padding: 14, borderRadius: 12, background: '#f8fafc', border: '1px solid var(--border)' }}>
              <div className="small" style={{ lineHeight: 1.6 }}>{askRes.answer}</div>
              {askRes.masked_fields_count > 0 && (
                <div className="xs muted mt-sm">Prompt tercatat tersamar: <code>{askRes.prompt_masked_logged}</code></div>
              )}
              {askRes.citations?.length > 0 && (
                <div className="xs muted mt-sm">
                  Rujukan data: {askRes.citations.map((c) => `${c.table}#${c.id} (${c.label})`).join(' · ')}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'query' && (
        <div className="grid2">
          <div className="card">
            <div className="row gap-s mb-sm"><Database size={16} className="muted" /><h3>Teks ke SQL Baca-Saja (View Aman)</h3></div>
            <form className="row gap-s mb-sm" onSubmit={runTextToSql}>
              <input value={sqlQ} onChange={(e) => setSqlQ(e.target.value)} placeholder="Mis. tampilkan peringkat properti tertinggi" style={{ flex: 1 }} />
              <button type="submit" className="btn primary sm" disabled={busy}>Jalankan</button>
            </form>
            {sqlRes && (
              <div>
                <div className="xs muted mb-sm">SQL tervalidasi: <code>{sqlRes.sql}</code></div>
                <div className="xs muted">Jumlah baris: <b>{sqlRes.row_count}</b> (view: {(sqlRes.views_used || []).join(', ')})</div>
              </div>
            )}
          </div>

          <div className="card">
            <div className="row gap-s mb-sm"><Search size={16} className="muted" /><h3>Pencarian Makna (Vektor Semantik)</h3></div>
            <form className="row gap-s mb-sm" onSubmit={runSemanticSearch}>
              <input value={semQ} onChange={(e) => setSemQ(e.target.value)} placeholder="Mis. ruangan terasa gerah / pendingin rusak" style={{ flex: 1 }} />
              <button type="submit" className="btn primary sm" disabled={busy}>Cari</button>
            </form>
            {semRes && (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Dokumen</th><th>Skor Kosinus</th><th>Kata Kunci</th></tr></thead>
                  <tbody>
                    {(semRes.results || []).map((r) => (
                      <tr key={r.id}>
                        <td className="small"><b>{r.title}</b></td>
                        <td className="small">{r.semantic_score}</td>
                        <td className="xs muted">{r.keyword_matched ? 'Cocok' : 'Makna saja'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {semRes.results?.length === 0 && <div className="empty">Belum ada dokumen vektor yang cocok.</div>}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'doc' && (
        <div className="grid2">
          <div className="card">
            <div className="row gap-s mb-sm"><FileText size={16} className="muted" /><h3>Ringkasan Otomatis Dokumen</h3></div>
            <form onSubmit={runSummarize}>
              <div className="field"><label>Judul</label><input value={sumForm.title} onChange={(e) => setSumForm({ ...sumForm, title: e.target.value })} /></div>
              <div className="field"><label>Isi Dokumen</label><textarea rows={4} value={sumForm.content} onChange={(e) => setSumForm({ ...sumForm, content: e.target.value })} placeholder="Tempel teks dokumen panjang di sini..." /></div>
              <button type="submit" className="btn primary sm" disabled={busy}>Buat Ringkasan</button>
            </form>
            {sumRes?.summary && (
              <div className="mt-sm" style={{ padding: 12, borderRadius: 10, background: '#f8fafc', border: '1px solid var(--border)' }}>
                <div className="small">{sumRes.summary.summary_text}</div>
                <div className="row between mt-sm">
                  <span className="xs muted">Model: {sumRes.summary.model_version} · {sumRes.reused ? 'Dari cache hash' : 'Baru'}</span>
                  <button type="button" className="btn sec sm" onClick={() => flagSummary(sumRes.summary.id)}>
                    {sumRes.summary.flagged_inaccurate ? 'Ditandai Kurang Tepat' : 'Tandai Kurang Tepat'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="card">
            <h3 className="mb-sm">Pelabelan Otomatis &amp; Koreksi Manusia</h3>
            <p className="xs muted mb-sm">Tingkat penerimaan usulan AI: <b>{labelReport.acceptance_rate_pct}%</b> ({labelReport.total_classified} data)</p>
            <form className="row gap-s mb-sm" onSubmit={runClassify}>
              <input value={clsText} onChange={(e) => setClsText(e.target.value)} placeholder="Masukkan teks keluhan/ulasan..." style={{ flex: 1 }} />
              <button type="submit" className="btn primary sm" disabled={busy}>Labeli</button>
            </form>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Teks</th><th>Usulan AI</th><th>Final</th>{isManager && <th>Aksi</th>}</tr></thead>
                <tbody>
                  {(labelReport.recent || []).slice(0, 8).map((l) => (
                    <tr key={l.id}>
                      <td className="xs">{String(l.source_text).slice(0, 40)}</td>
                      <td className="xs">{l.suggested_category} / {l.suggested_sentiment}</td>
                      <td className="xs">{l.final_category ? `${l.final_category} / ${l.final_sentiment}` : 'Belum ditinjau'}</td>
                      {isManager && (
                        <td>
                          {!l.reviewed_by && (
                            <div className="row gap-s">
                              <button type="button" className="btn sec sm" onClick={() => reviewLabel(l, true)}>Terima</button>
                              <button type="button" className="btn sec sm" onClick={() => reviewLabel(l, false)}>Koreksi</button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'gov' && (
        <>
          <div className="card mb">
            <div className="row between wrap mb-sm">
              <div className="row gap-s"><BarChart2 size={16} className="muted" /><h3>Evaluasi Mutu Jawaban ({evalData.documented_cases} Soal Uji)</h3></div>
              {isManager && <button type="button" className="btn primary sm" disabled={busy} onClick={runEval}>Jalankan Uji Mutu</button>}
            </div>
            {evalData.comparison && (
              <div className="small mb-sm">
                Perbandingan: <b>{evalData.comparison.previous_version}</b> ({evalData.comparison.previous_score}%) → <b>{evalData.comparison.latest_version}</b> ({evalData.comparison.latest_score}%) · Selisih: <b>{evalData.comparison.delta_score >= 0 ? '+' : ''}{evalData.comparison.delta_score}%</b> ({evalData.comparison.trend})
              </div>
            )}
            <div className="table-wrap">
              <table>
                <thead><tr><th>Versi</th><th>Lulus / Total</th><th>Skor Rata-rata</th><th>Waktu</th></tr></thead>
                <tbody>
                  {(evalData.runs || []).map((r) => (
                    <tr key={r.id}>
                      <td className="small"><b>{r.version_label}</b></td>
                      <td className="small">{r.passed_cases} / {r.total_cases}</td>
                      <td className="small"><b>{r.avg_score}%</b></td>
                      <td className="xs muted">{waktu(r.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(evalData.runs || []).length === 0 && <div className="empty">Belum ada riwayat evaluasi mutu.</div>}
            </div>
          </div>

          {isManager && (
            <div className="card mb">
              <h3 className="mb-sm">Persetujuan Manusia untuk Keluaran Berisiko</h3>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Aksi</th><th>Target</th><th>Alasan AI</th><th>Status</th><th>Keputusan</th></tr></thead>
                  <tbody>
                    {pendingActions.map((p) => (
                      <tr key={p.id}>
                        <td className="small"><b>{p.action_type}</b></td>
                        <td className="xs">{p.target_table} #{p.target_id}</td>
                        <td className="xs muted">{p.ai_rationale}</td>
                        <td className="small">{p.status}</td>
                        <td>
                          {p.status === 'pending' ? (
                            <div className="row gap-s">
                              <button type="button" className="btn primary sm" onClick={() => decideAction(p.id, 'approved')}><CheckCircle2 size={13} /><span>Setujui</span></button>
                              <button type="button" className="btn sec sm" onClick={() => decideAction(p.id, 'rejected')}><XCircle size={13} /><span>Tolak</span></button>
                            </div>
                          ) : (
                            <span className="xs muted">{p.decision_reason}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {pendingActions.length === 0 && <div className="empty">Tidak ada usulan tindakan berisiko yang menunggu.</div>}
              </div>
            </div>
          )}

          <div className="card">
            <h3 className="mb-sm">Laporan Biaya &amp; Pemakaian AI per Pengguna per Hari</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Tanggal</th><th>Pengguna</th><th>Panggilan</th><th>Token</th><th>Perkiraan Biaya (USD)</th></tr></thead>
                <tbody>
                  {(usage.daily_by_user || []).map((u, idx) => (
                    <tr key={`${u.user_id}-${u.usage_date}-${idx}`}>
                      <td className="xs">{String(u.usage_date).slice(0, 10)}</td>
                      <td className="small">{u.user_name}</td>
                      <td className="small">{u.total_calls} ({u.success_calls} sukses)</td>
                      <td className="small">{u.total_tokens}</td>
                      <td className="small"><b>${Number(u.total_cost_usd).toFixed(6)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(usage.daily_by_user || []).length === 0 && <div className="empty">Belum ada log pemanggilan AI.</div>}
            </div>
          </div>
        </>
      )}
    </>
  );
}
