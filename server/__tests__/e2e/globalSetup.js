require('./env');
const { assertE2EEnvironment } = require('./helpers');

module.exports = async () => {
  assertE2EEnvironment();
};
