const { buildAuthSession } = require('@platform/auth/context');

const checkAuth = async (req, res) => {
  const session = buildAuthSession(req.user || null, req.auth || null);

  res.status(200).json({
    data: {
      session,
      isAuthenticated: Boolean(req.user),
    },
  });
};

module.exports = {
  checkAuth,
};
