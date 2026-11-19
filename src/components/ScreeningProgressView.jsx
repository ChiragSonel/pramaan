import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  Clock,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  Zap
} from 'lucide-react';

export default function ScreeningProgressView({
  setActiveTab,
  showToast,
  documentBeingScreened,
  onScreeningComplete,
  currentUser
}) {
  const [progress, setProgress] = useState(65);
  const [currentStep, setCurrentStep] = useState(3);
  const [isAutoAdvancing, setIsAutoAdvancing] = useState(false);

  const docName = documentBeingScreened?.name || 'Resume_JohnDoe.pdf';
  const docType = documentBeingScreened?.type || 'PDF';

  const finishScreening = (status = 'Needs Review') => {
    const newDoc = {
      id: `scanned-${Date.now()}`,
      name: docName,
      type: docType,
      size: documentBeingScreened?.size || '2.4 MB',
      uploadDate: '13 Nov 2026',
      uploadTime: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      applicantName: currentUser?.name || 'Ankit Patel',
      status: status,
      confidenceScore: status === 'Passed' ? 96 : 84,
      extractedInfo: {
        name: currentUser?.name || 'John Doe',
        email: currentUser?.email || 'john.doe@example.com',
        phone: '+91 98765 43210',
        education: 'B.Tech - Computer Science',
        experience: '2 years',
        skills: ['React', 'Node.js', 'Python', 'TailwindCSS'],
        currentRole: 'Software Engineer',
        institution: 'National Institute of Technology'
      },
      checklist: [
        { id: 'c1', label: 'Required Fields', value: 'Complete', status: 'success' },
        { id: 'c2', label: 'Document Readability', value: 'Good', status: 'success' },
        { id: 'c3', label: 'Missing Information', value: status === 'Passed' ? 'None' : '1 Field', status: status === 'Passed' ? 'success' : 'warning' },
        { id: 'c4', label: 'Inconsistencies', value: status === 'Passed' ? 'None' : '2 potential issues', status: status === 'Passed' ? 'success' : 'danger' },
        { id: 'c5', label: 'Final Status', value: status, status: status === 'Passed' ? 'success' : 'danger' }
      ],
      detectedIssues: status === 'Passed' ? [] : [
        'Missing permanent address line in document header.',
        'Experience dates do not match with the mentioned duration.'
      ]
    };

    onScreeningComplete(newDoc);
    showToast(`AI Screening completed for ${docName}! Added to Reports.`, 'success');
    setActiveTab('results');
  };

  const steps = [
    {
      id: 1,
      title: '1. Document Uploaded',
      status: 'completed',
      time: '10:24 AM'
    },
    {
      id: 2,
      title: '2. Extracting Text',
      status: 'completed',
      time: '10:24 AM'
    },
    {
      id: 3,
      title: '3. Analyzing Document',
      status: currentStep === 3 ? 'in-progress' : currentStep > 3 ? 'completed' : 'pending',
      time: '10:25 AM'
    },
    {
      id: 4,
      title: '4. Checking Requirements',
      status: currentStep === 4 ? 'in-progress' : currentStep > 4 ? 'completed' : 'pending',
      time: currentStep >= 4 ? '10:26 AM' : 'Pending'
    },
    {
      id: 5,
      title: '5. Generating Report',
      status: currentStep === 5 ? 'in-progress' : currentStep > 5 ? 'completed' : 'pending',
      time: currentStep >= 5 ? '10:27 AM' : 'Pending'
    }
  ];

  useEffect(() => {
    let timer;
    if (isAutoAdvancing) {
      timer = setInterval(() => {
        setProgress((prev) => {
          if (prev >= 100) {
            clearInterval(timer);
            setTimeout(() => {
              finishScreening('Needs Review');
            }, 600);
            return 100;
          }
          const next = prev + 5;
          if (next >= 85) setCurrentStep(5);
          else if (next >= 75) setCurrentStep(4);
          return next;
        });
      }, 300);
    }
    return () => clearInterval(timer);
  }, [isAutoAdvancing]);

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            AI Screening in Progress
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            PRAMAAN AI is screening: <strong className="text-indigo-600">{docName}</strong>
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
            <span>{isAutoAdvancing ? 'Simulating Live...' : 'Simulate Live'}</span>
          </button>

          <button
            onClick={() => finishScreening('Needs Review')}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-indigo-50 text-indigo-600 border border-indigo-200/60 hover:bg-indigo-100/70 transition-all flex items-center gap-1.5"
          >
            <span>Fast Forward & Record</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Grid: Steps (Left) + Gauge/Visualizer (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Card: Vertical Step Progress Checklist */}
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

        {/* Right Card: Circular Progress & Laser Beam Document Card */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 lg:p-8 flex flex-col items-center justify-center text-center">
          <div className="relative w-36 h-36 flex items-center justify-center mb-5">
            <svg className="w-full h-full transform -rotate-90" viewBox="0 0 100 100">
              <circle
                cx="50"
                cy="50"
                r="42"
                className="text-slate-100"
                strokeWidth="7"
                stroke="currentColor"
                fill="transparent"
              />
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
          <p className="text-xs text-slate-500 max-w-sm mb-6 leading-relaxed">
            AI is extracting key information and checking against predefined rules.
          </p>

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
                PRAMAAN OCR v4.2
              </span>
              <Sparkles className="w-4 h-4 text-cyan-300 animate-pulse" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
