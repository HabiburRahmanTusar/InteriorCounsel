const User = require('../models/User');
const Attendance = require('../models/Attendance');
const DeductionLog = require('../models/DeductionLog');
const LeaveBalance = require('../models/LeaveBalance');
const LeaveRequest = require('../models/LeaveRequest');
const SalaryRecord = require('../models/SalaryRecord');
const RefreshToken = require('../models/RefreshToken');
const leavePolicyService = require('./leavePolicy.service');
const automationService = require('./automation.service');
const { dayjs } = require('../utils/time');

exports.list = async function list({ page, limit, search, status }) {
  const query = {};

  if (search) {
    const rx = new RegExp(search, 'i');
    query.$or = [{ name: rx }, { email: rx }, { employeeId: rx }];
  }
  if (status) {
    query.status = status;
  }

  const total = await User.countDocuments(query);
  const items = await User.find(query)
    .skip((page - 1) * limit)
    .limit(limit)
    .populate('shiftId')
    .populate('employeeType')
    .populate('reportsTo', 'name employeeId designation role')
    .sort({ createdAt: -1 });

  return {
    items,
    total,
  };
};

exports.getById = async function getById(id) {
  const user = await User.findById(id)
    .populate('shiftId')
    .populate('employeeType')
    .populate('reportsTo', 'name employeeId designation role');
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }
  return user.toSafeJSON();
};

exports.create = async function create(payload) {
  // Check unique constraints
  const emailExists = await User.findOne({ email: payload.email });
  if (emailExists) {
    const error = new Error('Email is already taken');
    error.status = 400;
    throw error;
  }

  // Auto-generate sequential employee ID if not provided
  if (!payload.employeeId || !payload.employeeId.trim()) {
    const lastUser = await User.findOne({ employeeId: /^EMP\d+$/ }).sort({ employeeId: -1 });
    let nextNum = 1;
    if (lastUser) {
      const match = lastUser.employeeId.match(/^EMP(\d+)$/);
      if (match) {
        nextNum = parseInt(match[1], 10) + 1;
      }
    }
    payload.employeeId = `EMP${String(nextNum).padStart(5, '0')}`;
  } else {
    payload.employeeId = payload.employeeId.trim().toUpperCase();
    const idExists = await User.findOne({ employeeId: payload.employeeId });
    if (idExists) {
      const error = new Error(`Employee ID "${payload.employeeId}" is already taken`);
      error.status = 400;
      throw error;
    }
  }

  // Handle optional username (unique when provided)
  if (payload.username && payload.username.trim()) {
    payload.username = payload.username.trim().toLowerCase();
    const uExists = await User.findOne({ username: payload.username });
    if (uExists) {
      const error = new Error(`Username "${payload.username}" is already taken`);
      error.status = 400;
      throw error;
    }
  } else {
    delete payload.username;
  }

  // Set the password to the provided password, employee ID, or default
  const plainPassword =
    payload.password && String(payload.password).trim()
      ? String(payload.password).trim()
      : payload.employeeId || 'Attendly@123';
  payload.password = plainPassword;

  const user = await User.create(payload);
  leavePolicyService.syncEmployeeBalance(user._id, new Date().getFullYear()).catch(() => {});
  return { ...user.toSafeJSON(), initialPassword: plainPassword };
};

const SENSITIVE_FIELDS = [
  'employeeId',
  'username',
  'twoFactorEnabled',
  'name',
  'email',
  'role',
  'customMenus',
  'status',
  'password',
  'salary',
  'salaryStructure',
  'designation',
  'department',
  'shiftId',
  'employeeType',
  'reportsTo',
  'joiningDate',
  'resignationDate',
  'yearlyLeaveAllowance',
  'monthlyTargetHours',
  'hourlyDeductionEnabled',
  'unusedLeaveEncashmentEnabled',
  'excessLeaveDeductionEnabled',
  'attendanceDeductionDays',
  'grade',
  'workLocation',
  'section',
  'jobType',
  'probationPeriod',
  'confirmationDate',
  'contractNo',
  'recruitmentSource',
  'supervisor',
];

function isSensitiveFieldChanged(user, field, nextVal) {
  if (field === 'password') {
    return Boolean(nextVal && String(nextVal).trim());
  }
  const currVal = user[field];
  if (field === 'salaryStructure') {
    if (!nextVal || typeof nextVal !== 'object') return false;
    const keys = ['basic', 'houseRent', 'medical', 'transport', 'food', 'otherAllowance', 'providentFund', 'tax'];
    return keys.some((k) => nextVal[k] !== undefined && Number(nextVal[k]) !== Number(currVal?.[k] || 0));
  }
  if (field === 'joiningDate' || field === 'resignationDate') {
    const currStr = currVal ? new Date(currVal).toISOString().slice(0, 10) : '';
    const nextStr = nextVal ? new Date(nextVal).toISOString().slice(0, 10) : '';
    return currStr !== nextStr;
  }
  if (field === 'shiftId' || field === 'employeeType' || field === 'reportsTo') {
    return String(currVal || '') !== String(nextVal || '');
  }
  if (typeof currVal === 'boolean') {
    return Boolean(nextVal) !== currVal;
  }
  if (typeof currVal === 'number') {
    return Number(nextVal) !== currVal;
  }
  return String(currVal ?? '') !== String(nextVal ?? '');
}

exports.update = async function update(id, payload, actorRole) {
  const user = await User.findById(id);
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }

  if (actorRole && actorRole !== 'admin') {
    const attempted = SENSITIVE_FIELDS.filter(
      (field) => payload[field] !== undefined && isSensitiveFieldChanged(user, field, payload[field]),
    );
    if (attempted.length > 0) {
      const error = new Error('Only Admin can edit sensitive employee data');
      error.status = 403;
      error.statusCode = 403;
      throw error;
    }
  }

  if (payload.email && payload.email !== user.email) {
    const exists = await User.findOne({ email: payload.email });
    if (exists) {
      const error = new Error('Email is already taken');
      error.status = 400;
      throw error;
    }
  }

  if (payload.employeeId && payload.employeeId !== user.employeeId) {
    const exists = await User.findOne({ employeeId: payload.employeeId });
    if (exists) {
      const error = new Error('Employee ID is already taken');
      error.status = 400;
      throw error;
    }
  }

  if (payload.username !== undefined) {
    const cleanUsername = payload.username ? String(payload.username).trim().toLowerCase() : '';
    if (!cleanUsername) {
      user.username = undefined;
      delete payload.username;
    } else if (cleanUsername !== user.username) {
      const exists = await User.findOne({ username: cleanUsername, _id: { $ne: user._id } });
      if (exists) {
        const error = new Error('Username is already taken');
        error.status = 400;
        throw error;
      }
      payload.username = cleanUsername;
    }
  }

  Object.assign(user, payload);
  await user.save();
  return user.toSafeJSON();
};

exports.resetTwoFactor = async function resetTwoFactor(id) {
  const user = await User.findById(id);
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }
  user.twoFactorEnabled = false;
  user.twoFactorSecret = '';
  user.twoFactorTempSecret = '';
  user.twoFactorBackupCodes = [];
  user.twoFactorEnabledAt = undefined;
  await user.save();
  return user.toSafeJSON();
};

exports.remove = async function remove(id) {
  const user = await User.findById(id);
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }
  if (user.role === 'admin') {
    const error = new Error('Cannot delete admin users');
    error.status = 403;
    throw error;
  }

  // Delete all related employee data cascade
  await Promise.all([
    Attendance.deleteMany({ employeeId: id }),
    DeductionLog.deleteMany({ employeeId: id }),
    LeaveBalance.deleteMany({ employeeId: id }),
    LeaveRequest.deleteMany({ employeeId: id }),
    SalaryRecord.deleteMany({ employeeId: id }),
    RefreshToken.deleteMany({ userId: id }),
    user.deleteOne(),
  ]);
};

exports.assignShift = async function assignShift(id, shiftId) {
  const user = await User.findById(id);
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }
  user.shiftId = shiftId;
  await user.save();
  return user.toSafeJSON();
};

exports.updateSalaryStructure = async function updateSalaryStructure(id, payload) {
  const user = await User.findById(id);
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    throw error;
  }

  if (payload.salaryStructure) {
    const s = payload.salaryStructure;
    const basic = Number(s.basic) || 0;
    const houseRent = Number(s.houseRent) || 0;
    const medical = Number(s.medical) || 0;
    const transport = Number(s.transport) || 0;
    const food = Number(s.food) || 0;
    const otherAllowance = Number(s.otherAllowance) || 0;
    const providentFund = Number(s.providentFund) || 0;
    const tax = Number(s.tax) || 0;
    const grossSalary = basic + houseRent + medical + transport + food + otherAllowance;
    user.salaryStructure = {
      basic,
      houseRent,
      medical,
      transport,
      food,
      otherAllowance,
      providentFund,
      tax,
      grossSalary,
    };
    user.salary = grossSalary;
  }

  if (payload.yearlyLeaveAllowance !== undefined) {
    user.yearlyLeaveAllowance = Number(payload.yearlyLeaveAllowance);
  }
  if (payload.monthlyTargetHours !== undefined) {
    user.monthlyTargetHours = Number(payload.monthlyTargetHours);
  }
  if (payload.hourlyDeductionEnabled !== undefined) {
    user.hourlyDeductionEnabled = Boolean(payload.hourlyDeductionEnabled);
  }
  if (payload.unusedLeaveEncashmentEnabled !== undefined) {
    user.unusedLeaveEncashmentEnabled = Boolean(payload.unusedLeaveEncashmentEnabled);
  }
  if (payload.excessLeaveDeductionEnabled !== undefined) {
    user.excessLeaveDeductionEnabled = Boolean(payload.excessLeaveDeductionEnabled);
  }
  if (payload.attendanceDeductionDays !== undefined) {
    user.attendanceDeductionDays = Number(payload.attendanceDeductionDays);
  }

  await user.save();

  const currentMonth = dayjs().tz('Asia/Dhaka').format('YYYY-MM');
  automationService.recalculateSalary(user._id, currentMonth).catch(() => {});

  return user.toSafeJSON();
};
