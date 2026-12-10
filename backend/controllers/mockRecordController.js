import {
  listMockRecords,
  createMockRecord,
  updateMockRecord,
  deleteMockRecord
} from '../services/mockRecordService.js';
import { writeAuditLog } from '../services/auditService.js';

export function getMockRecords(req, res, next) {
  try {
    const { category = '', search = '' } = req.query;
    const records = listMockRecords({ category, search });
    res.json({
      isMockDatabase: true,
      disclaimer:
        'Internal mock/test team reference records only. Not connected to any official government registry.',
      records
    });
  } catch (err) {
    next(err);
  }
}

export function addMockRecord(req, res, next) {
  try {
    const record = createMockRecord(req.body, req.user.id);
    writeAuditLog({
      userId: req.user.id,
      action: 'MOCK_RECORD_CREATE',
      targetType: 'mock_record',
      targetId: record.id,
      metadata: {
        documentType: record.documentType,
        documentNumberMasked: record.documentNumberMasked,
        memberGroup: record.memberGroup
      }
    });
    res.status(201).json({ record });
  } catch (err) {
    next(err);
  }
}

export function patchMockRecord(req, res, next) {
  try {
    const record = updateMockRecord(req.params.id, req.body);
    writeAuditLog({
      userId: req.user.id,
      action: 'MOCK_RECORD_UPDATE',
      targetType: 'mock_record',
      targetId: record.id,
      metadata: {
        documentType: record.documentType,
        documentNumberMasked: record.documentNumberMasked,
        isActive: record.isActive
      }
    });
    res.json({ record });
  } catch (err) {
    next(err);
  }
}

export function removeMockRecord(req, res, next) {
  try {
    const result = deleteMockRecord(req.params.id);
    writeAuditLog({
      userId: req.user.id,
      action: 'MOCK_RECORD_DELETE',
      targetType: 'mock_record',
      targetId: req.params.id,
      metadata: {}
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
}
