const CashIn = require('../models/CashIn');
const CashOut = require('../models/CashOut');
const VendorBill = require('../models/VendorBill');
const Bill = require('../models/Bill');
const Quotation = require('../models/Quotation');
const Customer = require('../models/Customer');
const Vendor = require('../models/Vendor');
const BankTransfer = require('../models/BankTransfer');
const FinancialRecord = require('../models/FinancialRecord');
const MonthlyProfitSummary = require('../models/MonthlyProfitSummary');
const PettyCash = require('../models/PettyCash');
const ShareholderWallet = require('../models/ShareholderWallet');
const User = require('../models/User');
const RefreshToken = require('../models/RefreshToken');
const Attendance = require('../models/Attendance');
const SalaryRecord = require('../models/SalaryRecord');
const DeductionLog = require('../models/DeductionLog');
const LeaveBalance = require('../models/LeaveBalance');
const LeaveRequest = require('../models/LeaveRequest');
const LeavePolicy = require('../models/LeavePolicy');
const ApprovalWorkflow = require('../models/ApprovalWorkflow');
const Holiday = require('../models/Holiday');
const Shift = require('../models/Shift');
const Project = require('../models/Project');
const Product = require('../models/Product');
const apiResponse = require('../utils/apiResponse');

exports.resetAccountingData = async (req, res, next) => {
  try {
    if (req.body?.confirm !== 'RESET_ACCOUNTING_DATA') {
      return apiResponse.badRequest
        ? apiResponse.badRequest(res, 'Confirmation token RESET_ACCOUNTING_DATA is required')
        : res.status(400).json({
            success: false,
            message: 'Confirmation token RESET_ACCOUNTING_DATA is required',
          });
    }

    const [
      cashInRes,
      cashOutRes,
      vendorBillRes,
      billRes,
      quotationRes,
      customerRes,
      vendorRes,
      bankTransferRes,
      financialRecordRes,
      monthlyProfitRes,
      pettyCashRes,
      walletResetRes,
    ] = await Promise.all([
      CashIn.deleteMany({}),
      CashOut.deleteMany({}),
      VendorBill.deleteMany({}),
      Bill.deleteMany({}),
      Quotation.deleteMany({}),
      Customer.deleteMany({}),
      Vendor.deleteMany({}),
      BankTransfer.deleteMany({}),
      FinancialRecord.deleteMany({}),
      MonthlyProfitSummary.deleteMany({}),
      PettyCash.deleteMany({}),
      ShareholderWallet.updateMany(
        {},
        {
          $set: {
            totalDistributed: 0,
            totalWithdrawn: 0,
            currentBalance: 0,
            transactions: [],
          },
        }
      ),
    ]);

    const summary = {
      cashInDeleted: cashInRes.deletedCount || 0,
      cashOutDeleted: cashOutRes.deletedCount || 0,
      vendorBillsDeleted: vendorBillRes.deletedCount || 0,
      billsDeleted: billRes.deletedCount || 0,
      quotationsDeleted: quotationRes.deletedCount || 0,
      customersDeleted: customerRes.deletedCount || 0,
      vendorsDeleted: vendorRes.deletedCount || 0,
      bankTransfersDeleted: bankTransferRes.deletedCount || 0,
      financialRecordsDeleted: financialRecordRes.deletedCount || 0,
      monthlyProfitSummariesDeleted: monthlyProfitRes.deletedCount || 0,
      pettyCashDeleted: pettyCashRes.deletedCount || 0,
      shareholderWalletsReset: walletResetRes.modifiedCount || 0,
    };

    return apiResponse.ok(res, summary, 'Accounting, customer, and vendor data cleared successfully');
  } catch (err) {
    return next(err);
  }
};

exports.resetAllDataExceptAdmin = async (req, res, next) => {
  try {
    if (req.body?.confirm !== 'RESET_ALL_EXCEPT_ADMIN') {
      return apiResponse.badRequest
        ? apiResponse.badRequest(res, 'Confirmation token RESET_ALL_EXCEPT_ADMIN is required')
        : res.status(400).json({
            success: false,
            message: 'Confirmation token RESET_ALL_EXCEPT_ADMIN is required',
          });
    }

    const adminUsers = await User.find({ role: 'admin' }).select('_id email name');
    const adminIds = adminUsers.map((u) => u._id);

    const [
      usersRes,
      refreshTokensRes,
      attendanceRes,
      salaryRes,
      deductionRes,
      leaveBalanceRes,
      leaveRequestRes,
      leavePolicyRes,
      workflowRes,
      holidayRes,
      shiftRes,
      customerRes,
      vendorRes,
      projectRes,
      quotationRes,
      billRes,
      vendorBillRes,
      productRes,
      cashInRes,
      cashOutRes,
      bankTransferRes,
      financialRecordRes,
      monthlyProfitRes,
      pettyCashRes,
      walletRes,
    ] = await Promise.all([
      User.deleteMany({ role: { $ne: 'admin' } }),
      RefreshToken.deleteMany({ userId: { $nin: adminIds } }),
      Attendance.deleteMany({}),
      SalaryRecord.deleteMany({}),
      DeductionLog.deleteMany({}),
      LeaveBalance.deleteMany({}),
      LeaveRequest.deleteMany({}),
      LeavePolicy.deleteMany({}),
      ApprovalWorkflow.deleteMany({}),
      Holiday.deleteMany({}),
      Shift.deleteMany({}),
      Customer.deleteMany({}),
      Vendor.deleteMany({}),
      Project.deleteMany({}),
      Quotation.deleteMany({}),
      Bill.deleteMany({}),
      VendorBill.deleteMany({}),
      Product.deleteMany({}),
      CashIn.deleteMany({}),
      CashOut.deleteMany({}),
      BankTransfer.deleteMany({}),
      FinancialRecord.deleteMany({}),
      MonthlyProfitSummary.deleteMany({}),
      PettyCash.deleteMany({}),
      ShareholderWallet.deleteMany({}),
    ]);

    const summary = {
      adminUsersPreserved: adminUsers.length,
      nonAdminUsersDeleted: usersRes.deletedCount || 0,
      refreshTokensDeleted: refreshTokensRes.deletedCount || 0,
      attendanceDeleted: attendanceRes.deletedCount || 0,
      salaryRecordsDeleted: salaryRes.deletedCount || 0,
      deductionLogsDeleted: deductionRes.deletedCount || 0,
      leaveBalancesDeleted: leaveBalanceRes.deletedCount || 0,
      leaveRequestsDeleted: leaveRequestRes.deletedCount || 0,
      leavePoliciesDeleted: leavePolicyRes.deletedCount || 0,
      approvalWorkflowsDeleted: workflowRes.deletedCount || 0,
      holidaysDeleted: holidayRes.deletedCount || 0,
      shiftsDeleted: shiftRes.deletedCount || 0,
      customersDeleted: customerRes.deletedCount || 0,
      vendorsDeleted: vendorRes.deletedCount || 0,
      projectsDeleted: projectRes.deletedCount || 0,
      quotationsDeleted: quotationRes.deletedCount || 0,
      billsDeleted: billRes.deletedCount || 0,
      vendorBillsDeleted: vendorBillRes.deletedCount || 0,
      productsDeleted: productRes.deletedCount || 0,
      cashInDeleted: cashInRes.deletedCount || 0,
      cashOutDeleted: cashOutRes.deletedCount || 0,
      bankTransfersDeleted: bankTransferRes.deletedCount || 0,
      financialRecordsDeleted: financialRecordRes.deletedCount || 0,
      monthlyProfitSummariesDeleted: monthlyProfitRes.deletedCount || 0,
      pettyCashDeleted: pettyCashRes.deletedCount || 0,
      shareholderWalletsDeleted: walletRes.deletedCount || 0,
    };

    return apiResponse.ok(res, summary, 'All data cleared successfully. Admin account(s) preserved.');
  } catch (err) {
    return next(err);
  }
};
