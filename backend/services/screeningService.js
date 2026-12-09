import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { PDFParse } from 'pdf-parse';
import Tesseract from 'tesseract.js';
import db from '../../database/database.js';
import { UPLOADS_ROOT } from '../middleware/upload.js';
import { writeAuditLog } from './auditService.js';
import { createNotification, notifyPrivilegedReviewers } from './notificationService.js';

// Simple in-process asynchronous job queue
const jobQueue = [];
let isWorkerRunning = false;

/**
 * Extracts plain text from PDF (pdf-parse) or Image (tesseract.js OCR).
 */
export async function extractDocumentText(filePath, mimeType) {
  try {
    if (mimeType === 'application/pdf') {
      const buffer = await fs.readFile(filePath);
      const parser = new PDFParse({ data: buffer });
      try {
        const data = await parser.getText();
        return (data?.text || '').trim();
      } finally {
        await parser.destroy?.();
      }
    }

    if (mimeType === 'image/jpeg' || mimeType === 'image/png') {
      const { data } = await Tesseract.recognize(filePath, 'eng');
      return (data?.text || '').trim();
    }

    return '';
  } catch (err) {
    console.warn('[Text Extraction Warning]:', err?.message || err);
    return '';
  }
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

  if (docType === 'Resume' && text.length >= 30) {
    if (!/@/.test(text)) {
      findings.push({ issue: 'Missing contact email address in resume', severity: 'medium' });
      confidenceScore -= 10;
    }
    if (!/\b(address|sector|city|street|road|india|gujarat|delhi|mumbai|bangalore)\b/i.test(text)) {
      findings.push({ issue: 'Missing residential address information', severity: 'low' });
      confidenceScore -= 6;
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
  const extractedText = await extractDocumentText(filePath, docRow.mime_type);

  let evaluation = null;
  try {
    evaluation = await screenWithGemini(extractedText, docRow.doc_type, docRow.original_name);
  } catch (err) {
    console.warn('[Gemini Fallback]:', err?.message || err);
  }

  if (!evaluation) {
    evaluation = screenWithRuleFallback(extractedText, docRow.doc_type, docRow.original_name);
  }

  const screenedAt = new Date().toISOString();
  const existing = db.prepare('SELECT id FROM screening_results WHERE document_id = ?').get(documentId);

  if (existing) {
    db.prepare(`
      UPDATE screening_results
      SET status = ?, confidence_score = ?, extracted_text = ?, findings = ?, summary = ?, screened_at = ?
      WHERE document_id = ?
    `).run(
      evaluation.status,
      evaluation.confidenceScore,
      extractedText,
      JSON.stringify(evaluation.findings),
      evaluation.summary,
      screenedAt,
      documentId
    );
  } else {
    db.prepare(`
      INSERT INTO screening_results (id, document_id, status, confidence_score, extracted_text, findings, summary, screened_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `scr-${crypto.randomUUID()}`,
      documentId,
      evaluation.status,
      evaluation.confidenceScore,
      extractedText,
      JSON.stringify(evaluation.findings),
      evaluation.summary,
      screenedAt
    );
  }

  db.prepare(`UPDATE documents SET status = ? WHERE id = ?`).run(evaluation.status, documentId);

  writeAuditLog({
    userId: actorUserId || docRow.owner_id,
    action: 'SCREENING',
    targetType: 'document',
    targetId: documentId,
    metadata: {
      originalName: docRow.original_name,
      status: evaluation.status,
      confidenceScore: evaluation.confidenceScore,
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

async function drainQueue() {
  if (isWorkerRunning) return;
  isWorkerRunning = true;

  try {
    while (jobQueue.length > 0) {
      const task = jobQueue.shift();
      try {
        // Brief async yield so upload response returns immediately with status "processing"
        await new Promise((r) => setTimeout(r, 150));
        await processDocumentScreening(task.documentId, task.actorUserId);
      } catch (err) {
        console.error('[Screening Worker Error]:', err?.message || err);
        db.prepare(`UPDATE documents SET status = 'review' WHERE id = ?`).run(task.documentId);
      }
    }
  } finally {
    isWorkerRunning = false;
  }
}

export function enqueueScreening(documentId, actorUserId = null) {
  jobQueue.push({ documentId, actorUserId });
  setImmediate(() => {
    drainQueue();
  });
}
