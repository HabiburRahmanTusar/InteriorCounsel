const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Holiday = require('../models/Holiday');
const DeductionLog = require('../models/DeductionLog');
const SalaryRecord = require('../models/SalaryRecord');
const SystemSetting = require('../models/SystemSetting');
const LeaveRequest = require('../models/LeaveRequest');
const LeaveBalance = require('../models/LeaveBalance');
const leavePolicyService = require('./leavePolicy.service');
const { dayjs } = require('../utils/time');

/**
 * Helper to fetch configured weekends (fallback to Friday & Saturday)
 */
async function getWorkCalendarSetting() {
  const setting = await SystemSetting.findOne({ key: 'work-calendar' });
  return setting && setting.value ? setting.value : {};
}

async function getWeekends() {
  const setting = await getWorkCalendarSetting();
  return setting.weekends || ['Friday', 'Saturday'];
}

/**
 * Calculate dynamic working days for an employee in a given month.
 * Excludes weekends and custom holidays.
 * Bounded by employee joining and resignation dates.
 *
 * @param {string} monthStr - Format "YYYY-MM"
 * @param {object} user - User document
 * @returns {Promise<number>}
 */
async function calculateWorkingDays(monthStr, user) {
  const weekends = await getWeekends();
  const holidays = await Holiday.find({});
  const holidayDates = new Set(
    holidays.map((h) => dayjs(h.date).tz('Asia/Dhaka').format('YYYY-MM-DD')),
  );

  const startOfMonth = dayjs(monthStr).tz('Asia/Dhaka').startOf('month');
  const endOfMonth = dayjs(monthStr).tz('Asia/Dhaka').endOf('month');

  const joining = dayjs(user.joiningDate || user.createdAt)
    .tz('Asia/Dhaka')
    .startOf('day');
  const resignation = user.resignationDate
    ? dayjs(user.resignationDate).tz('Asia/Dhaka').endOf('day')
    : null;

  let workingDays = 0;
  let currentDay = startOfMonth;

  while (currentDay.isBefore(endOfMonth) || currentDay.isSame(endOfMonth, 'day')) {
    // 1. Check if employee was active on this day
    if (currentDay.isBefore(joining, 'day')) {
      currentDay = currentDay.add(1, 'day');
      continue;
    }
    if (resignation && currentDay.isAfter(resignation, 'day')) {
      currentDay = currentDay.add(1, 'day');
      continue;
    }

    // 2. Check if weekend
    const dayName = currentDay.format('dddd');
    if (weekends.includes(dayName)) {
      currentDay = currentDay.add(1, 'day');
      continue;
    }

    // 3. Check if holiday
    const dateStr = currentDay.format('YYYY-MM-DD');
    if (holidayDates.has(dateStr)) {
      currentDay = currentDay.add(1, 'day');
      continue;
    }

    // Otherwise, it is a working day
    workingDays++;
    currentDay = currentDay.add(1, 'day');
  }

  return workingDays;
}

/**
 * Check late entries and trigger deduction events according to Odoo rules:
 * late_deduction_days = Math.floor(late_days / threshold)
 *
 * @param {string} employeeId
 * @param {string} monthStr - Format "YYYY-MM"
 */
async function evaluateLateDeductions(employeeId, monthStr) {
  const user = await User.findById(employeeId);
  if (!user || user.role === 'admin') return 0;

  // 1. Check if SalaryRecord is already Paid/locked
  const existingRecord = await SalaryRecord.findOne({ employeeId, month: monthStr });
  if (existingRecord && existingRecord.status === 'Paid') {
    return 0; // Skip deduction recalculation for locked records
  }

  const startOfMonth = dayjs(monthStr).tz('Asia/Dhaka').startOf('month').toDate();
  const endOfMonth = dayjs(monthStr).tz('Asia/Dhaka').endOf('month').toDate();

  // 1. Get ALL attendance records for this month
  const allAttendances = await Attendance.find({
    employeeId,
    attendanceDate: { $gte: startOfMonth, $lte: endOfMonth },
  }).sort({ attendanceDate: 1 });

  // 2. Clear existing late DeductionLogs for this month so we can recalculate cleanly
  await DeductionLog.deleteMany({
    employeeId,
    month: monthStr,
    $or: [{ category: 'late' }, { category: { $exists: false } }],
  });

  if (allAttendances.length === 0) return 0;

  // 3. Count cumulative late attendances in the month (Odoo logic)
  const lateAttendances = allAttendances.filter(
    (a) => a.late || a.checkIn?.status === 'Late' || a.overview?.includes('Late')
  );
  const lateDays = lateAttendances.length;

  const threshold = user.attendanceDeductionDays || 3;
  const lateDeductionDays = threshold > 0 ? Math.floor(lateDays / threshold) : 0;

  if (lateDeductionDays === 0) return 0;

  const daysInMonth = dayjs(monthStr).daysInMonth();
  const grossSalary = Number(user.salaryStructure?.grossSalary || user.salary || 0);
  const perDaySalary = daysInMonth > 0 ? grossSalary / daysInMonth : 0;
  const deductedAmount = Number((lateDeductionDays * perDaySalary).toFixed(2));

  await DeductionLog.create({
    employeeId,
    category: 'late',
    triggerReason: `${lateDays} late Check-Ins in ${monthStr} (${threshold} lates = 1 day penalty)`,
    deductedDays: lateDeductionDays,
    shortfallHours: 0,
    deductedAmount,
    linkedAttendance: lateAttendances.map((c) => c._id),
    month: monthStr,
    timestamp: new Date(),
  });

  return lateDeductionDays;
}

/**
 * Computes exact Odoo salary & late deduction summary for an employee in a given month.
 * Matches Odoo hr_employee.get_salary_summary(ref_date)
 *
 * @param {string} employeeId
 * @param {Date|string} refDate
 */
async function getSalarySummary(employeeId, refDate) {
  const user = await User.findById(employeeId);
  if (!user) {
    throw new Error('Employee not found');
  }

  const dateObj = refDate ? dayjs(refDate).tz('Asia/Dhaka') : dayjs().tz('Asia/Dhaka');
  const monthStr = dateObj.format('YYYY-MM');
  const startOfMonth = dateObj.startOf('month').toDate();
  const endOfMonth = dateObj.endOf('month').toDate();
  const daysInMonth = dateObj.daysInMonth();

  const attendances = await Attendance.find({
    employeeId,
    attendanceDate: { $gte: startOfMonth, $lte: endOfMonth },
  });

  const lateDays = attendances.filter(
    (a) => a.late || a.checkIn?.status === 'Late' || a.overview?.includes('Late')
  ).length;
  const absentDays = attendances.filter((a) => a.status === 'absent').length;
  const leaveDays = attendances.filter((a) => a.status === 'leave').length;

  const monthlySalary = user.salary || 0;
  const perDaySalary = daysInMonth > 0 ? monthlySalary / daysInMonth : 0;

  const threshold = user.attendanceDeductionDays || 3;
  const lateDeductionDays = threshold > 0 ? Math.floor(lateDays / threshold) : 0;
  const totalDeductionDays = lateDeductionDays + absentDays;
  const deductionAmount = Number((totalDeductionDays * perDaySalary).toFixed(2));
  const payableAmount = Number(Math.max(0, monthlySalary - deductionAmount).toFixed(2));

  return {
    employeeId: user._id,
    employeeName: user.name,
    employeeCode: user.employeeId,
    month: monthStr,
    daysInMonth,
    lateDays,
    absentDays,
    leaveDays,
    perDaySalary: Number(perDaySalary.toFixed(2)),
    attendanceDeductionThreshold: threshold,
    lateDeductionDays,
    totalDeductionDays,
    deductionAmount,
    monthlySalary,
    payableAmount,
  };
}

/**
 * Recalculate salary details for an employee in a given month.
 * Includes:
 *   - Itemized Salary Structure snapshot (earnings & fixed PF/Tax deductions)
 *   - Monthly working-hour target & hourly shortfall deduction
 *   - Excess leave deduction (when yearly leave limit is exceeded)
 *   - Unused / due leave encashment (when yearly leave used < yearly limit)
 *   - Late check-in penalties
 *
 * @param {string} employeeId
 * @param {string} monthStr - Format "YYYY-MM"
 * @param {object} options - { includeLeaveEncashment?: boolean }
 */
async function recalculateSalary(employeeId, monthStr, options = {}) {
  const user = await User.findById(employeeId);
  if (!user || user.role === 'admin') return null;

  // 1. Check if record is Paid (locked)
  const existingRecord = await SalaryRecord.findOne({ employeeId, month: monthStr });
  if (existingRecord && existingRecord.status === 'Paid') {
    return existingRecord;
  }

  const year = dayjs(monthStr).year();
  const policy = await leavePolicyService.resolvePolicyFor(user, year).catch(() => null);

  // 2. Calculate working days
  const workingDays = await calculateWorkingDays(monthStr, user);
  if (workingDays === 0) {
    if (existingRecord) {
      await existingRecord.deleteOne();
    }
    return null;
  }

  // 3. Fetch ALL attendances in the month
  const startOfMonth = dayjs(monthStr).tz('Asia/Dhaka').startOf('month').toDate();
  const endOfMonth = dayjs(monthStr).tz('Asia/Dhaka').endOf('month').toDate();

  const attendances = await Attendance.find({
    employeeId,
    attendanceDate: { $gte: startOfMonth, $lte: endOfMonth },
  });

  const attendedDays = attendances.filter(
    (a) => a.checkIn?.time || (a.workingMinutes || 0) > 0 || a.status === 'present',
  ).length;
  const totalWorkedMinutes = attendances.reduce((sum, a) => sum + (a.workingMinutes || 0), 0);
  const workedHours = Number((totalWorkedMinutes / 60).toFixed(2));
  const lateDays = attendances.filter((a) => a.late || a.checkIn?.status === 'Late').length;

  // 4. Calculate approved leave days in the month
  const weekends = await getWeekends();
  const holidays = await Holiday.find({});
  const holidayDates = new Set(
    holidays.map((h) => dayjs(h.date).tz('Asia/Dhaka').format('YYYY-MM-DD')),
  );

  const joining = dayjs(user.joiningDate || user.createdAt)
    .tz('Asia/Dhaka')
    .startOf('day');
  const resignation = user.resignationDate
    ? dayjs(user.resignationDate).tz('Asia/Dhaka').endOf('day')
    : null;

  const attendanceDates = new Set(
    attendances
      .filter((a) => a.checkIn?.time || (a.workingMinutes || 0) > 0)
      .map((a) => dayjs(a.attendanceDate).tz('Asia/Dhaka').format('YYYY-MM-DD')),
  );

  const leaveRequests = await LeaveRequest.find({
    employeeId,
    status: 'Approved',
    startDate: { $lte: endOfMonth },
    endDate: { $gte: startOfMonth },
  });

  let approvedLeaveDays = 0;
  let currentDay = dayjs(monthStr).tz('Asia/Dhaka').startOf('month');
  const endOfMonthDhaka = dayjs(monthStr).tz('Asia/Dhaka').endOf('month');

  while (currentDay.isBefore(endOfMonthDhaka) || currentDay.isSame(endOfMonthDhaka, 'day')) {
    if (currentDay.isBefore(joining, 'day') || (resignation && currentDay.isAfter(resignation, 'day'))) {
      currentDay = currentDay.add(1, 'day');
      continue;
    }
    const dayName = currentDay.format('dddd');
    const dateStr = currentDay.format('YYYY-MM-DD');
    if (weekends.includes(dayName) || holidayDates.has(dateStr)) {
      currentDay = currentDay.add(1, 'day');
      continue;
    }

    if (!attendanceDates.has(dateStr)) {
      for (const req of leaveRequests) {
        if (
          currentDay.isBetween(
            dayjs(req.startDate).tz('Asia/Dhaka').startOf('day'),
            dayjs(req.endDate).tz('Asia/Dhaka').endOf('day'),
            null,
            '[]',
          )
        ) {
          approvedLeaveDays += req.halfDay ? 0.5 : 1;
          break;
        }
      }
    }

    currentDay = currentDay.add(1, 'day');
  }

  // Excess leave days in this month from approved requests starting in this month
  const excessLeaveDays = Number(
    leaveRequests
      .filter((r) => dayjs(r.startDate).tz('Asia/Dhaka').format('YYYY-MM') === monthStr)
      .reduce((sum, r) => sum + (Number(r.unpaidExcessDays) || 0), 0)
      .toFixed(2),
  );
  const paidApprovedLeaveDaysInMonth = Math.max(0, approvedLeaveDays - excessLeaveDays);

  // 5. Build Salary Structure Snapshot
  const struct = user.salaryStructure || {};
  const rawEarnings =
    (Number(struct.basic) || 0) +
    (Number(struct.houseRent) || 0) +
    (Number(struct.medical) || 0) +
    (Number(struct.transport) || 0) +
    (Number(struct.food) || 0) +
    (Number(struct.otherAllowance) || 0);
  const grossSalary = rawEarnings > 0 ? rawEarnings : Number(user.salary || 0);
  const basic = rawEarnings > 0 ? Number(struct.basic) || 0 : grossSalary;
  const salaryStructureSnapshot = {
    basic,
    houseRent: Number(struct.houseRent) || 0,
    medical: Number(struct.medical) || 0,
    transport: Number(struct.transport) || 0,
    food: Number(struct.food) || 0,
    otherAllowance: Number(struct.otherAllowance) || 0,
    providentFund: Number(struct.providentFund) || 0,
    tax: Number(struct.tax) || 0,
    grossSalary,
  };
  const fixedDeductionAmount = Number(
    (salaryStructureSnapshot.providentFund + salaryStructureSnapshot.tax).toFixed(2),
  );

  // 6. Monthly Target Hours & Hourly Shortfall Deduction
  const monthlyTargetHours =
    user.monthlyTargetHours !== undefined && user.monthlyTargetHours !== null
      ? Number(user.monthlyTargetHours)
      : Number(policy?.monthlyTargetHoursDefault ?? 208);
  const dailyTargetHours = workingDays > 0 ? monthlyTargetHours / workingDays : 8;
  const paidLeaveCreditedHours = Number((paidApprovedLeaveDaysInMonth * dailyTargetHours).toFixed(2));
  const effectiveHours = Number((workedHours + paidLeaveCreditedHours).toFixed(2));
  const shortfallHours = Number(Math.max(0, monthlyTargetHours - effectiveHours).toFixed(2));
  const hourlyRate = monthlyTargetHours > 0 ? Number((grossSalary / monthlyTargetHours).toFixed(2)) : 0;
  const hourlyCutEnabled =
    user.hourlyDeductionEnabled !== false && policy?.hourlyShortfallDeductionEnabled !== false;
  const hourlyDeductionAmount =
    hourlyCutEnabled && shortfallHours > 0
      ? Number(Math.min(grossSalary, shortfallHours * hourlyRate).toFixed(2))
      : 0;

  // 7. Excess Leave Deduction (> yearly leave limit)
  const excessBasis = policy?.excessLeaveDeductionBasis === 'basic_daily' ? basic : grossSalary;
  const dailySalary =
    workingDays > 0 ? Number((excessBasis / workingDays).toFixed(2)) : Number((excessBasis / 30).toFixed(2));
  const excessCutEnabled =
    user.excessLeaveDeductionEnabled !== false && policy?.allowExcessLeaveWithDeduction !== false;
  const excessLeaveDeductionAmount =
    excessCutEnabled && excessLeaveDays > 0
      ? Number((excessLeaveDays * dailySalary).toFixed(2))
      : 0;

  // 8. Late penalties from DeductionLog
  const lateLogs = await DeductionLog.find({
    employeeId,
    month: monthStr,
    $or: [{ category: 'late' }, { category: { $exists: false } }],
  });
  const lateDeductedDays = lateLogs.reduce((sum, log) => sum + (log.deductedDays || 0), 0);
  const lateDeductionAmount = Number((lateDeductedDays * dailySalary).toFixed(2));

  // Sync hourly shortfall & excess leave audit logs
  await DeductionLog.deleteMany({
    employeeId,
    month: monthStr,
    category: { $in: ['hourly_shortfall', 'excess_leave'] },
  });
  if (hourlyDeductionAmount > 0) {
    await DeductionLog.create({
      employeeId,
      category: 'hourly_shortfall',
      triggerReason: `Monthly target hours shortfall: ${effectiveHours}h / ${monthlyTargetHours}h (${shortfallHours}h short @ ৳${hourlyRate}/hr)`,
      deductedDays: 0,
      shortfallHours,
      deductedAmount: hourlyDeductionAmount,
      linkedAttendance: attendances.map((a) => a._id),
      month: monthStr,
      timestamp: new Date(),
    });
  }
  if (excessLeaveDeductionAmount > 0) {
    await DeductionLog.create({
      employeeId,
      category: 'excess_leave',
      triggerReason: `Excess leave beyond yearly limit: ${excessLeaveDays} day(s) @ ৳${dailySalary}/day`,
      deductedDays: excessLeaveDays,
      shortfallHours: 0,
      deductedAmount: excessLeaveDeductionAmount,
      linkedAttendance: [],
      month: monthStr,
      timestamp: new Date(),
    });
  }

  // 9. Unused / Due Leave Encashment (< yearly leave limit)
  const balances = await LeaveBalance.find({ employeeId, year });
  let yearlyLeaveUsed = balances.reduce((sum, b) => sum + (b.used || 0), 0);
  if (yearlyLeaveUsed === 0) {
    const yearStart = dayjs(`${year}-01-01`).tz('Asia/Dhaka').startOf('day').toDate();
    const yearEnd = dayjs(`${year}-12-31`).tz('Asia/Dhaka').endOf('day').toDate();
    const approvedInYear = await LeaveRequest.find({
      employeeId,
      status: 'Approved',
      startDate: { $gte: yearStart, $lte: yearEnd },
    });
    yearlyLeaveUsed = approvedInYear.reduce((s, r) => s + (r.requestedDays || 0), 0);
  }
  yearlyLeaveUsed = Number(yearlyLeaveUsed.toFixed(2));
  const yearlyLeaveAllowance = Number(user.yearlyLeaveAllowance ?? policy?.yearlyLeaveLimit ?? 20);
  const dueLeaveDays = Number(Math.max(0, yearlyLeaveAllowance - yearlyLeaveUsed).toFixed(2));

  const encashBasis = policy?.encashmentRateBasis === 'basic_daily' ? basic : grossSalary;
  const encashDailyRate =
    workingDays > 0 ? Number((encashBasis / workingDays).toFixed(2)) : Number((encashBasis / 30).toFixed(2));
  const encashmentIncluded =
    options.includeLeaveEncashment !== undefined
      ? Boolean(options.includeLeaveEncashment)
      : existingRecord?.encashmentIncluded !== undefined
        ? Boolean(existingRecord.encashmentIncluded)
        : dayjs(monthStr).format('MM') === '12';
  const encashEnabled =
    user.unusedLeaveEncashmentEnabled !== false && policy?.encashUnusedLeave !== false;
  const leaveEncashmentDays = encashmentIncluded && encashEnabled ? dueLeaveDays : 0;
  const leaveEncashmentAmount =
    encashmentIncluded && encashEnabled && dueLeaveDays > 0
      ? Number((dueLeaveDays * encashDailyRate).toFixed(2))
      : 0;

  // 10. Totals
  const deductionAmount = Number(
    Math.min(
      grossSalary,
      hourlyDeductionAmount + excessLeaveDeductionAmount + lateDeductionAmount + fixedDeductionAmount,
    ).toFixed(2),
  );
  const finalPayableSalary = Number(
    Math.max(0, grossSalary - deductionAmount + leaveEncashmentAmount).toFixed(2),
  );

  // 11. Upsert salary record
  const record = await SalaryRecord.findOneAndUpdate(
    { employeeId, month: monthStr },
    {
      employeeId,
      month: monthStr,
      workingDays,
      attendedDays,
      lateDays,
      deductedDays: lateDeductedDays,
      approvedLeaveDays,
      baseSalary: grossSalary,
      dailySalary,
      salaryStructure: salaryStructureSnapshot,
      monthlyTargetHours,
      workedHours,
      paidLeaveCreditedHours,
      effectiveHours,
      shortfallHours,
      hourlyRate,
      hourlyDeductionAmount,
      yearlyLeaveAllowance,
      yearlyLeaveUsed,
      dueLeaveDays,
      excessLeaveDays,
      excessLeaveDeductionAmount,
      lateDeductionAmount,
      fixedDeductionAmount,
      leaveEncashmentDays,
      encashmentIncluded,
      deductionAmount,
      leaveEncashmentAmount,
      finalPayableSalary,
      status: 'Draft',
      processedAt: new Date(),
    },
    { upsert: true, new: true },
  );

  return record;
}

/**
 * Evaluate all active users for the current/given month
 */
async function evaluateAllActive(monthStr, options = {}) {
  const targetMonth = monthStr || dayjs().tz('Asia/Dhaka').format('YYYY-MM');
  const activeEmployees = await User.find({ role: { $ne: 'admin' }, status: 'active' });

  for (const emp of activeEmployees) {
    await evaluateLateDeductions(emp._id, targetMonth);
    await recalculateSalary(emp._id, targetMonth, options);
  }
}

module.exports = {
  calculateWorkingDays,
  evaluateLateDeductions,
  recalculateSalary,
  evaluateAllActive,
  getWeekends,
  getSalarySummary,
};
