const logger = require('../utils/logger');

// Dependencies are loaded on request so that loading the admin routes does not open database or Redis connections.
exports.get = async (_req, res) => {
  try {
    const db = require('../models');
    const redis = require('../redisClient');
    const { minioClient, BUCKET_NAME } = require('../utils/minioClient');
    const { collect } = require('../services/systemHealth');
    return res.json(await collect({ db, redis, storage: minioClient, bucket: BUCKET_NAME, aiServiceUrl: process.env.AI_SERVICE_URL || 'http://ai-service:8000' }));
  } catch (error) {
    logger.error(error);
    return res.status(500).json({ message: 'Server error' });
  }
};
