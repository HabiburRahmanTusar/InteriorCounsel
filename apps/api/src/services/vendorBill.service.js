const VendorBill = require('../models/VendorBill');
const Vendor = require('../models/Vendor');
const CashOut = require('../models/CashOut');
const billingService = require('./billing.service');

function calculateVendorBillTotals(data) {
  let totalAmount = 0;
  // Auto-prune unselected lines (Odoo _prune_unselected_lines)
  const items = (data.items || [])
    .filter((item) => item.isSelected !== false)
    .map((item) => {
      const qty = Number(item.quantity) || 0;
      const price = Number(item.unitPrice) || 0;
      const amount = Number((qty * price).toFixed(2));
      totalAmount += amount;
      return {
        description: item.description,
        unit: item.unit || 'pcs',
        quantity: qty,
        unitPrice: price,
        amount,
        isSelected: true,
      };
    });

  return {
    items,
    totalAmount: Number(totalAmount.toFixed(2)),
  };
}

async function updateVendorFinancials(vendorId) {
  const bills = await VendorBill.find({ vendorId, status: { $ne: 'Cancelled' } });
  const grossPurchased = bills.reduce((acc, b) => acc + (b.totalAmount || 0), 0);
  const totalDiscountReceived = bills.reduce((acc, b) => acc + (b.discountAmount || 0), 0);
  const netPurchased = Number(Math.max(0, grossPurchased - totalDiscountReceived).toFixed(2));

  const payments = await CashOut.find({ vendorId, type: 'purchase' });
  const totalPaid = payments.reduce((acc, p) => acc + (p.amount || 0), 0);

  const dueBalance = Number((netPurchased - totalPaid).toFixed(2));

  await Vendor.findByIdAndUpdate(vendorId, {
    totalPurchased: netPurchased,
    grossPurchased: Number(grossPurchased.toFixed(2)),
    totalDiscountReceived: Number(totalDiscountReceived.toFixed(2)),
    totalPaid: Number(totalPaid.toFixed(2)),
    dueBalance,
  });
}

exports.listVendorBills = async ({ search, vendorId, mainBillId, paymentState, status, page = 1, limit = 20 }) => {
  const query = {};
  if (vendorId) query.vendorId = vendorId;
  if (mainBillId) query.mainBillId = mainBillId;
  if (paymentState) query.paymentState = paymentState;
  if (status) query.status = status;

  if (search) {
    query.$or = [
      { billNumber: { $regex: search, $options: 'i' } },
      { billRef: { $regex: search, $options: 'i' } },
      { stockPurposeNumber: { $regex: search, $options: 'i' } },
    ];
  }

  const skip = (Number(page) - 1) * Number(limit);
  const [bills, total] = await Promise.all([
    VendorBill.find(query)
      .populate('vendorId', 'name category phone')
      .populate('mainBillId', 'billNumber projectName')
      .sort({ date: -1, createdAt: -1 })
      .skip(skip)
      .limit(Number(limit)),
    VendorBill.countDocuments(query),
  ]);

  return {
    data: bills,
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total,
      totalPages: Math.ceil(total / Number(limit)),
    },
  };
};

exports.getVendorBillById = async (id) => {
  const bill = await VendorBill.findById(id)
    .populate('vendorId')
    .populate('mainBillId', 'billNumber projectName siteLocation');

  if (!bill) {
    const error = new Error('Vendor bill not found');
    error.statusCode = 404;
    throw error;
  }

  const payments = await CashOut.find({ vendorBillId: id }).populate('paidBy', 'name');

  return {
    bill,
    payments,
  };
};

async function validateMasterBillPurchaseLimits(mainBillId, totals, discountAmount, netAmount, excludeVendorBillId = null) {
  if (discountAmount < 0 || discountAmount > totals.totalAmount) {
    const err = new Error('Supplier discount cannot be negative or exceed total material cost.');
    err.statusCode = 400;
    throw err;
  }

  if (!mainBillId) return;

  const Bill = require('../models/Bill');
  const vbFilter = { mainBillId, status: { $ne: 'Cancelled' } };
  if (excludeVendorBillId) {
    vbFilter._id = { $ne: excludeVendorBillId };
  }

  const [masterBill, existingVbs] = await Promise.all([
    Bill.findById(mainBillId),
    VendorBill.find(vbFilter),
  ]);

  if (!masterBill) return;

  const masterMap = new Map();
  for (const mItem of masterBill.items || []) {
    const key = (mItem.description || '').trim().toLowerCase();
    if (!key) continue;
    const curr = masterMap.get(key) || { qty: 0, amt: 0 };
    curr.qty += Number(mItem.quantity) || 0;
    curr.amt += Number(mItem.amount) || (Number(mItem.quantity) || 0) * (Number(mItem.unitPrice) || 0);
    masterMap.set(key, curr);
  }

  const purchasedMap = new Map();
  let alreadyPurchasedBillNet = 0;
  for (const vb of existingVbs) {
    const vbNet =
      vb.netAmount !== undefined && vb.netAmount !== null
        ? Number(vb.netAmount)
        : Math.max(0, (Number(vb.totalAmount) || 0) - (Number(vb.discountAmount) || 0));
    alreadyPurchasedBillNet += isNaN(vbNet) ? 0 : vbNet;

    for (const pItem of vb.items || []) {
      if (pItem.isSelected === false) continue;
      const key = (pItem.description || '').trim().toLowerCase();
      if (!key) continue;
      const curr = purchasedMap.get(key) || { qty: 0, amt: 0 };
      curr.qty += Number(pItem.quantity) || 0;
      curr.amt += Number(pItem.amount) || (Number(pItem.quantity) || 0) * (Number(pItem.unitPrice) || 0);
      purchasedMap.set(key, curr);
    }
  }

  for (const item of totals.items) {
    if (item.quantity <= 0 || item.amount <= 0) {
      const err = new Error(`Quantity and amount for "${item.description}" must be greater than 0.`);
      err.statusCode = 400;
      throw err;
    }
    const key = (item.description || '').trim().toLowerCase();
    const master = masterMap.get(key);
    if (master) {
      const purchased = purchasedMap.get(key) || { qty: 0, amt: 0 };
      const remainingQty = Math.max(0, Number((master.qty - purchased.qty).toFixed(4)));
      const remainingAmt = Math.max(0, Number((master.amt - purchased.amt).toFixed(2)));
      if (item.quantity > remainingQty + 0.0001) {
        const err = new Error(
          `Purchase quantity for "${item.description}" (${item.quantity}) exceeds due purchase quantity (${remainingQty} remaining of ${master.qty}).`
        );
        err.statusCode = 400;
        throw err;
      }
      if (item.amount > remainingAmt + 0.01) {
        const err = new Error(
          `Purchase amount for "${item.description}" (৳${item.amount}) exceeds remaining master bill item amount (৳${remainingAmt}).`
        );
        err.statusCode = 400;
        throw err;
      }
    }
  }

  const remainingBillBudget = Math.max(0, Number(((masterBill.totalAmount || 0) - alreadyPurchasedBillNet).toFixed(2)));
  if (netAmount > remainingBillBudget + 0.01) {
    const err = new Error(
      `Net purchase amount (৳${netAmount}) exceeds remaining bill purchase limit (৳${remainingBillBudget}).`
    );
    err.statusCode = 400;
    throw err;
  }
}

exports.createVendorBill = async (data) => {
  if (!data.vendorId && data.vendorName && data.vendorName.trim()) {
    const cleanName = data.vendorName.trim();
    const escaped = cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let vendor = await Vendor.findOne({ name: { $regex: new RegExp(`^${escaped}$`, 'i') } });
    if (!vendor) {
      vendor = new Vendor({
        name: cleanName,
        phone: (data.vendorPhone || '').trim() || undefined,
        email: (data.vendorEmail || '').trim() || undefined,
        address: (data.vendorAddress || '').trim() || undefined,
        category: data.category || 'general_supply',
        status: 'active',
      });
      await vendor.save();
    }
    data.vendorId = vendor._id;
  }

  // If not linked to customer bill, assign unique stock_purpose_number for general inventory
  if (!data.mainBillId && !data.stockPurposeNumber) {
    const count = await VendorBill.countDocuments({ mainBillId: { $exists: false } });
    const year = new Date().getFullYear();
    data.stockPurposeNumber = `STK-${year}-${String(count + 1).padStart(4, '0')}`;
  }

  const totals = calculateVendorBillTotals(data);
  const discountAmount = Number(data.discountAmount) || 0;
  const netAmount = Math.max(0, Number((totals.totalAmount - discountAmount).toFixed(2)));

  await validateMasterBillPurchaseLimits(data.mainBillId, totals, discountAmount, netAmount, null);

  const vendorBill = new VendorBill({
    ...data,
    ...totals,
    discountAmount,
    netAmount,
    paidAmount: 0,
    vendorDue: netAmount,
    paymentState: 'not_paid',
  });

  const saved = await vendorBill.save();
  await updateVendorFinancials(saved.vendorId);

  // Auto-sync Master Bill profitability in real time
  if (saved.mainBillId) {
    await billingService.recalculateBillProfit(saved.mainBillId);
  }

  return saved;
};

exports.updateVendorBill = async (id, data) => {
  const existing = await VendorBill.findById(id);
  if (!existing) {
    const error = new Error('Vendor bill not found');
    error.statusCode = 404;
    throw error;
  }

  const updateData = { ...data };
  if (updateData.mainBillId === '') {
    updateData.mainBillId = null;
  }

  const totals = calculateVendorBillTotals({
    items: updateData.items !== undefined ? updateData.items : existing.items,
  });

  const discountAmount = updateData.discountAmount !== undefined ? (Number(updateData.discountAmount) || 0) : (existing.discountAmount || 0);
  const netAmount = Math.max(0, Number((totals.totalAmount - discountAmount).toFixed(2)));
  const targetMainBillId = updateData.mainBillId !== undefined ? updateData.mainBillId : existing.mainBillId;

  await validateMasterBillPurchaseLimits(targetMainBillId, totals, discountAmount, netAmount, id);

  const vendorDue = Math.max(0, Number((netAmount - (existing.paidAmount || 0)).toFixed(2)));
  let paymentState = 'not_paid';
  if (existing.paidAmount >= netAmount && netAmount > 0) {
    paymentState = 'paid';
  } else if (existing.paidAmount > 0) {
    paymentState = 'partial';
  }

  const prevVendorId = existing.vendorId ? existing.vendorId.toString() : null;
  const prevMainBillId = existing.mainBillId ? existing.mainBillId.toString() : null;

  const updated = await VendorBill.findByIdAndUpdate(
    id,
    {
      ...updateData,
      ...totals,
      discountAmount,
      netAmount,
      vendorDue,
      paymentState,
    },
    { new: true, runValidators: true }
  );

  const newVendorId = updated.vendorId ? updated.vendorId.toString() : null;
  const newMainBillId = updated.mainBillId ? updated.mainBillId.toString() : null;

  if (prevVendorId && prevVendorId !== newVendorId) {
    await updateVendorFinancials(prevVendorId);
  }
  if (newVendorId) {
    await updateVendorFinancials(newVendorId);
  }

  if (prevMainBillId && prevMainBillId !== newMainBillId) {
    await billingService.recalculateBillProfit(prevMainBillId);
  }
  if (newMainBillId) {
    await billingService.recalculateBillProfit(newMainBillId);
  }

  return updated;
};

exports.deleteVendorBill = async (id) => {
  const bill = await VendorBill.findById(id);
  if (!bill) {
    const error = new Error('Vendor bill not found');
    error.statusCode = 404;
    throw error;
  }

  if (bill.paidAmount > 0) {
    const error = new Error('Cannot delete vendor bill with existing payments.');
    error.statusCode = 400;
    throw error;
  }

  const vendorId = bill.vendorId;
  const mainBillId = bill.mainBillId;
  await bill.deleteOne();
  await updateVendorFinancials(vendorId);

  if (mainBillId) {
    await billingService.recalculateBillProfit(mainBillId);
  }

  return { message: 'Vendor bill deleted successfully' };
};

exports.updateVendorFinancials = updateVendorFinancials;
