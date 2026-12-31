/**
 * Idempotent migration script: Odoo 16 PostgreSQL dump (data/database.sql)
 * -> Local MongoDB (workforce_management).
 *
 * Usage: node f:\rtmi\Attendly\apps\api\scripts\migrate-odoo-data.js
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const mongoose = require('mongoose');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const User = require('../src/models/User');
const Shift = require('../src/models/Shift');
const Customer = require('../src/models/Customer');
const Vendor = require('../src/models/Vendor');
const Bill = require('../src/models/Bill');
const VendorBill = require('../src/models/VendorBill');
const CashIn = require('../src/models/CashIn');
const CashOut = require('../src/models/CashOut');
const BankTransfer = require('../src/models/BankTransfer');
const Project = require('../src/models/Project');
const Quotation = require('../src/models/Quotation');
const SalaryRecord = require('../src/models/SalaryRecord');
const PettyCash = require('../src/models/PettyCash');
const ShareholderWallet = require('../src/models/ShareholderWallet');
const Attendance = require('../src/models/Attendance');
const LeaveRequest = require('../src/models/LeaveRequest');
const LeaveBalance = require('../src/models/LeaveBalance');
const FinancialRecord = require('../src/models/FinancialRecord');
const MonthlyProfitSummary = require('../src/models/MonthlyProfitSummary');

const SQL_FILE = path.resolve(__dirname, '../../../data/database.sql');
const END_MARKER = '\\.';
const NULL_MARKER = '\\N';

const TARGET_TABLES = new Set([
  'res_users',
  'hr_employee',
  'res_partner',
  'bill_profit_bill',
  'bill_profit_vendor_bill',
  'bill_profit_cash_in',
  'bill_profit_cash_out',
]);

const CASH_OUT_TYPE_MAP = {
  purchase: 'purchase',
  transport: 'transport',
  fitting_patty: 'fitting_charge',
  commission: 'commission',
  daily_expense: 'daily_necessity',
  operating_expense: 'operating_expense',
  conveyance: 'conveyance',
  entertainment: 'entertainment',
  salary: 'salary',
  rent: 'showroom_rent',
  others: 'others',
};

const CASH_OUT_LABEL_MAP = {
  purchase: 'Supplier Payment',
  transport: 'Transport Charge',
  fitting_patty: 'Fitting & Patty',
  commission: 'Sales Commission',
  daily_expense: 'Daily Necessity',
  operating_expense: 'Operating Expense',
  conveyance: 'Conveyance',
  entertainment: 'Entertainment',
  salary: 'Salary',
  rent: 'Showroom Rent',
  others: 'Others',
};

const PROFIT_CASHOUT_EXPENSE_TYPES = new Set([
  'transport',
  'fitting_charge',
  'commission',
  'petty_box',
  'sales_return',
  'others',
]);

function unescapePgText(val) {
  if (val === NULL_MARKER || val === undefined) return null;
  let out = '';
  for (let i = 0; i < val.length; i++) {
    const ch = val[i];
    if (ch === '\\' && i + 1 < val.length) {
      const next = val[++i];
      switch (next) {
        case 'n':
          out += '\n';
          break;
        case 'r':
          out += '\r';
          break;
        case 't':
          out += '\t';
          break;
        case 'b':
          out += '\b';
          break;
        case 'f':
          out += '\f';
          break;
        case 'v':
          out += '\v';
          break;
        case '\\':
          out += '\\';
          break;
        default:
          out += next;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function parseDhakaDate(dateStr) {
  if (!dateStr) return new Date();
  const clean = String(dateStr).trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    // Noon Asia/Dhaka (UTC+6) prevents any previous-day timezone shift
    return new Date(`${clean}T06:00:00.000Z`);
  }
  const parsed = new Date(dateStr);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function round2(n) {
  return Number((Number(n) || 0).toFixed(2));
}

function normalizeName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\b(mr|md|mrs|ms|dr|arc|engr)\.?\s*/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function buildAddress(partner) {
  if (!partner) return '';
  return [partner.street, partner.street2, partner.city]
    .map((x) => (x || '').trim())
    .filter(Boolean)
    .join(', ');
}

function validEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  return clean && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) ? clean : undefined;
}

async function parseOdooDump(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Odoo SQL dump not found at ${filePath}`);
  }

  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  const data = {};
  for (const t of TARGET_TABLES) data[t] = [];

  let currentTable = null;
  let currentCols = [];

  for await (const line of rl) {
    if (!currentTable) {
      if (line.startsWith('COPY public.')) {
        const m = line.match(/^COPY public\.(\S+) \((.+)\) FROM stdin;$/);
        if (m) {
          const table = m[1].replace(/"/g, '');
          if (TARGET_TABLES.has(table)) {
            currentTable = table;
            currentCols = m[2].split(', ').map((c) => c.replace(/"/g, ''));
          } else {
            currentTable = '__SKIP__';
          }
        }
      }
    } else if (line === END_MARKER) {
      currentTable = null;
      currentCols = [];
    } else if (currentTable !== '__SKIP__') {
      const vals = line.split('\t');
      const obj = {};
      for (let i = 0; i < currentCols.length; i++) {
        obj[currentCols[i]] = unescapePgText(vals[i]);
      }
      data[currentTable].push(obj);
    }
  }

  return data;
}

function matchEmployeeByName(rawName, employeeList) {
  const target = normalizeName(rawName);
  if (!target) return null;
  for (const emp of employeeList) {
    const norm = normalizeName(emp.name);
    if (norm === target || norm.includes(target) || target.includes(norm)) {
      return emp.user;
    }
  }
  const tokens = target.split(' ').filter((t) => t.length >= 3);
  for (const emp of employeeList) {
    const empTokens = normalizeName(emp.name).split(' ').filter((t) => t.length >= 3);
    if (tokens.some((tok) => empTokens.includes(tok))) {
      return emp.user;
    }
  }
  return null;
}

async function run() {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/workforce_management';
  console.log(`[MIGRATE] Connecting to MongoDB: ${uri}`);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });

  console.log(`[MIGRATE] Streaming Odoo dump: ${SQL_FILE}`);
  const dump = await parseOdooDump(SQL_FILE);
  console.log('[MIGRATE] Parsed rows:', {
    res_users: dump.res_users.length,
    hr_employee: dump.hr_employee.length,
    res_partner: dump.res_partner.length,
    bill_profit_bill: dump.bill_profit_bill.length,
    bill_profit_vendor_bill: dump.bill_profit_vendor_bill.length,
    bill_profit_cash_in: dump.bill_profit_cash_in.length,
    bill_profit_cash_out: dump.bill_profit_cash_out.length,
  });

  // 1. Clear all target collections cleanly for idempotency
  console.log('[MIGRATE] Clearing existing collections...');
  await Promise.all([
    User.deleteMany({}),
    Shift.deleteMany({}),
    Customer.deleteMany({}),
    Vendor.deleteMany({}),
    Bill.deleteMany({}),
    VendorBill.deleteMany({}),
    CashIn.deleteMany({}),
    CashOut.deleteMany({}),
    BankTransfer.deleteMany({}),
    Project.deleteMany({}),
    Quotation.deleteMany({}),
    SalaryRecord.deleteMany({}),
    PettyCash.deleteMany({}),
    ShareholderWallet.deleteMany({}),
    Attendance.deleteMany({}),
    LeaveRequest.deleteMany({}),
    LeaveBalance.deleteMany({}),
    FinancialRecord.deleteMany({}),
    MonthlyProfitSummary.deleteMany({}),
  ]);

  // 2. Seed default Shift & System Admin
  const dayShift = await Shift.create({
    name: 'Day Shift',
    startTime: '09:00',
    endTime: '18:00',
    gracePeriod: 15,
  });

  const adminUser = await User.create({
    employeeId: 'EMP00001',
    username: 'admin',
    name: 'System Admin',
    email: 'admin@attendly.com',
    password: 'password123',
    phone: '+8801700000001',
    designation: 'IT Director',
    department: 'Administration',
    role: 'admin',
    status: 'active',
    shiftId: dayShift._id,
  });

  // 3. Migrate Employees (skip Administrator user_id=2)
  const odooUsersById = new Map(dump.res_users.map((u) => [u.id, u]));
  const odooPartnersById = new Map(dump.res_partner.map((p) => [p.id, p]));
  const odooUserIdToUser = new Map();
  const odooEmpIdToUser = new Map();
  const migratedEmployeesForFuzzy = [];

  odooUserIdToUser.set('2', adminUser);

  const sortedEmps = [...dump.hr_employee].sort((a, b) => Number(a.id) - Number(b.id));
  let empSeq = 2;
  for (const emp of sortedEmps) {
    if (emp.user_id === '2') {
      odooEmpIdToUser.set(emp.id, adminUser);
      continue;
    }
    const odooUser = emp.user_id ? odooUsersById.get(emp.user_id) : null;
    const rawEmail = (emp.work_email || odooUser?.login || '').trim().toLowerCase();
    const email = validEmail(rawEmail) || `emp${empSeq}@interiorcounsel.com`;
    const baseUsername = email.split('@')[0].replace(/[^a-z0-9._-]/g, '') || `emp${empSeq}`;

    const userDoc = await User.create({
      employeeId: `EMP${String(empSeq).padStart(5, '0')}`,
      username: baseUsername,
      name: (emp.name || baseUsername).trim(),
      email,
      password: 'interior123',
      phone: (emp.mobile_phone || emp.work_phone || '').trim() || undefined,
      designation: (emp.job_title || '').trim() || 'Sales Executive',
      department: 'Sales & Commercial',
      role: 'employee',
      status: emp.active === 'f' ? 'inactive' : 'active',
      shiftId: dayShift._id,
    });

    if (emp.user_id) odooUserIdToUser.set(emp.user_id, userDoc);
    odooEmpIdToUser.set(emp.id, userDoc);
    migratedEmployeesForFuzzy.push({ name: userDoc.name, user: userDoc });
    empSeq++;
  }
  console.log(`[MIGRATE] Migrated Users: ${1 + migratedEmployeesForFuzzy.length} (1 Admin + ${migratedEmployeesForFuzzy.length} Staff)`);

  // 4. Migrate Customers (res_partner referenced by bills or cash_in)
  const customerPartnerIds = new Set();
  for (const b of dump.bill_profit_bill) {
    if (b.customer_id) customerPartnerIds.add(b.customer_id);
  }
  for (const ci of dump.bill_profit_cash_in) {
    if (ci.customer_id) customerPartnerIds.add(ci.customer_id);
  }

  const odooPartnerIdToCustomer = new Map();
  const sortedCustIds = [...customerPartnerIds].sort((a, b) => Number(a) - Number(b));
  const customerDocs = [];
  for (let i = 0; i < sortedCustIds.length; i++) {
    const pid = sortedCustIds[i];
    const p = odooPartnersById.get(pid);
    const address = buildAddress(p);
    const doc = {
      customerCode: `CUST-${String(i + 1).padStart(4, '0')}`,
      name: (p?.name || `Customer ${pid}`).trim(),
      companyName: p?.is_company === 't' ? (p.name || '').trim() : undefined,
      phone: (p?.mobile || p?.phone || '').trim() || '01XXXXXXXXX',
      email: validEmail(p?.email),
      address: address || undefined,
      billingAddress: address || undefined,
      siteAddress: address || undefined,
      totalBilled: 0,
      totalPaid: 0,
      dueBalance: 0,
      status: 'active',
    };
    customerDocs.push({ pid, doc });
  }
  const insertedCustomers = await Customer.insertMany(customerDocs.map((c) => c.doc));
  for (let i = 0; i < customerDocs.length; i++) {
    odooPartnerIdToCustomer.set(customerDocs[i].pid, insertedCustomers[i]);
  }
  console.log(`[MIGRATE] Migrated Customers: ${insertedCustomers.length}`);

  // 5. Migrate Vendors (res_partner referenced by vendor_bills or cash_out)
  const vendorPartnerIds = new Set();
  for (const vb of dump.bill_profit_vendor_bill) {
    if (vb.vendor_id) vendorPartnerIds.add(vb.vendor_id);
  }
  for (const co of dump.bill_profit_cash_out) {
    if (co.vendor_id) vendorPartnerIds.add(co.vendor_id);
  }

  const odooPartnerIdToVendor = new Map();
  const sortedVendorIds = [...vendorPartnerIds].sort((a, b) => Number(a) - Number(b));
  const vendorDocs = [];
  for (let i = 0; i < sortedVendorIds.length; i++) {
    const pid = sortedVendorIds[i];
    const p = odooPartnersById.get(pid);
    const address = buildAddress(p);
    const doc = {
      vendorCode: `VND-${String(i + 1).padStart(4, '0')}`,
      name: (p?.name || `Vendor ${pid}`).trim(),
      phone: (p?.mobile || p?.phone || '').trim() || '01XXXXXXXXX',
      email: validEmail(p?.email),
      address: address || undefined,
      category: 'general_supply',
      grossPurchased: 0,
      totalPurchased: 0,
      totalPaid: 0,
      totalDiscountReceived: 0,
      dueBalance: 0,
      status: 'active',
    };
    vendorDocs.push({ pid, doc });
  }
  const insertedVendors = await Vendor.insertMany(vendorDocs.map((v) => v.doc));
  for (let i = 0; i < vendorDocs.length; i++) {
    odooPartnerIdToVendor.set(vendorDocs[i].pid, insertedVendors[i]);
  }
  console.log(`[MIGRATE] Migrated Vendors: ${insertedVendors.length}`);

  // 6. Migrate Master Bills (bill_profit_bill)
  const sortedBills = [...dump.bill_profit_bill].sort((a, b) => {
    const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
    return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
  });

  const billEntries = [];
  for (const row of sortedBills) {
    const billNumber = String(row.name || row.id).trim().toUpperCase();
    const customer = odooPartnerIdToCustomer.get(row.customer_id);
    if (!customer) throw new Error(`Missing customer for Odoo bill id=${row.id}`);
    const salesperson = (row.salesperson_id && odooUserIdToUser.get(row.salesperson_id)) || adminUser;
    const totalSale = round2(row.total_sale);
    const discountValue = round2(row.discount_value);
    const saleAmount = round2(row.sale_amount) || round2(totalSale + discountValue);

    billEntries.push({
      odooId: row.id,
      billNumber,
      doc: {
        billNumber,
        date: parseDhakaDate(row.date),
        customerId: customer._id,
        customerName: customer.name,
        customerMobile: (row.customer_mobile || '').trim() || customer.phone,
        customerAddress: customer.address || '',
        salespersonId: salesperson._id,
        salespersonName: salesperson.name,
        projectName: `Bill ${billNumber} — ${customer.name}`,
        siteLocation: customer.address || '',
        items: [
          {
            description: `Interior Materials & Supply (Bill #${billNumber})`,
            unit: 'lot',
            quantity: 1,
            unitPrice: saleAmount,
            amount: saleAmount,
          },
        ],
        otherCharges: [],
        subtotal: saleAmount,
        discountType: discountValue > 0 ? 'fixed' : 'none',
        discountValue,
        discountAmount: discountValue,
        vatPercent: 0,
        vatAmount: 0,
        totalAmount: totalSale,
        transportCharge: 0,
        fittingCharge: 0,
        salesCommission: 0,
        pattyBoxCharge: 0,
        salesReturn: 0,
        directCosts: 0,
        vendorTotalPurchase: 0,
        billProfit: totalSale,
        totalCashIn: 0,
        customerDue: totalSale,
        paymentState: 'not_paid',
        status: 'Confirmed',
        notes: (row.notes || '').trim(),
      },
    });
  }

  const insertedBills = await Bill.insertMany(billEntries.map((b) => b.doc));
  const odooBillIdToBill = new Map();
  const billNameToBill = new Map();
  for (let i = 0; i < billEntries.length; i++) {
    odooBillIdToBill.set(billEntries[i].odooId, insertedBills[i]);
    billNameToBill.set(billEntries[i].billNumber, insertedBills[i]);
  }
  console.log(`[MIGRATE] Migrated Master Bills: ${insertedBills.length}`);

  // 7. Migrate Vendor Bills (bill_profit_vendor_bill)
  const sortedVendorBills = [...dump.bill_profit_vendor_bill].sort((a, b) => {
    const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
    return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
  });

  const vbEntries = [];
  let unmatchedVbCount = 0;
  for (let i = 0; i < sortedVendorBills.length; i++) {
    const row = sortedVendorBills[i];
    const billNameUpper = String(row.name || '').trim().toUpperCase();
    const linkedMainBill = billNameToBill.get(billNameUpper);
    if (!linkedMainBill) unmatchedVbCount++;
    const vendor = odooPartnerIdToVendor.get(row.vendor_id);
    if (!vendor) throw new Error(`Missing vendor for Odoo vendor_bill id=${row.id}`);

    const billRef = (row.bill_ref || '').trim();
    const netAmount = round2(row.total_purchase);
    const discountAmount = round2(row.discount_value);
    const totalAmount = round2(row.purchase_amount) || round2(netAmount + discountAmount);
    const itemDesc = billRef ? `Material Purchase (Ref: ${billRef})` : 'Material Purchase';

    vbEntries.push({
      odooId: row.id,
      odooVendorId: row.vendor_id,
      billNameUpper,
      billRefUpper: billRef.toUpperCase(),
      netAmount,
      isDraft: row.state === 'draft',
      doc: {
        billNumber: `VB-${billNameUpper || row.id}-${String(i + 1).padStart(4, '0')}`,
        billRef,
        stockPurposeNumber: linkedMainBill ? undefined : `STK-ODOO-${row.id}`,
        date: parseDhakaDate(row.date),
        vendorId: vendor._id,
        mainBillId: linkedMainBill ? linkedMainBill._id : undefined,
        category: 'general_supply',
        items: [
          {
            description: itemDesc,
            unit: 'lot',
            quantity: 1,
            unitPrice: totalAmount,
            amount: totalAmount,
            isSelected: true,
          },
        ],
        totalAmount,
        discountAmount,
        netAmount,
        paidAmount: 0,
        vendorDue: netAmount,
        paymentState: 'not_paid',
        status: row.state === 'draft' ? 'Draft' : 'Confirmed',
        notes: (row.notes || '').trim(),
      },
    });
  }

  const insertedVendorBills = await VendorBill.insertMany(vbEntries.map((v) => v.doc));
  console.log(`[MIGRATE] Migrated Vendor Bills: ${insertedVendorBills.length} (unlinked to master bill: ${unmatchedVbCount})`);

  // Index VendorBills for waterfall CashOut matching
  const vbByBillVendorRef = new Map();
  const vbByBillVendor = new Map();
  const vbByVendorRef = new Map();
  const vbAllocatedPaid = new Map();
  const vbMetaById = new Map();

  const pushIndex = (map, key, item) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  };

  for (let i = 0; i < vbEntries.length; i++) {
    const meta = {
      id: insertedVendorBills[i]._id,
      idStr: String(insertedVendorBills[i]._id),
      netAmount: vbEntries[i].netAmount,
      isDraft: vbEntries[i].isDraft,
    };
    vbAllocatedPaid.set(meta.idStr, 0);
    vbMetaById.set(meta.idStr, meta);

    const k1 = `${vbEntries[i].billNameUpper}|${vbEntries[i].odooVendorId}|${vbEntries[i].billRefUpper}`;
    const k2 = `${vbEntries[i].billNameUpper}|${vbEntries[i].odooVendorId}`;
    pushIndex(vbByBillVendorRef, k1, meta);
    pushIndex(vbByBillVendor, k2, meta);
    if (vbEntries[i].billRefUpper) {
      const k3 = `${vbEntries[i].odooVendorId}|${vbEntries[i].billRefUpper}`;
      pushIndex(vbByVendorRef, k3, meta);
    }
  }

  function pickVendorBill(candidates, amount) {
    if (!candidates || candidates.length === 0) return null;
    const withRoom = candidates.find((c) => {
      const rem = round2(c.netAmount - (vbAllocatedPaid.get(c.idStr) || 0));
      return rem + 0.01 >= amount;
    });
    return withRoom || candidates[0];
  }

  // 8. Migrate Cash In (bill_profit_cash_in)
  const sortedCashIn = [...dump.bill_profit_cash_in].sort((a, b) => {
    const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
    return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
  });

  const cashInSeqByYear = new Map();
  const cashInDocs = [];
  for (const row of sortedCashIn) {
    const dt = parseDhakaDate(row.date);
    const year = String(row.date || '').slice(0, 4) || String(dt.getUTCFullYear());
    const seq = (cashInSeqByYear.get(year) || 0) + 1;
    cashInSeqByYear.set(year, seq);

    const bill = row.bill_id ? odooBillIdToBill.get(row.bill_id) : null;
    const customer = row.customer_id ? odooPartnerIdToCustomer.get(row.customer_id) : null;
    const receiver = (row.salesperson_id && odooUserIdToUser.get(row.salesperson_id)) || adminUser;

    cashInDocs.push({
      receiptNumber: `REC-${year}-${String(seq).padStart(5, '0')}`,
      date: dt,
      type: 'customer_payment',
      customerId: customer?._id,
      billId: bill?._id,
      amount: round2(row.amount),
      paymentMethod: 'cash',
      receivedBy: receiver._id,
      receivedByName: receiver.name,
      notes: (row.notes || '').trim(),
    });
  }

  const insertedCashIn = await CashIn.insertMany(cashInDocs);
  console.log(`[MIGRATE] Migrated Cash In: ${insertedCashIn.length}`);

  // 9. Migrate Cash Out (bill_profit_cash_out)
  const sortedCashOut = [...dump.bill_profit_cash_out].sort((a, b) => {
    const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
    return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
  });

  const cashOutSeqByYear = new Map();
  const cashOutDocs = [];
  let purchaseMatchedVb = 0;
  let purchaseUnmatchedVb = 0;

  for (const row of sortedCashOut) {
    const dt = parseDhakaDate(row.date);
    const year = String(row.date || '').slice(0, 4) || String(dt.getUTCFullYear());
    const seq = (cashOutSeqByYear.get(year) || 0) + 1;
    cashOutSeqByYear.set(year, seq);

    const mappedType = CASH_OUT_TYPE_MAP[row.type] || 'others';
    const expenseCategory = CASH_OUT_LABEL_MAP[row.type] || 'Others';
    const amount = round2(row.amount);

    const bill = row.bill_id ? odooBillIdToBill.get(row.bill_id) : null;
    const vendor = row.vendor_id ? odooPartnerIdToVendor.get(row.vendor_id) : null;

    let vendorBillId;
    if (mappedType === 'purchase') {
      const bNameUpper = bill ? bill.billNumber : '';
      const refUpper = String(row.bill_ref || '').trim().toUpperCase();
      const matched =
        pickVendorBill(vbByBillVendorRef.get(`${bNameUpper}|${row.vendor_id}|${refUpper}`), amount) ||
        pickVendorBill(vbByBillVendor.get(`${bNameUpper}|${row.vendor_id}`), amount) ||
        (refUpper ? pickVendorBill(vbByVendorRef.get(`${row.vendor_id}|${refUpper}`), amount) : null);

      if (matched) {
        vendorBillId = matched.id;
        vbAllocatedPaid.set(matched.idStr, round2((vbAllocatedPaid.get(matched.idStr) || 0) + amount));
        purchaseMatchedVb++;
      } else {
        purchaseUnmatchedVb++;
      }
    }

    let empUser = row.received_by ? odooEmpIdToUser.get(row.received_by) : null;
    if (!empUser && mappedType === 'salary' && row.payer_name) {
      empUser = matchEmployeeByName(row.payer_name, migratedEmployeesForFuzzy);
    }

    const receivedByName = (row.payer_name || '').trim() || empUser?.name || '';
    const recipientName = vendor?.name || receivedByName;

    cashOutDocs.push({
      voucherNumber: `EXP-${year}-${String(seq).padStart(5, '0')}`,
      date: dt,
      type: mappedType,
      expenseCategory,
      amount,
      paymentMethod: 'cash',
      vendorId: vendor?._id,
      vendorBillId,
      billId: bill?._id,
      employeeId: empUser?._id,
      recipientName,
      receivedByName,
      paidBy: adminUser._id,
      transactionRef: (row.bill_ref || '').trim(),
      notes: (row.notes || '').trim(),
    });
  }

  const insertedCashOut = await CashOut.insertMany(cashOutDocs);
  console.log(
    `[MIGRATE] Migrated Cash Out: ${insertedCashOut.length} (purchase matched to VB: ${purchaseMatchedVb}, unmatched: ${purchaseUnmatchedVb})`
  );

  // 10. Recompute & Persist Aggregated Totals
  console.log('[MIGRATE] Recomputing aggregated totals...');

  // 10a. VendorBills (using bulkWrite)
  const vbOps = [];
  for (let i = 0; i < insertedVendorBills.length; i++) {
    const vb = insertedVendorBills[i];
    const meta = vbMetaById.get(String(vb._id));
    const paidAmount = round2(vbAllocatedPaid.get(meta.idStr) || 0);
    const vendorDue = Math.max(0, round2(meta.netAmount - paidAmount));
    let paymentState = 'not_paid';
    if (paidAmount >= meta.netAmount && meta.netAmount > 0) paymentState = 'paid';
    else if (paidAmount > 0) paymentState = 'partial';

    let status = meta.isDraft ? 'Draft' : paymentState === 'paid' ? 'Paid' : 'Confirmed';
    vbOps.push({
      updateOne: {
        filter: { _id: vb._id },
        update: { $set: { paidAmount, vendorDue, paymentState, status } },
      },
    });
  }
  if (vbOps.length) await VendorBill.bulkWrite(vbOps);

  // 10b. Vendors (MUST use bulkWrite/updateOne to bypass Vendor.js pre-save double-discount hook!)
  const vendorGrossMap = new Map();
  const vendorDiscMap = new Map();
  const vendorNetMap = new Map();
  for (const vb of insertedVendorBills) {
    if (vb.status === 'Cancelled') continue;
    const vid = String(vb.vendorId);
    vendorGrossMap.set(vid, round2((vendorGrossMap.get(vid) || 0) + (vb.totalAmount || 0)));
    vendorDiscMap.set(vid, round2((vendorDiscMap.get(vid) || 0) + (vb.discountAmount || 0)));
    vendorNetMap.set(vid, round2((vendorNetMap.get(vid) || 0) + (vb.netAmount || 0)));
  }

  const vendorPaidMap = new Map();
  for (const co of insertedCashOut) {
    if (co.type === 'purchase' && co.vendorId) {
      const vid = String(co.vendorId);
      vendorPaidMap.set(vid, round2((vendorPaidMap.get(vid) || 0) + (co.amount || 0)));
    }
  }

  const vendorOps = insertedVendors.map((v) => {
    const vid = String(v._id);
    const grossPurchased = round2(vendorGrossMap.get(vid) || 0);
    const totalDiscountReceived = round2(vendorDiscMap.get(vid) || 0);
    const totalPurchased = round2(vendorNetMap.get(vid) || 0);
    const totalPaid = round2(vendorPaidMap.get(vid) || 0);
    const dueBalance = round2(totalPurchased - totalPaid);
    return {
      updateOne: {
        filter: { _id: v._id },
        update: {
          $set: {
            grossPurchased,
            totalDiscountReceived,
            totalPurchased,
            totalPaid,
            dueBalance,
          },
        },
      },
    };
  });
  if (vendorOps.length) await Vendor.bulkWrite(vendorOps);

  // 10c. Master Bills
  const billCashInMap = new Map();
  for (const ci of insertedCashIn) {
    if (ci.billId) {
      const bid = String(ci.billId);
      billCashInMap.set(bid, round2((billCashInMap.get(bid) || 0) + (ci.amount || 0)));
    }
  }

  const billVbPurchaseMap = new Map();
  for (const vb of insertedVendorBills) {
    if (vb.mainBillId && vb.status !== 'Cancelled') {
      const bid = String(vb.mainBillId);
      billVbPurchaseMap.set(bid, round2((billVbPurchaseMap.get(bid) || 0) + (vb.netAmount || 0)));
    }
  }

  const billChargesMap = new Map();
  for (const co of insertedCashOut) {
    if (!co.billId) continue;
    const bid = String(co.billId);
    if (!billChargesMap.has(bid)) {
      billChargesMap.set(bid, {
        transportCharge: 0,
        fittingCharge: 0,
        salesCommission: 0,
        pattyBoxCharge: 0,
        salesReturn: 0,
        directCosts: 0,
      });
    }
    const ch = billChargesMap.get(bid);
    const amt = co.amount || 0;
    if (co.type === 'transport') ch.transportCharge = round2(ch.transportCharge + amt);
    if (co.type === 'fitting_charge') ch.fittingCharge = round2(ch.fittingCharge + amt);
    if (co.type === 'commission') ch.salesCommission = round2(ch.salesCommission + amt);
    if (co.type === 'petty_box') ch.pattyBoxCharge = round2(ch.pattyBoxCharge + amt);
    if (co.type === 'sales_return') ch.salesReturn = round2(ch.salesReturn + amt);
    if (PROFIT_CASHOUT_EXPENSE_TYPES.has(co.type)) {
      ch.directCosts = round2(ch.directCosts + amt);
    }
  }

  const billOps = [];
  let billPaidCount = 0;
  let billPartialCount = 0;
  let billUnpaidCount = 0;
  for (const b of insertedBills) {
    const bid = String(b._id);
    const totalCashIn = round2(billCashInMap.get(bid) || 0);
    const customerDue = round2((b.totalAmount || 0) - totalCashIn);
    let paymentState = 'not_paid';
    if (totalCashIn >= (b.totalAmount || 0) && (b.totalAmount || 0) > 0) {
      paymentState = 'paid';
      billPaidCount++;
    } else if (totalCashIn > 0) {
      paymentState = 'partial';
      billPartialCount++;
    } else {
      billUnpaidCount++;
    }

    const vendorTotalPurchase = round2(billVbPurchaseMap.get(bid) || 0);
    const ch = billChargesMap.get(bid) || {
      transportCharge: 0,
      fittingCharge: 0,
      salesCommission: 0,
      pattyBoxCharge: 0,
      salesReturn: 0,
      directCosts: 0,
    };
    const billProfit = round2((b.totalAmount || 0) - vendorTotalPurchase - ch.directCosts);

    billOps.push({
      updateOne: {
        filter: { _id: b._id },
        update: {
          $set: {
            totalCashIn,
            customerDue,
            paymentState,
            vendorTotalPurchase,
            transportCharge: ch.transportCharge,
            fittingCharge: ch.fittingCharge,
            salesCommission: ch.salesCommission,
            pattyBoxCharge: ch.pattyBoxCharge,
            salesReturn: ch.salesReturn,
            directCosts: ch.directCosts,
            billProfit,
          },
        },
      },
    });
  }
  if (billOps.length) await Bill.bulkWrite(billOps);

  // 10d. Customers
  const custBilledMap = new Map();
  for (const b of insertedBills) {
    const cid = String(b.customerId);
    custBilledMap.set(cid, round2((custBilledMap.get(cid) || 0) + (b.totalAmount || 0)));
  }

  const custPaidMap = new Map();
  for (const ci of insertedCashIn) {
    if (ci.customerId) {
      const cid = String(ci.customerId);
      custPaidMap.set(cid, round2((custPaidMap.get(cid) || 0) + (ci.amount || 0)));
    }
  }

  const custOps = insertedCustomers.map((c) => {
    const cid = String(c._id);
    const totalBilled = round2(custBilledMap.get(cid) || 0);
    const totalPaid = round2(custPaidMap.get(cid) || 0);
    const dueBalance = round2(totalBilled - totalPaid);
    return {
      updateOne: {
        filter: { _id: c._id },
        update: { $set: { totalBilled, totalPaid, dueBalance } },
      },
    };
  });
  if (custOps.length) await Customer.bulkWrite(custOps);

  // 11. Financial Reconciliation Summary
  const [custAgg, vendAgg, billAgg, vbAgg, ciAgg, coAgg, userCount] = await Promise.all([
    Customer.aggregate([{ $group: { _id: null, count: { $sum: 1 }, billed: { $sum: '$totalBilled' }, paid: { $sum: '$totalPaid' }, due: { $sum: '$dueBalance' } } }]),
    Vendor.aggregate([{ $group: { _id: null, count: { $sum: 1 }, gross: { $sum: '$grossPurchased' }, disc: { $sum: '$totalDiscountReceived' }, net: { $sum: '$totalPurchased' }, paid: { $sum: '$totalPaid' }, due: { $sum: '$dueBalance' } } }]),
    Bill.aggregate([{ $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$totalAmount' }, cashIn: { $sum: '$totalCashIn' }, due: { $sum: '$customerDue' }, vbPurchase: { $sum: '$vendorTotalPurchase' }, directCosts: { $sum: '$directCosts' }, profit: { $sum: '$billProfit' } } }]),
    VendorBill.aggregate([{ $group: { _id: null, count: { $sum: 1 }, gross: { $sum: '$totalAmount' }, disc: { $sum: '$discountAmount' }, net: { $sum: '$netAmount' }, paid: { $sum: '$paidAmount' }, due: { $sum: '$vendorDue' } } }]),
    CashIn.aggregate([{ $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$amount' } } }]),
    CashOut.aggregate([{ $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$amount' } } }]),
    User.countDocuments(),
  ]);

  const odooTotals = {
    billSale: round2(dump.bill_profit_bill.reduce((a, r) => a + (Number(r.total_sale) || 0), 0)),
    billDue: round2(dump.bill_profit_bill.reduce((a, r) => a + (Number(r.customer_due) || 0), 0)),
    vbGross: round2(dump.bill_profit_vendor_bill.reduce((a, r) => a + (Number(r.purchase_amount) || 0), 0)),
    vbDisc: round2(dump.bill_profit_vendor_bill.reduce((a, r) => a + (Number(r.discount_value) || 0), 0)),
    vbNet: round2(dump.bill_profit_vendor_bill.reduce((a, r) => a + (Number(r.total_purchase) || 0), 0)),
    vbDue: round2(dump.bill_profit_vendor_bill.reduce((a, r) => a + (Number(r.vendor_due) || 0), 0)),
    cashIn: round2(dump.bill_profit_cash_in.reduce((a, r) => a + (Number(r.amount) || 0), 0)),
    cashOut: round2(dump.bill_profit_cash_out.reduce((a, r) => a + (Number(r.amount) || 0), 0)),
  };

  console.log('\n================ RECONCILIATION SUMMARY ================');
  console.log('Users:          ', userCount, '(expected: 7)');
  console.log('Customers:      ', JSON.stringify(custAgg[0]));
  console.log('Odoo Sales/Due: ', { total_sale: odooTotals.billSale, customer_due: odooTotals.billDue, cash_in: odooTotals.cashIn });
  console.log('Vendors:        ', JSON.stringify(vendAgg[0]));
  console.log('Odoo Purchase:  ', { gross: odooTotals.vbGross, disc: odooTotals.vbDisc, net: odooTotals.vbNet, due: odooTotals.vbDue });
  console.log('Bills:          ', JSON.stringify(billAgg[0]), `| States: paid=${billPaidCount}, partial=${billPartialCount}, not_paid=${billUnpaidCount}`);
  console.log('VendorBills:    ', JSON.stringify(vbAgg[0]));
  console.log('CashIn:         ', JSON.stringify(ciAgg[0]), `(Odoo: ${odooTotals.cashIn})`);
  console.log('CashOut:        ', JSON.stringify(coAgg[0]), `(Odoo: ${odooTotals.cashOut})`);
  console.log('========================================================\n');

  await mongoose.disconnect();
  console.log('[MIGRATE] Done. MongoDB disconnected.');
}

run().catch(async (err) => {
  console.error('[MIGRATE] FAILED:', err);
  try {
    await mongoose.disconnect();
  } catch {
    // ignore
  }
  process.exit(1);
});
