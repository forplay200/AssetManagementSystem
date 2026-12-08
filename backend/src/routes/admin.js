const express = require('express');
const auth = require('../middleware/auth');
const { authorizeAccountPermission } = require('../middleware/rbac');
const userController = require('../controllers/userController');

const router = express.Router();

// Platform-scoped, read-only views for System Administrators. They describe workspaces without opening them.
router.use(auth);
router.use(authorizeAccountPermission('manageUsers'));

router.get('/workspaces/without-active-owner', userController.workspacesWithoutActiveOwner);
router.get('/system-health', require('../controllers/systemHealthController').get);

module.exports = router;
