/**
 * User model — employees + admin/hr/manager accounts.
 * See build plan §5 `users` collection.
 */
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const ROLES = ['admin', 'hr', 'manager', 'employee', 'shareholder'];
const USER_STATUSES = ['active', 'inactive'];

const userSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true, unique: true, uppercase: true, trim: true },
    username: { type: String, trim: true, lowercase: true, sparse: true, unique: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true, select: false },
    phone: { type: String, trim: true },
    designation: { type: String, trim: true },
    department: { type: String, trim: true },
    salary: { type: Number, min: 0, default: 0 },
    salaryStructure: {
      basic: { type: Number, min: 0, default: 0 },
      houseRent: { type: Number, min: 0, default: 0 },
      medical: { type: Number, min: 0, default: 0 },
      transport: { type: Number, min: 0, default: 0 },
      food: { type: Number, min: 0, default: 0 },
      otherAllowance: { type: Number, min: 0, default: 0 },
      providentFund: { type: Number, min: 0, default: 0 },
      tax: { type: Number, min: 0, default: 0 },
      grossSalary: { type: Number, min: 0, default: 0 },
    },
    yearlyLeaveAllowance: { type: Number, min: 0, default: 20 },
    monthlyTargetHours: { type: Number, min: 0, default: 208 },
    hourlyDeductionEnabled: { type: Boolean, default: true },
    unusedLeaveEncashmentEnabled: { type: Boolean, default: true },
    excessLeaveDeductionEnabled: { type: Boolean, default: true },
    attendanceDeductionDays: { type: Number, default: 3, min: 1 }, // Odoo: Late Days per Deduction (e.g. 3 = 1 day salary deduction per 3 late check-ins in month)
    role: { type: String, default: 'employee' },
    customMenus: [{ type: String }],
    shiftId: { type: mongoose.Schema.Types.ObjectId, ref: 'Shift' },
    joiningDate: { type: Date, default: Date.now },
    resignationDate: { type: Date },
    status: { type: String, enum: USER_STATUSES, default: 'active' },
    employeeType: { type: mongoose.Schema.Types.ObjectId, ref: 'EmployeeType' },
    reportsTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    signatureUrl: { type: String, trim: true, default: '' },
    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: { type: String, select: false, default: '' },
    twoFactorTempSecret: { type: String, select: false, default: '' },
    twoFactorBackupCodes: { type: [String], select: false, default: [] },
    twoFactorEnabledAt: { type: Date },
    // Extended employee information from HR custom logic
    dob: { type: String, trim: true, default: '' },
    gender: { type: String, trim: true, default: '' },
    bloodGroup: { type: String, trim: true, default: '' },
    nid: { type: String, trim: true, default: '' },
    passport: { type: String, trim: true, default: '' },
    maritalStatus: { type: String, trim: true, default: '' },
    spouseName: { type: String, trim: true, default: '' },
    religion: { type: String, trim: true, default: '' },
    nationality: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: '' },
    district: { type: String, trim: true, default: '' },
    division: { type: String, trim: true, default: '' },
    postalCode: { type: String, trim: true, default: '' },
    previousExperience: { type: String, trim: true, default: '' },
    supervisor: { type: String, trim: true, default: '' },
    grade: { type: String, trim: true, default: '' },
    workLocation: { type: String, trim: true, default: '' },
    section: { type: String, trim: true, default: '' },
    jobType: { type: String, trim: true, default: '' },
    probationPeriod: { type: String, trim: true, default: '' },
    confirmationDate: { type: String, trim: true, default: '' },
    contractNo: { type: String, trim: true, default: '' },
    recruitmentSource: { type: String, trim: true, default: '' },
    fatherName: { type: String, trim: true },
    fatherMobile: { type: String, trim: true },
    motherName: { type: String, trim: true },
    motherMobile: { type: String, trim: true },
    spouseMobile: { type: String, trim: true },
    childrenNames: [{ type: String, trim: true }],
    presentAddress: { type: String, trim: true },
    permanentAddress: { type: String, trim: true },
    education: [
      {
        degree: { type: String, trim: true },
        institution: { type: String, trim: true },
        passingYear: { type: String, trim: true },
        result: { type: String, trim: true },
      },
    ],
    emergencyContact: {
      name: { type: String, trim: true },
      relationship: { type: String, trim: true },
      phone: { type: String, trim: true },
      email: { type: String, trim: true },
      address: { type: String, trim: true },
    },
    documents: [
      {
        documentType: {
          type: String,
          enum: ['NID', 'Passport', 'Certificate', 'TIN', 'Photo', 'Others'],
          default: 'Others',
        },
        documentName: { type: String, trim: true },
        documentUrl: { type: String, trim: true },
        uploadedAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true },
);

// Sync salary and salaryStructure.grossSalary
userSchema.pre('save', function syncSalaryStructure(next) {
  const s = this.salaryStructure || {};
  const earningsSum =
    (Number(s.basic) || 0) +
    (Number(s.houseRent) || 0) +
    (Number(s.medical) || 0) +
    (Number(s.transport) || 0) +
    (Number(s.food) || 0) +
    (Number(s.otherAllowance) || 0);

  if (earningsSum > 0) {
    this.salaryStructure = {
      basic: Number(s.basic) || 0,
      houseRent: Number(s.houseRent) || 0,
      medical: Number(s.medical) || 0,
      transport: Number(s.transport) || 0,
      food: Number(s.food) || 0,
      otherAllowance: Number(s.otherAllowance) || 0,
      providentFund: Number(s.providentFund) || 0,
      tax: Number(s.tax) || 0,
      grossSalary: earningsSum,
    };
    this.salary = earningsSum;
  } else if (Number(this.salary) > 0) {
    this.salaryStructure = {
      basic: Number(this.salary),
      houseRent: 0,
      medical: 0,
      transport: 0,
      food: 0,
      otherAllowance: 0,
      providentFund: Number(s.providentFund) || 0,
      tax: Number(s.tax) || 0,
      grossSalary: Number(this.salary),
    };
  }
  return next();
});

// Password hashing hook
userSchema.pre('save', async function hashPassword(next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  return next();
});

userSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.methods.toSafeJSON = function toSafeJSON() {
  const obj = this.toObject();
  delete obj.password;
  delete obj.twoFactorSecret;
  delete obj.twoFactorTempSecret;
  delete obj.twoFactorBackupCodes;
  return obj;
};

module.exports = mongoose.model('User', userSchema);
module.exports.ROLES = ROLES;
module.exports.USER_STATUSES = USER_STATUSES;
