/**
 * Joi validation schemas for auth routes.
 */
const Joi = require('joi');

exports.login = Joi.object({
  email: Joi.string().trim().min(2).max(120),
  identifier: Joi.string().trim().min(2).max(120),
  password: Joi.string().min(6).max(128).required(),
}).or('email', 'identifier');

exports.verifyTwoFactorLogin = Joi.object({
  tempToken: Joi.string().required(),
  code: Joi.string().trim().min(6).max(20).required(),
});

exports.enableTwoFactor = Joi.object({
  code: Joi.string().trim().pattern(/^\d{6}$/).required(),
});

exports.disableTwoFactor = Joi.object({
  password: Joi.string().min(6).max(128).required(),
  code: Joi.string().trim().min(6).max(20).required(),
});

exports.refreshToken = Joi.object({
  refreshToken: Joi.string().required(),
});

exports.forgotPassword = Joi.object({
  email: Joi.string().email().required(),
});

exports.resetPassword = Joi.object({
  resetToken: Joi.string().required(),
  newPassword: Joi.string().min(8).max(128).required(),
});

exports.changePassword = Joi.object({
  oldPassword: Joi.string().min(8).max(128).required(),
  newPassword: Joi.string().min(8).max(128).required(),
});

exports.updateSignature = Joi.object({
  signatureUrl: Joi.string().trim().max(700000).allow('', null).required(),
});

exports.updateProfile = Joi.object({
  phone: Joi.string().trim().max(30).allow('', null),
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
