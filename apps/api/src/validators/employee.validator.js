/**
 * Joi validation schemas for employee routes.
 */
const Joi = require('joi');

const idSchema = Joi.string().hex().length(24).allow(null).empty('').default(null);

const salaryStructureSchema = Joi.object({
  basic: Joi.number().min(0).default(0),
  houseRent: Joi.number().min(0).default(0),
  medical: Joi.number().min(0).default(0),
  transport: Joi.number().min(0).default(0),
  food: Joi.number().min(0).default(0),
  otherAllowance: Joi.number().min(0).default(0),
  providentFund: Joi.number().min(0).default(0),
  tax: Joi.number().min(0).default(0),
  grossSalary: Joi.number().min(0).optional(),
}).optional();

exports.list = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(1000).default(20),
  search: Joi.string().trim().allow(''),
  status: Joi.string().valid('active', 'inactive'),
}).default({});

exports.create = Joi.object({
  employeeId: Joi.string().trim().max(30).allow('', null),
  username: Joi.string().trim().lowercase().min(3).max(50).pattern(/^[a-z0-9._-]+$/).allow('', null),
  password: Joi.string().min(6).max(128).allow('', null),
  name: Joi.string().trim().min(2).max(120).required(),
  email: Joi.string().email().required(),
  phone: Joi.string().trim().max(30).allow('', null),
  designation: Joi.string().trim().max(120).allow('', null),
  department: Joi.string().trim().max(120).allow('', null),
  salary: Joi.number().min(0).allow(null),
  salaryStructure: salaryStructureSchema,
  yearlyLeaveAllowance: Joi.number().min(0).max(365),
  monthlyTargetHours: Joi.number().min(0).max(744),
  hourlyDeductionEnabled: Joi.boolean(),
  unusedLeaveEncashmentEnabled: Joi.boolean(),
  excessLeaveDeductionEnabled: Joi.boolean(),
  attendanceDeductionDays: Joi.number().integer().min(1),
  role: Joi.string().trim().default('employee'),
  shiftId: idSchema,
  employeeType: idSchema,
  reportsTo: idSchema,
  status: Joi.string().valid('active', 'inactive').default('active'),
  joiningDate: Joi.any().allow(null, ''),
  resignationDate: Joi.any().allow(null, ''),
  signatureUrl: Joi.string().trim().max(700000).allow('', null),
});

exports.update = Joi.object({
  employeeId: Joi.string().trim().max(30).allow('', null),
  username: Joi.string().trim().lowercase().min(3).max(50).pattern(/^[a-z0-9._-]+$/).allow('', null),
  name: Joi.string().trim().min(2).max(120),
  email: Joi.string().email(),
  phone: Joi.string().trim().max(30).allow('', null),
  designation: Joi.string().trim().max(120).allow('', null),
  department: Joi.string().trim().max(120).allow('', null),
  salary: Joi.number().min(0).allow(null),
  salaryStructure: salaryStructureSchema,
  yearlyLeaveAllowance: Joi.number().min(0).max(365),
  monthlyTargetHours: Joi.number().min(0).max(744),
  hourlyDeductionEnabled: Joi.boolean(),
  unusedLeaveEncashmentEnabled: Joi.boolean(),
  excessLeaveDeductionEnabled: Joi.boolean(),
  attendanceDeductionDays: Joi.number().integer().min(1),
  role: Joi.string().trim(),
  shiftId: idSchema,
  employeeType: idSchema,
  reportsTo: idSchema,
  status: Joi.string().valid('active', 'inactive'),
  password: Joi.string().min(4).max(128).allow('', null),
  joiningDate: Joi.any().allow(null, ''),
  resignationDate: Joi.any().allow(null, ''),
  signatureUrl: Joi.string().trim().max(700000).allow('', null),
  dob: Joi.string().trim().max(30).allow('', null),
  gender: Joi.string().trim().max(30).allow('', null),
  bloodGroup: Joi.string().trim().max(10).allow('', null),
  nid: Joi.string().trim().max(50).allow('', null),
  passport: Joi.string().trim().max(50).allow('', null),
  maritalStatus: Joi.string().trim().max(30).allow('', null),
  religion: Joi.string().trim().max(40).allow('', null),
  nationality: Joi.string().trim().max(60).allow('', null),
  fatherName: Joi.string().trim().max(120).allow('', null),
  fatherMobile: Joi.string().trim().max(30).allow('', null),
  motherName: Joi.string().trim().max(120).allow('', null),
  motherMobile: Joi.string().trim().max(30).allow('', null),
  spouseName: Joi.string().trim().max(120).allow('', null),
  spouseMobile: Joi.string().trim().max(30).allow('', null),
  childrenNames: Joi.array().items(Joi.string().trim().max(120)).max(20),
  presentAddress: Joi.string().trim().max(300).allow('', null),
  permanentAddress: Joi.string().trim().max(300).allow('', null),
  city: Joi.string().trim().max(80).allow('', null),
  district: Joi.string().trim().max(80).allow('', null),
  division: Joi.string().trim().max(80).allow('', null),
  postalCode: Joi.string().trim().max(20).allow('', null),
  previousExperience: Joi.string().trim().max(200).allow('', null),
  supervisor: Joi.string().trim().max(120).allow('', null),
  grade: Joi.string().trim().max(80).allow('', null),
  workLocation: Joi.string().trim().max(120).allow('', null),
  section: Joi.string().trim().max(120).allow('', null),
  jobType: Joi.string().trim().max(60).allow('', null),
  probationPeriod: Joi.string().trim().max(60).allow('', null),
  confirmationDate: Joi.string().trim().max(40).allow('', null),
  contractNo: Joi.string().trim().max(80).allow('', null),
  recruitmentSource: Joi.string().trim().max(120).allow('', null),
  emergencyContact: Joi.object({
    name: Joi.string().trim().max(120).allow('', null),
    relationship: Joi.string().trim().max(60).allow('', null),
    phone: Joi.string().trim().max(30).allow('', null),
    email: Joi.string().trim().max(120).allow('', null),
    address: Joi.string().trim().max(300).allow('', null),
  }),
  education: Joi.array()
    .items(
      Joi.object({
        degree: Joi.string().trim().max(150).allow('', null),
        institution: Joi.string().trim().max(200).allow('', null),
        passingYear: Joi.string().trim().max(20).allow('', null),
        result: Joi.string().trim().max(60).allow('', null),
      }),
    )
    .max(15),
}).min(1);

exports.salaryStructure = Joi.object({
  salaryStructure: salaryStructureSchema.required(),
  yearlyLeaveAllowance: Joi.number().min(0).max(365),
  monthlyTargetHours: Joi.number().min(0).max(744),
  hourlyDeductionEnabled: Joi.boolean(),
  unusedLeaveEncashmentEnabled: Joi.boolean(),
  excessLeaveDeductionEnabled: Joi.boolean(),
  attendanceDeductionDays: Joi.number().integer().min(1),
}).min(1);

exports.assignShift = Joi.object({
  shiftId: idSchema.required(),
});
