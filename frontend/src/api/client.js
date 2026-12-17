const TOKEN_KEY = 'pramaan_token';
const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export function getAuthToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function apiUrl(path) {
  return `${API_BASE}${path}`;
}

async function apiFetch(path, options = {}) {
  const token = getAuthToken();
  const headers = new Headers(options.headers || {});

  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(apiUrl(path), {
    ...options,
    headers,
    credentials: 'include'
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errData = await res.json();
      if (errData?.error?.message) message = errData.error.message;
      else if (typeof errData?.error === 'string') message = errData.error;
    } catch {
      // ignore non-json error body
    }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return res.json();
  }
  return res;
}

export async function downloadFile(path, fallbackFilename) {
  const token = getAuthToken();
  const res = await fetch(apiUrl(path), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    credentials: 'include'
  });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function mapStatusLabel(status) {
  switch (status) {
    case 'passed':
      return 'Passed';
    case 'review':
      return 'Needs Review';
    case 'rejected':
      return 'Rejected';
    case 'processing':
      return 'Processing';
    case 'pending':
    default:
      return 'Pending';
  }
}

export function normalizeDocument(doc) {
  if (!doc) return null;
  const uploaded = doc.uploadedAt ? new Date(doc.uploadedAt) : new Date();
  const findings = doc.screening?.findings || [];
  const statusLabel = mapStatusLabel(doc.status);

  return {
    id: doc.id,
    ownerId: doc.ownerId,
    ownerName: doc.ownerName || 'User',
    ownerEmail: doc.ownerEmail || '',
    name: doc.originalName,
    type: doc.fileKind || 'PDF',
    docType: doc.docType || 'General Document',
    docTypeHint: doc.docTypeHint || null,
    hasBackSide: Boolean(doc.hasBackSide || doc.screening?.metadata?.hasBackSide),
    backOriginalName: doc.backOriginalName || null,
    mimeType: doc.mimeType,
    size: doc.sizeFormatted || `${doc.size || 0} B`,
    rawStatus: doc.status,
    status: statusLabel,
    uploadedAt: doc.uploadedAt,
    uploadDate: uploaded.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    uploadTime: uploaded.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    confidenceScore: doc.screening?.confidenceScore ?? null,
    detectedCategory: doc.screening?.detectedCategory || 'General',
    detectedDocType: doc.screening?.detectedDocType || doc.docType || 'General Document',
    classificationStatus:
      doc.screening?.classificationStatus ||
      doc.screening?.metadata?.classificationStatus ||
      doc.screening?.metadata?.classification_status ||
      null,
    extractionConfidence: doc.screening?.extractionConfidence ?? null,
    frontOcrText: doc.screening?.frontOcrText || doc.screening?.metadata?.front_ocr_text || '',
    backOcrText: doc.screening?.backOcrText || doc.screening?.metadata?.back_ocr_text || '',
    extractedFields: doc.screening?.extractedFields || doc.screening?.metadata?.extracted_fields || null,
    missingFields: doc.screening?.missingFields || doc.screening?.metadata?.missing_fields || [],
    extractedMetadata: doc.screening?.metadata || null,
    formatValidation: doc.screening?.formatValidation || null,
    mockDatabaseMatch: doc.screening?.mockDatabaseMatch || null,
    calibratedConfidence: doc.screening?.calibratedConfidence ?? doc.screening?.metadata?.calibratedConfidence ?? doc.screening?.confidenceScore ?? null,
    engineUsed: doc.screening?.engineUsed || doc.screening?.metadata?.engineUsed || null,
    variantUsed: doc.screening?.variantUsed || doc.screening?.metadata?.variantUsed || null,
    appliedTechniques: doc.screening?.appliedTechniques || doc.screening?.metadata?.appliedTechniques || [],
    processingMs: doc.screening?.processingMs ?? doc.screening?.metadata?.processingMs ?? null,
    hasEnhancedPreview: Boolean(doc.screening?.hasEnhancedPreview ?? doc.screening?.metadata?.hasEnhancedPreview),
    qualityMetrics: doc.screening?.qualityMetrics || doc.screening?.metadata?.qualityMetrics || null,
    documentDetection: doc.screening?.documentDetection || doc.screening?.metadata?.documentDetection || null,
    layout: doc.screening?.layout || doc.screening?.metadata?.layout || null,
    forensics: doc.screening?.forensics || doc.screening?.metadata?.forensics || null,
    engineComparison: doc.screening?.engineComparison || doc.screening?.metadata?.engineComparison || null,
    fieldValidations: doc.screening?.fieldValidations || doc.screening?.metadata?.fieldValidations || {},
    originalOcrText: doc.screening?.originalOcrText || doc.screening?.metadata?.originalOcrText || null,
    recoveredTokensCount: doc.screening?.recoveredTokensCount ?? doc.screening?.metadata?.recoveredTokensCount ?? 0,
    uncertainTokens: doc.screening?.uncertainTokens || doc.screening?.metadata?.uncertainTokens || [],
    pageCount: doc.screening?.metadata?.pageCount || (doc.hasBackSide ? 2 : 1),
    rawText: doc.screening?.extractedText || '',
    summary: doc.screening?.summary || '',
    findings,
    screenedAt: doc.screening?.screenedAt || null,
    reviews: doc.reviews || [],
    extractedInfo: {
      name: doc.ownerName || 'Applicant',
      email: doc.ownerEmail || 'N/A',
      documentType: doc.screening?.detectedDocType || doc.docType || 'General Document',
      category: doc.screening?.detectedCategory || 'General',
      mimeType: doc.mimeType || 'application/pdf',
      confidence: doc.screening?.confidenceScore !== undefined ? `${doc.screening.confidenceScore}%` : 'Pending'
    },
    detectedIssues: findings.map((f) => `[${String(f.severity || 'medium').toUpperCase()}] ${f.issue}`)
  };
}

export const api = {
  auth: {
    sendVerification: (payload) =>
      apiFetch('/api/auth/send-verification', { method: 'POST', body: JSON.stringify(payload) }),
    register: (payload) => apiFetch('/api/auth/register', { method: 'POST', body: JSON.stringify(payload) }),
    login: (payload) => apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) }),
    oauthProviders: () => apiFetch('/api/auth/oauth/providers'),
    googleGisLogin: (credential) =>
      apiFetch('/api/auth/oauth/google/gis', { method: 'POST', body: JSON.stringify({ credential }) }),
    logout: () => apiFetch('/api/auth/logout', { method: 'POST' }),
    me: () => apiFetch('/api/auth/me')
  },
  users: {
    getMe: () => apiFetch('/api/users/me'),
    updateMe: (payload) => apiFetch('/api/users/me', { method: 'PATCH', body: JSON.stringify(payload) })
  },
  documents: {
    uploadFiles: (files, docType = '', { combine = false, docTypeHint = '' } = {}) => {
      const formData = new FormData();
      for (const file of files) {
        formData.append('files', file);
      }
      if (docType) formData.append('docType', docType);
      if (docTypeHint) formData.append('docTypeHint', docTypeHint);
      if (combine) formData.append('combine', 'true');
      return apiFetch('/api/documents/upload', { method: 'POST', body: formData });
    },
    uploadTwoSided: ({ frontFile = null, backFile = null, docTypeHint = '', onProgress = null }) => {
      const formData = new FormData();
      if (frontFile) formData.append('front', frontFile);
      if (backFile) formData.append('back', backFile);
      if (docTypeHint) formData.append('docTypeHint', docTypeHint);

      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', apiUrl('/api/documents/upload'));
        xhr.withCredentials = true;
        const token = getAuthToken();
        if (token) {
          xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        }
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && typeof onProgress === 'function') {
            onProgress(Math.round((ev.loaded / ev.total) * 100));
          }
        };
        xhr.onload = () => {
          let data = null;
          try {
            data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
          } catch {
            data = null;
          }
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(data);
          } else {
            reject(new Error(data?.error?.message || `Upload failed (${xhr.status})`));
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading document'));
        xhr.send(formData);
      });
    },
    list: (params = {}) => {
      const clean = {};
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') clean[k] = String(v);
      }
      const qs = new URLSearchParams(clean).toString();
      return apiFetch(`/api/documents${qs ? `?${qs}` : ''}`);
    },
    getById: (id) => apiFetch(`/api/documents/${encodeURIComponent(id)}`),
    download: (id, originalName) =>
      downloadFile(`/api/documents/${encodeURIComponent(id)}/download`, originalName || 'document.pdf'),
    downloadReport: (id, originalName) => {
      const base = String(originalName || 'document').replace(/\.[^.]+$/, '');
      const safeBase = base.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'document';
      return downloadFile(
        `/api/documents/${encodeURIComponent(id)}/report`,
        `PRAMAAN_Report_${safeBase}.pdf`
      );
    },
    fetchPreviewPage: async (id, page = 1) => {
      const token = getAuthToken();
      const res = await fetch(
        apiUrl(`/api/documents/${encodeURIComponent(id)}/preview?page=${encodeURIComponent(page)}`),
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include'
        }
      );
      if (!res.ok) {
        throw new Error(`Preview failed (${res.status})`);
      }
      const blob = await res.blob();
      return {
        url: URL.createObjectURL(blob),
        page: Number(res.headers.get('X-Page-Number') || page || 1),
        totalPages: Number(res.headers.get('X-Total-Pages') || 1),
        side: res.headers.get('X-Side') || null
      };
    },
    fetchEnhancedPreviewPage: async (id, page = 1) => {
      const token = getAuthToken();
      const res = await fetch(
        apiUrl(`/api/documents/${encodeURIComponent(id)}/enhanced-preview?page=${encodeURIComponent(page)}`),
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include'
        }
      );
      if (!res.ok) {
        throw new Error(`Enhanced preview failed (${res.status})`);
      }
      const blob = await res.blob();
      return {
        url: URL.createObjectURL(blob),
        page: Number(res.headers.get('X-Page-Number') || page || 1),
        totalPages: Number(res.headers.get('X-Total-Pages') || 1),
        side: res.headers.get('X-Side') || null,
        isEnhanced: res.headers.get('X-Enhanced') === 'true'
      };
    },
    delete: (id) => apiFetch(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    review: (id, decision, comment = '') =>
      apiFetch(`/api/documents/${encodeURIComponent(id)}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, comment })
      })
  },
  screening: {
    getByDocumentId: (documentId) => apiFetch(`/api/screening/${encodeURIComponent(documentId)}`),
    rescreen: (documentId, { documentTypeHint = '' } = {}) =>
      apiFetch(`/api/screening/${encodeURIComponent(documentId)}/rescreen`, {
        method: 'POST',
        body: JSON.stringify(documentTypeHint ? { documentTypeHint } : {})
      })
  },
  dashboard: {
    getStats: () => apiFetch('/api/dashboard/stats'),
    getActivity: () => apiFetch('/api/dashboard/activity'),
    getRecent: () => apiFetch('/api/dashboard/recent')
  },
  reports: {
    getSummary: (params = {}) => {
      const clean = {};
      for (const [k, v] of Object.entries(params)) {
        if (v) clean[k] = String(v);
      }
      const qs = new URLSearchParams(clean).toString();
      return apiFetch(`/api/reports/summary${qs ? `?${qs}` : ''}`);
    },
    exportReport: (format = 'csv', from = '', to = '') => {
      const qs = new URLSearchParams({ format, ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
      return downloadFile(
        `/api/reports/export?${qs}`,
        format === 'pdf' ? 'PRAMAAN_Screening_Report.pdf' : 'PRAMAAN_Screening_Report.csv'
      );
    }
  },
  auditLogs: {
    list: (params = {}) => {
      const clean = {};
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') clean[k] = String(v);
      }
      const qs = new URLSearchParams(clean).toString();
      return apiFetch(`/api/audit-logs${qs ? `?${qs}` : ''}`);
    }
  },
  notifications: {
    list: () => apiFetch('/api/notifications'),
    markRead: (id) => apiFetch(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
    markAllRead: () => apiFetch('/api/notifications/read-all', { method: 'PATCH' })
  },
  search: {
    query: (q) => apiFetch(`/api/search?q=${encodeURIComponent(q)}`)
  },
  mockRecords: {
    list: (params = {}) => {
      const clean = {};
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') clean[k] = String(v);
      }
      const qs = new URLSearchParams(clean).toString();
      return apiFetch(`/api/mock-records${qs ? `?${qs}` : ''}`);
    },
    create: (payload) => apiFetch('/api/mock-records', { method: 'POST', body: JSON.stringify(payload) }),
    update: (id, payload) =>
      apiFetch(`/api/mock-records/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
    delete: (id) => apiFetch(`/api/mock-records/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }
};
