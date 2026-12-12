// sequelize-cli configuration.
//
// Delegates entirely to `platform/database/options.js`, which is also used by the
// application runtime. This guarantees `db:migrate` targets the same database,
// host, credentials and pool settings as the running API.
const { getCliConfig } = require('./options');

module.exports = getCliConfig();
