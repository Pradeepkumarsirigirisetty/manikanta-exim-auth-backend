const { env } = require('../config/env');

/**
 * Lightweight CORS middleware allowing configured browser frontend origins
 * (for example, your custom domain and local Vite dev server) to call the API.
 */
function corsMiddleware(req, res, next) {
  const requestOrigin = req.headers.origin;
  const allowedOrigins = env.CORS_ORIGINS || [];

  if (requestOrigin) {
    const normalizedOrigin = requestOrigin.replace(/\/+$/, '');
    const isAllowed =
      allowedOrigins.includes('*') || allowedOrigins.includes(normalizedOrigin);

    if (isAllowed) {
      res.setHeader('Access-Control-Allow-Origin', normalizedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET, POST, PATCH, DELETE, OPTIONS'
      );
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, Accept'
      );
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    }
  }

  if (req.method === 'OPTIONS') {
    return res.status(204).send();
  }

  return next();
}

module.exports = {
  corsMiddleware
};
