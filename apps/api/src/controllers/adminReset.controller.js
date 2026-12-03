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
