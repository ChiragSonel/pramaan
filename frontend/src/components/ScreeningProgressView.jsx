import React, { useState, useEffect, useRef } from 'react';
import {
  CheckCircle2,
  Sparkles,
  ArrowRight,
  Zap
} from 'lucide-react';
import { api, normalizeDocument } from '../api/client';

export default function ScreeningProgressView({
  setActiveTab,
  showToast,
  documentBeingScreened,
  onScreeningComplete
}) {
  const [progress, setProgress] = useState(35);
  const [currentStep, setCurrentStep] = useState(2);
  const [isAutoAdvancing, setIsAutoAdvancing] = useState(true);
  const [liveStatusInfo, setLiveStatusInfo] = useState({
    ocrStatus: 'Processing OCR...',
    classificationStatus: 'Pending Classification'
  });
  const [steps, setSteps] = useState([
    { id: 1, title: '1. Document Detection & Upload', status: 'completed', time: 'Done' },
    { id: 2, title: '2. Quality Analysis & Preprocessing', status: 'in-progress', time: 'Running' },
    { id: 3, title: '3. Multi-Engine OCR & Layout Parsing', status: 'pending', time: 'Pending' },
    { id: 4, title: '4. Extraction, Validation & Forensics', status: 'pending', time: 'Pending' },
    { id: 5, title: '5. Final Report & Scoring', status: 'pending', time: 'Pending' }
  ]);
  const completedRef = useRef(false);

  const docId = documentBeingScreened?.documentId || documentBeingScreened?.id;
  const docName = documentBeingScreened?.name || 'Document';

  const completeWithDoc = async (rawDoc) => {
    if (completedRef.current || !rawDoc) return;
    completedRef.current = true;
    setProgress(100);
    setCurrentStep(5);
    setSteps((prev) => prev.map((s) => ({ ...s, status: 'completed', time: 'Done' })));
    const normalized = normalizeDocument(rawDoc);
    await onScreeningComplete(normalized);
    showToast(`Screening finished for ${normalized.name} (${normalized.status})`, 'success');
    setActiveTab('results');
  };

  useEffect(() => {
    completedRef.current = false;
    if (!docId || !isAutoAdvancing) return;

    let cancelled = false;
    let tick = 0;

    const poll = async () => {
      try {
        const res = await api.screening.getByDocumentId(docId);
        if (cancelled) return;
        tick += 1;

        if (res?.status === 'passed' || res?.status === 'review' || res?.status === 'rejected') {
          setLiveStatusInfo({
            ocrStatus: `Completed (${res.screening?.extractionConfidence ?? '--'}% clarity)`,
            classificationStatus: `${res.screening?.classificationStatus || 'IDENTIFIED'} (${res.screening?.detectedDocType || 'Document'})`
          });
          await completeWithDoc(res.document);
          return;
        }

        const pct = Math.min(90, 35 + tick * 15);
        const stepNum = Math.min(4, 2 + Math.floor(tick / 2));
        setLiveStatusInfo({
          ocrStatus: stepNum <= 2 ? 'Analyzing Quality & Preprocessing...' : stepNum === 3 ? 'Running Multi-Engine OCR & Layout...' : 'OCR Text Extracted',
          classificationStatus: stepNum < 3 ? 'Pending Classification' : 'Classifying, Validating & Checking Integrity...'
        });
        setProgress(pct);
        setCurrentStep(stepNum);
        setSteps((prev) =>
          prev.map((s) => ({
            ...s,
            status: s.id < stepNum ? 'completed' : s.id === stepNum ? 'in-progress' : 'pending',
            time: s.id < stepNum ? 'Done' : s.id === stepNum ? 'Running' : 'Pending'
          }))
        );
      } catch (err) {
        if (!cancelled) {
          showToast(err.message || 'Unable to poll screening status', 'error');
        }
      }
    };

    poll();
    const timer = setInterval(poll, 500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [docId, isAutoAdvancing]);

  const handleCheckNow = async () => {
    if (!docId) {
      setActiveTab('results');
      return;
    }
    try {
      const res = await api.screening.getByDocumentId(docId);
      if (res?.document) {
        await completeWithDoc(res.document);
      }
    } catch (err) {
      showToast(err.message || 'Failed to fetch screening status', 'error');
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            AI Screening in Progress
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            PRAMAAN is screening: <strong className="text-indigo-600">{docName}</strong>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setIsAutoAdvancing(!isAutoAdvancing)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all ${
              isAutoAdvancing
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Zap className={`w-3.5 h-3.5 ${isAutoAdvancing ? 'fill-current' : 'text-slate-400'}`} />
            <span>{isAutoAdvancing ? 'Live Polling Active...' : 'Resume Live Polling'}</span>
          </button>

          <button
            onClick={handleCheckNow}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-indigo-50 text-indigo-600 border border-indigo-200/60 hover:bg-indigo-100/70 transition-all flex items-center gap-1.5"
          >
            <span>Open Result</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 lg:p-8 flex flex-col justify-between">
          <div className="space-y-6">
            {steps.map((step, idx) => {
              const isLast = idx === steps.length - 1;
              return (
                <div key={step.id} className="relative flex items-start gap-4">
                  {!isLast && (
                    <div
                      className={`absolute left-4 top-8 -bottom-6 w-0.5 ${
                        step.status === 'completed'
                          ? 'bg-emerald-500'
                          : step.status === 'in-progress'
                          ? 'bg-indigo-200'
                          : 'bg-slate-200'
                      }`}
                    />
                  )}

                  <div className="relative z-10 shrink-0">
                    {step.status === 'completed' ? (
                      <div className="w-8 h-8 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                        <CheckCircle2 className="w-5 h-5 fill-emerald-100" />
                      </div>
                    ) : step.status === 'in-progress' ? (
                      <div className="w-8 h-8 rounded-full bg-indigo-50 border-2 border-indigo-600 flex items-center justify-center text-indigo-600 shadow-md shadow-indigo-500/20 animate-pulse">
                        <span className="w-2.5 h-2.5 rounded-full bg-indigo-600" />
                      </div>
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-400">
                        <span className="w-2 h-2 rounded-full bg-slate-300" />
                      </div>
                    )}
                  </div>

                  <div className="flex-1 pt-1 flex items-start justify-between">
                    <div>
                      <h4
                        className={`text-sm font-bold ${
                          step.status === 'completed'
                            ? 'text-slate-800'
                            : step.status === 'in-progress'
                            ? 'text-indigo-600'
                            : 'text-slate-400'
                        }`}
                      >
                        {step.title}
                      </h4>
                      <div className="flex items-center gap-2 mt-0.5 text-xs">
                        {step.status === 'completed' && (
                          <span className="text-emerald-600 font-semibold">• Completed</span>
                        )}
                        {step.status === 'in-progress' && (
                          <span className="text-indigo-600 font-semibold flex items-center gap-1">
                            • In Progress...
                          </span>
                        )}
                        {step.status === 'pending' && (
                          <span className="text-slate-400">• Pending</span>
                        )}
                      </div>
                    </div>

                    <span className="text-xs text-slate-400 font-medium">
                      {step.time}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 lg:p-8 flex flex-col items-center justify-center text-center">
          <div className="relative w-36 h-36 flex items-center justify-center mb-5">
            <svg className="w-full h-full transform -rotate-90" viewBox="0 0 100 100">
              <circle cx="50" cy="50" r="42" className="text-slate-100" strokeWidth="7" stroke="currentColor" fill="transparent" />
              <circle
                cx="50"
                cy="50"
                r="42"
                className="text-indigo-600 transition-all duration-500 ease-out"
                strokeWidth="7"
                strokeDasharray={264}
                strokeDashoffset={264 - (264 * progress) / 100}
                strokeLinecap="round"
                stroke="currentColor"
                fill="transparent"
              />
            </svg>
            <div className="absolute flex flex-col items-center">
              <span className="text-3xl font-extrabold text-slate-900 tracking-tight">
                {progress}%
              </span>
            </div>
          </div>

          <h3 className="text-base font-bold text-slate-900 mb-1">
            Analyzing Document...
          </h3>
          <p className="text-xs text-slate-500 max-w-sm mb-3 leading-relaxed">
            Extracting text and running compliance verification (Step {currentStep} of 5).
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 mb-5 text-[11px]">
            <span className="px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold">
              OCR: {liveStatusInfo.ocrStatus}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200 font-semibold">
              Classification: {liveStatusInfo.classificationStatus}
            </span>
          </div>

          <div className="relative w-48 h-32 rounded-2xl bg-gradient-to-br from-indigo-500 via-indigo-600 to-blue-700 p-4 shadow-xl shadow-indigo-500/25 flex flex-col justify-between overflow-hidden text-white border border-indigo-400/30">
            <div className="absolute left-0 right-0 h-1 bg-gradient-to-r from-transparent via-cyan-300 to-transparent shadow-[0_0_8px_#38bdf8] animate-scan z-20 pointer-events-none" />

            <div className="relative z-10 space-y-2 opacity-80">
              <div className="w-12 h-2 rounded bg-white/40" />
              <div className="w-28 h-1.5 rounded bg-white/30" />
              <div className="w-20 h-1.5 rounded bg-white/20" />
              <div className="w-32 h-1.5 rounded bg-white/30" />
            </div>

            <div className="relative z-10 flex items-center justify-between pt-2 border-t border-white/10">
              <span className="text-[10px] font-semibold tracking-wider uppercase text-indigo-200">
                PRAMAAN Engine
              </span>
              <Sparkles className="w-4 h-4 text-cyan-300 animate-pulse" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
