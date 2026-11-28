const { getUserState } = require('./network');
const { getOperationDelayMs } = require('../models/store');

function getCurrentAccountId() {
  const state = getUserState();
  return String((state && state.accountId) || process.env.FARM_ACCOUNT_ID || '').trim();
}

/**
 * Returns the configured delay when the unified operation-delay switch is on.
 * A null result means callers should keep their existing built-in pacing.
 */
function getConfiguredOperationDelayMs(operation) {
  return getOperationDelayMs(getCurrentAccountId(), operation);
}

module.exports = {
  getConfiguredOperationDelayMs,
};
