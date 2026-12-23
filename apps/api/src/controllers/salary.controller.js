const SalaryRecord = require('../models/SalaryRecord');
const DeductionLog = require('../models/DeductionLog');
const User = require('../models/User');
const automationService = require('../services/automation.service');
const apiResponse = require('../utils/apiResponse');
const { dayjs } = require('../utils/time');

const EMP_POPULATE_FIELDS =
  'name employeeId designation department role status email salary salaryStructure yearlyLeaveAllowance monthlyTargetHours hourlyDeductionEnabled unusedLeaveEncashmentEnabled excessLeaveDeductionEnabled attendanceDeductionDays';

exports.overview = async (req, res, next) => {
  try {
    const month = req.query.month || dayjs().tz('Asia/Dhaka').format('YYYY-MM');

    // Make sure we have draft salary records generated for all active employees for this month
    const activeEmployees = await User.find({ role: { $ne: 'admin' }, status: 'active' });
    for (const emp of activeEmployees) {
      const exists = await SalaryRecord.findOne({ employeeId: emp._id, month });
      if (!exists) {
        await automationService.recalculateSalary(emp._id, month);
      }
    }

    const items = await SalaryRecord.find({ month })
      .populate('employeeId', EMP_POPULATE_FIELDS)
      .sort({ createdAt: -1 });

    return apiResponse.ok(res, items);
  } catch (err) {
    return next(err);
  }
};

exports.reports = async (req, res, next) => {
  try {
    const month = req.query.month || dayjs().tz('Asia/Dhaka').format('YYYY-MM');

    const items = await SalaryRecord.find({ month })
      .populate('employeeId', EMP_POPULATE_FIELDS)
      .sort({ createdAt: -1 });

    return apiResponse.ok(res, items);
  } catch (err) {
    return next(err);
  }
};

exports.recalculate = async (req, res, next) => {
  try {
    const month = req.body.month || req.query.month || dayjs().tz('Asia/Dhaka').format('YYYY-MM');
    const options = {};
    if (req.body.includeLeaveEncashment !== undefined) {
      options.includeLeaveEncashment = Boolean(req.body.includeLeaveEncashment);
    }

    await automationService.evaluateAllActive(month, options);

    const items = await SalaryRecord.find({ month })
      .populate('employeeId', EMP_POPULATE_FIELDS)
      .sort({ createdAt: -1 });

    return apiResponse.ok(res, items, 'Payroll calculations refreshed successfully');
  } catch (err) {
    return next(err);
  }
};

exports.toggleEncashment = async (req, res, next) => {
  try {
    const record = await SalaryRecord.findById(req.params.id);
    if (!record) {
      const error = new Error('Salary record not found');
      error.status = 404;
      throw error;
    }
    if (record.status === 'Paid') {
      const error = new Error('Cannot modify a locked Paid salary record');
      error.status = 400;
      throw error;
    }

    await automationService.recalculateSalary(record.employeeId, record.month, {
      includeLeaveEncashment: Boolean(req.body.include),
    });

    const populated = await SalaryRecord.findById(record._id).populate(
      'employeeId',
      EMP_POPULATE_FIELDS,
    );

    return apiResponse.ok(res, populated, 'Due leave encashment updated');
  } catch (err) {
    return next(err);
  }
};

exports.structures = async (req, res, next) => {
  try {
    const employees = await User.find({ role: { $ne: 'admin' }, status: 'active' })
      .select(EMP_POPULATE_FIELDS)
      .sort({ name: 1 });
    return apiResponse.ok(res, employees);
  } catch (err) {
    return next(err);
  }
};

exports.pay = async (req, res, next) => {
  try {
    const record = await SalaryRecord.findById(req.params.id);
    if (!record) {
      const error = new Error('Salary record not found');
      error.status = 404;
      throw error;
    }

    record.status = 'Paid';
    record.processedAt = new Date();
    await record.save();

    const populated = await SalaryRecord.findById(record._id).populate(
      'employeeId',
      EMP_POPULATE_FIELDS,
    );

    return apiResponse.ok(res, populated, 'Salary marked as Paid successfully');
  } catch (err) {
    return next(err);
  }
};

exports.deductions = async (req, res, next) => {
  try {
    const { month, employeeId } = req.query;
    const query = {};

    if (month) {
      query.month = month;
    }
    if (employeeId) {
      query.employeeId = employeeId;
    }

    const items = await DeductionLog.find(query)
      .populate('employeeId', 'name employeeId designation')
      .populate({
        path: 'linkedAttendance',
        select: 'attendanceDate checkIn',
      })
      .sort({ timestamp: -1 });

    return apiResponse.ok(res, items);
  } catch (err) {
    return next(err);
  }
};
