// Baseline category documents shown when filtering in Reports (Passed, Needs Review, Rejected)
export const categorySampleDocuments = {
  Passed: [
    {
      id: 'rep-pass-1',
      name: 'Degree_Certificate_2026.pdf',
      type: 'PDF',
      size: '2.1 MB',
      uploadDate: '13 Nov 2026',
      uploadTime: '11:15 AM',
      applicantName: 'Vikram Mehta',
      status: 'Passed',
      confidenceScore: 97,
      issuesCount: 0,
      extractedInfo: {
        name: 'Vikram Mehta',
        email: 'vikram.m@example.com',
        phone: '+91 98111 22233',
        education: 'B.Tech - Information Technology',
        experience: '3 years',
        skills: ['Cloud Architecture', 'Python', 'Docker'],
        currentRole: 'DevOps Engineer',
        institution: 'Indian Institute of Technology'
      },
      checklist: [
        { id: 'c1', label: 'Required Fields', value: 'Complete', status: 'success' },
        { id: 'c2', label: 'Document Readability', value: 'High Quality', status: 'success' },
        { id: 'c3', label: 'Missing Information', value: 'None', status: 'success' },
        { id: 'c4', label: 'Inconsistencies', value: 'None detected', status: 'success' },
        { id: 'c5', label: 'Final Status', value: 'Passed', status: 'success' }
      ],
      detectedIssues: []
    },
    {
      id: 'rep-pass-2',
      name: 'Passport_Verification_Copy.jpg',
      type: 'JPG',
      size: '3.4 MB',
      uploadDate: '13 Nov 2026',
      uploadTime: '10:45 AM',
      applicantName: 'Priya Sharma',
      status: 'Passed',
      confidenceScore: 95,
      issuesCount: 0,
      extractedInfo: {
        name: 'Priya Sharma',
        email: 'priya.s@example.com',
        phone: '+91 94555 66778',
        education: 'National Identity Document',
        experience: 'N/A',
        skills: [],
        currentRole: 'Applicant',
        institution: 'Regional Passport Office'
      },
      checklist: [
        { id: 'c1', label: 'Required Fields', value: 'Complete', status: 'success' },
        { id: 'c2', label: 'Document Readability', value: 'Clear Scan', status: 'success' },
        { id: 'c3', label: 'Missing Information', value: 'None', status: 'success' },
        { id: 'c4', label: 'Inconsistencies', value: 'None', status: 'success' },
        { id: 'c5', label: 'Final Status', value: 'Passed', status: 'success' }
      ],
      detectedIssues: []
    }
  ],
  'Needs Review': [
    {
      id: 'rep-rev-1',
      name: 'Resume_Candidate_Review.pdf',
      type: 'PDF',
      size: '2.4 MB',
      uploadDate: '13 Nov 2026',
      uploadTime: '09:30 AM',
      applicantName: 'John Doe',
      status: 'Needs Review',
      confidenceScore: 84,
      issuesCount: 2,
      extractedInfo: {
        name: 'John Doe',
        email: 'john.doe@example.com',
        phone: '+91 98765 43210',
        education: 'B.Tech - Computer Science',
        experience: '2 years',
        skills: ['React', 'Node.js', 'Python'],
        currentRole: 'Software Engineer',
        institution: 'National Institute of Technology'
      },
      checklist: [
        { id: 'c1', label: 'Required Fields', value: 'Complete', status: 'success' },
        { id: 'c2', label: 'Document Readability', value: 'Good', status: 'success' },
        { id: 'c3', label: 'Missing Information', value: '1 Field', status: 'warning' },
        { id: 'c4', label: 'Inconsistencies', value: '2 potential issues', status: 'danger' },
        { id: 'c5', label: 'Final Status', value: 'Needs Review', status: 'danger' }
      ],
      detectedIssues: [
        'Missing permanent address line in document header.',
        'Employment timeline dates overlap between two past tenures.'
      ]
    }
  ],
  Rejected: [
    {
      id: 'rep-rej-1',
      name: 'Corrupted_Identity_Form.pdf',
      type: 'PDF',
      size: '0.8 MB',
      uploadDate: '12 Nov 2026',
      uploadTime: '04:15 PM',
      applicantName: 'Anonymous Applicant',
      status: 'Rejected',
      confidenceScore: 38,
      issuesCount: 3,
      extractedInfo: {
        name: 'Unreadable / Damaged',
        email: 'N/A',
        phone: 'N/A',
        education: 'N/A',
        experience: 'N/A',
        skills: [],
        currentRole: 'N/A',
        institution: 'N/A'
      },
      checklist: [
        { id: 'c1', label: 'Required Fields', value: 'Missing 4 fields', status: 'danger' },
        { id: 'c2', label: 'Document Readability', value: 'Severe Blur / Cutoff', status: 'danger' },
        { id: 'c3', label: 'Missing Information', value: 'Missing Signature & Seal', status: 'danger' },
        { id: 'c4', label: 'Inconsistencies', value: 'Forged stamp pattern detected', status: 'danger' },
        { id: 'c5', label: 'Final Status', value: 'Rejected', status: 'danger' }
      ],
      detectedIssues: [
        'Document resolution too low for automated optical character recognition.',
        'Seal and digital signature invalid or forged.',
        'Critical mandatory personal fields missing.'
      ]
    }
  ]
};

export const initialScreeningActivity = [
  { date: 'Nov 07', completed: 65, review: 15, pending: 20 },
  { date: 'Nov 08', completed: 80, review: 20, pending: 15 },
  { date: 'Nov 09', completed: 95, review: 25, pending: 10 },
  { date: 'Nov 10', completed: 110, review: 18, pending: 22 },
  { date: 'Nov 11', completed: 130, review: 30, pending: 25 },
  { date: 'Nov 12', completed: 155, review: 35, pending: 18 },
  { date: 'Nov 13', completed: 175, review: 40, pending: 30 }
];

export const defaultReportsOverview = {
  total: '1,250',
  totalGrowth: '+12%',
  passed: '980',
  passedGrowth: '+8%',
  needsReview: '150',
  needsReviewGrowth: '-5%',
  rejected: '120',
  rejectedGrowth: '+3%',
  donutBreakdown: {
    passed: 78,
    needsReview: 12,
    rejected: 10
  },
  commonIssues: [
    { label: 'Missing mandatory address information', count: 45, max: 60, color: '#6366f1' },
    { label: 'Timeline & date discrepancies', count: 32, max: 60, color: '#3b82f6' },
    { label: 'Unreadable or blurred scan', count: 21, max: 60, color: '#0ea5e9' },
    { label: 'Invalid digital signature / seal format', count: 12, max: 60, color: '#a855f7' }
  ]
};
