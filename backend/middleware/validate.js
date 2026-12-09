import { AppError } from '../utils/errors.js';

export function validate({ body, query, params } = {}) {
  return (req, _res, next) => {
    try {
      if (params) {
        const parsed = params.safeParse(req.params);
        if (!parsed.success) {
          throw new AppError('Invalid route parameters', 400, 'VALIDATION_ERROR', parsed.error.flatten().fieldErrors);
        }
        req.params = parsed.data;
      }
      if (query) {
        const parsed = query.safeParse(req.query);
        if (!parsed.success) {
          throw new AppError('Invalid query parameters', 400, 'VALIDATION_ERROR', parsed.error.flatten().fieldErrors);
        }
        req.query = parsed.data;
      }
      if (body) {
        const parsed = body.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError('Validation failed', 400, 'VALIDATION_ERROR', parsed.error.flatten().fieldErrors);
        }
        req.body = parsed.data;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
