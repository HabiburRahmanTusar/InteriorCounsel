const mongoose = require('mongoose');

const leavePolicySchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    description: { type: String },
    employeeTypes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'EmployeeType' }],
    year: { type: Number, required: true },
    status: { type: String, enum: ['Draft', 'Active', 'Archived'], default: 'Draft' },
    isDefault: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    yearlyLeaveLimit: { type: Number, min: 0, default: 20 },
    encashUnusedLeave: { type: Boolean, default: true },
    encashmentRateBasis: { type: String, enum: ['gross_daily', 'basic_daily'], default: 'gross_daily' },
    allowExcessLeaveWithDeduction: { type: Boolean, default: true },
    excessLeaveDeductionBasis: { type: String, enum: ['gross_daily', 'basic_daily'], default: 'gross_daily' },
    monthlyTargetHoursDefault: { type: Number, min: 0, default: 208 },
    hourlyShortfallDeductionEnabled: { type: Boolean, default: true },
    leaveAllocations: [
      {
        leaveType: { type: mongoose.Schema.Types.ObjectId, ref: 'LeaveType', required: true },
        days: { type: Number, required: true, min: 0 },
      },
    ],
  },
  { timestamps: true }
);

module.exports = mongoose.model('LeavePolicy', leavePolicySchema);
