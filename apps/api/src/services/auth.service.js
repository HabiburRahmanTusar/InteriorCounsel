const User = require('../models/User');
const RefreshToken = require('../models/RefreshToken');
const jwt = require('jsonwebtoken');
const config = require('../config');
const totp = require('../utils/totp');

async function issueSessionTokens(user) {
  const accessToken = jwt.sign(
    { sub: user._id, role: user.role, employeeId: user.employeeId },
    config.jwt.accessSecret,
    { expiresIn: config.jwt.accessExpiresIn },
  );

  const refreshToken = jwt.sign({ sub: user._id }, config.jwt.refreshSecret, {
    expiresIn: config.jwt.refreshExpiresIn,
  });

  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);

  await RefreshToken.create({
    userId: user._id,
    token: refreshToken,
    expiresAt,
  });

  return {
    id: user._id,
    employeeId: user.employeeId,
    username: user.username || '',
    name: user.name,
    email: user.email,
    role: user.role,
    twoFactorEnabled: Boolean(user.twoFactorEnabled),
    accessToken,
    refreshToken,
  };
}

exports.login = async function login({ email, identifier, password }) {
  const rawId = String(identifier || email || '').trim();
  if (!rawId) {
    const error = new Error('Email, username, or employee ID is required');
    error.status = 400;
    throw error;
  }

  const user = await User.findOne({
    $or: [
      { email: rawId.toLowerCase() },
      { username: rawId.toLowerCase() },
      { employeeId: rawId.toUpperCase() },
    ],
  }).select('+password +twoFactorSecret +twoFactorBackupCodes');

  if (!user) {
    const error = new Error('Invalid credentials');
    error.status = 401;
    throw error;
  }

  if (user.status !== 'active') {
    const error = new Error('Your account is deactivated');
    error.status = 403;
    throw error;
  }

  const isMatch = await user.comparePassword(password);
  if (!isMatch) {
    const error = new Error('Invalid credentials');
    error.status = 401;
    throw error;
  }

  if (user.twoFactorEnabled && user.twoFactorSecret) {
    const tempToken = jwt.sign(
      { sub: user._id, purpose: '2fa_login' },
      config.jwt.accessSecret,
      { expiresIn: '5m' },
    );
    return {
      requiresTwoFactor: true,
      tempToken,
      email: user.email,
      name: user.name,
    };
  }

  return issueSessionTokens(user);
};

exports.verifyTwoFactorLogin = async function verifyTwoFactorLogin({ tempToken, code }) {
  let decoded;
  try {
    decoded = jwt.verify(tempToken, config.jwt.accessSecret);
  } catch (err) {
    const error = new Error('Two-factor verification session expired. Please sign in again.');
    error.status = 401;
    throw error;
  }

  if (!decoded || decoded.purpose !== '2fa_login' || !decoded.sub) {
    const error = new Error('Invalid two-factor verification session.');
    error.status = 401;
    throw error;
  }

  const user = await User.findById(decoded.sub).select('+twoFactorSecret +twoFactorBackupCodes');
  if (!user || user.status !== 'active' || !user.twoFactorEnabled || !user.twoFactorSecret) {
    const error = new Error('Two-factor authentication is not active for this account.');
    error.status = 401;
    throw error;
  }

  const totpOk = totp.verifyTotpCode(user.twoFactorSecret, code);
  if (!totpOk) {
    const hashed = totp.hashBackupCode(code);
    const idx = (user.twoFactorBackupCodes || []).indexOf(hashed);
    if (idx === -1) {
      const error = new Error('Invalid two-factor authentication code');
      error.status = 401;
      throw error;
    }
    user.twoFactorBackupCodes.splice(idx, 1);
    await user.save();
  }

  return issueSessionTokens(user);
};

exports.setupTwoFactor = async function setupTwoFactor(userId) {
  const user = await User.findById(userId);
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }

  const secret = totp.generateTotpSecret();
  user.twoFactorTempSecret = secret;
  await user.save();

  const accountName = user.email || user.username || user.employeeId;
  return {
    secret,
    otpauthUrl: totp.buildOtpAuthUri({ secret, accountName, issuer: 'Interior Counsel' }),
    issuer: 'Interior Counsel',
    accountName,
  };
};

exports.enableTwoFactor = async function enableTwoFactor(userId, code) {
  const user = await User.findById(userId).select(
    '+twoFactorTempSecret +twoFactorSecret +twoFactorBackupCodes',
  );
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }

  if (!user.twoFactorTempSecret) {
    const error = new Error('Please start 2FA setup first');
    error.status = 400;
    throw error;
  }

  if (!totp.verifyTotpCode(user.twoFactorTempSecret, code)) {
    const error = new Error('Invalid 6-digit verification code');
    error.status = 400;
    throw error;
  }

  const backupCodes = totp.generateBackupCodes(8);
  user.twoFactorSecret = user.twoFactorTempSecret;
  user.twoFactorTempSecret = '';
  user.twoFactorEnabled = true;
  user.twoFactorEnabledAt = new Date();
  user.twoFactorBackupCodes = backupCodes.map(totp.hashBackupCode);
  await user.save();

  return {
    twoFactorEnabled: true,
    backupCodes,
  };
};

exports.disableTwoFactor = async function disableTwoFactor(userId, { password, code }) {
  const user = await User.findById(userId).select(
    '+password +twoFactorSecret +twoFactorBackupCodes',
  );
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }

  const isMatch = await user.comparePassword(password);
  if (!isMatch) {
    const error = new Error('Invalid password');
    error.status = 400;
    throw error;
  }

  const totpOk = user.twoFactorSecret ? totp.verifyTotpCode(user.twoFactorSecret, code) : false;
  const hashed = totp.hashBackupCode(code);
  const backupOk = (user.twoFactorBackupCodes || []).includes(hashed);
  if (!totpOk && !backupOk) {
    const error = new Error('Invalid 2FA verification code');
    error.status = 400;
    throw error;
  }

  user.twoFactorEnabled = false;
  user.twoFactorSecret = '';
  user.twoFactorTempSecret = '';
  user.twoFactorBackupCodes = [];
  user.twoFactorEnabledAt = undefined;
  await user.save();

  return { twoFactorEnabled: false };
};

exports.logout = async function logout({ refreshToken }) {
  if (refreshToken) {
    await RefreshToken.deleteOne({ token: refreshToken });
  }
};

exports.rotateRefreshToken = async function rotateRefreshToken({ refreshToken }) {
  let decoded;
  try {
    decoded = jwt.verify(refreshToken, config.jwt.refreshSecret);
  } catch (err) {
    const error = new Error('Invalid or expired refresh token');
    error.status = 401;
    throw error;
  }

  const existingToken = await RefreshToken.findOne({ token: refreshToken });
  if (!existingToken) {
    const error = new Error('Refresh token not found or already used');
    error.status = 401;
    throw error;
  }

  await RefreshToken.deleteOne({ token: refreshToken });

  const user = await User.findById(decoded.sub);
  if (!user || user.status !== 'active') {
    const error = new Error('User not found or deactivated');
    error.status = 401;
    throw error;
  }

  const newAccessToken = jwt.sign(
    { sub: user._id, role: user.role, employeeId: user.employeeId },
    config.jwt.accessSecret,
    { expiresIn: config.jwt.accessExpiresIn },
  );

  const newRefreshToken = jwt.sign({ sub: user._id }, config.jwt.refreshSecret, {
    expiresIn: config.jwt.refreshExpiresIn,
  });

  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);

  await RefreshToken.create({
    userId: user._id,
    token: newRefreshToken,
    expiresAt,
  });

  return {
    id: user._id,
    employeeId: user.employeeId,
    name: user.name,
    email: user.email,
    role: user.role,
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
  };
};

exports.forgotPassword = async function forgotPassword({ email }) {
  const user = await User.findOne({ email });
  if (!user) {
    return;
  }
  console.log(`Password reset requested for email: ${email}`);
};

exports.resetPassword = async function resetPassword({ resetToken, newPassword }) {
  console.log(`Resetting password with token: ${resetToken}`);
};

exports.me = async function me(userId) {
  const user = await User.findById(userId)
    .populate('shiftId')
    .populate('employeeType')
    .populate('reportsTo', 'name employeeId designation');
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }
  return user.toSafeJSON();
};

exports.changePassword = async function changePassword(userId, { oldPassword, newPassword }) {
  const user = await User.findById(userId).select('+password');
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }

  const isMatch = await user.comparePassword(oldPassword);
  if (!isMatch) {
    const error = new Error('Invalid old password');
    error.status = 400;
    throw error;
  }

  user.password = newPassword;
  await user.save();
};

exports.updateSignature = async function updateSignature(userId, signatureUrl) {
  const user = await User.findById(userId)
    .populate('shiftId')
    .populate('employeeType')
    .populate('reportsTo', 'name employeeId designation');
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }

  const cleanUrl = (signatureUrl || '').trim();
  if (
    cleanUrl &&
    !cleanUrl.startsWith('data:image/') &&
    !cleanUrl.startsWith('http://') &&
    !cleanUrl.startsWith('https://')
  ) {
    const error = new Error('Invalid signature image format');
    error.status = 400;
    throw error;
  }

  user.signatureUrl = cleanUrl;
  await user.save();
  return user.toSafeJSON();
};

const SELF_EDITABLE_FIELDS = [
  'phone',
  'dob',
  'gender',
  'bloodGroup',
  'nid',
  'passport',
  'maritalStatus',
  'religion',
  'nationality',
  'fatherName',
  'fatherMobile',
  'motherName',
  'motherMobile',
  'spouseName',
  'spouseMobile',
  'childrenNames',
  'presentAddress',
  'permanentAddress',
  'city',
  'district',
  'division',
  'postalCode',
  'previousExperience',
  'emergencyContact',
  'education',
];

exports.updateProfile = async function updateProfile(userId, payload) {
  const user = await User.findById(userId);
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }

  for (const field of SELF_EDITABLE_FIELDS) {
    if (payload[field] === undefined) continue;

    if (field === 'childrenNames') {
      user.childrenNames = Array.isArray(payload.childrenNames)
        ? payload.childrenNames.map((n) => String(n || '').trim()).filter(Boolean)
        : [];
    } else if (field === 'education') {
      user.education = Array.isArray(payload.education)
        ? payload.education
            .map((e) => ({
              degree: String(e?.degree || '').trim(),
              institution: String(e?.institution || '').trim(),
              passingYear: String(e?.passingYear || '').trim(),
              result: String(e?.result || '').trim(),
            }))
            .filter((e) => e.degree || e.institution)
        : [];
    } else if (field === 'emergencyContact') {
      const ec = payload.emergencyContact || {};
      user.emergencyContact = {
        name: String(ec.name || '').trim(),
        relationship: String(ec.relationship || '').trim(),
        phone: String(ec.phone || '').trim(),
        email: String(ec.email || '').trim(),
        address: String(ec.address || '').trim(),
      };
    } else {
      user[field] = payload[field] === null ? '' : String(payload[field]).trim();
    }
  }

  await user.save();
  await user.populate('shiftId');
  await user.populate('employeeType');
  await user.populate('reportsTo', 'name employeeId designation');
  return user.toSafeJSON();
};

exports.getMyWallet = async function getMyWallet(userId) {
  const SalaryRecord = require('../models/SalaryRecord');
  const CashOut = require('../models/CashOut');
  const CashIn = require('../models/CashIn');
  const ShareholderWallet = require('../models/ShareholderWallet');

  const user = await User.findById(userId)
    .populate('shiftId')
    .populate('employeeType');
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }

  const [salaryRecords, cashOuts, cashIns, shareholderWallet] = await Promise.all([
    SalaryRecord.find({ employeeId: userId }).sort({ month: -1 }).limit(24),
    CashOut.find({ employeeId: userId }).sort({ date: -1 }).limit(100),
    CashIn.find({ employeeId: userId }).sort({ date: -1 }).limit(100),
    ShareholderWallet.findOne({ shareholderId: userId, status: 'active' }),
  ]);

  const monthlyGrossSalary = Number(user.salaryStructure?.grossSalary || user.salary || 0);
  const paidFromRecords = salaryRecords
    .filter((r) => r.status === 'Paid')
    .reduce((acc, r) => acc + (Number(r.finalPayableSalary) || 0), 0);
  const paidFromCashOut = cashOuts
    .filter((c) => c.type === 'salary')
    .reduce((acc, c) => acc + (Number(c.amount) || 0), 0);
  const totalSalaryPaid = Number(Math.max(paidFromRecords, paidFromCashOut).toFixed(2));
  const pendingSalary = Number(
    salaryRecords
      .filter((r) => r.status !== 'Paid')
      .reduce((acc, r) => acc + (Number(r.finalPayableSalary) || 0), 0)
      .toFixed(2),
  );

  const totalLoanTaken = Number(
    cashOuts
      .filter((c) => c.type === 'employee_loan')
      .reduce((acc, c) => acc + (Number(c.amount) || 0), 0)
      .toFixed(2),
  );
  const totalLoanRepaid = Number(
    cashIns
      .filter((c) => c.type === 'employee_loan_return')
      .reduce((acc, c) => acc + (Number(c.amount) || 0), 0)
      .toFixed(2),
  );
  const loanOutstanding = Math.max(0, Number((totalLoanTaken - totalLoanRepaid).toFixed(2)));

  const totalCommissionReceived = Number(
    cashOuts
      .filter((c) => c.type === 'commission')
      .reduce((acc, c) => acc + (Number(c.amount) || 0), 0)
      .toFixed(2),
  );

  const sharePercentage = Number(shareholderWallet?.sharePercentage || 0);
  const shareholderBalance = Number(shareholderWallet?.currentBalance || 0);
  const shareholderDistributed = Number(shareholderWallet?.totalDistributed || 0);
  const shareholderWithdrawn = Number(shareholderWallet?.totalWithdrawn || 0);

  const netWalletBalance = Number(((pendingSalary + shareholderBalance) - loanOutstanding).toFixed(2));

  const categoryLabels = {
    salary: 'Salary Payout',
    employee_loan: 'Loan Received',
    commission: 'Sales Commission',
    transport: 'Transport Allowance',
    conveyance: 'Conveyance',
    fitting_charge: 'Fitting Charge',
    employee_entertainment: 'Employee Entertainment',
  };

  const transactions = [];

  for (const c of cashOuts) {
    transactions.push({
      id: String(c._id),
      date: c.date || c.createdAt,
      group: c.type === 'employee_loan' ? 'loan' : c.type === 'commission' ? 'profit' : 'salary',
      category: categoryLabels[c.type] || String(c.type || 'Payout').replace(/_/g, ' '),
      direction: 'in',
      amount: Number(c.amount) || 0,
      reference: c.voucherNumber || '—',
      paymentMethod: c.paymentMethod || 'cash',
      notes: c.notes || '',
    });
  }

  for (const c of cashIns) {
    transactions.push({
      id: String(c._id),
      date: c.date || c.createdAt,
      group: c.type === 'employee_loan_return' ? 'loan' : 'salary',
      category: c.type === 'employee_loan_return' ? 'Loan Repayment' : String(c.type || 'Receipt').replace(/_/g, ' '),
      direction: 'out',
      amount: Number(c.amount) || 0,
      reference: c.receiptNumber || '—',
      paymentMethod: c.paymentMethod || 'cash',
      notes: c.notes || '',
    });
  }

  if (shareholderWallet && Array.isArray(shareholderWallet.transactions)) {
    for (const tx of shareholderWallet.transactions) {
      transactions.push({
        id: String(tx._id || `${tx.reference || 'sh'}-${tx.date}`),
        date: tx.date,
        group: 'profit',
        category: tx.type === 'distribution' ? 'Profit Share' : 'Profit Drawing',
        direction: tx.type === 'distribution' ? 'in' : 'out',
        amount: Number(tx.amount) || 0,
        reference: tx.reference || tx.month || '—',
        paymentMethod: 'wallet',
        notes: tx.notes || '',
      });
    }
  }

  transactions.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const loanTransactions = transactions.filter((t) => t.group === 'loan');

  return {
    user: user.toSafeJSON(),
    summary: {
      monthlyGrossSalary,
      totalSalaryPaid,
      pendingSalary,
      totalLoanTaken,
      totalLoanRepaid,
      loanOutstanding,
      totalCommissionReceived,
      sharePercentage,
      shareholderBalance,
      shareholderDistributed,
      shareholderWithdrawn,
      netWalletBalance,
    },
    salaryStructure: user.salaryStructure || {},
    currentMonthSalary: salaryRecords[0] || null,
    salaryRecords,
    loanTransactions,
    shareholderWallet: shareholderWallet || null,
    transactions,
  };
};
