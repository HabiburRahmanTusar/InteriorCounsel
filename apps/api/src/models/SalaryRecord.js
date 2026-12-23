const mongoose = require('mongoose');

const salaryRecordSchema = new mongoose.Schema(
  {
    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/ }, // YYYY-MM
    workingDays: { type: Number, required: true, default: 0 },
    attendedDays: { type: Number, required: true, default: 0 },
    lateDays: { type: Number, required: true, default: 0 },
    deductedDays: { type: Number, required: true, default: 0 },
    approvedLeaveDays: { type: Number, default: 0 },
    baseSalary: { type: Number, required: true, default: 0 },
    dailySalary: { type: Number, required: true, default: 0 },
    salaryStructure: {
      basic: { type: Number, default: 0 },
      houseRent: { type: Number, default: 0 },
      medical: { type: Number, default: 0 },
      transport: { type: Number, default: 0 },
      food: { type: Number, default: 0 },
      otherAllowance: { type: Number, default: 0 },
      providentFund: { type: Number, default: 0 },
      tax: { type: Number, default: 0 },
      grossSalary: { type: Number, default: 0 },
    },
    monthlyTargetHours: { type: Number, default: 208 },
    workedHours: { type: Number, default: 0 },
    paidLeaveCreditedHours: { type: Number, default: 0 },
    effectiveHours: { type: Number, default: 0 },
    shortfallHours: { type: Number, default: 0 },
    hourlyRate: { type: Number, default: 0 },
    hourlyDeductionAmount: { type: Number, default: 0 },
    yearlyLeaveAllowance: { type: Number, default: 20 },
    yearlyLeaveUsed: { type: Number, default: 0 },
    dueLeaveDays: { type: Number, default: 0 },
    excessLeaveDays: { type: Number, default: 0 },
    excessLeaveDeductionAmount: { type: Number, default: 0 },
    lateDeductionAmount: { type: Number, default: 0 },
    fixedDeductionAmount: { type: Number, default: 0 },
    leaveEncashmentDays: { type: Number, default: 0 },
    encashmentIncluded: { type: Boolean, default: false },
    deductionAmount: { type: Number, required: true, default: 0 },
    leaveEncashmentAmount: { type: Number, default: 0 },
    finalPayableSalary: { type: Number, required: true, default: 0 },
    status: { type: String, enum: ['Draft', 'Paid'], default: 'Draft' },
    processedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

salaryRecordSchema.index({ employeeId: 1, month: 1 }, { unique: true });

module.exports = mongoose.model('SalaryRecord', salaryRecordSchema);
