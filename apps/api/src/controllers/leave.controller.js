const mongoose = require('mongoose');
const LeaveRequest = require('../models/LeaveRequest');
const LeaveBalance = require('../models/LeaveBalance');
const LeaveType = require('../models/LeaveType');
const User = require('../models/User');
const SystemSetting = require('../models/SystemSetting');
const Holiday = require('../models/Holiday');
const leavePolicyService = require('../services/leavePolicy.service');
const automationService = require('../services/automation.service');
const apiResponse = require('../utils/apiResponse');
const { dayjs } = require('../utils/time');

async function resolveLeaveTypeDoc(leaveTypeInput) {
  if (!leaveTypeInput) return null;
  if (mongoose.Types.ObjectId.isValid(leaveTypeInput)) {
    const byId = await LeaveType.findById(leaveTypeInput);
    if (byId) return byId;
  }
  const str = String(leaveTypeInput).trim();
  const code = str.toLowerCase();
  let doc = await LeaveType.findOne({
    $or: [{ code }, { name: new RegExp(`^${str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }],
  });
  if (!doc && ['annual', 'sick', 'casual', 'unpaid'].includes(code)) {
    doc = await LeaveType.create({
      name: code.charAt(0).toUpperCase() + code.slice(1) + ' Leave',
      code,
      isPaid: code !== 'unpaid',
      deductsFromBalance: code !== 'unpaid',
      isActive: true,
    });
  }
  return doc;
}

async function computeYearlyLeaveSplit(user, year, requestedDays) {
  const policy = await leavePolicyService.resolvePolicyFor(user, year).catch(() => null);
  const balances = await LeaveBalance.find({ employeeId: user._id, year });
  const totalAllocatedFromBalances = balances.reduce((s, b) => s + (b.allocated || 0), 0);

  let totalUsed = balances.reduce((s, b) => s + (b.used || 0), 0);
  if (totalUsed === 0) {
    const yearStart = dayjs(`${year}-01-01`).tz('Asia/Dhaka').startOf('day').toDate();
    const yearEnd = dayjs(`${year}-12-31`).tz('Asia/Dhaka').endOf('day').toDate();
    const approvedInYear = await LeaveRequest.find({
      employeeId: user._id,
      status: 'Approved',
      startDate: { $gte: yearStart, $lte: yearEnd },
    });
    totalUsed = approvedInYear.reduce((s, r) => s + (r.requestedDays || 0), 0);
  }

  const yearlyAllowance = Number(
    user.yearlyLeaveAllowance || policy?.yearlyLeaveLimit || totalAllocatedFromBalances || 20,
  );
  const remainingYearly = Math.max(0, Number((yearlyAllowance - totalUsed).toFixed(2)));
  const reqDays = Number(requestedDays) || 0;
  const paidDays = Number(Math.min(reqDays, remainingYearly).toFixed(2));
  const unpaidExcessDays = Number(Math.max(0, reqDays - paidDays).toFixed(2));

  const basisSalary =
    policy?.excessLeaveDeductionBasis === 'basic_daily'
      ? Number(user.salaryStructure?.basic || user.salary || 0)
      : Number(user.salaryStructure?.grossSalary || user.salary || 0);
  const dailySalary = Number((basisSalary / 30).toFixed(2));
  const allowExcess =
    policy?.allowExcessLeaveWithDeduction !== false && user.excessLeaveDeductionEnabled !== false;
  const estimatedDeductionAmount = Number((unpaidExcessDays * dailySalary).toFixed(2));

  return {
    yearlyAllowance,
    totalUsed,
    remainingYearly,
    paidDays,
    unpaidExcessDays,
    dailySalary,
    estimatedDeductionAmount,
    allowExcess,
    policy,
  };
}

async function getWeekends() {
  const setting = await SystemSetting.findOne({ key: 'work-calendar' });
  return setting && setting.value && setting.value.weekends
    ? setting.value.weekends
    : ['Friday', 'Saturday'];
}

async function calculateWorkingDaysBetween(startDate, endDate) {
  const start = dayjs(startDate).tz('Asia/Dhaka').startOf('day');
  const end = dayjs(endDate).tz('Asia/Dhaka').startOf('day');

  if (end.isBefore(start)) return 0;

  const weekends = await getWeekends();
  const holidays = await Holiday.find();
  const holidaySet = new Set(
    holidays.map((h) => dayjs(h.date).tz('Asia/Dhaka').format('YYYY-MM-DD'))
  );

  let workingDays = 0;
  let current = start;
  while (current.isBefore(end) || current.isSame(end, 'day')) {
    const dayName = current.format('dddd');
    const dateStr = current.format('YYYY-MM-DD');

    if (!weekends.includes(dayName) && !holidaySet.has(dateStr)) {
      workingDays++;
    }
    current = current.add(1, 'day');
  }

  return workingDays;
}

// Helper to aggregate an array of LeaveBalance docs into the legacy shape
function aggregateBalances(balances, leaveTypes) {
  const result = {
    allocated: { Annual: 0, Sick: 0, Casual: 0 },
    used: { Annual: 0, Sick: 0, Casual: 0 },
    remaining: { Annual: 0, Sick: 0, Casual: 0 },
  };

  if (!balances || balances.length === 0) return result;

  balances.forEach(b => {
    // Find the code of this leave type. `b.leaveType` could be populated or an ObjectId.
    let code = null;
    if (b.leaveType && b.leaveType.code) {
      code = b.leaveType.code;
    } else {
      const lt = leaveTypes.find(t => t._id.toString() === b.leaveType.toString());
      if (lt) code = lt.code;
    }

    if (code) {
      // Map 'annual', 'sick', 'casual' to 'Annual', 'Sick', 'Casual'
      const key = code.charAt(0).toUpperCase() + code.slice(1);
      if (result.allocated[key] !== undefined) {
        result.allocated[key] = b.allocated || 0;
        result.used[key] = b.used || 0;
        result.remaining[key] = (b.allocated || 0) - (b.used || 0);
      }
    }
  });

  return result;
}

async function resolveApprovalStagesForEmployee(employeeId) {
  const user = await User.findById(employeeId);
  if (!user) throw new Error('Employee not found');

  const ApprovalWorkflow = require('../models/ApprovalWorkflow');
  const workflow = await ApprovalWorkflow.findOne({
    applicantRole: user.role.toLowerCase(),
    isActive: true,
  });

  if (workflow && workflow.stages && workflow.stages.length > 0) {
    return workflow.stages
      .slice()
      .sort((a, b) => (a.sequence || 0) - (b.sequence || 0))
      .map((stage, idx) => {
        const isManagerWithoutBoss = stage.role === 'manager' && !user.reportsTo;
        const baseLabel = stage.label || `${stage.role.charAt(0).toUpperCase() + stage.role.slice(1)} Approval`;
        return {
          sequence: stage.sequence || idx + 1,
          role: stage.role,
          label: isManagerWithoutBoss ? `${baseLabel} (HR/Admin Fallback)` : baseLabel,
          status: 'Pending',
        };
      });
  }

  // Fallback to default single-stage 'hr'
  return [
    {
      sequence: 1,
      role: 'hr',
      label: 'HR Approval',
      status: 'Pending',
    },
  ];
}

exports.getRequests = async (req, res, next) => {
  try {
    const requests = await LeaveRequest.find()
      .populate('employeeId', 'name employeeId designation email role reportsTo salary salaryStructure yearlyLeaveAllowance')
      .populate('leaveType')
      .populate('approvalStages.approvedBy', 'name employeeId role')
      .sort({ createdAt: -1 });
    
    // For backwards compatibility with frontend that expects string in leaveType
    const formattedRequests = requests.map(r => {
      const obj = r.toObject();
      if (obj.leaveType && obj.leaveType.code) {
        obj.leaveTypeName = obj.leaveType.name || obj.leaveType.code;
        obj.leaveType = obj.leaveType.code.charAt(0).toUpperCase() + obj.leaveType.code.slice(1);
      }
      return obj;
    });

    if (req.user.role === 'admin' || req.user.role === 'hr') {
      return apiResponse.ok(res, formattedRequests);
    }

    const userRole = req.user.role.toLowerCase();
    const userId = req.user.id.toString();

    const filtered = formattedRequests.filter(reqObj => {
      const activeStage = reqObj.approvalStages && reqObj.approvalStages.length > 0
        ? reqObj.approvalStages.find(s => s.status === 'Pending')
        : null;

      if (activeStage) {
        const activeRole = activeStage.role.toLowerCase();
        if (activeRole === userRole) {
          if (activeRole === 'manager') {
            const reportsTo = reqObj.employeeId && (reqObj.employeeId.reportsTo?._id || reqObj.employeeId.reportsTo);
            return reportsTo && reportsTo.toString() === userId;
          }
          return true;
        }
      } else {
        if (userRole === 'hr' && reqObj.status === 'Pending') {
          return true;
        }
      }

      const hasParticipated = reqObj.approvalStages && reqObj.approvalStages.some(s => s.approvedBy && ((s.approvedBy._id || s.approvedBy).toString() === userId));
      if (hasParticipated) {
        return true;
      }

      return false;
    });
      
    return apiResponse.ok(res, filtered);
  } catch (err) {
    return next(err);
  }
};

exports.createRequest = async (req, res, next) => {
  try {
    const { employeeId, startDate, endDate, leaveType, reason, requestedDays, halfDay, autoApprove } = req.body;

    const user = await User.findById(employeeId);
    if (!user) {
      return apiResponse.notFound(res, 'Employee not found');
    }

    const leaveTypeDoc = await resolveLeaveTypeDoc(leaveType || 'Annual');
    if (!leaveTypeDoc) {
      return apiResponse.badRequest(res, 'Invalid leave type');
    }

    const start = dayjs(startDate).tz('Asia/Dhaka').startOf('day');
    const end = dayjs(endDate || startDate).tz('Asia/Dhaka').endOf('day');
    let computedDays = Number(requestedDays) || 0;
    if (halfDay) {
      computedDays = 0.5;
    } else if (computedDays <= 0) {
      computedDays = await calculateWorkingDaysBetween(startDate, endDate || startDate);
    }
    if (computedDays <= 0) {
      return apiResponse.badRequest(res, 'Selected date range contains no working days');
    }

    const year = start.year();
    const split = await computeYearlyLeaveSplit(user, year, computedDays);
    if (split.unpaidExcessDays > 0 && !split.allowExcess) {
      return apiResponse.badRequest(
        res,
        `Yearly leave limit (${split.yearlyAllowance}d) exceeded and excess leave deduction is disabled for this employee/policy.`,
      );
    }

    let approvalStages;
    try {
      approvalStages = await resolveApprovalStagesForEmployee(employeeId);
    } catch (e) {
      return apiResponse.badRequest(res, e.message);
    }

    const request = new LeaveRequest({
      employeeId,
      startDate: start.toDate(),
      endDate: end.toDate(),
      leaveType: leaveTypeDoc._id,
      reason: reason || 'HR recorded leave',
      requestedDays: computedDays,
      paidDays: leaveTypeDoc.code === 'unpaid' ? 0 : split.paidDays,
      unpaidExcessDays: leaveTypeDoc.code === 'unpaid' ? computedDays : split.unpaidExcessDays,
      estimatedDeductionAmount:
        leaveTypeDoc.code === 'unpaid'
          ? Number((computedDays * split.dailySalary).toFixed(2))
          : split.estimatedDeductionAmount,
      halfDay: !!halfDay,
      status: autoApprove ? 'Approved' : 'Pending',
      approvalStages: autoApprove
        ? approvalStages.map((s) => ({
            ...s,
            status: 'Approved',
            approvedBy: req.user.id,
            approvalDate: new Date(),
            remarks: 'Auto-approved by HR/Admin',
          }))
        : approvalStages,
      approvedBy: autoApprove ? req.user.id : undefined,
      approvalDate: autoApprove ? new Date() : undefined,
    });

    await request.save();

    if (autoApprove && leaveTypeDoc.deductsFromBalance) {
      await LeaveBalance.findOneAndUpdate(
        { employeeId, year, leaveType: leaveTypeDoc._id },
        { $inc: { used: computedDays } },
        { upsert: true },
      );
      automationService.recalculateSalary(employeeId, start.format('YYYY-MM')).catch(() => {});
    }

    const populated = await LeaveRequest.findById(request._id)
      .populate('employeeId', 'name employeeId designation email role')
      .populate('leaveType');
    const obj = populated.toObject();
    if (obj.leaveType && obj.leaveType.code) {
      obj.leaveTypeName = obj.leaveType.name || obj.leaveType.code;
      obj.leaveType = obj.leaveType.code.charAt(0).toUpperCase() + obj.leaveType.code.slice(1);
    }

    return apiResponse.created(res, obj, 'Leave request created successfully');
  } catch (err) {
    return next(err);
  }
};

exports.updateRequestStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, approverRemarks } = req.body;

    const request = await LeaveRequest.findById(id).populate('leaveType');
    if (!request) {
      return apiResponse.notFound(res, 'Leave request not found');
    }

    if (request.status === 'Cancelled' || request.status === 'Rejected') {
      return apiResponse.badRequest(res, `Cannot update a request that is already ${request.status.toLowerCase()}`);
    }

    const activeStage = request.approvalStages && request.approvalStages.length > 0
      ? request.approvalStages.find(s => s.status === 'Pending')
      : null;

    if (activeStage) {
      // Check authorization
      const isAdmin = req.user.role === 'admin';
      let isAuthorized = false;

      if (isAdmin) {
        isAuthorized = true;
      } else if (activeStage.role === 'manager') {
        const applicant = await User.findById(request.employeeId);
        if (applicant && applicant.reportsTo && applicant.reportsTo.toString() === req.user.id.toString()) {
          isAuthorized = true;
        } else if ((!applicant || !applicant.reportsTo) && req.user.role.toLowerCase() === 'hr') {
          isAuthorized = true;
        }
      } else if (req.user.role.toLowerCase() === activeStage.role.toLowerCase()) {
        isAuthorized = true;
      }

      if (!isAuthorized) {
        return apiResponse.forbidden(
          res,
          `You are not authorized to approve the current stage: ${activeStage.label || activeStage.role}`
        );
      }

      // Process status update
      if (status === 'Rejected') {
        activeStage.status = 'Rejected';
        activeStage.approvedBy = req.user.id;
        activeStage.approvalDate = new Date();
        activeStage.remarks = approverRemarks || '';

        request.status = 'Rejected';
        request.approvedBy = req.user.id;
        request.approvalDate = new Date();
        request.approverRemarks = approverRemarks || '';
      } else if (status === 'Approved') {
        activeStage.status = 'Approved';
        activeStage.approvedBy = req.user.id;
        activeStage.approvalDate = new Date();
        activeStage.remarks = approverRemarks || '';

        // Check if there are further pending stages
        const hasNextStage = request.approvalStages.some(s => s.status === 'Pending');
        if (!hasNextStage) {
          // Final approval
          request.status = 'Approved';
          request.approvedBy = req.user.id;
          request.approvalDate = new Date();
          request.approverRemarks = approverRemarks || '';

          // Deduct from balance
          if (request.leaveType && request.leaveType.deductsFromBalance) {
            const year = dayjs(request.startDate).year();
            await LeaveBalance.findOneAndUpdate(
              { employeeId: request.employeeId, year, leaveType: request.leaveType._id },
              { $inc: { used: request.requestedDays } },
              { upsert: true }
            );
          }

          // Recompute payroll for that month so excess leave deductions apply immediately
          const leaveMonth = dayjs(request.startDate).tz('Asia/Dhaka').format('YYYY-MM');
          automationService.recalculateSalary(request.employeeId, leaveMonth).catch(() => {});
        }
      }
    } else {
      // Legacy request fallback
      if (status === 'Approved' && request.status !== 'Approved') {
        if (request.leaveType && request.leaveType.deductsFromBalance) {
          const year = dayjs(request.startDate).year();
          await LeaveBalance.findOneAndUpdate(
            { employeeId: request.employeeId, year, leaveType: request.leaveType._id },
            { $inc: { used: request.requestedDays } },
            { upsert: true }
          );
        }
      } else if (request.status === 'Approved' && status !== 'Approved') {
        if (request.leaveType && request.leaveType.deductsFromBalance) {
          const year = dayjs(request.startDate).year();
          await LeaveBalance.findOneAndUpdate(
            { employeeId: request.employeeId, year, leaveType: request.leaveType._id },
            { $inc: { used: -request.requestedDays } }
          );
        }
      }
      request.status = status;
      request.approvedBy = req.user.id;
      request.approvalDate = new Date();
      if (approverRemarks !== undefined) {
        request.approverRemarks = approverRemarks;
      }
    }

    await request.save();

    const populated = await LeaveRequest.findById(id)
      .populate('employeeId', 'name employeeId designation email role reportsTo')
      .populate('leaveType')
      .populate('approvalStages.approvedBy', 'name employeeId role');

    const formattedRequest = populated.toObject();
    if (formattedRequest.leaveType && formattedRequest.leaveType.code) {
      formattedRequest.leaveTypeName = formattedRequest.leaveType.name || formattedRequest.leaveType.code;
      formattedRequest.leaveType =
        formattedRequest.leaveType.code.charAt(0).toUpperCase() +
        formattedRequest.leaveType.code.slice(1);
    }

    return apiResponse.ok(res, formattedRequest, `Leave request ${status.toLowerCase()}`);
  } catch (err) {
    return next(err);
  }
};

exports.deleteRequest = async (req, res, next) => {
  try {
    const request = await LeaveRequest.findById(req.params.id).populate('leaveType');
    if (!request) {
      return apiResponse.notFound(res, 'Leave request not found');
    }

    const leaveMonth = dayjs(request.startDate).tz('Asia/Dhaka').format('YYYY-MM');
    if (request.status === 'Approved' && request.leaveType && request.leaveType.deductsFromBalance) {
      const year = dayjs(request.startDate).year();
      const bal = await LeaveBalance.findOne({
        employeeId: request.employeeId,
        year,
        leaveType: request.leaveType._id,
      });
      if (bal) {
        bal.used = Math.max(0, (bal.used || 0) - (request.requestedDays || 0));
        await bal.save();
      }
    }

    await request.deleteOne();
    automationService.recalculateSalary(request.employeeId, leaveMonth).catch(() => {});

    return apiResponse.ok(res, null, 'Leave request deleted successfully');
  } catch (err) {
    return next(err);
  }
};

exports.getBalances = async (req, res, next) => {
  try {
    const year = parseInt(req.query.year) || dayjs().year();
    const activeEmployees = await User.find(
      { status: 'active', role: { $ne: 'admin' } },
      'name employeeId designation email salary salaryStructure yearlyLeaveAllowance monthlyTargetHours unusedLeaveEncashmentEnabled excessLeaveDeductionEnabled employeeType',
    );

    const balances = await LeaveBalance.find({ year }).populate('leaveType');
    const leaveTypes = await LeaveType.find();
    
    const balanceMap = new Map();
    balances.forEach((b) => {
      const empId = b.employeeId.toString();
      if (!balanceMap.has(empId)) {
        balanceMap.set(empId, []);
      }
      balanceMap.get(empId).push(b);
    });

    const result = await Promise.all(
      activeEmployees.map(async (emp) => {
        const employeeBalances = balanceMap.get(emp._id.toString()) || [];
        const aggregated = aggregateBalances(employeeBalances, leaveTypes);
        const policy = await leavePolicyService.resolvePolicyFor(emp, year).catch(() => null);

        const totalAllocatedFromBalances = employeeBalances.reduce((s, b) => s + (b.allocated || 0), 0);
        const totalUsed = Number(employeeBalances.reduce((s, b) => s + (b.used || 0), 0).toFixed(2));
        const yearlyAllowance = Number(
          emp.yearlyLeaveAllowance || policy?.yearlyLeaveLimit || totalAllocatedFromBalances || 20,
        );
        const dueLeaveDays = Number(Math.max(0, yearlyAllowance - totalUsed).toFixed(2));
        const excessLeaveDays = Number(Math.max(0, totalUsed - yearlyAllowance).toFixed(2));
        const grossSalary = Number(emp.salaryStructure?.grossSalary || emp.salary || 0);
        const encashBasisSalary =
          policy?.encashmentRateBasis === 'basic_daily'
            ? Number(emp.salaryStructure?.basic || grossSalary)
            : grossSalary;
        const dailySalary = Number((encashBasisSalary / 30).toFixed(2));
        const encashEnabled =
          emp.unusedLeaveEncashmentEnabled !== false && policy?.encashUnusedLeave !== false;
        const excessEnabled =
          emp.excessLeaveDeductionEnabled !== false && policy?.allowExcessLeaveWithDeduction !== false;

        return {
          _id: employeeBalances.length > 0 ? employeeBalances[0]._id : null,
          employeeId: emp,
          year,
          ...aggregated,
          yearlyAllowance,
          totalUsed,
          dueLeaveDays,
          excessLeaveDays,
          dailySalary,
          estimatedEncashmentAmount: encashEnabled ? Number((dueLeaveDays * dailySalary).toFixed(2)) : 0,
          estimatedExcessDeduction: excessEnabled ? Number((excessLeaveDays * dailySalary).toFixed(2)) : 0,
          monthlyTargetHours: Number(emp.monthlyTargetHours ?? policy?.monthlyTargetHoursDefault ?? 208),
        };
      }),
    );

    return apiResponse.ok(res, result);
  } catch (err) {
    return next(err);
  }
};

exports.updateAllocation = async (req, res, next) => {
  try {
    const { employeeId, year, allocated } = req.body;
    // allocated is { Annual: 15, Sick: 10, Casual: 10 }
    const leaveTypes = await LeaveType.find();
    
    for (const [key, days] of Object.entries(allocated)) {
      const code = key.toLowerCase();
      const lt = leaveTypes.find(t => t.code === code);
      if (lt) {
        await LeaveBalance.findOneAndUpdate(
          { employeeId, year, leaveType: lt._id },
          { 
            $set: { 
              allocated: days,
              source: 'ManualOverride'
            } 
          },
          { upsert: true, new: true }
        );
      }
    }
    
    // Re-fetch and aggregate to return the expected shape
    const updatedBalances = await LeaveBalance.find({ employeeId, year });
    const aggregated = aggregateBalances(updatedBalances, leaveTypes);
    
    return apiResponse.ok(res, { employeeId, year, ...aggregated }, 'Leave allocation updated');
  } catch (err) {
    return next(err);
  }
};

exports.bulkUpdateAllocation = async (req, res, next) => {
  try {
    const { year, allocated } = req.body;
    // We can either update everyone's manual override, or we can just trigger a sync.
    // Given the refactor spec, bulk refresh is replaced by sync all balances.
    // However, the frontend might send `allocated` object if it uses the same form. 
    // Let's just trigger sync if it's the old bulk refresh action.
    
    const count = await leavePolicyService.syncAllBalancesForYear(year);
    
    return apiResponse.ok(
      res,
      { count },
      `Leave allocation synchronized for ${count} employees`,
    );
  } catch (err) {
    return next(err);
  }
};

// --- Employee Endpoints ---

exports.getMyRequests = async (req, res, next) => {
  try {
    const requests = await LeaveRequest.find({ employeeId: req.user.id })
      .populate('leaveType')
      .sort({ createdAt: -1 });
      
    // Format for frontend
    const formattedRequests = requests.map(r => {
      const obj = r.toObject();
      if (obj.leaveType && obj.leaveType.code) {
        obj.leaveType = obj.leaveType.code.charAt(0).toUpperCase() + obj.leaveType.code.slice(1);
      }
      return obj;
    });
    
    return apiResponse.ok(res, formattedRequests);
  } catch (err) {
    return next(err);
  }
};

exports.getMyBalance = async (req, res, next) => {
  try {
    const year = parseInt(req.query.year) || dayjs().year();
    const user = await User.findById(req.user.id);
    const balances = await LeaveBalance.find({ employeeId: req.user.id, year }).populate('leaveType');
    const leaveTypes = await LeaveType.find();
    const policy = user ? await leavePolicyService.resolvePolicyFor(user, year).catch(() => null) : null;
    
    const aggregated = aggregateBalances(balances, leaveTypes);

    const list = balances.map(b => {
      if (!b.leaveType) return null;
      const typeCode = b.leaveType.code || '';
      return {
        leaveType: typeCode.charAt(0).toUpperCase() + typeCode.slice(1),
        leaveTypeDoc: b.leaveType,
        allocated: b.allocated || 0,
        used: b.used || 0,
        remaining: (b.allocated || 0) - (b.used || 0),
      };
    }).filter(Boolean);

    const totalAllocatedFromBalances = balances.reduce((s, b) => s + (b.allocated || 0), 0);
    const totalUsed = Number(balances.reduce((s, b) => s + (b.used || 0), 0).toFixed(2));
    const yearlyAllowance = Number(
      user?.yearlyLeaveAllowance || policy?.yearlyLeaveLimit || totalAllocatedFromBalances || 20,
    );
    const dueLeaveDays = Number(Math.max(0, yearlyAllowance - totalUsed).toFixed(2));
    const excessLeaveDays = Number(Math.max(0, totalUsed - yearlyAllowance).toFixed(2));
    const grossSalary = Number(user?.salaryStructure?.grossSalary || user?.salary || 0);
    const dailySalary = Number((grossSalary / 30).toFixed(2));

    return apiResponse.ok(res, {
      year,
      ...aggregated,
      list,
      yearlyAllowance,
      totalUsed,
      dueLeaveDays,
      excessLeaveDays,
      dailySalary,
      estimatedEncashmentAmount: Number((dueLeaveDays * dailySalary).toFixed(2)),
      estimatedExcessDeduction: Number((excessLeaveDays * dailySalary).toFixed(2)),
      monthlyTargetHours: Number(user?.monthlyTargetHours ?? policy?.monthlyTargetHoursDefault ?? 208),
    });
  } catch (err) {
    return next(err);
  }
};

exports.submitMyRequest = async (req, res, next) => {
  try {
    const { startDate, endDate, leaveType, reason, halfDay } = req.body;
    const employeeId = req.user.id;

    if (!startDate || !endDate || !reason) {
      return apiResponse.badRequest(res, 'Start date, end date, and reason are required');
    }

    const user = await User.findById(employeeId);
    if (!user) {
      return apiResponse.notFound(res, 'Employee not found');
    }

    const start = dayjs(startDate).tz('Asia/Dhaka').startOf('day');
    const end = dayjs(endDate).tz('Asia/Dhaka').endOf('day');

    if (end.isBefore(start)) {
      return apiResponse.badRequest(res, 'End date must be after start date');
    }

    let requestedDays;
    if (halfDay) {
      if (!start.isSame(end, 'day')) {
        return apiResponse.badRequest(res, 'Half day leave must start and end on the same day');
      }
      requestedDays = 0.5;
    } else {
      requestedDays = await calculateWorkingDaysBetween(startDate, endDate);
    }

    if (requestedDays <= 0) {
      return apiResponse.badRequest(res, 'Selected date range contains no working days');
    }
    
    const typeStr = leaveType || 'Annual';
    const leaveTypeDoc = await resolveLeaveTypeDoc(typeStr);
    if (!leaveTypeDoc) {
      return apiResponse.badRequest(res, `Unknown leave type: ${typeStr}`);
    }

    // Dynamic Yearly Limit split (Paid vs Excess Unpaid with salary deduction)
    const year = start.year();
    const split = await computeYearlyLeaveSplit(user, year, requestedDays);
    if (split.unpaidExcessDays > 0 && !split.allowExcess) {
      return apiResponse.badRequest(
        res,
        `Insufficient leave balance. Yearly allowance (${split.yearlyAllowance}d) exceeded and excess unpaid leave is disabled.`,
      );
    }

    // Validation 2: Check overlapping requests
    const overlapping = await LeaveRequest.findOne({
      employeeId,
      status: { $in: ['Pending', 'Approved'] },
      $or: [{ startDate: { $lte: end.toDate() }, endDate: { $gte: start.toDate() } }],
    });

    if (overlapping) {
      return apiResponse.badRequest(
        res,
        'You already have a Pending or Approved leave request during these dates',
      );
    }

    let approvalStages;
    try {
      approvalStages = await resolveApprovalStagesForEmployee(employeeId);
    } catch (e) {
      return apiResponse.badRequest(res, e.message);
    }

    const request = new LeaveRequest({
      employeeId,
      startDate: start.toDate(),
      endDate: end.toDate(),
      leaveType: leaveTypeDoc._id,
      reason,
      requestedDays,
      paidDays: leaveTypeDoc.code === 'unpaid' ? 0 : split.paidDays,
      unpaidExcessDays: leaveTypeDoc.code === 'unpaid' ? requestedDays : split.unpaidExcessDays,
      estimatedDeductionAmount:
        leaveTypeDoc.code === 'unpaid'
          ? Number((requestedDays * split.dailySalary).toFixed(2))
          : split.estimatedDeductionAmount,
      halfDay: !!halfDay,
      status: 'Pending',
      approvalStages,
    });

    await request.save();
    
    const savedRequest = request.toObject();
    savedRequest.leaveTypeName = leaveTypeDoc.name || typeStr;
    savedRequest.leaveType = typeStr.charAt(0).toUpperCase() + typeStr.slice(1);
    
    return apiResponse.created(res, savedRequest, 'Leave request submitted successfully');
  } catch (err) {
    return next(err);
  }
};

exports.cancelMyRequest = async (req, res, next) => {
  try {
    const { id } = req.params;
    const employeeId = req.user.id;

    const request = await LeaveRequest.findOne({ _id: id, employeeId }).populate('leaveType');
    if (!request) {
      return apiResponse.notFound(res, 'Leave request not found');
    }

    if (request.status === 'Cancelled') {
      return apiResponse.badRequest(res, 'Leave request is already cancelled');
    }

    if (request.status === 'Rejected') {
      return apiResponse.badRequest(res, 'Cannot cancel a rejected leave request');
    }

    if (request.status === 'Approved') {
      const today = dayjs().tz('Asia/Dhaka').startOf('day');
      const start = dayjs(request.startDate).tz('Asia/Dhaka').startOf('day');
      if (start.isBefore(today)) {
        return apiResponse.badRequest(res, 'Cannot cancel an approved leave request that has already started');
      }

      if (request.leaveType && request.leaveType.deductsFromBalance) {
        const year = dayjs(request.startDate).year();
        await LeaveBalance.findOneAndUpdate(
          { employeeId, year, leaveType: request.leaveType._id },
          { $inc: { used: -request.requestedDays } }
        );
      }
    }

    request.status = 'Cancelled';
    await request.save();
    
    const updatedRequest = request.toObject();
    if (updatedRequest.leaveType && updatedRequest.leaveType.code) {
      updatedRequest.leaveType = updatedRequest.leaveType.code.charAt(0).toUpperCase() + updatedRequest.leaveType.code.slice(1);
    }

    return apiResponse.ok(res, updatedRequest, 'Leave request cancelled successfully');
  } catch (err) {
    return next(err);
  }
};
