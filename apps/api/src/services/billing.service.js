const Bill = require('../models/Bill');
const Customer = require('../models/Customer');
const Vendor = require('../models/Vendor');
const VendorBill = require('../models/VendorBill');
const CashIn = require('../models/CashIn');
const CashOut = require('../models/CashOut');

const PROFIT_CASHOUT_EXPENSE_TYPES = new Set([
  'transport',
  'sales_return',
  'commission',
  'fitting_charge',
  'petty_box',
  'others',
]);

function calculateBillTotals(data) {
  let subtotal = 0;
  const items = (data.items || []).map((item) => {
    const qty = Number(item.quantity) || 0;
    const price = Number(item.unitPrice) || 0;
    const amount = Number((qty * price).toFixed(2));
    subtotal += amount;
    const pa = Number(item.purchaseAmount) || 0;
    const sd = Number(item.supplierDiscount) || 0;
    const np = Number(item.netPurchase) || Math.max(0, Number((pa - sd).toFixed(2)));
    return {
      description: item.description,
      unit: item.unit || 'sft',
      quantity: qty,
      unitPrice: price,
      amount,
      supplierName: (item.supplierName || '').trim(),
      supplierInvoiceNo: (item.supplierInvoiceNo || '').trim(),
      purchaseAmount: pa,
      supplierDiscount: sd,
      netPurchase: np,
      vendorId: item.vendorId || null,
    };
  });

  const itemsSubtotal = Number(subtotal.toFixed(2));

  // Dynamic other charges
  const rawOtherCharges = Array.isArray(data.otherCharges) ? data.otherCharges : [];
  const otherCharges = rawOtherCharges
    .map((c) => ({ name: (c.name || '').trim(), amount: Number(c.amount) || 0 }))
    .filter((c) => c.name || c.amount > 0);

  const otherChargesTotal = otherCharges.reduce((acc, c) => acc + (Number(c.amount) || 0), 0);

  // Billable client charges
  const transportCharge = Number(data.transportCharge) || otherCharges.find((c) => /transport/i.test(c.name))?.amount || 0;
  const fittingCharge = Number(data.fittingCharge) || otherCharges.find((c) => /fitting|labor/i.test(c.name))?.amount || 0;
  const salesCommission = Number(data.salesCommission) || otherCharges.find((c) => /commission/i.test(c.name))?.amount || 0;
  const pattyBoxCharge = Number(data.pattyBoxCharge) || otherCharges.find((c) => /patty|box/i.test(c.name))?.amount || 0;
  const salesReturn = Number(data.salesReturn) || otherCharges.find((c) => /return/i.test(c.name))?.amount || 0;

  const billableCharges = otherCharges.length > 0
    ? otherChargesTotal
    : Number((transportCharge + fittingCharge + pattyBoxCharge).toFixed(2));

  // Subtotal = item sales + billable customer charges (Transport, Fitting, etc.)
  subtotal = Number((itemsSubtotal + billableCharges).toFixed(2));

  let discountAmount = 0;
  const discountType = data.discountType || 'none';
  const discountValue = Number(data.discountValue) || 0;

  if (discountType === 'percent') {
    discountAmount = Number(((subtotal * discountValue) / 100).toFixed(2));
  } else if (discountType === 'fixed') {
    discountAmount = Math.min(subtotal, discountValue);
  }

  const taxableAmount = Math.max(0, subtotal - discountAmount);
  const vatPercent = Number(data.vatPercent) || 0;
  const vatAmount = Number(((taxableAmount * vatPercent) / 100).toFixed(2));

  const totalAmount = Number((taxableAmount + vatAmount).toFixed(2));

  // Direct Costs / Sales Expenses per Bill (from Odoo BillProfitBill)
  const directCosts = Number((transportCharge + fittingCharge + salesCommission + pattyBoxCharge + salesReturn).toFixed(2));

  return {
    items,
    otherCharges,
    subtotal,
    discountType,
    discountValue,
    discountAmount,
    vatPercent,
    vatAmount,
    totalAmount,
    transportCharge,
    fittingCharge,
    salesCommission,
    pattyBoxCharge,
    salesReturn,
    directCosts,
  };
}

async function recalculateBillProfit(billId) {
  const bill = await Bill.findById(billId);
  if (!bill) return;

  const [vendorBills, cashOuts] = await Promise.all([
    VendorBill.find({ mainBillId: billId, status: { $ne: 'Cancelled' } }),
    CashOut.find({ billId }),
  ]);

  const vendorTotalPurchase = vendorBills.reduce((acc, vb) => {
    const net = (vb.netAmount !== undefined && vb.netAmount !== null)
      ? Number(vb.netAmount)
      : Math.max(0, (Number(vb.totalAmount) || 0) - (Number(vb.discountAmount) || 0));
    return acc + (isNaN(net) ? 0 : net);
  }, 0);

  const expenseCashOut = cashOuts
    .filter((c) => PROFIT_CASHOUT_EXPENSE_TYPES.has(c.type))
    .reduce((acc, c) => acc + (Number(c.amount) || 0), 0);

  // Bill Profit = Bill Total - Net Purchase (after discount) - CashOut expenses (transport, sales_return, commission, fitting_charge)
  const billProfit = Number(((bill.totalAmount || 0) - vendorTotalPurchase - expenseCashOut).toFixed(2));

  await Bill.findByIdAndUpdate(billId, {
    vendorTotalPurchase: Number(vendorTotalPurchase.toFixed(2)),
    billProfit,
  });
}

async function updateCustomerFinancials(customerId) {
  const bills = await Bill.find({ customerId, status: { $in: ['Confirmed', 'Completed'] } });
  const totalBilled = bills.reduce((acc, b) => acc + (b.totalAmount || 0), 0);

  const payments = await CashIn.find({ customerId });
  const totalPaid = payments.reduce((acc, p) => acc + (p.amount || 0), 0);

  await Customer.findByIdAndUpdate(customerId, {
    totalBilled: Number(totalBilled.toFixed(2)),
    totalPaid: Number(totalPaid.toFixed(2)),
    dueBalance: Number((totalBilled - totalPaid).toFixed(2)),
  });
}

exports.listBills = async ({ search, customerId, salespersonId, paymentState, status, page = 1, limit = 20 }) => {
  const query = {};
  if (customerId) query.customerId = customerId;
  if (salespersonId) query.salespersonId = salespersonId;
  if (paymentState) query.paymentState = paymentState;
  if (status) query.status = status;

  if (search) {
    query.$or = [
      { billNumber: { $regex: search, $options: 'i' } },
      { projectName: { $regex: search, $options: 'i' } },
      { siteLocation: { $regex: search, $options: 'i' } },
    ];
  }

  const skip = (Number(page) - 1) * Number(limit);
  const [bills, total] = await Promise.all([
    Bill.find(query)
      .populate('customerId', 'name companyName phone address siteAddress billingAddress')
      .populate('salespersonId', 'name employeeId signatureUrl')
      .sort({ date: -1, createdAt: -1 })
      .skip(skip)
      .limit(Number(limit)),
    Bill.countDocuments(query),
  ]);

  const enrichedBills = await Promise.all(
    bills.map(async (b) => {
      const bObj = b.toObject ? b.toObject() : { ...b };
      const [vBills, cashOuts] = await Promise.all([
        VendorBill.find({ mainBillId: b._id, status: { $ne: 'Cancelled' } }),
        CashOut.find({ billId: b._id }),
      ]);
      const netPurchase = (vBills || []).reduce((acc, vb) => {
        const net = (vb.netAmount !== undefined && vb.netAmount !== null)
          ? Number(vb.netAmount)
          : Math.max(0, (Number(vb.totalAmount) || 0) - (Number(vb.discountAmount) || 0));
        return acc + (isNaN(net) ? 0 : net);
      }, 0);
      const vendorDue = (vBills || []).reduce((acc, vb) => acc + (Number(vb.vendorDue) || 0), 0);
      const totalCashOut = (cashOuts || []).reduce((acc, c) => acc + (Number(c.amount) || 0), 0);
      const expenseCashOut = (cashOuts || [])
        .filter((c) => PROFIT_CASHOUT_EXPENSE_TYPES.has(c.type))
        .reduce((acc, c) => acc + (Number(c.amount) || 0), 0);

      bObj.vendorTotalPurchase = Number(netPurchase.toFixed(2));
      bObj.totalPurchase = bObj.vendorTotalPurchase;
      bObj.vendorTotalDue = Number(vendorDue.toFixed(2));
      bObj.totalCashOut = Number(totalCashOut.toFixed(2));
      bObj.expenseCashOut = Number(expenseCashOut.toFixed(2));
      bObj.directExpenses = cashOuts;
      bObj.billProfit = Number(((bObj.totalAmount || 0) - bObj.vendorTotalPurchase - bObj.expenseCashOut).toFixed(2));
      return bObj;
    })
  );

  return {
    data: enrichedBills,
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total,
      totalPages: Math.ceil(total / Number(limit)),
    },
  };
};

exports.getBillById = async (id) => {
  const bill = await Bill.findById(id)
    .populate('customerId')
    .populate('salespersonId', 'name email employeeId phone signatureUrl');

  if (!bill) {
    const error = new Error('Bill not found');
    error.statusCode = 404;
    throw error;
  }

  const [payments, vendorBills, directExpenses] = await Promise.all([
    CashIn.find({ billId: id }).populate('receivedBy', 'name').sort({ date: -1 }),
    VendorBill.find({ mainBillId: id }).populate('vendorId', 'name category phone').sort({ date: -1 }),
    CashOut.find({ billId: id }).populate('paidBy', 'name').sort({ date: -1 }),
  ]);

  const materialCost = vendorBills
    .filter((vb) => vb.status !== 'Cancelled')
    .reduce((acc, vb) => {
      const net = (vb.netAmount !== undefined && vb.netAmount !== null)
        ? Number(vb.netAmount)
        : Math.max(0, (Number(vb.totalAmount) || 0) - (Number(vb.discountAmount) || 0));
      return acc + (isNaN(net) ? 0 : net);
    }, 0);

  const totalCashOut = directExpenses.reduce((acc, exp) => acc + (Number(exp.amount) || 0), 0);
  const expenseCashOut = directExpenses
    .filter((exp) => PROFIT_CASHOUT_EXPENSE_TYPES.has(exp.type))
    .reduce((acc, exp) => acc + (Number(exp.amount) || 0), 0);
  const totalProjectCost = Number((materialCost + expenseCashOut).toFixed(2));
  const projectGrossProfit = Number(((bill.totalAmount || 0) - totalProjectCost).toFixed(2));
  const profitMarginPercent = bill.totalAmount > 0
    ? Number(((projectGrossProfit / bill.totalAmount) * 100).toFixed(1))
    : 0;

  const billObj = bill.toObject ? bill.toObject() : { ...bill };
  billObj.vendorTotalPurchase = Number(materialCost.toFixed(2));
  billObj.totalPurchase = Number(materialCost.toFixed(2));
  billObj.totalCashOut = Number(totalCashOut.toFixed(2));
  billObj.expenseCashOut = Number(expenseCashOut.toFixed(2));
  billObj.billProfit = projectGrossProfit;

  return {
    bill: billObj,
    payments,
    vendorBills,
    directExpenses,
    profitability: {
      totalRevenue: bill.totalAmount,
      totalCashCollected: bill.totalCashIn,
      customerDue: bill.customerDue,
      directCosts: bill.directCosts || 0,
      materialCost: Number(materialCost.toFixed(2)),
      directExpenseCost: Number(totalCashOut.toFixed(2)),
      expenseCashOut: Number(expenseCashOut.toFixed(2)),
      totalProjectCost,
      projectGrossProfit,
      profitMarginPercent,
    },
  };
};

exports.getBillLinesForVendor = async (billId) => {
  const bill = await Bill.findById(billId);
  if (!bill) {
    const err = new Error('Bill not found');
    err.statusCode = 404;
    throw err;
  }
  return (bill.items || []).map((item) => ({
    description: item.description,
    unit: item.unit || 'pcs',
    quantity: Number(item.quantity) || 1,
    unitPrice: item.purchaseAmount && item.quantity ? Number((item.purchaseAmount / item.quantity).toFixed(2)) : (Number(item.unitPrice) || 0),
    amount: item.purchaseAmount ? Number(item.purchaseAmount) : (Number(item.amount) || ((Number(item.quantity) || 1) * (Number(item.unitPrice) || 0))),
    isSelected: true, // Default checked for mirroring (Odoo _prune_unselected_lines)
  }));
};

async function syncBillSuppliers(bill, items = []) {
  if (!bill || !items || !items.length) return;

  const suppliersMap = new Map();
  for (const it of items) {
    const sName = (it.supplierName || '').trim();
    if (!sName) continue;
    if (!suppliersMap.has(sName)) {
      suppliersMap.set(sName, []);
    }
    suppliersMap.get(sName).push(it);
  }

  if (suppliersMap.size === 0) return;

  const vendorBillService = require('./vendorBill.service');

  for (const [name, sItems] of suppliersMap.entries()) {
    // 1. Find or create Vendor
    let vendor = await Vendor.findOne({ name: { $regex: new RegExp(`^${name}$`, 'i') } });
    if (!vendor) {
      const count = await Vendor.countDocuments();
      vendor = new Vendor({
        vendorCode: `VND-${String(count + 1).padStart(4, '0')}`,
        name,
        category: 'general_supply',
        phone: '01XXXXXXXXX',
        status: 'active',
      });
      await vendor.save();
    }

    // Assign vendorId to items
    for (const it of sItems) {
      it.vendorId = vendor._id;
    }

    // 2. Compute purchases for this vendor on this bill
    const grossPurchase = sItems.reduce((acc, it) => acc + (Number(it.purchaseAmount) || 0), 0);
    const supplierDiscount = sItems.reduce((acc, it) => acc + (Number(it.supplierDiscount) || 0), 0);
    const netPurchase = Math.max(0, Number((grossPurchase - supplierDiscount).toFixed(2)));
    const invoiceNos = [...new Set(sItems.map((it) => (it.supplierInvoiceNo || '').trim()).filter(Boolean))].join(', ');

    // 3. Find or create VendorBill
    let vendorBill = await VendorBill.findOne({ mainBillId: bill._id, vendorId: vendor._id });

    const vbItems = sItems.map((it) => ({
      description: it.description || 'Material / Fitting Item',
      unit: it.unit || 'pcs',
      quantity: Number(it.quantity) || 1,
      unitPrice: it.purchaseAmount && it.quantity ? Number((it.purchaseAmount / it.quantity).toFixed(2)) : (Number(it.unitPrice) || 0),
      amount: Number(it.purchaseAmount) || Number(it.amount) || 0,
      isSelected: true,
    }));

    const billStatus = (bill.status === 'Confirmed' || bill.status === 'Completed') ? 'Confirmed' : 'Draft';

    if (vendorBill) {
      vendorBill.billRef = invoiceNos || vendorBill.billRef || '';
      vendorBill.items = vbItems;
      vendorBill.totalAmount = Number(grossPurchase.toFixed(2));
      vendorBill.discountAmount = Number(supplierDiscount.toFixed(2));
      vendorBill.netAmount = Number(netPurchase.toFixed(2));
      vendorBill.status = bill.status === 'Cancelled' ? 'Cancelled' : billStatus;
      await vendorBill.save();
    } else if (grossPurchase > 0 || invoiceNos) {
      const vbCount = await VendorBill.countDocuments();
      vendorBill = new VendorBill({
        billNumber: `VB-${bill.billNumber || 'BILL'}-${String(vbCount + 1).padStart(4, '0')}`,
        billRef: invoiceNos,
        vendorId: vendor._id,
        mainBillId: bill._id,
        category: vendor.category || 'general_supply',
        items: vbItems,
        totalAmount: Number(grossPurchase.toFixed(2)),
        discountAmount: Number(supplierDiscount.toFixed(2)),
        netAmount: Number(netPurchase.toFixed(2)),
        paidAmount: 0,
        vendorDue: Number(netPurchase.toFixed(2)),
        status: bill.status === 'Cancelled' ? 'Cancelled' : billStatus,
      });
      await vendorBill.save();
    }

    // 4. Update vendor financials
    await vendorBillService.updateVendorFinancials(vendor._id);
  }

  // Save updated vendorIds to bill
  await Bill.findByIdAndUpdate(bill._id, { items });
}

async function resolveSalesperson(data) {
  const cleanName = String(data.salesperson || data.salespersonName || '').trim();
  if (!cleanName) return;

  data.salespersonName = cleanName;
  const User = require('../models/User');

  // Keep provided salespersonId only if it actually matches the requested salesperson name
  if (data.salespersonId) {
    try {
      const existingSp = await User.findById(data.salespersonId).select('name');
      if (existingSp && existingSp.name && existingSp.name.trim().toLowerCase() === cleanName.toLowerCase()) {
        return;
      }
    } catch {
      // Invalid ObjectId or lookup failure — resolve by name below
    }
  }

  const escaped = cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exactNameQuery = { name: { $regex: new RegExp(`^${escaped}$`, 'i') } };
  let sp = await User.findOne(exactNameQuery);
  if (!sp) {
    const count = await User.countDocuments();
    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'sp';
    const bcrypt = require('bcryptjs');
    const hashedPassword = await bcrypt.hash('sales123', 10);
    try {
      sp = new User({
        employeeId: `EMP-${Date.now().toString().slice(-5)}`,
        name: cleanName,
        email: `${slug}${count + 1}@interiorcounsel.com`,
        password: hashedPassword,
        designation: 'Sales Executive',
        role: 'employee',
        status: 'active',
      });
      await sp.save();
    } catch {
      sp = await User.findOne(exactNameQuery);
    }
  }
  if (sp) data.salespersonId = sp._id;
}

exports.createBill = async (data) => {
  if (!data.customerId && data.customerName) {
    let customer = await Customer.findOne({ name: { $regex: new RegExp(`^${data.customerName.trim()}$`, 'i') } });
    if (!customer) {
      const addr = data.siteLocation || data.address || '';
      customer = new Customer({
        name: data.customerName.trim(),
        phone: data.customerMobile || '01XXXXXXXXX',
        address: addr,
        billingAddress: addr,
        siteAddress: addr,
      });
      await customer.save();
    } else if (data.customerMobile || data.address) {
      if (data.customerMobile) customer.phone = data.customerMobile;
      if (data.address) {
        customer.address = data.address;
        customer.billingAddress = data.address;
        customer.siteAddress = data.address;
      }
      await customer.save();
    }
    data.customerId = customer._id;
  }

  if (data.customerId) {
    const cust = await Customer.findById(data.customerId);
    if (cust) {
      if (!data.customerName) data.customerName = cust.name || cust.companyName;
      if (!data.customerMobile) data.customerMobile = cust.phone;
      if (!data.customerAddress) data.customerAddress = cust.address || cust.siteAddress || cust.billingAddress;
      let changed = false;
      if (data.customerMobile && cust.phone !== data.customerMobile) {
        cust.phone = data.customerMobile;
        changed = true;
      }
      if (data.address && cust.address !== data.address) {
        cust.address = data.address;
        cust.billingAddress = data.address;
        cust.siteAddress = data.address;
        changed = true;
      }
      if (changed) await cust.save();
    }
  }

  await resolveSalesperson(data);

  if (!data.salespersonId && data.fallbackSalespersonId) {
    data.salespersonId = data.fallbackSalespersonId;
  }
  delete data.fallbackSalespersonId;

  if (!data.salespersonId) {
    const User = require('../models/User');
    const fallbackUser = await User.findOne();
    if (fallbackUser) data.salespersonId = fallbackUser._id;
  }

  if (!data.billNumber) {
    const count = await Bill.countDocuments();
    const year = new Date().getFullYear();
    data.billNumber = `BILL-${year}-${String(count + 1).padStart(4, '0')}`;
  }

  const totals = calculateBillTotals(data);
  const bill = new Bill({
    ...data,
    ...totals,
    totalCashIn: 0,
    customerDue: totals.totalAmount,
    vendorTotalPurchase: 0,
    billProfit: Number((totals.totalAmount - totals.directCosts).toFixed(2)),
    paymentState: 'not_paid',
  });

  const saved = await bill.save();
  await syncBillSuppliers(saved, totals.items);
  await recalculateBillProfit(saved._id);
  await updateCustomerFinancials(saved.customerId);
  return Bill.findById(saved._id)
    .populate('customerId', 'name companyName phone address siteAddress billingAddress')
    .populate('salespersonId', 'name email employeeId phone');
};

exports.updateBill = async (id, data) => {
  const existing = await Bill.findById(id);
  if (!existing) {
    const error = new Error('Bill not found');
    error.statusCode = 404;
    throw error;
  }

  await resolveSalesperson(data);
  delete data.fallbackSalespersonId;

  const totals = calculateBillTotals({
    items: data.items !== undefined ? data.items : existing.items,
    otherCharges: data.otherCharges !== undefined ? data.otherCharges : existing.otherCharges,
    discountType: data.discountType !== undefined ? data.discountType : existing.discountType,
    discountValue: data.discountValue !== undefined ? data.discountValue : existing.discountValue,
    vatPercent: data.vatPercent !== undefined ? data.vatPercent : existing.vatPercent,
    transportCharge: data.transportCharge !== undefined ? data.transportCharge : existing.transportCharge,
    fittingCharge: data.fittingCharge !== undefined ? data.fittingCharge : existing.fittingCharge,
    salesCommission: data.salesCommission !== undefined ? data.salesCommission : existing.salesCommission,
    pattyBoxCharge: data.pattyBoxCharge !== undefined ? data.pattyBoxCharge : existing.pattyBoxCharge,
    salesReturn: data.salesReturn !== undefined ? data.salesReturn : existing.salesReturn,
  });

  const customerDue = Number((totals.totalAmount - (existing.totalCashIn || 0)).toFixed(2));
  let paymentState = 'not_paid';
  if (existing.totalCashIn >= totals.totalAmount && totals.totalAmount > 0) {
    paymentState = 'paid';
  } else if (existing.totalCashIn > 0) {
    paymentState = 'partial';
  }

  const billProfit = Number((totals.totalAmount - (totals.directCosts + (existing.vendorTotalPurchase || 0))).toFixed(2));

  const updated = await Bill.findByIdAndUpdate(
    id,
    {
      ...data,
      ...totals,
      customerDue,
      paymentState,
      billProfit,
    },
    { new: true, runValidators: true }
  );

  await syncBillSuppliers(updated, totals.items);
  await recalculateBillProfit(updated._id);
  await updateCustomerFinancials(updated.customerId);
  return Bill.findById(updated._id)
    .populate('customerId', 'name companyName phone address siteAddress billingAddress')
    .populate('salespersonId', 'name email employeeId phone');
};

exports.deleteBill = async (id) => {
  const bill = await Bill.findById(id);
  if (!bill) {
    const error = new Error('Bill not found');
    error.statusCode = 404;
    throw error;
  }

  if (bill.totalCashIn > 0) {
    const error = new Error('Cannot delete bill with existing customer payments. Cancel it instead.');
    error.statusCode = 400;
    throw error;
  }

  // Remove linked vendor bills and update vendor balances
  const vbs = await VendorBill.find({ mainBillId: id });
  const vendorBillService = require('./vendorBill.service');
  for (const vb of vbs) {
    const vId = vb.vendorId;
    await vb.deleteOne();
    await vendorBillService.updateVendorFinancials(vId);
  }

  const customerId = bill.customerId;
  await bill.deleteOne();
  await updateCustomerFinancials(customerId);
  return { message: 'Bill deleted successfully' };
};

exports.recalculateBillProfit = recalculateBillProfit;
exports.updateCustomerFinancials = updateCustomerFinancials;
