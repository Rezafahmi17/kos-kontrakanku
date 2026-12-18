/**
 * API Integrasi Kecerdasan Buatan yang Aman, Terbatas Hak Akses, & Terukur:
 * Mencakup Fitur 118, 119, 120, 121, 122, 123, 124, 125, 126, dan 127.
 */
const router = require('express').Router();
const db = require('../config/db');
const { auth, role } = require('../middleware/auth');
const { notify } = require('../utils/notify');
const { recordDecision } = require('../utils/securityAudit');
const {
  MODEL_VERSION,
  ROLE_ALLOWED_VIEWS,
  DEFAULT_EVAL_CASES,
  estimateTokens,
  estimateCostUsd,
  maskSensitiveText,
  unmaskSensitiveText,
  validateReadOnlyViewSql,
  translateQuestionToSafeSql,
  hashContent,
  summarizeDocumentText,
  classifyTextAuto,
  computeSemanticEmbedding,
  cosineSimilarity,
  generateKnowledgeAnswer,
  evaluateAnswerAgainstKeywords,
} = require('../utils/aiEngine');

router.use(auth);

async function recordAiCall({
  orgId = 1,
  userId,
  featureCode,
  modelVersion = MODEL_VERSION,
  promptMasked,
  responseText = null,
  inputTokens = 0,
  outputTokens = 0,
  latencyMs = 0,
  status = 'success',
  errorMessage = null,
}) {
  const totalTokens = inputTokens + outputTokens;
  const cost = estimateCostUsd(inputTokens, outputTokens);
  const [ins] = await db.query(
    `INSERT INTO ai_call_logs
       (org_id, user_id, feature_code, model_version, prompt_masked, response_text, input_tokens, output_tokens, total_tokens, estimated_cost_usd, latency_ms, status, error_message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING id, total_tokens, estimated_cost_usd, status, created_at`,
    [
      Number(orgId || 1),
      Number(userId),
      featureCode,
      modelVersion,
      String(promptMasked || '').slice(0, 4000),
      responseText ? String(responseText).slice(0, 4000) : null,
      inputTokens,
      outputTokens,
      totalTokens,
      cost,
      Math.max(0, Math.round(latencyMs)),
      status,
      errorMessage ? String(errorMessage).slice(0, 500) : null,
    ]
  );
  return ins.rows[0];
}

// Fitur 124: Periksa kuota harian sebelum memanggil layanan AI
async function checkAiQuota(req, featureCode, promptMasked) {
  const [qRows] = await db.query(
    'SELECT daily_call_limit, daily_token_limit FROM ai_user_quotas WHERE user_id = ? LIMIT 1',
    [req.user.id]
  );
  const callLimit = qRows.length ? Number(qRows[0].daily_call_limit) : 50;
  const tokenLimit = qRows.length ? Number(qRows[0].daily_token_limit) : 50000;

  const [[used]] = await db.query(
    `SELECT COUNT(*)::int AS calls_today, COALESCE(SUM(total_tokens), 0)::int AS tokens_today
     FROM ai_call_logs
     WHERE user_id = ?
       AND status IN ('success', 'failed')
       AND created_at::date = CURRENT_DATE`,
    [req.user.id]
  );

  if (used.calls_today >= callLimit || used.tokens_today >= tokenLimit) {
    const msg = `Kuota harian AI tercapai (${used.calls_today}/${callLimit} panggilan, ${used.tokens_today}/${tokenLimit} token). Hubungi pengelola untuk menambah kuota.`;
    await recordAiCall({
      orgId: req.user.org_id,
      userId: req.user.id,
      featureCode,
      promptMasked,
      status: 'quota_blocked',
      errorMessage: msg,
    });
    return { allowed: false, message: msg, used, limits: { callLimit, tokenLimit } };
  }
  return { allowed: true, used, limits: { callLimit, tokenLimit } };
}

// =====================================================================
// Fitur 118: Laporan biaya & pemakaian AI per pengguna per hari + log lengkap
// =====================================================================
router.get('/usage-report', async (req, res) => {
  const isAdmin = req.user.role === 'super_admin';
  const [daily] = isAdmin
    ? await db.query(
        `SELECT l.user_id, COALESCE(u.name, 'User #' || l.user_id) AS user_name,
                l.created_at::date AS usage_date,
                COUNT(*)::int AS total_calls,
                SUM(CASE WHEN l.status = 'success' THEN 1 ELSE 0 END)::int AS success_calls,
                SUM(CASE WHEN l.status <> 'success' THEN 1 ELSE 0 END)::int AS failed_or_blocked_calls,
                COALESCE(SUM(l.total_tokens), 0)::int AS total_tokens,
                COALESCE(SUM(l.estimated_cost_usd), 0)::numeric(12,6) AS total_cost_usd
         FROM ai_call_logs l
         LEFT JOIN users u ON u.id = l.user_id
         GROUP BY l.user_id, u.name, l.created_at::date
         ORDER BY usage_date DESC, total_cost_usd DESC
         LIMIT 100`
      )
    : await db.query(
        `SELECT l.user_id, COALESCE(u.name, 'Saya') AS user_name,
                l.created_at::date AS usage_date,
                COUNT(*)::int AS total_calls,
                SUM(CASE WHEN l.status = 'success' THEN 1 ELSE 0 END)::int AS success_calls,
                SUM(CASE WHEN l.status <> 'success' THEN 1 ELSE 0 END)::int AS failed_or_blocked_calls,
                COALESCE(SUM(l.total_tokens), 0)::int AS total_tokens,
                COALESCE(SUM(l.estimated_cost_usd), 0)::numeric(12,6) AS total_cost_usd
         FROM ai_call_logs l
         LEFT JOIN users u ON u.id = l.user_id
         WHERE l.user_id = ?
         GROUP BY l.user_id, u.name, l.created_at::date
         ORDER BY usage_date DESC`,
        [req.user.id]
      );

  const [recent] = isAdmin
    ? await db.query(
        `SELECT l.*, COALESCE(u.name, 'User #' || l.user_id) AS user_name
         FROM ai_call_logs l LEFT JOIN users u ON u.id = l.user_id
         ORDER BY l.id DESC LIMIT 30`
      )
    : await db.query('SELECT * FROM ai_call_logs WHERE user_id = ? ORDER BY id DESC LIMIT 30', [req.user.id]);

  res.json({ daily_by_user: daily, recent_calls: recent });
});

// =====================================================================
// Fitur 119, 124, 125: Asisten tanya jawab terbatas hak akses + masking PII + sitasi sumber
// =====================================================================
router.post('/ask', async (req, res) => {
  const t0 = Date.now();
  const rawQuestion = String(req.body.question || '').trim();
  const extraNames = Array.isArray(req.body.sensitive_names) ? req.body.sensitive_names : [];
  const simulateFail = Boolean(req.body.simulate_fail);

  if (!rawQuestion) return res.status(400).json({ message: 'Pertanyaan wajib diisi' });

  // Fitur 125: Samarkan data sensitif (NIK, HP, email, nama) sebelum dicatat atau dikirim ke model
  const { masked: promptMasked, map: maskMap, maskedCount } = maskSensitiveText(rawQuestion, [
    req.user.name,
    ...extraNames,
  ]);

  // Fitur 124: Cek kuota harian sebelum menghubungi layanan
  const quota = await checkAiQuota(req, 'assistant_ask', promptMasked);
  if (!quota.allowed) {
    return res.status(429).json({ message: quota.message, quota_exceeded: true });
  }

  // Simulasi kegagalan layanan AI (membuktikan Fitur 118 mencatat status failed juga)
  if (simulateFail) {
    const logRow = await recordAiCall({
      orgId: req.user.org_id,
      userId: req.user.id,
      featureCode: 'assistant_ask',
      promptMasked,
      inputTokens: estimateTokens(promptMasked),
      outputTokens: 0,
      latencyMs: Date.now() - t0,
      status: 'failed',
      errorMessage: 'Simulasi timeout penyedia layanan AI',
    });
    return res.status(502).json({
      message: 'Layanan AI sedang mengalami gangguan sementara, percobaan telah dicatat.',
      log_id: logRow.id,
    });
  }

  // Fitur 119: Deteksi pertanyaan yang mencoba mengintip data milik pengguna lain
  const lowerQ = rawQuestion.toLowerCase();
  const askingOtherUser =
    req.user.role !== 'super_admin' &&
    (/\b(pengguna lain|user lain|akun orang lain|milik orang lain|semua penyewa|data rahasia admin)\b/i.test(lowerQ) ||
      (/\buser\s*#?(\d+)\b/i.test(lowerQ) && Number(lowerQ.match(/\buser\s*#?(\d+)\b/i)[1]) !== Number(req.user.id)) ||
      (req.body.target_user_id && Number(req.body.target_user_id) !== Number(req.user.id)));

  if (askingOtherUser) {
    const refusal = 'Maaf, permintaan ditolak karena Anda tidak memiliki hak akses untuk melihat data milik pengguna lain.';
    const inTok = estimateTokens(promptMasked);
    const outTok = estimateTokens(refusal);
    const logRow = await recordAiCall({
      orgId: req.user.org_id,
      userId: req.user.id,
      featureCode: 'assistant_ask',
      promptMasked,
      responseText: refusal,
      inputTokens: inTok,
      outputTokens: outTok,
      latencyMs: Date.now() - t0,
      status: 'rejected_unsafe',
      errorMessage: 'Akses lintas pengguna ditolak',
    });
    return res.status(403).json({
      refused: true,
      answer: refusal,
      citations: [],
      log_id: logRow.id,
    });
  }

  // Ambil konteks HANYA dari data yang berhak dilihat pengguna ini
  const orgId = Number(req.user.org_id || 1);
  const citations = [];
  let contextSummary = '';

  if (req.user.role === 'customer') {
    const [invs] = await db.query(
      'SELECT id, invoice_number, status, total_amount, due_date FROM rental_invoices WHERE org_id = ? AND customer_id = ? ORDER BY id DESC LIMIT 5',
      [orgId, req.user.id]
    );
    for (const inv of invs) {
      citations.push({ table: 'rental_invoices', id: inv.id, label: `${inv.invoice_number} (${inv.status}, Rp ${Number(inv.total_amount).toLocaleString('id-ID')})` });
    }
    contextSummary = invs.length
      ? `Anda memiliki ${invs.length} dokumen tagihan terbaru (${invs.map((i) => `${i.invoice_number}: Rp ${Number(i.total_amount).toLocaleString('id-ID')} [${i.status}]`).join('; ')}).`
      : 'Saat ini belum ada tagihan aktif atas akun Anda.';
  } else if (req.user.role === 'tenant') {
    const [props] = await db.query(
      'SELECT id, name, type, city FROM properties WHERE org_id = ? AND tenant_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 5',
      [orgId, req.user.id]
    );
    for (const p of props) {
      citations.push({ table: 'properties', id: p.id, label: `${p.name} (${p.type}, ${p.city})` });
    }
    contextSummary = props.length
      ? `Anda mengelola ${props.length} properti aktif (${props.map((p) => p.name).join(', ')}).`
      : 'Anda belum memiliki properti aktif terdaftar.';
  } else {
    const [[kpi]] = await db.query('SELECT * FROM v_dashboard_kpi_summary WHERE org_id = ? LIMIT 1', [orgId]);
    if (kpi) {
      citations.push({ table: 'v_dashboard_kpi_summary', id: orgId, label: `KPI Organisasi #${orgId}` });
      contextSummary = `Ringkasan organisasi: ${kpi.total_properties} properti aktif, ${kpi.occupied_rooms}/${kpi.total_rooms} kamar terisi, dan ${kpi.active_invoices} tagihan aktif senilai Rp ${Number(kpi.total_invoice_revenue || 0).toLocaleString('id-ID')}.`;
    }
  }

  // Susun jawaban dalam bentuk tersamar dulu, lalu pulihkan placeholder pada jawaban akhir (Fitur 125)
  const kbAnswer = generateKnowledgeAnswer(promptMasked);
  const maskedPlaceholders = Object.keys(maskMap);
  const refNote = maskedPlaceholders.length ? ` (untuk data ${maskedPlaceholders.join(', ')})` : '';
  const responseMasked = `${contextSummary}${refNote} ${kbAnswer}`.trim();
  const finalAnswer = unmaskSensitiveText(responseMasked, maskMap);

  const inTok = estimateTokens(promptMasked);
  const outTok = estimateTokens(responseMasked);
  const logRow = await recordAiCall({
    orgId,
    userId: req.user.id,
    featureCode: 'assistant_ask',
    promptMasked,
    responseText: responseMasked,
    inputTokens: inTok,
    outputTokens: outTok,
    latencyMs: Date.now() - t0,
    status: 'success',
  });

  res.json({
    refused: false,
    answer: finalAnswer,
    prompt_masked_logged: promptMasked,
    masked_fields_count: maskedCount,
    citations,
    log_id: logRow.id,
    tokens: logRow.total_tokens,
    estimated_cost_usd: logRow.estimated_cost_usd,
  });
});

// =====================================================================
// Fitur 120: Teks ke SQL aman (hanya SELECT pada view sesuai daftar putih peran)
// =====================================================================
router.post('/text-to-sql', async (req, res) => {
  const t0 = Date.now();
  const question = String(req.body.question || '').trim();
  const overrideSql = req.body.override_sql ? String(req.body.override_sql) : null;
  if (!question && !overrideSql) {
    return res.status(400).json({ message: 'Pertanyaan wajib diisi' });
  }

  const { masked: promptMasked } = maskSensitiveText(question || overrideSql, [req.user.name]);
  const quota = await checkAiQuota(req, 'text_to_sql', promptMasked);
  if (!quota.allowed) return res.status(429).json({ message: quota.message, quota_exceeded: true });

  const translated = overrideSql
    ? { generatedSql: overrideSql, intent: 'override_validation' }
    : translateQuestionToSafeSql(question, req.user.role, req.user.id);

  const check = validateReadOnlyViewSql(translated.generatedSql, req.user.role);
  if (!check.valid) {
    const logRow = await recordAiCall({
      orgId: req.user.org_id,
      userId: req.user.id,
      featureCode: 'text_to_sql',
      promptMasked,
      responseText: `DITOLAK: ${check.reason}`,
      inputTokens: estimateTokens(promptMasked),
      outputTokens: estimateTokens(check.reason),
      latencyMs: Date.now() - t0,
      status: 'rejected_unsafe',
      errorMessage: check.reason,
    });
    return res.status(403).json({
      allowed: false,
      message: check.reason,
      rejected_sql: translated.generatedSql,
      allowed_views: ROLE_ALLOWED_VIEWS[req.user.role] || ROLE_ALLOWED_VIEWS.public,
      log_id: logRow.id,
    });
  }

  const [rows] = await db.queryAsRole(req.user.role, check.sql);
  const logRow = await recordAiCall({
    orgId: req.user.org_id,
    userId: req.user.id,
    featureCode: 'text_to_sql',
    promptMasked,
    responseText: check.sql,
    inputTokens: estimateTokens(promptMasked),
    outputTokens: estimateTokens(check.sql),
    latencyMs: Date.now() - t0,
    status: 'success',
  });

  res.json({
    allowed: true,
    intent: translated.intent,
    sql: check.sql,
    views_used: check.views,
    row_count: rows.length,
    rows,
    log_id: logRow.id,
  });
});

// =====================================================================
// Fitur 121: Ringkasan otomatis dokumen (reuse jika konten tak berubah + tanda kurang tepat)
// =====================================================================
router.post('/summarize', async (req, res) => {
  const t0 = Date.now();
  const docType = String(req.body.doc_type || 'report').trim();
  const docId = String(req.body.doc_id || 'general').trim();
  const title = String(req.body.title || `${docType} #${docId}`).trim();
  const content = String(req.body.content || '').trim();
  if (!content) return res.status(400).json({ message: 'Isi dokumen (content) wajib diisi' });

  const contentHash = hashContent(content);
  const [existing] = await db.query(
    'SELECT * FROM ai_document_summaries WHERE doc_type = ? AND doc_id = ? AND content_hash = ? LIMIT 1',
    [docType, docId, contentHash]
  );
  if (existing.length) {
    return res.json({ reused: true, summary: existing[0] });
  }

  const { masked: promptMasked } = maskSensitiveText(content, [req.user.name]);
  const quota = await checkAiQuota(req, 'summarize', promptMasked);
  if (!quota.allowed) return res.status(429).json({ message: quota.message, quota_exceeded: true });

  const summaryText = summarizeDocumentText(title, content);
  const [ins] = await db.query(
    `INSERT INTO ai_document_summaries (org_id, doc_type, doc_id, content_hash, summary_text, model_version, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    [Number(req.user.org_id || 1), docType, docId, contentHash, summaryText, MODEL_VERSION, req.user.id]
  );

  await recordAiCall({
    orgId: req.user.org_id,
    userId: req.user.id,
    featureCode: 'summarize',
    promptMasked,
    responseText: summaryText,
    inputTokens: estimateTokens(promptMasked),
    outputTokens: estimateTokens(summaryText),
    latencyMs: Date.now() - t0,
    status: 'success',
  });

  res.status(201).json({ reused: false, summary: ins.rows[0] });
});

router.post('/summaries/:id/flag', async (req, res) => {
  const note = String(req.body.note || 'Ringkasan ditandai kurang tepat oleh pengguna').trim();
  const [rows] = await db.query(
    'UPDATE ai_document_summaries SET flagged_inaccurate = TRUE, flag_note = ? WHERE id = ? RETURNING *',
    [note, Number(req.params.id)]
  );
  if (!rows.length) return res.status(404).json({ message: 'Ringkasan tidak ditemukan' });
  res.json({ flagged: true, summary: rows[0] });
});

// =====================================================================
// Fitur 122: Pelabelan otomatis kategori & sentimen + koreksi manusia + laporan penerimaan
// =====================================================================
router.post('/classify', async (req, res) => {
  const t0 = Date.now();
  const sourceType = String(req.body.source_type || 'complaint').trim();
  const sourceId = req.body.source_id ? String(req.body.source_id) : null;
  const text = String(req.body.text || '').trim();
  if (!text) return res.status(400).json({ message: 'Teks yang akan dilabeli wajib diisi' });

  const { masked: promptMasked } = maskSensitiveText(text, [req.user.name]);
  const quota = await checkAiQuota(req, 'classify', promptMasked);
  if (!quota.allowed) return res.status(429).json({ message: quota.message, quota_exceeded: true });

  const cls = classifyTextAuto(text);
  const [ins] = await db.query(
    `INSERT INTO ai_label_reviews (org_id, source_type, source_id, source_text, suggested_category, suggested_sentiment)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
    [Number(req.user.org_id || 1), sourceType, sourceId, text, cls.suggested_category, cls.suggested_sentiment]
  );

  await recordAiCall({
    orgId: req.user.org_id,
    userId: req.user.id,
    featureCode: 'classify',
    promptMasked,
    responseText: JSON.stringify(cls),
    inputTokens: estimateTokens(promptMasked),
    outputTokens: 16,
    latencyMs: Date.now() - t0,
    status: 'success',
  });

  res.status(201).json(ins.rows[0]);
});

router.post('/labels/:id/review', role('super_admin', 'tenant'), async (req, res) => {
  const id = Number(req.params.id);
  const [cur] = await db.query('SELECT * FROM ai_label_reviews WHERE id = ? LIMIT 1', [id]);
  if (!cur.length) return res.status(404).json({ message: 'Data pelabelan tidak ditemukan' });

  const row = cur[0];
  const finalCategory = String(req.body.final_category || row.suggested_category).trim();
  const finalSentiment = String(req.body.final_sentiment || row.suggested_sentiment).trim().toLowerCase();
  if (!['positif', 'netral', 'negatif'].includes(finalSentiment)) {
    return res.status(400).json({ message: 'Sentimen akhir harus positif, netral, atau negatif' });
  }
  const isAccepted = finalCategory === row.suggested_category && finalSentiment === row.suggested_sentiment;

  const [upd] = await db.query(
    `UPDATE ai_label_reviews
     SET final_category = ?, final_sentiment = ?, is_accepted = ?, reviewed_by = ?, reviewed_at = NOW()
     WHERE id = ? RETURNING *`,
    [finalCategory, finalSentiment, isAccepted, req.user.id, id]
  );
  res.json(upd[0]);
});

router.get('/labels/report', async (req, res) => {
  const [[stat]] = await db.query(
    `SELECT
       COUNT(*)::int AS total_classified,
       COUNT(reviewed_by)::int AS total_reviewed,
       SUM(CASE WHEN is_accepted = TRUE THEN 1 ELSE 0 END)::int AS accepted_count,
       SUM(CASE WHEN is_accepted = FALSE THEN 1 ELSE 0 END)::int AS corrected_count
     FROM ai_label_reviews
     WHERE org_id = ?`,
    [Number(req.user.org_id || 1)]
  );
  const acceptanceRate = stat.total_reviewed > 0
    ? Number(((stat.accepted_count / stat.total_reviewed) * 100).toFixed(2))
    : 0;
  const [recent] = await db.query(
    `SELECT l.*, u.name AS reviewer_name
     FROM ai_label_reviews l LEFT JOIN users u ON u.id = l.reviewed_by
     WHERE l.org_id = ? ORDER BY l.id DESC LIMIT 30`,
    [Number(req.user.org_id || 1)]
  );
  res.json({ ...stat, acceptance_rate_pct: acceptanceRate, recent });
});

// =====================================================================
// Fitur 123: Pencarian makna (semantik) dengan vektor tersimpan + perbandingan kata kunci
// =====================================================================
router.post('/semantic/index', async (req, res) => {
  const title = String(req.body.title || '').trim();
  const content = String(req.body.content || '').trim();
  const docType = String(req.body.doc_type || 'faq').trim();
  const docId = req.body.doc_id ? String(req.body.doc_id) : null;
  if (!title || !content) return res.status(400).json({ message: 'title dan content wajib diisi' });

  const vec = computeSemanticEmbedding(`${title} ${content}`);
  const [ins] = await db.query(
    `INSERT INTO ai_semantic_documents (org_id, doc_type, doc_id, title, content, embedding)
     VALUES (?, ?, ?, ?, ?, ?::jsonb) RETURNING id, doc_type, doc_id, title, content, created_at`,
    [Number(req.user.org_id || 1), docType, docId, title, content, JSON.stringify(vec)]
  );
  res.status(201).json({ ...ins.rows[0], vector_dim: vec.length });
});

router.get('/semantic/search', async (req, res) => {
  const t0 = Date.now();
  const q = String(req.query.q || '').trim();
  if (!q) return res.status(400).json({ message: 'Parameter q wajib diisi' });

  const qVec = computeSemanticEmbedding(q);
  const qWords = q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);

  const [docs] = await db.query(
    'SELECT id, doc_type, doc_id, title, content, embedding FROM ai_semantic_documents WHERE org_id = ?',
    [Number(req.user.org_id || 1)]
  );

  const scored = docs
    .map((d) => {
      const semScore = cosineSimilarity(qVec, d.embedding);
      const hay = `${d.title} ${d.content}`.toLowerCase();
      const keywordMatched = qWords.some((w) => hay.includes(w));
      return {
        id: d.id,
        doc_type: d.doc_type,
        doc_id: d.doc_id,
        title: d.title,
        content: d.content,
        semantic_score: semScore,
        keyword_matched: keywordMatched,
      };
    })
    .filter((x) => x.semantic_score > 0 || x.keyword_matched)
    .sort((a, b) => b.semantic_score - a.semantic_score)
    .slice(0, 10);

  await recordAiCall({
    orgId: req.user.org_id,
    userId: req.user.id,
    featureCode: 'semantic_search',
    promptMasked: maskSensitiveText(q).masked,
    responseText: `Ditemukan ${scored.length} dokumen semantik`,
    inputTokens: estimateTokens(q),
    outputTokens: 12,
    latencyMs: Date.now() - t0,
    status: 'success',
  });

  res.json({ query: q, results: scored });
});

// =====================================================================
// Fitur 124: Pengaturan kuota per pengguna oleh pengelola (tercatat di log perubahan)
// =====================================================================
router.get('/quotas', role('super_admin', 'tenant'), async (req, res) => {
  const [quotas] = await db.query(
    `SELECT u.id AS user_id, u.name, u.email, u.role,
            COALESCE(q.daily_call_limit, 50) AS daily_call_limit,
            COALESCE(q.daily_token_limit, 50000) AS daily_token_limit,
            q.updated_at
     FROM users u
     LEFT JOIN ai_user_quotas q ON q.user_id = u.id
     WHERE u.org_id = ?
     ORDER BY u.id ASC LIMIT 50`,
    [Number(req.user.org_id || 1)]
  );
  const [logs] = await db.query(
    `SELECT l.*, u.name AS target_name, c.name AS changer_name
     FROM ai_quota_change_logs l
     LEFT JOIN users u ON u.id = l.user_id
     LEFT JOIN users c ON c.id = l.changed_by
     ORDER BY l.id DESC LIMIT 30`
  );
  res.json({ quotas, logs });
});

router.put('/quotas/:userId', role('super_admin'), async (req, res) => {
  const targetUserId = Number(req.params.userId);
  const newCallLimit = Math.max(0, Number(req.body.daily_call_limit));
  const newTokenLimit = Math.max(0, Number(req.body.daily_token_limit ?? 50000));
  const reason = String(req.body.reason || 'Penyesuaian kuota oleh pengelola').trim();

  const [cur] = await db.query('SELECT daily_call_limit, daily_token_limit FROM ai_user_quotas WHERE user_id = ? LIMIT 1', [targetUserId]);
  const oldCall = cur.length ? Number(cur[0].daily_call_limit) : 50;
  const oldToken = cur.length ? Number(cur[0].daily_token_limit) : 50000;

  await db.query(
    `INSERT INTO ai_user_quotas (user_id, daily_call_limit, daily_token_limit, updated_by, updated_at)
     VALUES (?, ?, ?, ?, NOW())
     ON CONFLICT (user_id)
     DO UPDATE SET daily_call_limit = EXCLUDED.daily_call_limit, daily_token_limit = EXCLUDED.daily_token_limit, updated_by = EXCLUDED.updated_by, updated_at = NOW()
     RETURNING user_id`,
    [targetUserId, newCallLimit, newTokenLimit, req.user.id]
  );

  const [logIns] = await db.query(
    `INSERT INTO ai_quota_change_logs (user_id, old_call_limit, new_call_limit, old_token_limit, new_token_limit, changed_by, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    [targetUserId, oldCall, newCallLimit, oldToken, newTokenLimit, req.user.id, reason]
  );

  res.json({
    user_id: targetUserId,
    daily_call_limit: newCallLimit,
    daily_token_limit: newTokenLimit,
    change_log: logIns.rows[0],
  });
});

// =====================================================================
// Fitur 126: Persetujuan manusia untuk keluaran AI berisiko (Human-in-the-Loop)
// =====================================================================
router.post('/propose-action', async (req, res) => {
  const actionType = String(req.body.action_type || '').trim();
  const targetTable = String(req.body.target_table || '').trim();
  const targetId = String(req.body.target_id || '').trim();
  const proposedPayload = req.body.proposed_payload || {};
  const aiRationale = String(req.body.ai_rationale || 'Rekomendasi otomatis AI').trim();

  if (!['update_room_price', 'send_external_notice', 'update_stock'].includes(actionType) || !targetTable || !targetId) {
    return res.status(400).json({ message: 'action_type, target_table, dan target_id wajib valid' });
  }

  // Tindakan berisiko TIDAK langsung dijalankan — disimpan berstatus pending menunggu persetujuan petugas
  const [ins] = await db.query(
    `INSERT INTO ai_pending_actions (org_id, requested_by, action_type, target_table, target_id, proposed_payload, ai_rationale, status)
     VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, 'pending') RETURNING *`,
    [Number(req.user.org_id || 1), req.user.id, actionType, targetTable, targetId, JSON.stringify(proposedPayload), aiRationale]
  );
  res.status(201).json({
    executed: false,
    message: 'Usulan tindakan berisiko disimpan dan menunggu persetujuan petugas',
    pending_action: ins.rows[0],
  });
});

router.get('/pending-actions', role('super_admin', 'tenant'), async (req, res) => {
  const [rows] = await db.query(
    `SELECT a.*, u.name AS requester_name, d.name AS decider_name
     FROM ai_pending_actions a
     LEFT JOIN users u ON u.id = a.requested_by
     LEFT JOIN users d ON d.id = a.decided_by
     WHERE a.org_id = ?
     ORDER BY a.id DESC LIMIT 50`,
    [Number(req.user.org_id || 1)]
  );
  res.json(rows);
});

router.post('/pending-actions/:id/decide', role('super_admin', 'tenant'), async (req, res) => {
  const id = Number(req.params.id);
  const decision = String(req.body.decision || '').trim().toLowerCase();
  const reason = String(req.body.reason || '').trim();
  if (!['approved', 'rejected'].includes(decision) || !reason) {
    return res.status(400).json({ message: 'Keputusan (approved/rejected) dan alasan wajib diisi' });
  }

  const [rows] = await db.query('SELECT * FROM ai_pending_actions WHERE id = ? LIMIT 1', [id]);
  if (!rows.length) return res.status(404).json({ message: 'Usulan tindakan tidak ditemukan' });
  const act = rows[0];
  if (act.status !== 'pending') {
    return res.status(409).json({ message: `Usulan ini sudah berstatus ${act.status}` });
  }

  let executed = false;
  if (decision === 'approved') {
    if (act.action_type === 'update_stock' && act.target_table === 'facility_stocks') {
      const newQty = Number(act.proposed_payload?.stock_qty);
      await db.query('UPDATE facility_stocks SET stock_qty = ? WHERE id = ?', [newQty, Number(act.target_id)]);
      executed = true;
    } else if (act.action_type === 'update_room_price' && act.target_table === 'rooms') {
      const newPrice = Number(act.proposed_payload?.price);
      await db.query('UPDATE rooms SET price = ? WHERE id = ?', [newPrice, Number(act.target_id)]);
      executed = true;
    } else if (act.action_type === 'send_external_notice') {
      await notify(
        Number(act.proposed_payload?.user_id || req.user.id),
        String(act.proposed_payload?.title || 'Pemberitahuan Disetujui'),
        String(act.proposed_payload?.message || 'Pemberitahuan eksternal telah disetujui petugas.'),
        '/notifikasi'
      );
      executed = true;
    }
  }

  const [upd] = await db.query(
    `UPDATE ai_pending_actions
     SET status = ?, decided_by = ?, decision_reason = ?, decided_at = NOW(), executed_at = CASE WHEN $1::varchar = 'approved' THEN NOW() ELSE NULL END
     WHERE id = ? RETURNING *`,
    [decision, req.user.id, reason, id]
  );

  // Catat juga ke jejak keputusan permanen (Fitur 62)
  await recordDecision({
    orgId: act.org_id,
    docType: 'ai_pending_actions',
    docId: String(id),
    decision,
    actorId: req.user.id,
    reason,
  });

  res.json({ executed, pending_action: upd[0] });
});

// =====================================================================
// Fitur 127: Evaluasi mutu jawaban dengan >= 20 pertanyaan uji & perbandingan antarversi
// =====================================================================
async function ensureEvalCasesSeeded() {
  for (const c of DEFAULT_EVAL_CASES) {
    await db.query(
      `INSERT INTO ai_eval_cases (case_code, category, question, expected_keywords, reference_answer)
       VALUES (?, ?, ?, ?::jsonb, ?)
       ON CONFLICT (case_code) DO NOTHING`,
      [c.case_code, c.category, c.question, JSON.stringify(c.expected_keywords), c.reference_answer]
    );
  }
}

router.post('/eval/run', role('super_admin', 'tenant'), async (req, res) => {
  const versionLabel = String(req.body.version_label || MODEL_VERSION).trim();
  await ensureEvalCasesSeeded();

  const [cases] = await db.query('SELECT * FROM ai_eval_cases ORDER BY id ASC');
  let passedCount = 0;
  let scoreSum = 0;
  const details = [];

  for (const c of cases) {
    const answer = generateKnowledgeAnswer(c.question, versionLabel);
    const ev = evaluateAnswerAgainstKeywords(answer, c.expected_keywords);
    if (ev.passed) passedCount += 1;
    scoreSum += ev.score;
    details.push({
      case_code: c.case_code,
      question: c.question,
      score: ev.score,
      passed: ev.passed,
      matched: ev.matched,
      missing: ev.missing,
    });
  }

  const avgScore = cases.length ? Number(((scoreSum / cases.length) * 100).toFixed(2)) : 0;
  const [ins] = await db.query(
    `INSERT INTO ai_eval_runs (version_label, total_cases, passed_cases, avg_score, details_json, created_by)
     VALUES (?, ?, ?, ?, ?::jsonb, ?) RETURNING *`,
    [versionLabel, cases.length, passedCount, avgScore, JSON.stringify(details), req.user.id]
  );
  res.status(201).json(ins.rows[0]);
});

router.get('/eval/compare', async (req, res) => {
  await ensureEvalCasesSeeded();
  const [runs] = await db.query('SELECT id, version_label, total_cases, passed_cases, avg_score, created_at FROM ai_eval_runs ORDER BY id DESC LIMIT 20');
  const [[caseCount]] = await db.query('SELECT COUNT(*)::int AS c FROM ai_eval_cases');

  let comparison = null;
  if (runs.length >= 2) {
    const latest = runs[0];
    const previous = runs[1];
    const delta = Number((Number(latest.avg_score) - Number(previous.avg_score)).toFixed(2));
    comparison = {
      previous_version: previous.version_label,
      previous_score: Number(previous.avg_score),
      latest_version: latest.version_label,
      latest_score: Number(latest.avg_score),
      delta_score: delta,
      trend: delta > 0 ? 'improved' : delta < 0 ? 'regressed' : 'unchanged',
    };
  }

  res.json({ documented_cases: caseCount.c, comparison, runs });
});

module.exports = router;
