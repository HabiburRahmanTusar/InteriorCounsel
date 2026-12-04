const CashIn = require('../models/CashIn');
const CashOut = require('../models/CashOut');
const Bill = require('../models/Bill');
const Customer = require('../models/Customer');
const VendorBill = require('../models/VendorBill');
const Vendor = require('../models/Vendor');
const SalaryRecord = require('../models/SalaryRecord');
const PettyCash = require('../models/PettyCash');
const shareholderService = require('./shareholder.service');

const inFlightCashOutKeys = new Set();
const inFlightCashInKeys = new Set();

async function generateNextReceiptNumber() {
  const year = new Date().getFullYear();
  const prefix = `REC-${year}-`;
  const last = await CashIn.findOne({ receiptNumber: { $regex: `^${prefix}` } })
    .sort({ receiptNumber: -1 })
    .select('receiptNumber');
  let nextSeq = 1;
  if (last?.receiptNumber) {
    const num = parseInt(last.receiptNumber.replace(prefix, ''), 10);
    if (!Number.isNaN(num)) nextSeq = num + 1;
  }
  return `${prefix}${String(nextSeq).padStart(5, '0')}`;
}

async function generateNextVoucherNumber() {
  const year = new Date().getFullYear();
  const prefix = `EXP-${year}-`;
  const last = await CashOut.findOne({ voucherNumber: { $regex: `^${prefix}` } })
    .sort({ voucherNumber: -1 })
    .select('voucherNumber');
  let nextSeq = 1;
  if (last?.voucherNumber) {
    const num = parseInt(last.voucherNumber.replace(prefix, ''), 10);
    if (!Number.isNaN(num)) nextSeq = num + 1;
  }
  return `${prefix}${String(nextSeq).padStart(5, '0')}`;
}

// Helper to update Bill after Cash In
async function syncBillAfterCashIn(billId) {
  if (!billId) return;
  const payments = await CashIn.find({ billId });
  const totalCashIn = payments.reduce((acc, p) => acc + (p.amount || 0), 0);

  const bill = await Bill.findById(billId);
  if (!bill) return;

  const customerDue = Number(((bill.totalAmount || 0) - totalCashIn).toFixed(2));
  let paymentState = 'not_paid';
  if (totalCashIn >= (bill.totalAmount || 0) && (bill.totalAmount || 0) > 0) {
    paymentState = 'paid';
  } else if (totalCashIn > 0) {
    paymentState = 'partial';
  }

  await Bill.findByIdAndUpdate(billId, {
    totalCashIn: Number(totalCashIn.toFixed(2)),
    customerDue,
    paymentState,
  });

  if (bill.customerId) {
    const customerPayments = await CashIn.find({ customerId: bill.customerId });
    const totalPaid = customerPayments.reduce((acc, p) => acc + (p.amount || 0), 0);
    const customer = await Customer.findById(bill.customerId);
    if (customer) {
      await Customer.findByIdAndUpdate(bill.customerId, {
        totalPaid: Number(totalPaid.toFixed(2)),
        dueBalance: Number(((customer.totalBilled || 0) - totalPaid).toFixed(2)),
      });
    }
  }
}

async function syncBillAfterCashOut(billId) {
  if (!billId) return;
  const cashOuts = await CashOut.find({ billId });
  const totalCashOut = cashOuts.reduce((acc, c) => acc + (c.amount || 0), 0);
  await Bill.findByIdAndUpdate(billId, {
    totalCashOut: Number(totalCashOut.toFixed(2)),
  });
  const billingService = require('./billing.service');
  await billingService.recalculateBillProfit(billId);
}

// Helper to update VendorBill after Cash Out
async function syncVendorBillAfterCashOut(vendorBillId) {
  if (!vendorBillId) return;
  const payments = await CashOut.find({ vendorBillId });
  const paidAmount = payments.reduce((acc, p) => acc + (p.amount || 0), 0);

  const vBill = await VendorBill.findById(vendorBillId);
  if (!vBill) return;

  const net = vBill.netAmount !== undefined && vBill.netAmount !== null
    ? vBill.netAmount
    : Math.max(0, (vBill.totalAmount || 0) - (vBill.discountAmount || 0));
  const vendorDue = Math.max(0, Number((net - paidAmount).toFixed(2)));
  let paymentState = 'not_paid';
  if (paidAmount >= net && net > 0) {
    paymentState = 'paid';
  } else if (paidAmount > 0) {
    paymentState = 'partial';
  }

  await VendorBill.findByIdAndUpdate(vendorBillId, {
    paidAmount: Number(paidAmount.toFixed(2)),
    vendorDue,
    paymentState,
  });

  // Sync vendor financials
  if (vBill.vendorId) {
    const vendorBillService = require('./vendorBill.service');
    await vendorBillService.updateVendorFinancials(vBill.vendorId);
  }

  // Sync master bill profitability
  if (vBill.mainBillId) {
    const billingService = require('./billing.service');
    await billingService.recalculateBillProfit(vBill.mainBillId);
  }
}

async function getEmployeeLoanBalance(employeeId, { excludeCashOutId = null, excludeCashInId = null } = {}) {
  if (!employeeId) {
    return { totalLoanGiven: 0, totalLoanReturned: 0, outstanding: 0 };
  }
  const outQuery = { type: 'employee_loan', employeeId };
  if (excludeCashOutId) outQuery._id = { $ne: excludeCashOutId };

  const inQuery = { type: 'employee_loan_return', employeeId };
  if (excludeCashInId) inQuery._id = { $ne: excludeCashInId };

  const [outRows, inRows] = await Promise.all([
    CashOut.find(outQuery),
    CashIn.find(inQuery),
  ]);

  const totalLoanGiven = Number(outRows.reduce((acc, r) => acc + (Number(r.amount) || 0), 0).toFixed(2));
  const totalLoanReturned = Number(inRows.reduce((acc, r) => acc + (Number(r.amount) || 0), 0).toFixed(2));
  const outstanding = Math.max(0, Number((totalLoanGiven - totalLoanReturned).toFixed(2)));
  return { totalLoanGiven, totalLoanReturned, outstanding };
}

// -------------------------------------------------------------
// Cash In Operations
// -------------------------------------------------------------

exports.listCashIn = async ({ search, customerId, billId, employeeId, paymentMethod, type, page = 1, limit = 20 }) => {
  const query = {};
  if (customerId) query.customerId = customerId;
  if (billId) query.billId = billId;
  if (employeeId) query.employeeId = employeeId;
  if (paymentMethod) query.paymentMethod = paymentMethod;
  if (type) query.type = type;
  if (search) {
    query.$or = [
      { receiptNumber: { $regex: search, $options: 'i' } },
      { transactionRef: { $regex: search, $options: 'i' } },
      { chequeNumber: { $regex: search, $options: 'i' } },
    ];
  }

  const skip = (Number(page) - 1) * Number(limit);
  const [records, total] = await Promise.all([
    CashIn.find(query)
      .populate('customerId', 'name companyName phone')
      .populate('billId', 'billNumber projectName')
      .populate('employeeId', 'name employeeId designation phone')
      .populate('pettyCashId', 'name balance')
      .populate('receivedBy', 'name')
      .sort({ date: -1, createdAt: -1 })
      .skip(skip)
      .limit(Number(limit)),
    CashIn.countDocuments(query),
  ]);

  return {
    data: records,
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total,
      totalPages: Math.ceil(total / Number(limit)),
    },
  };
};

exports.recordCashIn = async (data, userId) => {
  const amt = Number(data.amount) || 0;
  if (amt <= 0) {
    const err = new Error('Payment receipt amount must be greater than zero.');
    err.statusCode = 400;
    throw err;
  }

  const lockKey = [
    data.type || 'customer_payment',
    data.billId || '',
    data.customerId || '',
    data.employeeId || '',
    amt.toFixed(2),
    String(data.receivedByName || data.receivedBy || '').trim().toLowerCase(),
  ].join('|');

  if (inFlightCashInKeys.has(lockKey)) {
    const err = new Error('This cash receipt is already being processed. Please wait.');
    err.statusCode = 409;
    throw err;
  }
  inFlightCashInKeys.add(lockKey);

  try {
    const cleanData = { ...data };
    if (!cleanData.billId) delete cleanData.billId;
    if (!cleanData.customerId) delete cleanData.customerId;
    if (!cleanData.employeeId) delete cleanData.employeeId;
    if (!cleanData.pettyCashId) delete cleanData.pettyCashId;

    const recentCutoff = new Date(Date.now() - 15000);
    const dupQuery = {
      type: cleanData.type || 'customer_payment',
      amount: amt,
      paymentMethod: cleanData.paymentMethod || 'cash',
      createdAt: { $gte: recentCutoff },
    };
    if (cleanData.billId) dupQuery.billId = cleanData.billId;
    if (cleanData.customerId) dupQuery.customerId = cleanData.customerId;
    if (cleanData.employeeId) dupQuery.employeeId = cleanData.employeeId;
    const recentDup = await CashIn.findOne(dupQuery);
    if (recentDup) {
      const err = new Error(`Duplicate receipt detected (${recentDup.receiptNumber}). Please wait a moment before recording the same amount again.`);
      err.statusCode = 409;
      throw err;
    }

    if (!cleanData.receiptNumber) {
      cleanData.receiptNumber = await generateNextReceiptNumber();
    }

    // Employee Loan Return Validation
    let isEmployeeLoanReturn = false;
    if (cleanData.type === 'employee_loan_return') {
      isEmployeeLoanReturn = true;
      if (!cleanData.employeeId) {
        const err = new Error('Please select an employee for loan repayment.');
        err.statusCode = 400;
        throw err;
      }
      const loanState = await getEmployeeLoanBalance(cleanData.employeeId);
      if (loanState.outstanding <= 0) {
        const err = new Error('This employee has no outstanding loan balance (Due: ৳0.00).');
        err.statusCode = 400;
        throw err;
      }
      if (amt > loanState.outstanding) {
        const err = new Error(
          `Loan repayment (৳${amt}) exceeds employee outstanding loan balance (৳${loanState.outstanding}).`
        );
        err.statusCode = 400;
        throw err;
      }
    }

    // Odoo Validation: Cash In cannot exceed total bill amount
    if (cleanData.billId) {
      const bill = await Bill.findById(cleanData.billId);
      if (bill) {
        const existingPayments = await CashIn.find({ billId: cleanData.billId });
        const paidSoFar = existingPayments.reduce((acc, p) => acc + (p.amount || 0), 0);
        const currentDue = Math.max(0, Number(((bill.totalAmount || 0) - paidSoFar).toFixed(2)));
        if (amt > currentDue) {
          const err = new Error(
            `Payment amount (৳${amt}) cannot exceed current customer due (৳${currentDue})`
          );
          err.statusCode = 400;
          throw err;
        }
      }
    }

    const mongoose = require('mongoose');
    const validReceivedBy = cleanData.receivedBy && mongoose.Types.ObjectId.isValid(cleanData.receivedBy)
      ? cleanData.receivedBy
      : (userId && mongoose.Types.ObjectId.isValid(userId) ? userId : undefined);

    const record = new CashIn({
      ...cleanData,
      amount: amt,
      receivedBy: validReceivedBy,
      receivedByName: cleanData.receivedByName || cleanData.receivedBy || 'System Admin',
    });

    const saved = await record.save();

    if (isEmployeeLoanReturn && saved.employeeId) {
      const afterState = await getEmployeeLoanBalance(saved.employeeId);
      if (afterState.totalLoanReturned > afterState.totalLoanGiven + 0.001) {
        await saved.deleteOne();
        const err = new Error('Concurrent repayment exceeded employee outstanding loan balance. Duplicate payment was rejected.');
        err.statusCode = 409;
        throw err;
      }
    }

    // 1. If linked to customer project bill
    if (saved.billId) {
      await syncBillAfterCashIn(saved.billId);
    } else if (saved.customerId) {
      const payments = await CashIn.find({ customerId: saved.customerId });
      const totalPaid = payments.reduce((acc, p) => acc + (p.amount || 0), 0);
      const customer = await Customer.findById(saved.customerId);
      if (customer) {
        await Customer.findByIdAndUpdate(saved.customerId, {
          totalPaid: Number(totalPaid.toFixed(2)),
          dueBalance: Number(((customer.totalBilled || 0) - totalPaid).toFixed(2)),
        });
      }
    }

    // 2. Petty cash return flow (Odoo patty_return)
    if (saved.type === 'patty_return' && saved.pettyCashId) {
      const pettyCash = await PettyCash.findById(saved.pettyCashId);
      if (pettyCash) {
        pettyCash.balance = Number(((pettyCash.balance || 0) - saved.amount).toFixed(2));
        pettyCash.entries.push({
          date: saved.date,
          type: 'expense',
          category: 'cash_in_return',
          amount: saved.amount,
          description: `Petty cash returned to bank/cash via ${saved.receiptNumber}`,
          voucherRef: saved.receiptNumber,
          loggedBy: saved.receivedBy,
        });
        await pettyCash.save();
      }
    }

    return saved;
  } finally {
    inFlightCashInKeys.delete(lockKey);
  }
};

exports.deleteCashIn = async (id) => {
  const record = await CashIn.findById(id);
  if (!record) {
    const error = new Error('Cash In record not found');
    error.statusCode = 404;
    throw error;
  }

  const billId = record.billId;
  const customerId = record.customerId;
  await record.deleteOne();

  if (billId) await syncBillAfterCashIn(billId);
  if (customerId) {
    const customerPayments = await CashIn.find({ customerId });
    const totalPaid = customerPayments.reduce((acc, p) => acc + (p.amount || 0), 0);
    const customer = await Customer.findById(customerId);
    if (customer) {
      await Customer.findByIdAndUpdate(customerId, {
        totalPaid: Number(totalPaid.toFixed(2)),
        dueBalance: Number(((customer.totalBilled || 0) - totalPaid).toFixed(2)),
      });
    }
  }

  return { message: 'Cash In record deleted' };
};

// -------------------------------------------------------------
// Cash Out Operations
// -------------------------------------------------------------

function mapChargeNameToCashOutType(name) {
  const clean = String(name || '').trim();
  if (/transport|carriage|delivery|load/i.test(clean)) return 'transport';
  if (/fitting|labor|labour|install/i.test(clean)) return 'fitting_charge';
  if (/commission/i.test(clean)) return 'commission';
  if (/return/i.test(clean)) return 'sales_return';
  if (/patty|petty|box/i.test(clean)) return 'petty_box';
  return 'others';
}

function findMatchingBillCharge(bill, type, expenseCategory) {
  if (!bill) return null;
  let charges = [];
  if (Array.isArray(bill.otherCharges) && bill.otherCharges.length > 0) {
    charges = bill.otherCharges
      .map((c) => ({ name: String(c?.name || '').trim(), amount: Number(c?.amount) || 0 }))
      .filter((c) => c.name.length > 0);
  } else {
    charges = [
      { name: 'Transport Charge', amount: Number(bill.transportCharge) || 0 },
      { name: 'Fitting & Labor', amount: Number(bill.fittingCharge) || 0 },
      { name: 'Sales Commission', amount: Number(bill.salesCommission) || 0 },
      { name: 'Patty / Box', amount: Number(bill.pattyBoxCharge) || 0 },
      { name: 'Sales Return', amount: Number(bill.salesReturn) || 0 },
    ].filter((c) => c.amount > 0);
  }
  if (charges.length === 0) return null;

  const cleanCat = String(expenseCategory || '').trim().toLowerCase();
  if (cleanCat) {
    const byName = charges.find((c) => c.name.toLowerCase() === cleanCat);
    if (byName) return byName;
  }
  if (type && type !== 'others') {
    const byType = charges.find((c) => mapChargeNameToCashOutType(c.name) === type);
    if (byType) return byType;
  }
  return null;
}

async function sumPaidForBillCharge(billId, chargeName, mappedType, excludeId = null) {
  const query = { billId };
  if (excludeId) query._id = { $ne: excludeId };
  const rows = await CashOut.find(query);
  const cleanTarget = String(chargeName || '').trim().toLowerCase();
  return rows.reduce((acc, r) => {
    const rowCat = String(r.expenseCategory || '').trim().toLowerCase();
    const matchesByName = cleanTarget && rowCat && rowCat === cleanTarget;
    const matchesByType = !rowCat && mappedType && mappedType !== 'others' && r.type === mappedType;
    return (matchesByName || matchesByType) ? acc + (Number(r.amount) || 0) : acc;
  }, 0);
}

exports.listCashOut = async ({ search, type, vendorId, billId, employeeId, shareholderId, paymentMethod, page = 1, limit = 20 }) => {
  const query = {};
  if (type) query.type = type;
  if (vendorId) query.vendorId = vendorId;
  if (billId) query.billId = billId;
  if (employeeId) query.employeeId = employeeId;
  if (shareholderId) query.shareholderId = shareholderId;
  if (paymentMethod) query.paymentMethod = paymentMethod;
  if (search) {
    query.$or = [
      { voucherNumber: { $regex: search, $options: 'i' } },
      { recipientName: { $regex: search, $options: 'i' } },
      { receivedByName: { $regex: search, $options: 'i' } },
      { receivedByPhone: { $regex: search, $options: 'i' } },
      { transactionRef: { $regex: search, $options: 'i' } },
      { notes: { $regex: search, $options: 'i' } },
    ];
  }

  const skip = (Number(page) - 1) * Number(limit);
  const [records, total] = await Promise.all([
    CashOut.find(query)
      .populate('vendorId', 'name category phone')
      .populate('vendorBillId', 'billNumber totalAmount billRef')
      .populate('billId', 'billNumber projectName')
      .populate('employeeId', 'name employeeId designation')
      .populate('shareholderId', 'name employeeId')
      .populate('pettyCashId', 'name balance')
      .populate('paidBy', 'name')
      .sort({ date: -1, createdAt: -1 })
      .skip(skip)
      .limit(Number(limit)),
    CashOut.countDocuments(query),
  ]);

  return {
    data: records,
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total,
      totalPages: Math.ceil(total / Number(limit)),
    },
  };
};

exports.recordCashOut = async (data, userId) => {
  const amt = Number(data.amount) || 0;
  if (amt <= 0) {
    const err = new Error('Disbursement amount must be greater than zero.');
    err.statusCode = 400;
    throw err;
  }

  const receivedByName = String(data.receivedByName || '').trim();
  const expenseCategory = String(data.expenseCategory || '').trim();
  const lockKey = [
    data.type || 'purchase',
    expenseCategory.toLowerCase(),
    data.vendorBillId || '',
    data.billId || '',
    data.employeeId || '',
    amt.toFixed(2),
    receivedByName.toLowerCase(),
  ].join('|');

  if (inFlightCashOutKeys.has(lockKey)) {
    const err = new Error('This disbursement is already being processed. Please wait.');
    err.statusCode = 409;
    throw err;
  }
  inFlightCashOutKeys.add(lockKey);

  try {
    const recentCutoff = new Date(Date.now() - 15000);
    const dupQuery = {
      type: data.type || 'purchase',
      amount: amt,
      paymentMethod: data.paymentMethod || 'cash',
      receivedByName,
      createdAt: { $gte: recentCutoff },
    };
    if (expenseCategory) dupQuery.expenseCategory = expenseCategory;
    if (data.vendorBillId) dupQuery.vendorBillId = data.vendorBillId;
    if (data.billId) dupQuery.billId = data.billId;
    if (data.employeeId) dupQuery.employeeId = data.employeeId;

    const recentDup = await CashOut.findOne(dupQuery);
    if (recentDup) {
      const err = new Error(
        `Duplicate disbursement detected (${recentDup.voucherNumber}). This payment was already recorded.`
      );
      err.statusCode = 409;
      throw err;
    }

    const payload = { ...data, amount: amt, expenseCategory };
    if (payload.type === 'employee_loan') {
      if (!payload.employeeId) {
        const err = new Error('Please select an employee for employee loan disbursement.');
        err.statusCode = 400;
        throw err;
      }
      payload.expenseCategory = expenseCategory || 'Employee Loan';
    }
    if (payload.receivedByName !== undefined) {
      payload.receivedByName = receivedByName;
    }
    if (payload.receivedByPhone !== undefined) {
      payload.receivedByPhone = String(payload.receivedByPhone || '').trim();
    }

    // If vendor bill is selected, resolve vendor/main bill and compute live due from CashOut rows
    let vendorBillNet = null;
    if (payload.vendorBillId) {
      const vBill = await VendorBill.findById(payload.vendorBillId);
      if (!vBill) {
        const err = new Error('Selected vendor bill was not found.');
        err.statusCode = 404;
        throw err;
      }
      if (!payload.vendorId && vBill.vendorId) {
        payload.vendorId = vBill.vendorId._id || vBill.vendorId;
      }
      if (!payload.billId && vBill.mainBillId) {
        payload.billId = vBill.mainBillId._id || vBill.mainBillId;
      }
      if (payload.billId && !vBill.mainBillId) {
        vBill.mainBillId = payload.billId;
        await vBill.save();
      }

      vendorBillNet = (vBill.netAmount !== undefined && vBill.netAmount !== null)
        ? Number(vBill.netAmount)
        : Math.max(0, (Number(vBill.totalAmount) || 0) - (Number(vBill.discountAmount) || 0));
      const existingPayments = await CashOut.find({ vendorBillId: payload.vendorBillId });
      const livePaid = existingPayments.reduce((acc, p) => acc + (p.amount || 0), 0);
      const currentDue = Math.max(0, Number((vendorBillNet - livePaid).toFixed(2)));
      if (currentDue <= 0) {
        const err = new Error('This vendor bill is already fully paid (Due: ৳0.00).');
        err.statusCode = 400;
        throw err;
      }
      if (amt > currentDue) {
        const err = new Error(
          `Disbursement (৳${amt}) exceeds outstanding vendor due (৳${currentDue}).`
        );
        err.statusCode = 400;
        throw err;
      }
    }

    if (!payload.billId) delete payload.billId;
    if (!payload.vendorBillId) delete payload.vendorBillId;
    if (!payload.vendorId) delete payload.vendorId;
    if (!payload.employeeId) delete payload.employeeId;
    if (!payload.shareholderId) delete payload.shareholderId;

    // Duplicate / overpayment exception for Master Bill Other Charges (e.g. Transport Charge)
    let matchedBillCharge = null;
    if (payload.billId && payload.type !== 'purchase') {
      const linkedBill = await Bill.findById(payload.billId);
      if (linkedBill) {
        matchedBillCharge = findMatchingBillCharge(linkedBill, payload.type, payload.expenseCategory);
        if (matchedBillCharge) {
          if (!payload.expenseCategory) {
            payload.expenseCategory = matchedBillCharge.name;
          }
          const paidSoFar = await sumPaidForBillCharge(payload.billId, matchedBillCharge.name, payload.type);
          if (matchedBillCharge.amount > 0) {
            const remaining = Math.max(0, Number((matchedBillCharge.amount - paidSoFar).toFixed(2)));
            if (remaining <= 0) {
              const err = new Error(
                `${matchedBillCharge.name} for Bill #${linkedBill.billNumber} is already fully paid (Paid: ৳${paidSoFar}). Duplicate payment is not allowed.`
              );
              err.statusCode = 409;
              throw err;
            }
            if (amt > remaining) {
              const err = new Error(
                `Disbursement (৳${amt}) exceeds remaining due (৳${remaining}) for ${matchedBillCharge.name} on Bill #${linkedBill.billNumber}.`
              );
              err.statusCode = 400;
              throw err;
            }
          } else if (paidSoFar > 0) {
            const err = new Error(
              `${matchedBillCharge.name} for Bill #${linkedBill.billNumber} is already paid (Paid: ৳${paidSoFar}).`
            );
            err.statusCode = 409;
            throw err;
          }
        }
      }
    }

    if (!payload.voucherNumber) {
      payload.voucherNumber = await generateNextVoucherNumber();
    }

    const record = new CashOut({
      ...payload,
      paidBy: userId || data.paidBy,
    });

    const saved = await record.save();

    // Post-save atomic overpayment guard for concurrent requests (Vendor Bill)
    if (saved.vendorBillId && vendorBillNet !== null) {
      const allPayments = await CashOut.find({ vendorBillId: saved.vendorBillId });
      const totalPaidAfterSave = allPayments.reduce((acc, p) => acc + (p.amount || 0), 0);
      if (totalPaidAfterSave > vendorBillNet + 0.001) {
        await saved.deleteOne();
        await syncVendorBillAfterCashOut(saved.vendorBillId);
        const err = new Error('Concurrent disbursement exceeded vendor bill due amount. Duplicate payment was rejected.');
        err.statusCode = 409;
        throw err;
      }
    }

    // Post-save atomic overpayment guard for concurrent requests (Bill Other Charge)
    if (saved.billId && matchedBillCharge && matchedBillCharge.amount > 0) {
      const totalChargePaid = await sumPaidForBillCharge(saved.billId, matchedBillCharge.name, saved.type);
      if (totalChargePaid > matchedBillCharge.amount + 0.001) {
        await saved.deleteOne();
        await syncBillAfterCashOut(saved.billId);
        const err = new Error(
          `${matchedBillCharge.name} is already fully paid. Duplicate payment was rejected.`
        );
        err.statusCode = 409;
        throw err;
      }
    }

    if (saved.billId) {
      await syncBillAfterCashOut(saved.billId);
    }

    // 1. If vendor purchase bill payment
    if (saved.vendorBillId) {
      await syncVendorBillAfterCashOut(saved.vendorBillId);
    }

    // 2. If salary payout: automatically link to SalaryRecord and mark as Paid
    if (saved.type === 'salary' && saved.salaryRecordId) {
      await SalaryRecord.findByIdAndUpdate(saved.salaryRecordId, {
        status: 'Paid',
        paidAt: saved.date,
        paymentMethod: saved.paymentMethod,
      });
    }

    // 3. If petty cash disbursement (Odoo type == 'petty_cash')
    if (saved.type === 'petty_cash' && saved.pettyCashId) {
      const pettyCash = await PettyCash.findById(saved.pettyCashId);
      if (pettyCash) {
        pettyCash.balance = Number(((pettyCash.balance || 0) + saved.amount).toFixed(2));
        pettyCash.entries.push({
          date: saved.date,
          type: 'top_up',
          category: 'petty_cash_float',
          amount: saved.amount,
          description: `Petty cash float added via ${saved.voucherNumber}`,
          voucherRef: saved.voucherNumber,
          loggedBy: saved.paidBy,
        });
        await pettyCash.save();
      }
    }

    // 4. If profit withdrawal by owner (Odoo type == 'withdraw_profit')
    if (saved.type === 'withdraw_profit') {
      await shareholderService.processOwnerWithdrawal(saved);
    }

    return saved;
  } finally {
    inFlightCashOutKeys.delete(lockKey);
  }
};

exports.updateCashOut = async (id, data) => {
  const existing = await CashOut.findById(id);
  if (!existing) {
    const error = new Error('Cash Out record not found');
    error.statusCode = 404;
    throw error;
  }

  const amt = data.amount !== undefined ? Number(data.amount) : Number(existing.amount);
  if (!amt || amt <= 0) {
    const err = new Error('Disbursement amount must be greater than zero.');
    err.statusCode = 400;
    throw err;
  }

  const prevVendorBillId = existing.vendorBillId ? String(existing.vendorBillId) : null;
  const prevBillId = existing.billId ? String(existing.billId) : null;
  const prevEmployeeId = existing.employeeId ? String(existing.employeeId) : null;

  let nextVendorBillId = data.vendorBillId !== undefined ? (data.vendorBillId || null) : prevVendorBillId;
  let nextVendorId = data.vendorId !== undefined ? (data.vendorId || null) : (existing.vendorId ? String(existing.vendorId) : null);
  let nextBillId = data.billId !== undefined ? (data.billId || null) : prevBillId;
  let nextEmployeeId = data.employeeId !== undefined ? (data.employeeId || null) : prevEmployeeId;

  if (nextVendorBillId) {
    const vBill = await VendorBill.findById(nextVendorBillId);
    if (!vBill) {
      const err = new Error('Selected vendor bill was not found.');
      err.statusCode = 404;
      throw err;
    }
    if (!nextVendorId && vBill.vendorId) {
      nextVendorId = String(vBill.vendorId._id || vBill.vendorId);
    }
    if (!nextBillId && vBill.mainBillId) {
      nextBillId = String(vBill.mainBillId._id || vBill.mainBillId);
    }

    const net = (vBill.netAmount !== undefined && vBill.netAmount !== null)
      ? Number(vBill.netAmount)
      : Math.max(0, (Number(vBill.totalAmount) || 0) - (Number(vBill.discountAmount) || 0));
    const otherPayments = await CashOut.find({ vendorBillId: nextVendorBillId, _id: { $ne: id } });
    const otherPaid = otherPayments.reduce((acc, p) => acc + (p.amount || 0), 0);
    const maxAllowed = Math.max(0, Number((net - otherPaid).toFixed(2)));
    if (amt > maxAllowed) {
      const err = new Error(
        `Updated disbursement (৳${amt}) exceeds remaining vendor due (৳${maxAllowed}).`
      );
      err.statusCode = 400;
      throw err;
    }
  }

  const nextType = data.type !== undefined ? data.type : existing.type;
  const nextExpenseCategory = data.expenseCategory !== undefined ? String(data.expenseCategory || '').trim() : existing.expenseCategory;

  if (nextType === 'employee_loan' && !nextEmployeeId) {
    const err = new Error('Please select an employee for employee loan disbursement.');
    err.statusCode = 400;
    throw err;
  }

  if (existing.type === 'employee_loan' && prevEmployeeId) {
    const otherLoanBalance = await getEmployeeLoanBalance(prevEmployeeId, { excludeCashOutId: id });
    const contribution = nextType === 'employee_loan' && String(nextEmployeeId || '') === prevEmployeeId ? amt : 0;
    const resultingGiven = Number((otherLoanBalance.totalLoanGiven + contribution).toFixed(2));
    if (resultingGiven < otherLoanBalance.totalLoanReturned - 0.001) {
      const err = new Error(
        `Cannot reduce or unlink this loan because ৳${otherLoanBalance.totalLoanReturned} in repayments have already been recorded for this employee.`
      );
      err.statusCode = 400;
      throw err;
    }
  }

  if (nextBillId && nextType !== 'purchase') {
    const linkedBill = await Bill.findById(nextBillId);
    if (linkedBill) {
      const matchedCharge = findMatchingBillCharge(linkedBill, nextType, nextExpenseCategory);
      if (matchedCharge && matchedCharge.amount > 0) {
        const otherPaid = await sumPaidForBillCharge(nextBillId, matchedCharge.name, nextType, id);
        const maxAllowedCharge = Math.max(0, Number((matchedCharge.amount - otherPaid).toFixed(2)));
        if (amt > maxAllowedCharge) {
          const err = new Error(
            `Updated disbursement (৳${amt}) exceeds remaining due (৳${maxAllowedCharge}) for ${matchedCharge.name} on Bill #${linkedBill.billNumber}.`
          );
          err.statusCode = 400;
          throw err;
        }
      }
    }
  }

  const updateFields = {
    type: data.type !== undefined ? data.type : existing.type,
    expenseCategory: data.expenseCategory !== undefined ? String(data.expenseCategory || '').trim() : existing.expenseCategory,
    date: data.date ? new Date(data.date) : existing.date,
    amount: amt,
    paymentMethod: data.paymentMethod !== undefined ? data.paymentMethod : existing.paymentMethod,
    vendorId: nextVendorId || undefined,
    vendorBillId: nextVendorBillId || undefined,
    billId: nextBillId || undefined,
    employeeId: nextEmployeeId || undefined,
    recipientName: data.recipientName !== undefined ? String(data.recipientName || '').trim() : existing.recipientName,
    receivedByName: data.receivedByName !== undefined ? String(data.receivedByName || '').trim() : existing.receivedByName,
    receivedByPhone: data.receivedByPhone !== undefined ? String(data.receivedByPhone || '').trim() : existing.receivedByPhone,
    transactionRef: data.transactionRef !== undefined ? String(data.transactionRef || '').trim() : existing.transactionRef,
    notes: data.notes !== undefined ? String(data.notes || '').trim() : existing.notes,
  };

  const unsetFields = {};
  if (!nextVendorId) {
    delete updateFields.vendorId;
    unsetFields.vendorId = 1;
  }
  if (!nextVendorBillId) {
    delete updateFields.vendorBillId;
    unsetFields.vendorBillId = 1;
  }
  if (!nextBillId) {
    delete updateFields.billId;
    unsetFields.billId = 1;
  }
  if (!nextEmployeeId) {
    delete updateFields.employeeId;
    unsetFields.employeeId = 1;
  }

  const updateOps = Object.keys(unsetFields).length > 0
    ? { $set: updateFields, $unset: unsetFields }
    : { $set: updateFields };

  const updated = await CashOut.findByIdAndUpdate(id, updateOps, { new: true, runValidators: true })
    .populate('vendorId', 'name category phone')
    .populate('vendorBillId', 'billNumber totalAmount billRef')
    .populate('billId', 'billNumber projectName')
    .populate('employeeId', 'name employeeId designation')
    .populate('shareholderId', 'name employeeId')
    .populate('pettyCashId', 'name balance')
    .populate('paidBy', 'name');

  const vendorBillsToSync = new Set([prevVendorBillId, nextVendorBillId].filter(Boolean));
  for (const vbId of vendorBillsToSync) {
    await syncVendorBillAfterCashOut(vbId);
  }

  const billsToSync = new Set([prevBillId, nextBillId].filter(Boolean));
  for (const bId of billsToSync) {
    await syncBillAfterCashOut(bId);
  }

  return updated;
};

exports.deleteCashOut = async (id) => {
  const record = await CashOut.findById(id);
  if (!record) {
    const error = new Error('Cash Out record not found');
    error.statusCode = 404;
    throw error;
  }

  if (record.type === 'employee_loan' && record.employeeId) {
    const remaining = await getEmployeeLoanBalance(record.employeeId, { excludeCashOutId: record._id });
    if (remaining.totalLoanGiven < remaining.totalLoanReturned - 0.001) {
      const error = new Error(
        `Cannot delete this loan disbursement because ৳${remaining.totalLoanReturned} in loan repayments are already recorded for this employee. Please delete connected loan repayment receipt(s) first.`
      );
      error.statusCode = 400;
      throw error;
    }
  }

  const vendorBillId = record.vendorBillId;
  const salaryRecordId = record.salaryRecordId;
  await record.deleteOne();

  if (vendorBillId) await syncVendorBillAfterCashOut(vendorBillId);
  if (record.billId) await syncBillAfterCashOut(record.billId);
  if (salaryRecordId) {
    await SalaryRecord.findByIdAndUpdate(salaryRecordId, { status: 'Draft' });
  }

  return { message: 'Cash Out record deleted' };
};

// -------------------------------------------------------------
// Employee Loan Ledger Summary
// -------------------------------------------------------------

exports.listEmployeeLoans = async ({ search } = {}) => {
  const [loanOuts, loanIns] = await Promise.all([
    CashOut.find({ type: 'employee_loan' })
      .populate('employeeId', 'name employeeId designation phone department')
      .sort({ date: -1, createdAt: -1 }),
    CashIn.find({ type: 'employee_loan_return' })
      .populate('employeeId', 'name employeeId designation phone department')
      .sort({ date: -1, createdAt: -1 }),
  ]);

  const map = new Map();

  const ensureEntry = (empDoc) => {
    const id = empDoc?._id ? String(empDoc._id) : String(empDoc || '');
    if (!id) return null;
    if (!map.has(id)) {
      map.set(id, {
        employee: typeof empDoc === 'object' && empDoc
          ? {
              _id: id,
              name: empDoc.name || 'Employee',
              employeeId: empDoc.employeeId || '',
              designation: empDoc.designation || '',
              phone: empDoc.phone || '',
              department: empDoc.department || '',
            }
          : { _id: id, name: 'Employee', employeeId: '', designation: '', phone: '', department: '' },
        totalLoanGiven: 0,
        totalLoanReturned: 0,
        outstandingBalance: 0,
        status: 'Settled',
        lastTransactionDate: null,
        transactions: [],
      });
    }
    return map.get(id);
  };

  for (const outDoc of loanOuts) {
    const bucket = ensureEntry(outDoc.employeeId);
    if (!bucket) continue;
    const amt = Number(outDoc.amount) || 0;
    bucket.totalLoanGiven = Number((bucket.totalLoanGiven + amt).toFixed(2));
    if (!bucket.lastTransactionDate || new Date(outDoc.date) > new Date(bucket.lastTransactionDate)) {
      bucket.lastTransactionDate = outDoc.date;
    }
    bucket.transactions.push({
      _id: outDoc._id,
      direction: 'out',
      refNumber: outDoc.voucherNumber,
      date: outDoc.date,
      amount: amt,
      paymentMethod: outDoc.paymentMethod,
      receivedByName: outDoc.receivedByName,
      notes: outDoc.notes,
      raw: outDoc,
    });
  }

  for (const inDoc of loanIns) {
    const bucket = ensureEntry(inDoc.employeeId);
    if (!bucket) continue;
    const amt = Number(inDoc.amount) || 0;
    bucket.totalLoanReturned = Number((bucket.totalLoanReturned + amt).toFixed(2));
    if (!bucket.lastTransactionDate || new Date(inDoc.date) > new Date(bucket.lastTransactionDate)) {
      bucket.lastTransactionDate = inDoc.date;
    }
    bucket.transactions.push({
      _id: inDoc._id,
      direction: 'in',
      refNumber: inDoc.receiptNumber,
      date: inDoc.date,
      amount: amt,
      paymentMethod: inDoc.paymentMethod,
      receivedByName: inDoc.receivedByName,
      notes: inDoc.notes,
      raw: inDoc,
    });
  }

  let list = Array.from(map.values()).map((entry) => {
    const outstandingBalance = Math.max(0, Number((entry.totalLoanGiven - entry.totalLoanReturned).toFixed(2)));
    let status = 'Settled';
    if (outstandingBalance > 0) {
      status = entry.totalLoanReturned > 0 ? 'Partial' : 'Active';
    }
    entry.outstandingBalance = outstandingBalance;
    entry.status = status;
    entry.transactions.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return entry;
  });

  if (search && String(search).trim()) {
    const q = String(search).trim().toLowerCase();
    list = list.filter((entry) => {
      const e = entry.employee || {};
      return (
        String(e.name || '').toLowerCase().includes(q) ||
        String(e.employeeId || '').toLowerCase().includes(q) ||
        String(e.designation || '').toLowerCase().includes(q)
      );
    });
  }

  list.sort((a, b) => {
    if (b.outstandingBalance !== a.outstandingBalance) {
      return b.outstandingBalance - a.outstandingBalance;
    }
    return new Date(b.lastTransactionDate || 0).getTime() - new Date(a.lastTransactionDate || 0).getTime();
  });

  const summary = {
    totalDisbursed: Number(list.reduce((s, e) => s + e.totalLoanGiven, 0).toFixed(2)),
    totalRecovered: Number(list.reduce((s, e) => s + e.totalLoanReturned, 0).toFixed(2)),
    totalOutstanding: Number(list.reduce((s, e) => s + e.outstandingBalance, 0).toFixed(2)),
    activeBorrowers: list.filter((e) => e.outstandingBalance > 0).length,
  };

  return { data: list, summary };
};
