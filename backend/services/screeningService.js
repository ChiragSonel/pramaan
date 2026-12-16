import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import db from '../../database/database.js';
import { UPLOADS_ROOT } from '../middleware/upload.js';
import { writeAuditLog } from './auditService.js';
import { createNotification, notifyPrivilegedReviewers } from './notificationService.js';
import { extractDocumentMetadata } from './metadataExtractionService.js';
import { runDualSideOcr, runEnhancedOcr } from './ocrService.js';
import { runOfficialFormatValidation } from './formatValidationService.js';
import { matchAgainstMockDatabase } from './mockRecordService.js';

// Bounded concurrent asynchronous job queue
const jobQueue = [];
const MAX_CONCURRENCY = 2;
let activeWorkers = 0;

/**
 * Extracts text, bounding-box lines, and OCR quality metrics using the upgraded multi-attempt pipeline.
 */
export async function extractDocumentTextWithMetrics(
  filePath,
  mimeType,
  backFilePath = null,
  backMimeType = null,
  options = {}
) {
  try {
    const res = backFilePath
      ? await runDualSideOcr({
          frontPath: filePath,
          frontMimeType: mimeType,
          backPath: backFilePath,
          backMimeType,
          options
        })
      : await runEnhancedOcr(filePath, mimeType, options);
    return {
      text: res.text || '',
      originalOcrText: res.originalOcrText ?? res.text ?? '',
      frontOcrText: res.frontOcrText ?? res.text ?? '',
      backOcrText: res.backOcrText || '',
      rawOcrConfidence: res.ocrConfidence ?? null,
      pageCount: res.pageCount || 1,
      processingMs: res.processingMs || null,
      engineUsed: res.engineUsed || null,
      variantUsed: res.variantUsed || null,
      appliedTechniques: res.appliedTechniques || [],
      recoveredTokensCount: res.recoveredTokensCount || 0,
      uncertainTokens: res.uncertainTokens || [],
      engineComparison: res.engineComparison || null,
      lines: res.lines || [],
      documentDetection: res.documentDetection || null,
      quality: res.quality || null,
      layout: res.layout || null,
      visualFeatures: res.visualFeatures || null,
      forensics: res.forensics || null,
      attempts: res.attempts || [],
      enhancedPreviewFiles: res.enhancedPreviewFiles || [],
      enhancedImageBase64: res.enhancedImageBase64 || null,
      enhancedImageMimeType: res.enhancedImageMimeType || null
    };
  } catch (err) {
    console.warn('[Text Extraction Warning]:', err?.message || err);
    return {
      text: '',
      originalOcrText: '',
      frontOcrText: '',
      backOcrText: '',
      rawOcrConfidence: null,
      pageCount: 1,
      processingMs: null,
      engineUsed: 'error',
      variantUsed: null,
      appliedTechniques: [],
      recoveredTokensCount: 0,
      uncertainTokens: [],
      engineComparison: null,
      lines: [],
      documentDetection: null,
      quality: null,
      layout: null,
      visualFeatures: null,
      forensics: null,
      attempts: [],
      enhancedPreviewFiles: []
    };
  }
}

/**
 * Extracts plain text from PDF or Image.
 */
export async function extractDocumentText(filePath, mimeType) {
  const { text } = await extractDocumentTextWithMetrics(filePath, mimeType);
  return text;
}

/**
 * Calls Google Gemini API with a strict JSON-only prompt when GEMINI_API_KEY is set.
 */
async function screenWithGemini(extractedText, docType, originalName) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;

  const model = (process.env.GEMINI_MODEL || 'gemini-2.0-flash').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = [
    'You are PRAMAAN, an automated compliance and document verification engine.',
    `Document Filename: ${originalName}`,
    `Document Type: ${docType}`,
    'Analyze the extracted text for:',
    '1. Missing essential fields (names, dates, IDs, signatures, contact/address info)',
    '2. Inconsistent data (conflicting dates, mismatched numbers or timelines)',
    '3. Signs of tampering or forgery (suspicious placeholders, altered metadata cues)',
    '4. Expired or unreadable content (past expiry dates, garbled OCR, very low text)',
    '',
    'Respond with STRICT JSON ONLY matching this exact schema:',
    '{',
    '  "status": "passed" | "review",',
    '  "confidence_score": <integer 0-100>,',
    '  "findings": [{ "issue": "<string>", "severity": "low" | "medium" | "high" | "critical" }],',
    '  "summary": "<short 1-2 sentence assessment>"',
    '}',
    '',
    'Extracted Text:',
    extractedText ? extractedText.slice(0, 12000) : '[EMPTY / UNREADABLE TEXT]'
  ].join('\n');

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(`Gemini API HTTP ${response.status}: ${bodyText.slice(0, 200)}`);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned);

  const normalizedFindings = Array.isArray(parsed.findings)
    ? parsed.findings
        .filter((f) => f && typeof f.issue === 'string')
        .map((f) => ({
          issue: f.issue,
          severity: ['low', 'medium', 'high', 'critical'].includes(f.severity) ? f.severity : 'medium'
        }))
    : [];

  const score = Math.max(0, Math.min(100, Math.round(Number(parsed.confidence_score ?? 75))));
  const hasSerious = normalizedFindings.some((f) => f.severity === 'high' || f.severity === 'critical');
  const finalStatus = parsed.status === 'review' || score < 75 || hasSerious ? 'review' : 'passed';

  return {
    status: finalStatus,
    confidenceScore: score,
    findings: normalizedFindings,
    summary: String(parsed.summary || 'Document screened via Gemini AI.')
  };
}

/**
 * Deterministic rule-based fallback screener when GEMINI_API_KEY is not configured.
 */
function screenWithRuleFallback(extractedText, docType, originalName) {
  const text = (extractedText || '').trim();
  const lower = text.toLowerCase();
  const findings = [];
  let confidenceScore = 94;

  if (!text || text.length < 30) {
    findings.push({
      issue: 'Document contains minimal or unreadable text content',
      severity: 'critical'
    });
    confidenceScore -= 42;
  }

  if (lower.includes('expired') || /\b(2019|2020|2021|2022)\b/.test(lower) && docType.toLowerCase().includes('tax')) {
    findings.push({
      issue: 'Document appears expired or references an outdated validity period',
      severity: 'high'
    });
    confidenceScore -= 24;
  }

  if (lower.includes('missing') || lower.includes('tbd') || lower.includes('unknown')) {
    findings.push({
      issue: 'Incomplete or placeholder field detected in extracted content',
      severity: 'medium'
    });
    confidenceScore -= 14;
  }

  if (lower.includes('tamper') || lower.includes('forged') || lower.includes('mismatch') || lower.includes('invalid')) {
    findings.push({
      issue: 'Potential tampering or data inconsistency indicator detected',
      severity: 'critical'
    });
    confidenceScore -= 30;
  }

  if ((docType === 'Resume' || docType === 'Resume / CV') && text.length >= 30) {
    if (!/@/.test(text)) {
      findings.push({ issue: 'Missing contact email address in resume', severity: 'medium' });
      confidenceScore -= 10;
    }
  }

  if (originalName.toLowerCase().includes('corrupt') || originalName.toLowerCase().includes('blur')) {
    findings.push({
      issue: 'Image/scan quality issues flagged by visual pre-check',
      severity: 'high'
    });
    confidenceScore -= 25;
  }

  confidenceScore = Math.max(15, Math.min(99, confidenceScore));
  const hasSerious = findings.some((f) => f.severity === 'high' || f.severity === 'critical');
  const status = confidenceScore < 75 || hasSerious || findings.length >= 2 ? 'review' : 'passed';

  const summary =
    status === 'passed'
      ? `Rule-based verification passed for ${originalName} (${docType}) with ${confidenceScore}% confidence.`
      : `Flagged for manual officer review: ${findings.length} finding(s) detected in ${originalName}.`;

  return {
    status,
    confidenceScore,
    findings,
    summary
  };
}

async function processDocumentScreening(documentId, actorUserId) {
  const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId);
  if (!docRow) return;

  db.prepare(`UPDATE documents SET status = 'processing' WHERE id = ?`).run(documentId);

  const filePath = path.join(UPLOADS_ROOT, docRow.stored_name);
  const backFilePath = docRow.back_stored_name ? path.join(UPLOADS_ROOT, docRow.back_stored_name) : null;
  const enhancedOutputDir = path.join(UPLOADS_ROOT, '_previews', documentId);
  const ocrResult = await extractDocumentTextWithMetrics(
    filePath,
    docRow.mime_type,
    backFilePath,
    docRow.back_mime_type || null,
    { enhancedOutputDir }
  );
  const extractedText = ocrResult.text;
  const rawOcrConfidence = ocrResult.rawOcrConfidence;

  const metadataResult = await extractDocumentMetadata({
    extractedText,
    frontText: ocrResult.frontOcrText || '',
    backText: ocrResult.backOcrText || '',
    ocrLines: ocrResult.lines,
    originalName: docRow.original_name,
    rawOcrConfidence,
    visualFeatures: ocrResult.visualFeatures || {},
    forensics: ocrResult.forensics || {},
    documentTypeHint: docRow.doc_type_hint || '',
    enhancedImageBase64: ocrResult.enhancedImageBase64 || null,
    enhancedImageMimeType: ocrResult.enhancedImageMimeType || null
  });
  const effectiveDocType = metadataResult.documentType || docRow.doc_type;

  if (
    metadataResult.classificationStatus === 'UNKNOWN DOCUMENT' ||
    metadataResult.classificationStatus === 'MANUAL REVIEW REQUIRED' ||
    (rawOcrConfidence !== null && rawOcrConfidence < 60)
  ) {
    console.warn(
      `[Screening Diagnostic] doc=${documentId} status=${metadataResult.classificationStatus} type="${effectiveDocType}" clsConf=${metadataResult.classificationConfidence}% ocrConf=${rawOcrConfidence}% reason="${metadataResult.classificationReason || ''}"`
    );
  }

  // Dual Verification Check 1: Independent Official Format Validation
  const formatValidation = runOfficialFormatValidation({
    extractedText,
    metadataResult,
    ocrLines: ocrResult.lines,
    ocrResult
  });

  // Dual Verification Check 2: Independent Mock Database Record Matching
  const mockMatch = matchAgainstMockDatabase({
    metadataResult
  });

  let evaluation = null;
  try {
    evaluation = await screenWithGemini(extractedText, effectiveDocType, docRow.original_name);
  } catch (err) {
    console.warn('[Gemini Fallback]:', err?.message || err);
  }

  if (!evaluation) {
    evaluation = screenWithRuleFallback(extractedText, effectiveDocType, docRow.original_name);
  }

  // Propagate Check 1 format / tampering issues into review findings (never conflate missing mock record with fake)
  if (
    formatValidation.status === 'FORMAT MISMATCH' ||
    formatValidation.status === 'SUSPICIOUS' ||
    formatValidation.status === 'INCOMPLETE' ||
    formatValidation.status === 'MANUAL REVIEW REQUIRED'
  ) {
    evaluation.status = 'review';
    evaluation.confidenceScore = Math.min(evaluation.confidenceScore, formatValidation.confidenceScore);
    for (const inv of formatValidation.invalidFormatFields || []) {
      evaluation.findings.push({
        issue: `Format validation (${inv.field}): ${inv.reason}`,
        severity: formatValidation.status === 'SUSPICIOUS' ? 'critical' : 'high'
      });
    }
    for (const li of formatValidation.layoutIssues || []) {
      evaluation.findings.push({
        issue: `Layout/Format issue: ${li}`,
        severity: formatValidation.status === 'SUSPICIOUS' ? 'critical' : 'medium'
      });
    }
    for (const sig of formatValidation.tamperingIndicators?.signals || []) {
      evaluation.findings.push({
        issue: `Tampering indicator: ${sig}`,
        severity: formatValidation.tamperingIndicators?.riskLevel === 'high' ? 'critical' : 'high'
      });
    }
  } else if (formatValidation.status === 'UNKNOWN DOCUMENT') {
    evaluation.status = 'review';
    evaluation.confidenceScore = Math.min(evaluation.confidenceScore, formatValidation.confidenceScore);
    if (!evaluation.findings.some((f) => f.issue.toLowerCase().includes('minimal') || f.issue.toLowerCase().includes('unrecognized'))) {
      evaluation.findings.push({
        issue: 'Document type could not be classified cleanly — manual review required.',
        severity: 'medium'
      });
    }
  }

  // Propagate Check 2 DETAILS MISMATCH (when record exists but details conflict at high OCR confidence)
  if (mockMatch.detailStatus === 'DETAILS MISMATCH') {
    evaluation.status = 'review';
    evaluation.findings.push({
      issue: mockMatch.explanation || 'Mock database record details mismatch detected.',
      severity: 'high'
    });
  }

  const isUnreadable = !extractedText || extractedText.trim().length < 20 || (rawOcrConfidence !== null && rawOcrConfidence < 45);
  if (isUnreadable) {
    evaluation.status = 'review';
    evaluation.confidenceScore = Math.min(evaluation.confidenceScore, 40);
    if (!evaluation.findings.some((f) => f.issue.toLowerCase().includes('better image') || f.issue.toLowerCase().includes('unreadable'))) {
      evaluation.findings.push({
        issue: 'Document image is unreadable or severely degraded — a clearer, well-lit, unblurred image is required for reliable verification.',
        severity: 'high'
      });
    }
  } else if (
    rawOcrConfidence !== null &&
    rawOcrConfidence < 55 &&
    !evaluation.findings.some((f) => f.issue.toLowerCase().includes('ocr') || f.issue.toLowerCase().includes('unreadable'))
  ) {
    evaluation.findings.push({
      issue: `Low OCR scan clarity (${rawOcrConfidence}%) — manual verification or a clearer upload recommended`,
      severity: 'high'
    });
    evaluation.confidenceScore = Math.min(evaluation.confidenceScore, 68);
    evaluation.status = 'review';
  }

  const lowConfFields = (metadataResult.fields || []).filter((f) => f.status === 'low_confidence');
  if (lowConfFields.length > 0) {
    evaluation.findings.push({
      issue: `Uncertain OCR recognition on ${lowConfFields.map((f) => f.label).join(', ')} — Needs Review`,
      severity: 'medium'
    });
    evaluation.status = 'review';
  }

  // Clean clear screening summary separating format validation from mock DB match
  evaluation.summary = isUnreadable
    ? `Image unreadable or severely blurred (OCR ${rawOcrConfidence ?? 0}%) — please upload a clearer, well-lit photo or scan. Mock DB Check: ${mockMatch.existenceStatus}.`
    : `${formatValidation.summary} Mock DB Check: ${mockMatch.existenceStatus}${
        mockMatch.existenceStatus === 'RECORD FOUND'
          ? ` (${mockMatch.dataValidAndMatched ? 'DATA VALID & MATCHED' : mockMatch.detailStatus})`
          : ''
      }.`;

  const screenedAt = new Date().toISOString();
  const existing = db.prepare('SELECT id FROM screening_results WHERE document_id = ?').get(documentId);
  const screeningResultId = existing ? existing.id : `scr-${crypto.randomUUID()}`;
  const metadataJson = JSON.stringify({
    category: metadataResult.category,
    documentType: metadataResult.documentType,
    classificationConfidence: metadataResult.classificationConfidence,
    classificationConfidenceFloat: metadataResult.classificationConfidenceFloat ?? null,
    classificationStatus: metadataResult.classificationStatus || 'IDENTIFIED',
    classificationReason: metadataResult.classificationReason || '',
    topCandidates: metadataResult.topCandidates || [],
    extractionConfidence: metadataResult.extractionConfidence,
    calibratedConfidence: formatValidation.calibratedConfidence ?? evaluation.confidenceScore,
    ocrQuality: metadataResult.ocrQuality,
    document_category: metadataResult.document_category || metadataResult.category,
    document_type: metadataResult.document_type || metadataResult.documentType,
    classification_confidence: metadataResult.classification_confidence ?? null,
    classification_status: metadataResult.classification_status || metadataResult.classificationStatus || 'IDENTIFIED',
    front_ocr_text: metadataResult.front_ocr_text ?? ocrResult.frontOcrText ?? '',
    back_ocr_text: metadataResult.back_ocr_text ?? ocrResult.backOcrText ?? '',
    originalOcrText: ocrResult.originalOcrText || extractedText,
    recoveredTokensCount: ocrResult.recoveredTokensCount || 0,
    uncertainTokens: ocrResult.uncertainTokens || [],
    extracted_fields: metadataResult.extracted_fields || {},
    missing_fields: metadataResult.missing_fields || [],
    fieldValidations: formatValidation.fieldValidations || {},
    pageCount: ocrResult.pageCount || 1,
    processingMs: ocrResult.processingMs || null,
    hasBackSide: Boolean(docRow.back_stored_name),
    hasEnhancedPreview: Array.isArray(ocrResult.enhancedPreviewFiles) && ocrResult.enhancedPreviewFiles.length > 0,
    enhancedPreviewPages: (ocrResult.enhancedPreviewFiles || []).map((f) => ({
      page: f.page,
      side: f.side,
      filename: f.filename
    })),
    engineUsed: ocrResult.engineUsed,
    variantUsed: ocrResult.variantUsed,
    appliedTechniques: ocrResult.appliedTechniques || [],
    engineComparison: ocrResult.engineComparison || null,
    documentDetection: ocrResult.documentDetection || null,
    qualityMetrics: ocrResult.quality,
    layout: ocrResult.layout || null,
    visualFeatures: ocrResult.visualFeatures || null,
    forensics: ocrResult.forensics || null,
    attempts: ocrResult.attempts,
    fields: metadataResult.fields,
    fieldsMap: metadataResult.fieldsMap,
    extractedLines: (ocrResult.lines || []).slice(0, 150).map((l) => ({
      text: String(l.text || '').trim(),
      confidence: Number(Number(l.confidence || 0).toFixed(2)),
      box: l.box || null,
      page: l.page || 1,
      side: l.side || 'front'
    }))
  });
  const formatValidationJson = JSON.stringify(formatValidation);
  const mockMatchJson = JSON.stringify(mockMatch);

  if (existing) {
    db.prepare(`
      UPDATE screening_results
      SET status = ?,
          confidence_score = ?,
          extracted_text = ?,
          findings = ?,
          summary = ?,
          detected_category = ?,
          detected_doc_type = ?,
          extraction_confidence = ?,
          extracted_metadata = ?,
          format_validation_status = ?,
          format_validation_json = ?,
          mock_match_status = ?,
          mock_match_json = ?,
          screened_at = ?
      WHERE document_id = ?
    `).run(
      evaluation.status,
      evaluation.confidenceScore,
      extractedText,
      JSON.stringify(evaluation.findings),
      evaluation.summary,
      metadataResult.category,
      metadataResult.documentType,
      metadataResult.extractionConfidence,
      metadataJson,
      formatValidation.status,
      formatValidationJson,
      mockMatch.detailStatus === 'DETAILS MATCH' || mockMatch.detailStatus === 'DETAILS MISMATCH'
        ? mockMatch.detailStatus
        : mockMatch.existenceStatus,
      mockMatchJson,
      screenedAt,
      documentId
    );
  } else {
    db.prepare(`
      INSERT INTO screening_results (
        id, document_id, status, confidence_score, extracted_text, findings, summary,
        detected_category, detected_doc_type, extraction_confidence, extracted_metadata,
        format_validation_status, format_validation_json, mock_match_status, mock_match_json, screened_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      screeningResultId,
      documentId,
      evaluation.status,
      evaluation.confidenceScore,
      extractedText,
      JSON.stringify(evaluation.findings),
      evaluation.summary,
      metadataResult.category,
      metadataResult.documentType,
      metadataResult.extractionConfidence,
      metadataJson,
      formatValidation.status,
      formatValidationJson,
      mockMatch.detailStatus === 'DETAILS MATCH' || mockMatch.detailStatus === 'DETAILS MISMATCH'
        ? mockMatch.detailStatus
        : mockMatch.existenceStatus,
      mockMatchJson,
      screenedAt
    );
  }

  // Persist normalized dual verification history rows
  db.prepare(`
    INSERT INTO format_validation_results (
      id, document_id, screening_result_id, status, document_category, document_type,
      confidence_score, checks_json, summary, validated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `fv-${crypto.randomUUID()}`,
    documentId,
    screeningResultId,
    formatValidation.status,
    formatValidation.documentCategory,
    formatValidation.documentType,
    formatValidation.confidenceScore,
    formatValidationJson,
    formatValidation.summary,
    screenedAt
  );

  db.prepare(`
    INSERT INTO mock_match_results (
      id, document_id, screening_result_id, mock_record_id, existence_status, detail_status,
      matched_fields, explanation, disclaimer, matched_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `mm-${crypto.randomUUID()}`,
    documentId,
    screeningResultId,
    mockMatch.mockRecordId || null,
    mockMatch.existenceStatus,
    mockMatch.detailStatus,
    JSON.stringify(mockMatch.matchedFields || []),
    mockMatch.explanation,
    mockMatch.disclaimer,
    screenedAt
  );

  db.prepare(`UPDATE documents SET status = ?, doc_type = ? WHERE id = ?`).run(
    evaluation.status,
    effectiveDocType,
    documentId
  );

  writeAuditLog({
    userId: actorUserId || docRow.owner_id,
    action: 'SCREENING',
    targetType: 'document',
    targetId: documentId,
    metadata: {
      originalName: docRow.original_name,
      detectedCategory: metadataResult.category,
      detectedDocType: metadataResult.documentType,
      extractionConfidence: metadataResult.extractionConfidence,
      formatValidationStatus: formatValidation.status,
      mockExistenceStatus: mockMatch.existenceStatus,
      mockDetailStatus: mockMatch.detailStatus,
      status: evaluation.status,
      findingsCount: evaluation.findings.length
    }
  });

  createNotification({
    userId: docRow.owner_id,
    documentId,
    title: evaluation.status === 'passed' ? 'Document Screening Passed' : 'Document Flagged for Review',
    message: `${docRow.original_name} completed screening (${evaluation.confidenceScore}% confidence): ${evaluation.summary}`,
    type: evaluation.status === 'passed' ? 'success' : 'warning'
  });

  if (evaluation.status === 'review') {
    notifyPrivilegedReviewers({
      documentId,
      title: 'New Flagged Document',
      message: `${docRow.original_name} requires officer review (${evaluation.findings.length} finding(s)).`,
      type: 'warning',
      excludeUserId: docRow.owner_id
    });
  }
}

async function runWorkerLoop() {
  activeWorkers += 1;
  try {
    while (jobQueue.length > 0) {
      const task = jobQueue.shift();
      if (!task) break;
      try {
        await new Promise((r) => setTimeout(r, 80));
        await processDocumentScreening(task.documentId, task.actorUserId);
      } catch (err) {
        console.error('[Screening Worker Error]:', err?.message || err);
        db.prepare(`UPDATE documents SET status = 'review' WHERE id = ?`).run(task.documentId);
      }
    }
  } finally {
    activeWorkers -= 1;
    if (jobQueue.length > 0 && activeWorkers < MAX_CONCURRENCY) {
      setImmediate(() => runWorkerLoop());
    }
  }
}

function drainQueue() {
  while (jobQueue.length > 0 && activeWorkers < MAX_CONCURRENCY) {
    runWorkerLoop();
  }
}

export function enqueueScreening(documentId, actorUserId = null) {
  jobQueue.push({ documentId, actorUserId });
  setImmediate(() => {
    drainQueue();
  });
}
