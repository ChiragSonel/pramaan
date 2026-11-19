import React from 'react';
import { Sparkles, ShieldCheck, Zap, FileCheck, X } from 'lucide-react';

export default function TipsModal({ isOpen, onClose, setActiveTab }) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
      <div className="bg-white rounded-3xl max-w-lg w-full p-6 lg:p-8 shadow-2xl border border-slate-200 relative animate-in fade-in zoom-in-95">
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-indigo-600 to-blue-500 text-white flex items-center justify-center mb-4 shadow-lg shadow-indigo-500/25">
          <Sparkles className="w-6 h-6" />
        </div>

        <h3 className="text-xl font-extrabold text-slate-900 tracking-tight">
          Smarter Screening, Safer Decisions with AI
        </h3>
        <p className="text-slate-500 text-xs mt-1 leading-relaxed">
          PRAMAAN / DocScreen AI automates high-volume document verification with computer vision, deep layout analysis, and contextual consistency checks.
        </p>

        <div className="space-y-3 mt-6 text-xs">
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-start gap-3">
            <div className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-600 flex items-center justify-center shrink-0 mt-0.5">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <h4 className="font-bold text-slate-800">Multimodal OCR & Layout Detection</h4>
              <p className="text-slate-500 mt-0.5">
                Accurately reads scanned PDFs, photo IDs, certificates, and DOCX files even with skewed angles or varied fonts.
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-start gap-3">
            <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0 mt-0.5">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h4 className="font-bold text-slate-800">Cross-Validation & Inconsistency Detection</h4>
              <p className="text-slate-500 mt-0.5">
                Automatically verifies date ranges, missing mandatory credentials, and flags discrepancies for human reviewer attention.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between">
          <button
            onClick={() => {
              onClose();
              setActiveTab('upload');
            }}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-semibold text-xs shadow-md shadow-indigo-500/25 transition-all text-center"
          >
            Try Uploading a Document Now →
          </button>
        </div>
      </div>
    </div>
  );
}
