const authService = require('../services/auth.service');
const apiResponse = require('../utils/apiResponse');

exports.login = async (req, res, next) => {
  try {
    const { email, identifier, password } = req.body;
    const data = await authService.login({ email, identifier, password });
    const msg = data.requiresTwoFactor ? 'Two-factor verification required' : 'Login successful';
    return apiResponse.ok(res, data, msg);
  } catch (err) {
    return next(err);
  }
};

exports.verifyTwoFactorLogin = async (req, res, next) => {
  try {
    const { tempToken, code } = req.body;
    const data = await authService.verifyTwoFactorLogin({ tempToken, code });
    return apiResponse.ok(res, data, 'Login successful');
  } catch (err) {
    return next(err);
  }
};

exports.setupTwoFactor = async (req, res, next) => {
  try {
    const data = await authService.setupTwoFactor(req.user.id);
    return apiResponse.ok(res, data, '2FA setup initiated');
  } catch (err) {
    return next(err);
  }
};

exports.enableTwoFactor = async (req, res, next) => {
  try {
    const data = await authService.enableTwoFactor(req.user.id, req.body.code);
    return apiResponse.ok(res, data, 'Two-factor authentication enabled');
  } catch (err) {
    return next(err);
  }
};

exports.disableTwoFactor = async (req, res, next) => {
  try {
    const data = await authService.disableTwoFactor(req.user.id, req.body);
    return apiResponse.ok(res, data, 'Two-factor authentication disabled');
  } catch (err) {
    return next(err);
  }
};

exports.logout = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    await authService.logout({ refreshToken });
    return apiResponse.noContent(res);
  } catch (err) {
    return next(err);
  }
};

exports.refreshToken = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    const data = await authService.rotateRefreshToken({ refreshToken });
    return apiResponse.ok(res, data, 'Tokens rotated successfully');
  } catch (err) {
    return next(err);
  }
};

exports.forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body;
    await authService.forgotPassword({ email });
    return apiResponse.ok(res, null, 'If that email exists, reset link has been logged.');
  } catch (err) {
    return next(err);
  }
};

exports.resetPassword = async (req, res, next) => {
  try {
    const { resetToken, newPassword } = req.body;
    await authService.resetPassword({ resetToken, newPassword });
    return apiResponse.ok(res, null, 'Password reset successful');
  } catch (err) {
    return next(err);
  }
};

exports.me = async (req, res, next) => {
  try {
    const data = await authService.me(req.user.id);
    return apiResponse.ok(res, data, 'Profile retrieved successfully');
  } catch (err) {
    return next(err);
  }
};

exports.changePassword = async (req, res, next) => {
  try {
    const { oldPassword, newPassword } = req.body;
    await authService.changePassword(req.user.id, { oldPassword, newPassword });
    return apiResponse.ok(res, null, 'Password changed successfully');
  } catch (err) {
    return next(err);
  }
};

exports.updateSignature = async (req, res, next) => {
  try {
    const data = await authService.updateSignature(req.user.id, req.body.signatureUrl);
    return apiResponse.ok(
      res,
      data,
      data.signatureUrl ? 'Signature updated successfully' : 'Signature removed successfully',
    );
  } catch (err) {
    return next(err);
  }
};

exports.updateProfile = async (req, res, next) => {
  try {
    const data = await authService.updateProfile(req.user.id, req.body);
    return apiResponse.ok(res, data, 'Profile updated successfully');
  } catch (err) {
    return next(err);
  }
};

exports.getMyWallet = async (req, res, next) => {
  try {
    const data = await authService.getMyWallet(req.user.id);
    return apiResponse.ok(res, data, 'Wallet summary retrieved successfully');
  } catch (err) {
    return next(err);
  }
};
