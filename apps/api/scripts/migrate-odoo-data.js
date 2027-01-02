/**
 * Full Idempotent Migration Script: Odoo 16 PostgreSQL dump (account_2026-12-31.sql)
 * -> Local MongoDB (workforce_management).
 *
 * Usage:
 *   node f:\rtmi\Attendly\apps\api\scripts\migrate-odoo-data.js
 *   node f:\rtmi\Attendly\apps\api\scripts\migrate-odoo-data.js f:\rtmi\Attendly\data\account_2026-12-31.sql
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const mongoose = require('mongoose');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const User = require('../src/models/User');
const Shift = require('../src/models/Shift');
const Product = require('../src/models/Product');
const Customer = require('../src/models/Customer');
const Vendor = require('../src/models/Vendor');
const Bill = require('../src/models/Bill');
const VendorBill = require('../src/models/VendorBill');
const CashIn = require('../src/models/CashIn');
const CashOut = require('../src/models/CashOut');
const BankTransfer = require('../src/models/BankTransfer');
const PettyCash = require('../src/models/PettyCash');
const ShareholderWallet = require('../src/models/ShareholderWallet');
const Project = require('../src/models/Project');
const Quotation = require('../src/models/Quotation');
const SalaryRecord = require('../src/models/SalaryRecord');
const Attendance = require('../src/models/Attendance');
const LeaveRequest = require('../src/models/LeaveRequest');
const LeaveBalance = require('../src/models/LeaveBalance');
const FinancialRecord = require('../src/models/FinancialRecord');
const MonthlyProfitSummary = require('../src/models/MonthlyProfitSummary');

const DEFAULT_SQL = path.resolve(__dirname, '../../../data/account_2027-01-02.sql');
const SQL_FILE = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_SQL;
const END_MARKER = '\\.';
const NULL_MARKER = '\\N';
const BATCH_SIZE = 500;

const TARGET_TABLES = new Set([
  'account_journal',
  'res_users',
  'hr_employee',
  'res_partner',
  'product_template',
  'product_product',
  'bill_profit_bill',
  'bill_profit_bill_line',
  'bill_profit_vendor_bill',
  'bill_profit_vendor_bill_line',
  'bill_profit_cash_in',
  'bill_profit_cash_out',
  'internal_transfer',
  'petty_cash_employee',
  'petty_cash_line',
  'shareholder_wallet',
  'shareholder_line',
  'hr_daily_attendance',
  'monthly_profit_summary',
]);

const CASH_IN_TYPE_MAP = {
  sale: 'customer_payment',
  invest: 'investment',
  patty_return: 'patty_return',
  employee_loan_return: 'employee_loan_return',
  others: 'others',
};

const CASH_OUT_TYPE_MAP = {
  purchase: 'purchase',
  transport: 'transport',
  fitting_patty: 'fitting_charge',
  patty_box: 'petty_box',
  commission: 'commission',
  sales_return: 'sales_return',
  stock: 'stock_purpose_payment',
  daily_expense: 'daily_necessity',
  operating_expense: 'operating_expense',
  entertainment: 'entertainment',
  conveyance: 'conveyance',
  rent: 'showroom_rent',
  electricity: 'electricity_bill',
  mobile: 'mobile_bill',
  wasa_bill: 'wasa_bill',
  vat: 'vat',
  bank_charge: 'bank_charge',
  business: 'business_association_fee',
  petty_cash: 'petty_cash',
  salary: 'salary',
  withdraw_profit: 'withdraw_profit',
  others: 'others',
};

const CASH_OUT_LABEL_MAP = {
  purchase: 'Supplier Payment',
  transport: 'Transport Charge',
  fitting_patty: 'Fitting & Patty',
  patty_box: 'Petty Box Charge',
  commission: 'Sales Commission',
  sales_return: 'Sales Return',
  stock: 'Stock Purpose Payment',
  daily_expense: 'Daily Necessity',
  operating_expense: 'Operating Expense',
  entertainment: 'Entertainment',
  conveyance: 'Conveyance',
  rent: 'Showroom Rent',
  electricity: 'Electricity Bill',
  mobile: 'Mobile / Internet Bill',
  wasa_bill: 'WASA Bill',
  vat: 'VAT & Tax',
  bank_charge: 'Bank Charge',
  business: 'Business Association Fee',
  petty_cash: 'Petty Cash Float',
  salary: 'Salary',
  withdraw_profit: 'Profit Withdrawal',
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
    return new Date(`${clean}T06:00:00.000Z`);
  }
  const parsed = new Date(dateStr);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function dhakaFloatHourToDate(dateStr, floatHour) {
  const clean = String(dateStr || '').trim().slice(0, 10);
  const hours = Number(floatHour);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean) || Number.isNaN(hours) || hours < 0 || hours > 24) {
    return null;
  }
  const totalMins = Math.round(hours * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  // Convert Asia/Dhaka (UTC+6) local HH:MM to UTC Date
  const baseUtc = new Date(`${clean}T00:00:00.000Z`);
  baseUtc.setUTCMinutes(baseUtc.getUTCMinutes() + h * 60 + m - 360);
  return baseUtc;
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function normalizeName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\b(mr|md|mrs|ms|dr|arc|engr)\.?\s*/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseOdooI18nName(raw) {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object') {
        return String(obj.en_US || Object.values(obj)[0] || '').trim();
      }
    } catch {
      // fall through
    }
  }
  return trimmed;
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

async function insertInBatches(Model, docs, label) {
  const inserted = [];
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const chunk = docs.slice(i, i + BATCH_SIZE);
    const res = await Model.insertMany(chunk, { ordered: true });
    inserted.push(...res);
  }
  console.log(`[MIGRATE] Inserted ${label}: ${inserted.length}`);
  return inserted;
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
  console.log(
    '[MIGRATE] Parsed table counts:',
    Object.fromEntries([...TARGET_TABLES].map((t) => [t, dump[t].length]))
  );

  // Build journal lookup map
  const journalMap = new Map();
  for (const j of dump.account_journal) {
    journalMap.set(j.id, {
      id: j.id,
      code: j.code,
      type: j.type,
      name: (j.name || '').trim(),
    });
  }

  const resolveCashInMethod = (journalId) => {
    const j = journalMap.get(journalId);
    if (!j || j.type === 'cash') return { paymentMethod: 'cash', bankName: undefined };
    return { paymentMethod: 'bank_transfer', bankName: j.name };
  };

  const resolveCashOutMethod = (journalId) => {
    const j = journalMap.get(journalId);
    if (!j || j.type === 'cash') return { paymentMethod: 'cash', bankName: undefined };
    return { paymentMethod: 'bank', bankName: j.name };
  };

  // 1. Clear all collections cleanly for idempotency
  console.log('[MIGRATE] Clearing existing collections...');
  await Promise.all([
    User.deleteMany({}),
    Shift.deleteMany({}),
    Product.deleteMany({}),
    Customer.deleteMany({}),
    Vendor.deleteMany({}),
    Bill.deleteMany({}),
    VendorBill.deleteMany({}),
    CashIn.deleteMany({}),
    CashOut.deleteMany({}),
    BankTransfer.deleteMany({}),
    PettyCash.deleteMany({}),
    ShareholderWallet.deleteMany({}),
    Project.deleteMany({}),
    Quotation.deleteMany({}),
    SalaryRecord.deleteMany({}),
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

  // 3. Migrate Employees & Shareholders (hr_employee + res_users -> User)
  const odooUsersById = new Map(dump.res_users.map((u) => [u.id, u]));
  const odooPartnersById = new Map(dump.res_partner.map((p) => [p.id, p]));
  const odooUserIdToUser = new Map();
  const odooEmpIdToUser = new Map();
  const migratedEmployeesForFuzzy = [];

  odooUserIdToUser.set('2', adminUser);

  const usedEmpIds = new Set(['EMP00001']);
  const usedEmails = new Set(['admin@attendly.com']);
  const usedUsernames = new Set(['admin']);

  const uniqueVal = (base, usedSet, upper = false) => {
    const clean = upper ? base.toUpperCase() : base.toLowerCase();
    if (!usedSet.has(clean)) {
      usedSet.add(clean);
      return clean;
    }
    let idx = 2;
    while (usedSet.has(`${clean}${idx}`)) idx++;
    const val = `${clean}${idx}`;
    usedSet.add(val);
    return val;
  };

  const sortedEmps = [...dump.hr_employee].sort((a, b) => Number(a.id) - Number(b.id));
  let empSeq = 2;
  for (const emp of sortedEmps) {
    if (emp.user_id === '2') {
      odooEmpIdToUser.set(emp.id, adminUser);
      continue;
    }

    const odooUser = emp.user_id ? odooUsersById.get(emp.user_id) : null;
    const rawEmail = (emp.work_email || odooUser?.login || '').trim().toLowerCase();
    const fallbackSlug = normalizeName(emp.name).replace(/\s+/g, '.') || `emp${empSeq}`;
    const candidateEmail = validEmail(rawEmail) || `${fallbackSlug}@interiorcounsel.com`;
    let email = candidateEmail;
    if (usedEmails.has(email)) {
      const [local, domain] = candidateEmail.split('@');
      email = `${uniqueVal(local, new Set([...usedEmails].map((e) => e.split('@')[0])))}@${domain}`;
    }
    usedEmails.add(email);

    const baseUser = email.split('@')[0].replace(/[^a-z0-9._-]/g, '') || `emp${empSeq}`;
    const username = uniqueVal(baseUser, usedUsernames, false);

    const rawBarcode = (emp.barcode || '').trim().toUpperCase();
    const employeeId = rawBarcode && !usedEmpIds.has(rawBarcode)
      ? uniqueVal(rawBarcode, usedEmpIds, true)
      : uniqueVal(`EMP${String(empSeq).padStart(5, '0')}`, usedEmpIds, true);

    const isPureShareholder = emp.shareholder === 't' && !emp.user_id;
    const monthlySalary = Math.max(0, Number(emp.monthly_salary) || 0);
    const dedDays = Math.max(1, Number(emp.attendance_deduction_days) || 3);

    const userDoc = await User.create({
      employeeId,
      username,
      name: (emp.name || username).trim(),
      email,
      password: 'interior123',
      phone: (emp.mobile_phone || emp.work_phone || '').trim() || undefined,
      designation: (emp.job_title || '').trim() || (isPureShareholder ? 'Shareholder / Partner' : 'Sales Executive'),
      department: isPureShareholder ? 'Board / Shareholders' : 'Sales & Commercial',
      salary: monthlySalary,
      attendanceDeductionDays: dedDays,
      joiningDate: emp.joining_date ? parseDhakaDate(emp.joining_date) : new Date('2025-09-01T06:00:00.000Z'),
      role: isPureShareholder ? 'shareholder' : 'employee',
      status: emp.active === 'f' ? 'inactive' : 'active',
      shiftId: dayShift._id,
      fatherName: (emp.father_name || '').trim() || undefined,
      fatherMobile: (emp.father_mobile || '').trim() || undefined,
      motherName: (emp.mother_name || '').trim() || undefined,
      motherMobile: (emp.mother_mobile || '').trim() || undefined,
      spouseMobile: (emp.spouse_mobile || '').trim() || undefined,
      presentAddress: (emp.present_address || '').trim() || undefined,
      permanentAddress: (emp.permanent_address || '').trim() || undefined,
    });

    if (emp.user_id) odooUserIdToUser.set(emp.user_id, userDoc);
    odooEmpIdToUser.set(emp.id, userDoc);
    migratedEmployeesForFuzzy.push({ name: userDoc.name, user: userDoc });
    empSeq++;
  }
  console.log(`[MIGRATE] Migrated Users: ${1 + migratedEmployeesForFuzzy.length} (1 Admin + ${migratedEmployeesForFuzzy.length} Staff/Shareholders)`);

  // 4. Migrate Products (product_template + product_product -> Product)
  const prodTmplById = new Map();
  const productDocs = [];
  for (const pt of dump.product_template) {
    const name = parseOdooI18nName(pt.name) || `Product ${pt.id}`;
    prodTmplById.set(pt.id, name);
    const productType =
      pt.detailed_type === 'consu' || pt.type === 'consu'
        ? 'Consumable'
        : pt.detailed_type === 'service' || pt.type === 'service'
          ? 'Service'
          : 'Storable Product';
    productDocs.push({
      name,
      productType,
      invoicingPolicy: pt.invoice_policy === 'delivery' ? 'Delivered quantities' : 'Ordered quantities',
      category: 'Interior Materials',
      salesPrice: Math.max(0, round2(pt.list_price)),
      cost: 0,
      unit: 'pcs',
      internalRef: (pt.default_code || '').trim() || undefined,
      canBeSold: pt.sale_ok !== 'f',
      canBePurchased: pt.purchase_ok !== 'f',
    });
  }
  if (productDocs.length) {
    await insertInBatches(Product, productDocs, 'Products');
  }

  const odooProductIdToName = new Map();
  for (const pp of dump.product_product) {
    const name = prodTmplById.get(pp.product_tmpl_id) || `Product ${pp.id}`;
    odooProductIdToName.set(pp.id, name);
  }

  // 5. Migrate Customers (res_partner referenced by bills or cash_in)
  const customerPartnerIds = new Set();
  for (const b of dump.bill_profit_bill) {
    if (b.customer_id) customerPartnerIds.add(b.customer_id);
  }
  for (const ci of dump.bill_profit_cash_in) {
    if (ci.customer_id) customerPartnerIds.add(ci.customer_id);
  }
  const sortedCustIds = [...customerPartnerIds].sort((a, b) => Number(a) - Number(b));
  const customerDocs = sortedCustIds.map((pid, i) => {
    const p = odooPartnersById.get(pid);
    const address = buildAddress(p);
    return {
      pid,
      doc: {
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
      },
    };
  });
  const insertedCustomers = await insertInBatches(Customer, customerDocs.map((c) => c.doc), 'Customers');
  const odooPartnerIdToCustomer = new Map();
  for (let i = 0; i < customerDocs.length; i++) {
    odooPartnerIdToCustomer.set(customerDocs[i].pid, insertedCustomers[i]);
  }

  // 6. Migrate Vendors (res_partner referenced by vendor_bills or cash_out)
  const vendorPartnerIds = new Set();
  for (const vb of dump.bill_profit_vendor_bill) {
    if (vb.vendor_id) vendorPartnerIds.add(vb.vendor_id);
  }
  for (const co of dump.bill_profit_cash_out) {
    if (co.vendor_id) vendorPartnerIds.add(co.vendor_id);
  }
  const sortedVendorIds = [...vendorPartnerIds].sort((a, b) => Number(a) - Number(b));
  const vendorDocs = sortedVendorIds.map((pid, i) => {
    const p = odooPartnersById.get(pid);
    const address = buildAddress(p);
    return {
      pid,
      doc: {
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
      },
    };
  });
  const insertedVendors = await insertInBatches(Vendor, vendorDocs.map((v) => v.doc), 'Vendors');
  const odooPartnerIdToVendor = new Map();
  const odooVendorNormName = new Map();
  for (let i = 0; i < vendorDocs.length; i++) {
    odooPartnerIdToVendor.set(vendorDocs[i].pid, insertedVendors[i]);
    odooVendorNormName.set(vendorDocs[i].pid, insertedVendors[i].name.trim().toLowerCase());
  }

  // 7. Group Bill Lines & Vendor Bill Lines
  const billLinesByBillId = new Map();
  for (const line of dump.bill_profit_bill_line) {
    if (!billLinesByBillId.has(line.bill_id)) billLinesByBillId.set(line.bill_id, []);
    billLinesByBillId.get(line.bill_id).push(line);
  }

  const vbLinesByVbId = new Map();
  for (const line of dump.bill_profit_vendor_bill_line) {
    if (!vbLinesByVbId.has(line.vendor_bill_id)) vbLinesByVbId.set(line.vendor_bill_id, []);
    vbLinesByVbId.get(line.vendor_bill_id).push(line);
  }

  // 8. Migrate Master Bills (bill_profit_bill)
  const sortedBills = [...dump.bill_profit_bill].sort((a, b) => {
    const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
    return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
  });

  const billEntries = sortedBills.map((row) => {
    const billNumber = String(row.name || row.id).trim().toUpperCase();
    const customer = odooPartnerIdToCustomer.get(row.customer_id);
    if (!customer) throw new Error(`Missing customer for Odoo bill id=${row.id}`);
    const salesperson = (row.salesperson_id && odooUserIdToUser.get(row.salesperson_id)) || adminUser;
    const totalSale = Math.max(0, round2(row.total_sale));
    const discountValue = Math.max(0, round2(row.discount_value));
    const saleAmount = Math.max(0, round2(row.sale_amount) || round2(totalSale + discountValue));
    const rawLines = billLinesByBillId.get(row.id) || [];

    const items = rawLines.length > 0
      ? rawLines.map((l) => {
          const qty = Math.max(0.01, Number(l.quantity) || 1);
          const unitPrice = Math.max(0, round2(l.unit_price));
          const amount = Math.max(0, round2(l.subtotal) || round2(qty * unitPrice));
          return {
            description: odooProductIdToName.get(l.product_id) || 'Interior Material Item',
            unit: 'pcs',
            quantity: qty,
            unitPrice,
            amount,
          };
        })
      : [
          {
            description: `Interior Materials & Supply (Bill #${billNumber})`,
            unit: 'lot',
            quantity: 1,
            unitPrice: saleAmount,
            amount: saleAmount,
          },
        ];

    const status = row.state === 'confirm' ? 'Confirmed' : row.state === 'cancel' ? 'Cancelled' : 'Draft';

    return {
      odooId: row.id,
      billNumber,
      status,
      doc: {
        billNumber,
        date: parseDhakaDate(row.date),
        customerId: customer._id,
        customerName: customer.name,
        customerMobile: (row.customer_mobile || '').trim() || customer.phone,
        customerAddress: (row.customer_address || '').trim() || customer.address || '',
        salespersonId: salesperson._id,
        salespersonName: salesperson.name,
        projectName: `Bill ${billNumber} — ${customer.name}`,
        siteLocation: (row.customer_address || '').trim() || customer.address || '',
        items,
        otherCharges: [],
        subtotal: saleAmount,
        discountType: discountValue > 0 ? 'fixed' : 'none',
        discountValue,
        discountAmount: discountValue,
        vatPercent: 0,
        vatAmount: 0,
        totalAmount: totalSale,
        transportCharge: Math.max(0, round2(row.transport_charge)),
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
        status,
        notes: (row.notes || '').trim(),
      },
    };
  });

  const insertedBills = await insertInBatches(Bill, billEntries.map((b) => b.doc), 'Master Bills');
  const odooBillIdToBill = new Map();
  const billNameToBill = new Map();
  for (let i = 0; i < billEntries.length; i++) {
    odooBillIdToBill.set(billEntries[i].odooId, insertedBills[i]);
    billNameToBill.set(billEntries[i].billNumber, insertedBills[i]);
  }

  // 9. Migrate Vendor Bills (bill_profit_vendor_bill)
  const sortedVendorBills = [...dump.bill_profit_vendor_bill].sort((a, b) => {
    const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
    return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
  });

  let unlinkedVbCount = 0;
  const vbEntries = sortedVendorBills.map((row, i) => {
    const billNameUpper = String(row.name || '').trim().toUpperCase();
    const linkedMainBill =
      (row.main_bill_id && odooBillIdToBill.get(row.main_bill_id)) ||
      billNameToBill.get(billNameUpper) ||
      null;
    if (!linkedMainBill) unlinkedVbCount++;

    const vendor = odooPartnerIdToVendor.get(row.vendor_id);
    if (!vendor) throw new Error(`Missing vendor for Odoo vendor_bill id=${row.id}`);

    const billRef = (row.bill_ref || '').trim();
    const netAmount = Math.max(0, round2(row.total_purchase));
    const discountAmount = Math.max(0, round2(row.discount_value));
    const totalAmount = Math.max(0, round2(row.purchase_amount) || round2(netAmount + discountAmount));
    const rawLines = vbLinesByVbId.get(row.id) || [];

    const items = rawLines.length > 0
      ? rawLines.map((l) => {
          const qty = Math.max(0.01, Number(l.quantity) || 1);
          const unitPrice = Math.max(0, round2(l.unit_price));
          const amount = Math.max(0, round2(l.subtotal) || round2(qty * unitPrice));
          return {
            description: odooProductIdToName.get(l.product_id) || (billRef ? `Material Purchase (Ref: ${billRef})` : 'Material Purchase'),
            unit: 'pcs',
            quantity: qty,
            unitPrice,
            amount,
            isSelected: l.is_selected !== 'f',
          };
        })
      : [
          {
            description: billRef ? `Material Purchase (Ref: ${billRef})` : 'Material Purchase',
            unit: 'lot',
            quantity: 1,
            unitPrice: totalAmount,
            amount: totalAmount,
            isSelected: true,
          },
        ];

    const status = row.state === 'draft' ? 'Draft' : row.state === 'cancel' ? 'Cancelled' : 'Confirmed';

    return {
      odooId: row.id,
      odooVendorId: row.vendor_id,
      normVendorName: vendor.name.trim().toLowerCase(),
      mainBillIdStr: linkedMainBill ? String(linkedMainBill._id) : '',
      billRefUpper: billRef.toUpperCase(),
      netAmount,
      status,
      doc: {
        billNumber: `VB-${billNameUpper || row.id}-${String(i + 1).padStart(5, '0')}`,
        billRef,
        stockPurposeNumber: linkedMainBill ? undefined : ((row.stock_purpose_number || '').trim() || `STK-ODOO-${row.id}`),
        date: parseDhakaDate(row.date),
        vendorId: vendor._id,
        mainBillId: linkedMainBill ? linkedMainBill._id : undefined,
        category: 'general_supply',
        items,
        totalAmount,
        discountAmount,
        netAmount,
        paidAmount: 0,
        vendorDue: netAmount,
        paymentState: 'not_paid',
        status,
        notes: (row.notes || '').trim(),
      },
    };
  });

  const insertedVendorBills = await insertInBatches(VendorBill, vbEntries.map((v) => v.doc), `Vendor Bills (unlinked/stock: ${unlinkedVbCount})`);

  // Index VendorBills with improved 4-step waterfall (prioritizing exact billRef & name bridging)
  const vbByBillVendorRef = new Map();
  const vbByVendorRef = new Map();
  const vbByBillNameRef = new Map();
  const vbByBillVendor = new Map();
  const vbAllocatedPaid = new Map();
  const vbMetaById = new Map();

  const pushIdx = (map, key, item) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  };

  for (let i = 0; i < vbEntries.length; i++) {
    const e = vbEntries[i];
    const meta = {
      id: insertedVendorBills[i]._id,
      idStr: String(insertedVendorBills[i]._id),
      netAmount: e.netAmount,
      status: e.status,
    };
    vbAllocatedPaid.set(meta.idStr, 0);
    vbMetaById.set(meta.idStr, meta);

    pushIdx(vbByBillVendorRef, `${e.mainBillIdStr}|${e.odooVendorId}|${e.billRefUpper}`, meta);
    if (e.billRefUpper) {
      pushIdx(vbByVendorRef, `${e.odooVendorId}|${e.billRefUpper}`, meta);
      pushIdx(vbByBillNameRef, `${e.mainBillIdStr}|${e.normVendorName}|${e.billRefUpper}`, meta);
    }
    pushIdx(vbByBillVendor, `${e.mainBillIdStr}|${e.odooVendorId}`, meta);
  }

  function pickVb(candidates, amount) {
    if (!candidates || candidates.length === 0) return null;
    const withRoom = candidates.find((c) => round2(c.netAmount - (vbAllocatedPaid.get(c.idStr) || 0)) + 0.01 >= amount);
    return withRoom || candidates[0];
  }

  // 10. Migrate Petty Cash (petty_cash_employee + petty_cash_line -> PettyCash)
  const pcLinesByWalletId = new Map();
  for (const l of dump.petty_cash_line) {
    if (!l.wallet_id) continue;
    if (!pcLinesByWalletId.has(l.wallet_id)) pcLinesByWalletId.set(l.wallet_id, []);
    pcLinesByWalletId.get(l.wallet_id).push(l);
  }

  const odooEmpIdToPettyCash = new Map();
  const pettyCashEntries = [...dump.petty_cash_employee]
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((w) => {
      const custodian = odooEmpIdToUser.get(w.employee_id) || adminUser;
      const lines = (pcLinesByWalletId.get(w.id) || []).sort((a, b) => {
        const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
        return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
      });
      let bal = 0;
      const entries = lines
        .filter((l) => Number(l.amount) > 0)
        .map((l) => {
          const isTake = l.type === 'take';
          const amt = Math.max(0.01, round2(l.amount));
          bal = round2(bal + (isTake ? amt : -amt));
          return {
            date: parseDhakaDate(l.date),
            type: isTake ? 'top_up' : 'expense',
            category: isTake ? 'petty_cash_float' : 'cash_in_return',
            amount: amt,
            description: (l.note || '').trim() || (isTake ? 'Petty cash issued' : 'Petty cash returned'),
            loggedBy: adminUser._id,
          };
        });
      return {
        odooEmpId: w.employee_id,
        doc: {
          name: `${custodian.name} Petty Cash`,
          custodianId: custodian._id,
          balance: bal,
          entries,
          status: 'active',
        },
      };
    });

  if (pettyCashEntries.length) {
    const insertedPc = await insertInBatches(PettyCash, pettyCashEntries.map((p) => p.doc), 'Petty Cash Wallets');
    for (let i = 0; i < pettyCashEntries.length; i++) {
      odooEmpIdToPettyCash.set(pettyCashEntries[i].odooEmpId, insertedPc[i]);
    }
  }

  // 11. Migrate Shareholder Wallets (shareholder_wallet + shareholder_line -> ShareholderWallet)
  const shLinesByWalletId = new Map();
  for (const l of dump.shareholder_line) {
    if (!l.wallet_id) continue;
    if (!shLinesByWalletId.has(l.wallet_id)) shLinesByWalletId.set(l.wallet_id, []);
    shLinesByWalletId.get(l.wallet_id).push(l);
  }

  const shareholderDocs = [];
  for (const sw of [...dump.shareholder_wallet].sort((a, b) => Number(a.id) - Number(b.id))) {
    const user = odooEmpIdToUser.get(sw.employee_id);
    if (!user) continue;
    const lines = (shLinesByWalletId.get(sw.id) || []).sort((a, b) => {
      const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
      return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
    });
    const transactions = lines
      .filter((l) => Number(l.amount) > 0)
      .map((l) => ({
        date: parseDhakaDate(l.date),
        type: 'withdrawal',
        amount: round2(l.amount),
        month: String(l.date || '').slice(0, 7),
        notes: (l.note || '').trim(),
      }));
    const totalWithdrawn = round2(transactions.reduce((a, t) => a + t.amount, 0));
    shareholderDocs.push({
      shareholderId: user._id,
      sharePercentage: Math.min(100, Math.max(0, Number(sw.share_percentage) || 0)),
      totalDistributed: 0,
      totalWithdrawn,
      currentBalance: round2(-totalWithdrawn),
      transactions,
      status: 'active',
    });
  }
  if (shareholderDocs.length) {
    await insertInBatches(ShareholderWallet, shareholderDocs, 'Shareholder Wallets');
  }

  // 12. Migrate Internal Bank/Cash Transfers (internal_transfer -> BankTransfer)
  const transferDocs = [...dump.internal_transfer]
    .sort((a, b) => {
      const dCmp = String(a.entry_date || '').localeCompare(String(b.entry_date || ''));
      return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
    })
    .map((tr, i) => {
      const fromJ = journalMap.get(tr.expense_journal);
      const toJ = journalMap.get(tr.payment_journal);
      return {
        transferNumber: String(tr.name || `Int.Trns/${String(i + 1).padStart(5, '0')}`).trim().toUpperCase(),
        date: String(tr.entry_date || '').slice(0, 10) || new Date().toISOString().slice(0, 10),
        transferFrom: fromJ?.name || 'Cash',
        transferTo: toJ?.name || 'Cash',
        amount: Math.max(0.01, round2(tr.amount)),
        memo: (tr.memo || '').trim() || undefined,
        chequeNo: (tr.cheque || '').trim() || undefined,
        chequeDate: tr.cheque_date ? String(tr.cheque_date).slice(0, 10) : undefined,
        status: tr.state === 'done' ? 'Confirmed' : 'Draft',
        transferredBy: adminUser._id,
      };
    });
  if (transferDocs.length) {
    await insertInBatches(BankTransfer, transferDocs, 'Bank/Cash Transfers');
  }

  // 13. Migrate Cash In (bill_profit_cash_in -> CashIn)
  const sortedCashIn = [...dump.bill_profit_cash_in].sort((a, b) => {
    const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
    return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
  });

  const cashInSeqByYear = new Map();
  const cashInDocs = sortedCashIn.map((row) => {
    const dt = parseDhakaDate(row.date);
    const year = String(row.date || '').slice(0, 4) || String(dt.getUTCFullYear());
    const seq = (cashInSeqByYear.get(year) || 0) + 1;
    cashInSeqByYear.set(year, seq);

    const mappedType = CASH_IN_TYPE_MAP[row.type] || 'customer_payment';
    const { paymentMethod, bankName } = resolveCashInMethod(row.journal_id);
    const bill = row.bill_id ? odooBillIdToBill.get(row.bill_id) : null;
    const customer = row.customer_id ? odooPartnerIdToCustomer.get(row.customer_id) : null;
    const empUser = row.employee_id ? odooEmpIdToUser.get(row.employee_id) : null;
    const pettyCash = mappedType === 'patty_return' && row.employee_id ? odooEmpIdToPettyCash.get(row.employee_id) : null;
    const receiver = (row.salesperson_id && odooUserIdToUser.get(row.salesperson_id)) || adminUser;

    return {
      receiptNumber: `REC-${year}-${String(seq).padStart(5, '0')}`,
      date: dt,
      type: mappedType,
      customerId: customer?._id,
      billId: bill?._id,
      employeeId: empUser?._id,
      pettyCashId: pettyCash?._id,
      amount: Math.max(0.01, round2(row.amount)),
      paymentMethod,
      bankName,
      receivedBy: receiver._id,
      receivedByName: receiver.name,
      notes: (row.notes || '').trim(),
    };
  });
  const insertedCashIn = await insertInBatches(CashIn, cashInDocs, 'Cash In');

  // 14. Migrate Cash Out (bill_profit_cash_out -> CashOut)
  const sortedCashOut = [...dump.bill_profit_cash_out].sort((a, b) => {
    const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
    return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
  });

  const cashOutSeqByYear = new Map();
  let purchaseMatchedVb = 0;
  let purchaseUnmatchedVb = 0;

  const cashOutDocs = sortedCashOut.map((row) => {
    const dt = parseDhakaDate(row.date);
    const year = String(row.date || '').slice(0, 4) || String(dt.getUTCFullYear());
    const seq = (cashOutSeqByYear.get(year) || 0) + 1;
    cashOutSeqByYear.set(year, seq);

    const mappedType = CASH_OUT_TYPE_MAP[row.type] || 'others';
    const expenseCategory = CASH_OUT_LABEL_MAP[row.type] || 'Others';
    const amount = Math.max(0.01, round2(row.amount));
    const { paymentMethod, bankName } = resolveCashOutMethod(row.journal_id);

    const bill = row.bill_id ? odooBillIdToBill.get(row.bill_id) : null;
    const vendor = row.vendor_id ? odooPartnerIdToVendor.get(row.vendor_id) : null;
    const mainBillIdStr = bill ? String(bill._id) : '';

    let vendorBillId;
    if (mappedType === 'purchase') {
      const refUpper = String(row.bill_ref || '').trim().toUpperCase();
      const normVName = row.vendor_id ? (odooVendorNormName.get(row.vendor_id) || '') : '';
      const matched =
        pickVb(vbByBillVendorRef.get(`${mainBillIdStr}|${row.vendor_id}|${refUpper}`), amount) ||
        (refUpper ? pickVb(vbByVendorRef.get(`${row.vendor_id}|${refUpper}`), amount) : null) ||
        (refUpper && normVName ? pickVb(vbByBillNameRef.get(`${mainBillIdStr}|${normVName}|${refUpper}`), amount) : null) ||
        pickVb(vbByBillVendor.get(`${mainBillIdStr}|${row.vendor_id}`), amount);

      if (matched) {
        vendorBillId = matched.id;
        vbAllocatedPaid.set(matched.idStr, round2((vbAllocatedPaid.get(matched.idStr) || 0) + amount));
        purchaseMatchedVb++;
      } else {
        purchaseUnmatchedVb++;
      }
    }

    let empUser =
      (row.employee_id && odooEmpIdToUser.get(row.employee_id)) ||
      (row.received_by && odooEmpIdToUser.get(row.received_by)) ||
      null;
    if (!empUser && mappedType === 'salary' && row.payer_name) {
      empUser = matchEmployeeByName(row.payer_name, migratedEmployeesForFuzzy);
    }

    const shareholderId = mappedType === 'withdraw_profit' ? empUser?._id : undefined;
    const pettyCash = mappedType === 'petty_cash' && row.employee_id ? odooEmpIdToPettyCash.get(row.employee_id) : null;

    const receivedByName = (row.payer_name || '').trim() || empUser?.name || '';
    const recipientName = vendor?.name || receivedByName;

    return {
      voucherNumber: `EXP-${year}-${String(seq).padStart(5, '0')}`,
      date: dt,
      type: mappedType,
      expenseCategory,
      amount,
      paymentMethod,
      bankName,
      vendorId: vendor?._id,
      vendorBillId,
      billId: bill?._id,
      employeeId: empUser?._id,
      shareholderId,
      pettyCashId: pettyCash?._id,
      recipientName,
      receivedByName,
      paidBy: adminUser._id,
      transactionRef: (row.bill_ref || '').trim(),
      notes: (row.notes || '').trim(),
    };
  });
  const insertedCashOut = await insertInBatches(CashOut, cashOutDocs, `Cash Out (purchase matched VB: ${purchaseMatchedVb}, unmatched: ${purchaseUnmatchedVb})`);

  // 15. Migrate Daily Attendance (hr_daily_attendance -> Attendance)
  const attDedupMap = new Map();
  for (const row of [...dump.hr_daily_attendance].sort((a, b) => Number(a.id) - Number(b.id))) {
    const empUser = row.employee_id ? odooEmpIdToUser.get(row.employee_id) : null;
    if (!empUser || !row.date) continue;
    const dateKey = String(row.date).trim().slice(0, 10);
    const dedupKey = `${empUser._id}|${dateKey}`;

    const rawStatus = String(row.status || 'present').toLowerCase();
    const status = rawStatus === 'absent' || rawStatus === 'leave' ? rawStatus : 'present';
    const late = row.late === 't';

    const ciFloat = row.check_in !== null && row.check_in !== '' ? Number(row.check_in) : NaN;
    const coFloat = row.check_out !== null && row.check_out !== '' ? Number(row.check_out) : NaN;
    const ciDate = !Number.isNaN(ciFloat) && ciFloat > 0 ? dhakaFloatHourToDate(dateKey, ciFloat) : null;
    const coDate = !Number.isNaN(coFloat) && coFloat > 0 ? dhakaFloatHourToDate(dateKey, coFloat) : null;
    const workingMinutes =
      !Number.isNaN(ciFloat) && !Number.isNaN(coFloat) && coFloat > ciFloat
        ? Math.round((coFloat - ciFloat) * 60)
        : 0;

    const doc = {
      employeeId: empUser._id,
      attendanceDate: parseDhakaDate(dateKey),
      status,
      late,
      overview: (row.overview || '').trim(),
      workingHoursDisplay: (row.working_hours_display || '00 H 00 Min').trim(),
      checkInTime: (row.check_in_time || '').trim() || undefined,
      checkInPeriod: row.check_in_period === 'PM' ? 'PM' : 'AM',
      checkOutTime: (row.check_out_time || '').trim() || undefined,
      checkOutPeriod: row.check_out_period === 'AM' ? 'AM' : 'PM',
      workingMinutes,
      note: (row.note || '').trim() || undefined,
    };
    if (ciDate) {
      doc.checkIn = {
        time: ciDate,
        status: late ? 'Late' : 'On Time',
        lateMinutes: 0,
      };
    }
    if (coDate) {
      doc.checkOut = {
        time: coDate,
        status: 'Normal',
      };
    }
    attDedupMap.set(dedupKey, doc);
  }
  const attendanceDocs = [...attDedupMap.values()];
  if (attendanceDocs.length) {
    await insertInBatches(Attendance, attendanceDocs, 'Attendance Records');
  }

  // 16. Migrate Monthly Profit Summary (monthly_profit_summary -> MonthlyProfitSummary)
  const mpsDedupMap = new Map();
  for (const row of [...dump.monthly_profit_summary].sort((a, b) => {
    const dCmp = String(a.date_from || a.date || '').localeCompare(String(b.date_from || b.date || ''));
    return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
  })) {
    const month = String(row.date_from || row.date || '').trim().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    mpsDedupMap.set(month, {
      month,
      fromMonth: month,
      toMonth: month,
      periodLabel: (row.month_name || month).trim(),
      totalConfirmedSales: round2(row.total_sale),
      profit: round2(row.profit),
      operationalExpenses: round2(row.total_expense),
      netProfit: round2(row.net_profit),
      status: 'finalized',
    });
  }
  const mpsDocs = [...mpsDedupMap.values()];
  if (mpsDocs.length) {
    await insertInBatches(MonthlyProfitSummary, mpsDocs, 'Monthly Profit Summaries');
  }

  // 17. Recompute & Persist Aggregated Totals via bulkWrite (never vendor.save()!)
  console.log('[MIGRATE] Recomputing aggregated totals...');

  // 15a. VendorBills
  const vbOps = insertedVendorBills.map((vb) => {
    const meta = vbMetaById.get(String(vb._id));
    const paidAmount = round2(vbAllocatedPaid.get(meta.idStr) || 0);
    const vendorDue = Math.max(0, round2(meta.netAmount - paidAmount));
    let paymentState = 'not_paid';
    if (paidAmount >= meta.netAmount && meta.netAmount > 0) paymentState = 'paid';
    else if (paidAmount > 0) paymentState = 'partial';

    let status = meta.status;
    if (status !== 'Draft' && status !== 'Cancelled') {
      status = paymentState === 'paid' ? 'Paid' : 'Confirmed';
    }
    return {
      updateOne: {
        filter: { _id: vb._id },
        update: { $set: { paidAmount, vendorDue, paymentState, status } },
      },
    };
  });
  if (vbOps.length) await VendorBill.bulkWrite(vbOps);

  // 15b. Vendors (bypass Vendor.js double-discount pre-save hook!)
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
        update: { $set: { grossPurchased, totalDiscountReceived, totalPurchased, totalPaid, dueBalance } },
      },
    };
  });
  if (vendorOps.length) await Vendor.bulkWrite(vendorOps);

  // 15c. Master Bills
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

  let billPaidCount = 0;
  let billPartialCount = 0;
  let billUnpaidCount = 0;
  const billOps = insertedBills.map((b) => {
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
      transportCharge: b.transportCharge || 0,
      fittingCharge: 0,
      salesCommission: 0,
      pattyBoxCharge: 0,
      salesReturn: 0,
      directCosts: 0,
    };
    const billProfit = round2((b.totalAmount || 0) - vendorTotalPurchase - ch.directCosts);
    return {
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
    };
  });
  if (billOps.length) await Bill.bulkWrite(billOps);

  // 15d. Customers (only Confirmed/Completed bills & customer_payment CashIns)
  const custBilledMap = new Map();
  for (const b of insertedBills) {
    if (b.status === 'Confirmed' || b.status === 'Completed') {
      const cid = String(b.customerId);
      custBilledMap.set(cid, round2((custBilledMap.get(cid) || 0) + (b.totalAmount || 0)));
    }
  }
  const custPaidMap = new Map();
  for (const ci of insertedCashIn) {
    if (ci.customerId && (ci.type === 'customer_payment' || ci.billId)) {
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

  // 16. Financial Reconciliation Summary
  const [
    userCount,
    productCount,
    custAgg,
    vendAgg,
    billConfAgg,
    billAllAgg,
    vbAgg,
    ciAgg,
    coAgg,
    trCount,
    pcAgg,
    shAgg,
    attCount,
    mpsCount,
  ] = await Promise.all([
    User.countDocuments(),
    Product.countDocuments(),
    Customer.aggregate([{ $group: { _id: null, count: { $sum: 1 }, billed: { $sum: '$totalBilled' }, paid: { $sum: '$totalPaid' }, due: { $sum: '$dueBalance' } } }]),
    Vendor.aggregate([{ $group: { _id: null, count: { $sum: 1 }, gross: { $sum: '$grossPurchased' }, disc: { $sum: '$totalDiscountReceived' }, net: { $sum: '$totalPurchased' }, paid: { $sum: '$totalPaid' }, due: { $sum: '$dueBalance' } } }]),
    Bill.aggregate([{ $match: { status: 'Confirmed' } }, { $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$totalAmount' }, cashIn: { $sum: '$totalCashIn' }, due: { $sum: '$customerDue' } } }]),
    Bill.aggregate([{ $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$totalAmount' } } }]),
    VendorBill.aggregate([{ $group: { _id: null, count: { $sum: 1 }, gross: { $sum: '$totalAmount' }, disc: { $sum: '$discountAmount' }, net: { $sum: '$netAmount' }, paid: { $sum: '$paidAmount' }, due: { $sum: '$vendorDue' } } }]),
    CashIn.aggregate([{ $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$amount' } } }]),
    CashOut.aggregate([{ $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$amount' } } }]),
    BankTransfer.countDocuments(),
    PettyCash.aggregate([{ $group: { _id: null, count: { $sum: 1 }, balance: { $sum: '$balance' } } }]),
    ShareholderWallet.aggregate([{ $group: { _id: null, count: { $sum: 1 }, totalShare: { $sum: '$sharePercentage' }, withdrawn: { $sum: '$totalWithdrawn' } } }]),
    Attendance.countDocuments(),
    MonthlyProfitSummary.countDocuments(),
  ]);

  const ciTotal = round2(ciAgg[0]?.total || 0);
  const coTotal = round2(coAgg[0]?.total || 0);

  // Compute Bank/Cash account balances (confirmed transfers)
  const acctBal = { Cash: 0, 'Mercantile Bank': 0, 'City Bank': 0, 'Brac Bank': 0 };
  for (const ci of insertedCashIn) {
    const k = ci.paymentMethod === 'cash' ? 'Cash' : (ci.bankName || 'Bank');
    acctBal[k] = round2((acctBal[k] || 0) + ci.amount);
  }
  for (const co of insertedCashOut) {
    const k = co.paymentMethod === 'cash' ? 'Cash' : (co.bankName || 'Bank');
    acctBal[k] = round2((acctBal[k] || 0) - co.amount);
  }
  for (const tr of transferDocs) {
    if (tr.status === 'Confirmed') {
      acctBal[tr.transferFrom] = round2((acctBal[tr.transferFrom] || 0) - tr.amount);
      acctBal[tr.transferTo] = round2((acctBal[tr.transferTo] || 0) + tr.amount);
    }
  }

  console.log('\n================ FULL 2026 RECONCILIATION ================');
  console.log('Users:              ', userCount, '(expected: 14)');
  console.log('Products:           ', productCount, '(expected: 1823)');
  console.log('Customers:          ', JSON.stringify(custAgg[0]));
  console.log('Vendors:            ', JSON.stringify(vendAgg[0]));
  console.log('Bills (All):        ', JSON.stringify(billAllAgg[0]), `| States: paid=${billPaidCount}, partial=${billPartialCount}, not_paid=${billUnpaidCount}`);
  console.log('Bills (Confirmed):  ', JSON.stringify(billConfAgg[0]));
  console.log('VendorBills:        ', JSON.stringify(vbAgg[0]));
  console.log('CashIn:             ', JSON.stringify(ciAgg[0]));
  console.log('CashOut:            ', JSON.stringify(coAgg[0]));
  console.log('Net Cash Liquidity: ', round2(ciTotal - coTotal), '(expected: 1319634)');
  console.log('Account Balances:   ', JSON.stringify(acctBal));
  console.log('BankTransfers:      ', trCount, '(expected: 93)');
  console.log('PettyCash:          ', JSON.stringify(pcAgg[0]), '(expected balance: -50900)');
  console.log('Shareholders:       ', JSON.stringify(shAgg[0]), '(expected withdrawn: 1554000)');
  console.log('Attendance:         ', attCount);
  console.log('MonthlySummaries:   ', mpsCount);
  console.log('==========================================================\n');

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
