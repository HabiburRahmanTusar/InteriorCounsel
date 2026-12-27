import { Component, OnInit, inject, signal, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { ToastrService } from 'ngx-toastr';

import { CommercialService, CashInRecord, CashOutRecord, Bill } from '../../../core/services/commercial.service';
import { EmployeeService } from '../../../core/services/employee.service';
import { AuthService } from '../../../core/services/auth.service';
import { ExportService } from '../../../core/services/export.service';
import { isValidBdMobile, MOBILE_ERROR_MESSAGE } from '../../../core/utils/mobile-validation.util';
import { DeleteConfirmModalComponent } from '../../../shared/components/delete-confirm-modal/delete-confirm-modal.component';
import { DateInputComponent } from '../../../shared/components/date-input/date-input.component';

@Component({
  selector: 'wfm-cash-flow',
  standalone: true,
  imports: [CommonModule, FormsModule, DeleteConfirmModalComponent, DateInputComponent],
  templateUrl: './cash-flow.component.html',
})
export class CashFlowComponent implements OnInit {
  private commercialService = inject(CommercialService);
  private employeeService = inject(EmployeeService);
  private authService = inject(AuthService);
  private exportService = inject(ExportService);
  private toastr = inject(ToastrService);
  private route = inject(ActivatedRoute);

  readonly activeTab = signal<'in' | 'out' | 'loans'>('in');
  readonly cashInList = signal<CashInRecord[]>([]);
  readonly cashOutList = signal<CashOutRecord[]>([]);
  readonly loading = signal(false);

  // Employee Loan Ledger
  employeeLoanSearch = '';
  readonly selectedLoanAccount = signal<any | null>(null);

  // Modals
  readonly showInModal = signal(false);
  readonly showOutModal = signal(false);
  readonly isOfficeExpenseModal = signal(false);
  readonly submittingIn = signal(false);
  readonly submittingOut = signal(false);
  readonly editingOutId = signal<string | null>(null);
  private editingOutOriginalAmount = 0;
  private editingOutOriginalVendorBillId = '';
  private editingOutOriginalType = '';
  private editingOutOriginalEmployeeId = '';

  // Row Details Modal
  readonly detailModalType = signal<'in' | 'out' | null>(null);
  readonly selectedDetailItem = signal<any | null>(null);
  readonly detailVendorBill = signal<any | null>(null);
  readonly showDeleteConfirm = signal(false);
  readonly deletingRecord = signal(false);

  // Data helpers
  readonly clients = signal<any[]>([]);
  readonly vendors = signal<any[]>([]);
  readonly bills = signal<any[]>([]);
  readonly vendorBills = signal<any[]>([]);
  readonly shareholders = signal<any[]>([]);
  readonly employees = signal<any[]>([]);

  // Bill Selection & Search Signals (Cash In)
  readonly matchingBills = signal<any[]>([]);
  readonly selectedBill = signal<any | null>(null);

  // Cash Out Searchable Dropdowns (Master Bill & Ref-wise Vendor Bill)
  outBillSearch = '';
  readonly showOutBillDropdown = signal(false);
  readonly selectedOutBill = signal<any | null>(null);

  outVendorBillSearch = '';
  readonly showOutVendorBillDropdown = signal(false);
  readonly selectedOutVendorBill = signal<any | null>(null);

  readonly mobileErrorMsg = MOBILE_ERROR_MESSAGE;

  isMobileValid(val: string, required = false): boolean {
    return isValidBdMobile(val, required);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (!target.closest('.cb-out-bill')) {
      this.showOutBillDropdown.set(false);
    }
    if (!target.closest('.cb-out-vbill')) {
      this.showOutVendorBillDropdown.set(false);
    }
  }

  // Forms
  formIn: any = {
    date: new Date().toISOString().slice(0, 10),
    billSearch: '',
    billId: '',
    customerId: '',
    employeeId: '',
    type: 'customer_payment',
    amount: 0,
    paymentMethod: 'cash',
    bankName: '',
    accountNumber: '',
    chequeNumber: '',
    chequeDate: new Date().toISOString().slice(0, 10),
    mfsProvider: 'bKash',
    mobileNumber: '',
    transactionRef: '',
    notes: '',
    receivedBy: '',
    receivedByName: '',
  };

  selectedOutTypeKey = 'purchase';

  formOut: any = {
    date: new Date().toISOString().slice(0, 10),
    type: 'purchase',
    expenseCategory: 'Supplier Payment',
    amount: 0,
    paymentMethod: 'cash',
    vendorId: '',
    vendorBillId: '',
    billId: '',
    employeeId: '',
    shareholderId: '',
    recipientName: '',
    receivedByName: '',
    receivedByPhone: '',
    transactionRef: '',
    notes: '',
  };

  ngOnInit() {
    this.loadData();
    this.route.queryParams.subscribe((params) => {
      if (params['type'] === 'office') {
        this.activeTab.set('out');
        this.openOutModal('operating_expense', true);
      }
    });
  }

  loadData() {
    this.loading.set(true);
    this.commercialService.getCashIn({ limit: 200 }).subscribe({
      next: (res) => this.cashInList.set(res.data || []),
    });

    this.commercialService.getCashOut({ limit: 200 }).subscribe({
      next: (res) => {
        this.cashOutList.set(res.data || []);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });

    this.commercialService.getClients().subscribe((res) => this.clients.set(res.data || []));
    this.commercialService.getVendors().subscribe((res) => this.vendors.set(res.data || []));
    this.commercialService.getBills().subscribe((res) => this.bills.set(res.data || []));
    this.commercialService.getVendorBills().subscribe((res) => this.vendorBills.set(res.data || []));
    this.commercialService.getShareholders().subscribe((res) => this.shareholders.set(res.data || []));

    this.employeeService.list({ limit: 100 }).subscribe({
      next: (res) => this.employees.set(res.data || []),
      error: () => {},
    });
  }

  get totalCashInAmount(): number {
    return this.cashInList().reduce((acc, c) => acc + (c.amount || 0), 0);
  }

  get totalCashOutAmount(): number {
    return this.cashOutList().reduce((acc, c) => acc + (c.amount || 0), 0);
  }

  get netLiquidity(): number {
    return this.totalCashInAmount - this.totalCashOutAmount;
  }

  // Table Filters (Cash In & Cash Out — Separate Fields)
  cashInBillFilter = '';
  cashInCustomerFilter = '';
  cashInDate = '';

  cashOutDate = '';
  cashOutBillFilter = '';
  cashOutSupplierRefFilter = '';
  cashOutSupplierNameFilter = '';

  private matchesDateFilter(rawDate: any, filterYmd: string): boolean {
    const clean = (filterYmd || '').trim();
    if (!clean) return true;
    if (!rawDate) return false;
    const d = new Date(rawDate);
    if (Number.isNaN(d.getTime())) return false;
    const localYmd = [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
    const utcYmd = d.toISOString().slice(0, 10);
    return localYmd === clean || utcYmd === clean;
  }

  get hasCashInFilters(): boolean {
    return Boolean(
      this.cashInBillFilter.trim() ||
      this.cashInCustomerFilter.trim() ||
      this.cashInDate.trim()
    );
  }

  get hasCashOutFilters(): boolean {
    return Boolean(
      this.cashOutDate.trim() ||
      this.cashOutBillFilter.trim() ||
      this.cashOutSupplierRefFilter.trim() ||
      this.cashOutSupplierNameFilter.trim()
    );
  }

  get filteredCashInList(): CashInRecord[] {
    const qBill = (this.cashInBillFilter || '').trim().toLowerCase();
    const qCust = (this.cashInCustomerFilter || '').trim().toLowerCase();
    const dateFilter = (this.cashInDate || '').trim();
    return this.cashInList().filter((item: any) => {
      if (!this.matchesDateFilter(item.date, dateFilter)) return false;
      if (qBill) {
        const billNo = String(item.billId?.billNumber || item.billNumber || '').toLowerCase();
        if (!billNo.includes(qBill)) return false;
      }
      if (qCust) {
        const customerName = String(
          item.customerId?.name || item.customerId?.companyName || item.employeeId?.name || item.customerName || ''
        ).toLowerCase();
        if (!customerName.includes(qCust)) return false;
      }
      return true;
    });
  }

  get filteredCashOutList(): CashOutRecord[] {
    const dateFilter = (this.cashOutDate || '').trim();
    const qBill = (this.cashOutBillFilter || '').trim().toLowerCase();
    const qRef = (this.cashOutSupplierRefFilter || '').trim().toLowerCase();
    const qSup = (this.cashOutSupplierNameFilter || '').trim().toLowerCase();
    return this.cashOutList().filter((item: any) => {
      if (!this.matchesDateFilter(item.date, dateFilter)) return false;
      if (qBill) {
        const billNo = String(item.billId?.billNumber || '').toLowerCase();
        if (!billNo.includes(qBill)) return false;
      }
      if (qRef) {
        const supplierRef = String(
          item.vendorBillId?.billRef || item.vendorBillId?.billNumber || item.transactionRef || ''
        ).toLowerCase();
        if (!supplierRef.includes(qRef)) return false;
      }
      if (qSup) {
        const supplierName = String(
          item.vendorId?.name || item.employeeId?.name || item.shareholderId?.name || item.vendorName || item.recipientName || ''
        ).toLowerCase();
        if (!supplierName.includes(qSup)) return false;
      }
      return true;
    });
  }

  get filteredCashInTotal(): number {
    return this.filteredCashInList.reduce((acc, c) => acc + (Number(c.amount) || 0), 0);
  }

  get filteredCashOutTotal(): number {
    return this.filteredCashOutList.reduce((acc, c) => acc + (Number(c.amount) || 0), 0);
  }

  clearCashInFilters(): void {
    this.cashInBillFilter = '';
    this.cashInCustomerFilter = '';
    this.cashInDate = '';
  }

  clearCashOutFilters(): void {
    this.cashOutDate = '';
    this.cashOutBillFilter = '';
    this.cashOutSupplierRefFilter = '';
    this.cashOutSupplierNameFilter = '';
  }

  // -------------------------------------------------------------
  // Bill Selection & Lookup Helpers
  // -------------------------------------------------------------

  getCustomerName(bill: any): string {
    if (!bill) return '—';
    if (bill.customerId && typeof bill.customerId === 'object') {
      return bill.customerId.name || bill.customerId.companyName || '—';
    }
    const c = this.clients().find((cli) => cli._id === bill.customerId);
    return c?.name || c?.companyName || '—';
  }

  getBillDue(bill: any): number {
    if (!bill) return 0;
    if (bill.customerDue !== undefined && bill.customerDue !== null) {
      return bill.customerDue;
    }
    return Math.max(0, (bill.totalAmount || 0) - (bill.totalCashIn || 0));
  }

  onBillSearchChange(): void {
    const term = (this.formIn.billSearch || '').trim().toLowerCase();
    if (!term) {
      this.matchingBills.set([]);
      return;
    }

    const matches = this.bills().filter((b) => {
      const bNum = (b.billNumber || '').toLowerCase();
      const pName = (b.projectName || '').toLowerCase();
      const cName = this.getCustomerName(b).toLowerCase();
      return bNum.includes(term) || pName.includes(term) || cName.includes(term);
    });

    this.matchingBills.set(matches);

    // If exact match on billNumber, automatically select it
    const exact = this.bills().find((b) => (b.billNumber || '').toLowerCase() === term);
    if (exact) {
      this.selectBill(exact);
    }
  }

  selectBill(bill: any): void {
    this.selectedBill.set(bill);
    this.formIn.billId = bill._id;
    this.formIn.billSearch = bill.billNumber;
    this.formIn.customerId = bill.customerId?._id || bill.customerId;

    const due = this.getBillDue(bill);
    if (due > 0 && (!this.formIn.amount || this.formIn.amount === 0)) {
      this.formIn.amount = due;
    }
    this.matchingBills.set([]);
  }

  clearBillSelection(): void {
    this.selectedBill.set(null);
    this.formIn.billId = '';
    this.formIn.billSearch = '';
    this.matchingBills.set([]);
  }

  onBillDropdownSelect(event: Event): void {
    const billId = (event.target as HTMLSelectElement).value;
    if (!billId) {
      this.clearBillSelection();
      return;
    }
    const found = this.bills().find((b) => b._id === billId);
    if (found) {
      this.selectBill(found);
    }
  }

  // -------------------------------------------------------------
  // Modals & Submissions
  // -------------------------------------------------------------

  openInModal(defaultType: 'customer_payment' | 'employee_loan_return' = 'customer_payment', preselectEmployeeId: string = '') {
    const today = new Date().toISOString().slice(0, 10);
    const currentUser = this.authService.currentUser();
    const defaultReceiver = currentUser?.name || 'System Admin';
    const defaultReceiverId = currentUser?.id || '';

    this.formIn = {
      date: today,
      billSearch: '',
      billId: '',
      customerId: '',
      employeeId: preselectEmployeeId || '',
      type: defaultType,
      amount: 0,
      paymentMethod: 'cash',
      bankName: '',
      accountNumber: '',
      chequeNumber: '',
      chequeDate: today,
      mfsProvider: 'bKash',
      mobileNumber: '',
      transactionRef: '',
      notes: '',
      receivedBy: defaultReceiverId,
      receivedByName: defaultReceiver,
    };
    this.selectedBill.set(null);
    this.matchingBills.set([]);
    if (defaultType === 'employee_loan_return' && preselectEmployeeId) {
      const summary = this.getEmployeeLoanSummary(preselectEmployeeId);
      if (summary.outstanding > 0) {
        this.formIn.amount = summary.outstanding;
      }
    }
    this.showInModal.set(true);
  }

  openOutModal(defaultType: string = 'purchase', isOffice: boolean = false) {
    this.isOfficeExpenseModal.set(isOffice || defaultType === 'operating_expense');
    this.editingOutId.set(null);
    this.editingOutOriginalAmount = 0;
    this.editingOutOriginalVendorBillId = '';
    this.editingOutOriginalType = '';
    this.editingOutOriginalEmployeeId = '';
    this.submittingOut.set(false);
    this.selectedOutTypeKey = defaultType === 'purchase' ? 'purchase' : defaultType;
    this.formOut = {
      date: new Date().toISOString().slice(0, 10),
      type: defaultType,
      expenseCategory: defaultType === 'purchase' ? 'Supplier Payment' : (defaultType === 'employee_loan' ? 'Employee Loan' : ''),
      amount: 0,
      paymentMethod: 'cash',
      vendorId: '',
      vendorBillId: '',
      billId: '',
      employeeId: '',
      shareholderId: '',
      recipientName: '',
      receivedByName: '',
      receivedByPhone: '',
      transactionRef: '',
      notes: '',
    };
    this.outBillSearch = '';
    this.selectedOutBill.set(null);
    this.showOutBillDropdown.set(false);
    this.outVendorBillSearch = '';
    this.selectedOutVendorBill.set(null);
    this.showOutVendorBillDropdown.set(false);
    this.showOutModal.set(true);
  }

  openEmployeeLoanOutModal(employeeId?: string) {
    this.selectedLoanAccount.set(null);
    this.openOutModal('employee_loan', false);
    if (employeeId) {
      this.onOutEmployeeChange(employeeId);
    }
  }

  openEmployeeLoanInModal(employeeId?: string) {
    this.selectedLoanAccount.set(null);
    this.openInModal('employee_loan_return', employeeId || '');
  }

  openEditOutModal(item: any) {
    if (!item?._id) return;
    this.closeDetailModal();

    const salesOutTypes = new Set(['purchase', 'transport', 'sales_return', 'commission', 'fitting_charge', 'petty_box', 'employee_loan', 'others', 'withdraw_profit']);
    const isOffice = !salesOutTypes.has(item.type);
    this.isOfficeExpenseModal.set(isOffice);

    const vBillId = item.vendorBillId?._id || item.vendorBillId || '';
    const bId = item.billId?._id || item.billId || '';
    const vId = item.vendorId?._id || item.vendorId || '';
    const eId = this.getEmployeeObjectId(item.employeeId);

    this.editingOutId.set(item._id);
    this.editingOutOriginalAmount = Number(item.amount) || 0;
    this.editingOutOriginalVendorBillId = vBillId;
    this.editingOutOriginalType = item.type || '';
    this.editingOutOriginalEmployeeId = eId;
    this.submittingOut.set(false);

    this.formOut = {
      date: item.date ? new Date(item.date).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
      type: item.type || 'purchase',
      expenseCategory: item.expenseCategory || '',
      amount: Number(item.amount) || 0,
      paymentMethod: item.paymentMethod || 'cash',
      vendorId: vId,
      vendorBillId: vBillId,
      billId: bId,
      employeeId: eId,
      shareholderId: item.shareholderId?._id || item.shareholderId || '',
      recipientName: item.recipientName || '',
      receivedByName: item.receivedByName || '',
      receivedByPhone: item.receivedByPhone || '',
      transactionRef: item.transactionRef || '',
      notes: item.notes || '',
    };

    // Hydrate Master Bill preview without altering amount
    if (bId) {
      const foundBill = this.bills().find((b) => b._id === bId) || (typeof item.billId === 'object' ? item.billId : null);
      if (foundBill) {
        this.selectedOutBill.set(foundBill);
        this.outBillSearch = `${foundBill.billNumber || ''} — ${foundBill.projectName || this.getCustomerName(foundBill)}`;
      }
    } else {
      this.selectedOutBill.set(null);
      this.outBillSearch = '';
    }
    this.showOutBillDropdown.set(false);

    // Resolve dropdown key against the hydrated Master Bill's options
    const opts = this.outExpenseTypeOptions;
    const catLower = String(item.expenseCategory || '').trim().toLowerCase();
    const matchedOpt =
      opts.find((o) => catLower && o.chargeName.toLowerCase() === catLower) ||
      opts.find((o) => o.type === item.type);
    this.selectedOutTypeKey = matchedOpt ? matchedOpt.key : (item.type || 'purchase');

    // Hydrate Vendor Bill preview without overwriting formOut.amount
    if (vBillId) {
      const foundVb =
        this.vendorBills().find((vb) => vb._id === vBillId) ||
        (typeof item.vendorBillId === 'object' ? item.vendorBillId : null);
      if (foundVb) {
        this.selectedOutVendorBill.set(foundVb);
        this.outVendorBillSearch = foundVb.billRef
          ? `Ref: ${foundVb.billRef} (${foundVb.billNumber || ''})`
          : foundVb.billNumber || '';
      }
      if (!foundVb || !Array.isArray(foundVb.items) || foundVb.items.length === 0) {
        this.commercialService.getVendorBill(vBillId).subscribe({
          next: (res: any) => {
            const full = res?.data?.bill || res?.bill || res?.data || res;
            if (full && this.selectedOutVendorBill()?._id === vBillId) {
              this.selectedOutVendorBill.set(full);
            }
          },
          error: () => {},
        });
      }
    } else {
      this.selectedOutVendorBill.set(null);
      this.outVendorBillSearch = '';
    }
    this.showOutVendorBillDropdown.set(false);
    this.showOutModal.set(true);
  }

  openCashInDetail(item: any) {
    if (!item) return;
    this.detailModalType.set('in');
    this.selectedDetailItem.set(item);
    this.detailVendorBill.set(null);
  }

  openCashOutDetail(item: any) {
    if (!item) return;
    this.detailModalType.set('out');
    this.selectedDetailItem.set(item);
    const vBillId = item.vendorBillId?._id || item.vendorBillId || '';
    if (vBillId) {
      const foundVb =
        this.vendorBills().find((vb) => vb._id === vBillId) ||
        (typeof item.vendorBillId === 'object' ? item.vendorBillId : null);
      this.detailVendorBill.set(foundVb || null);
      if (!foundVb || !Array.isArray(foundVb.items) || foundVb.items.length === 0) {
        this.commercialService.getVendorBill(vBillId).subscribe({
          next: (res: any) => {
            const full = res?.data?.bill || res?.bill || res?.data || res;
            if (full && this.selectedDetailItem()?._id === item._id) {
              this.detailVendorBill.set(full);
            }
          },
          error: () => {},
        });
      }
    } else {
      this.detailVendorBill.set(null);
    }
  }

  closeDetailModal() {
    this.detailModalType.set(null);
    this.selectedDetailItem.set(null);
    this.detailVendorBill.set(null);
    this.showDeleteConfirm.set(false);
  }

  get detailDeleteBlocked(): boolean {
    const item = this.selectedDetailItem();
    const type = this.detailModalType();
    if (!item || type !== 'out' || item.type !== 'employee_loan') return false;
    const empId = this.getEmployeeObjectId(item.employeeId);
    if (!empId) return false;
    const afterState = this.getEmployeeLoanSummary(empId, { excludeCashOutId: item._id });
    return afterState.totalGiven < afterState.totalReturned - 0.001;
  }

  get detailDeleteBlockedMessage(): string {
    const item = this.selectedDetailItem();
    if (!item) return '';
    const empId = this.getEmployeeObjectId(item.employeeId);
    const afterState = this.getEmployeeLoanSummary(empId, { excludeCashOutId: item._id });
    return `৳${afterState.totalReturned.toLocaleString()} in loan repayments have already been recorded for "${item.employeeId?.name || 'this employee'}". Please delete the connected loan repayment Cash-In receipt(s) first before deleting this loan disbursement.`;
  }

  get detailDeleteReminders(): string[] {
    const item = this.selectedDetailItem();
    const type = this.detailModalType();
    if (!item || !type) return [];
    const reminders: string[] = [];
    if (type === 'in') {
      if (item.type === 'employee_loan_return') {
        reminders.push(`Connected to Employee Loan ledger for "${item.employeeId?.name || 'Employee'}". Deleting this repayment will increase their outstanding loan balance by ৳${Number(item.amount || 0).toLocaleString()}.`);
      }
      if (item.billId?.billNumber || item.billNumber) {
        reminders.push(`Connected to Master Bill #${item.billId?.billNumber || item.billNumber}. Deleting this receipt will recalculate the bill's received & due totals.`);
      }
      if (item.customerId?.name || item.customerName) {
        reminders.push(`Customer ledger balance for "${item.customerId?.name || item.customerName}" will be updated automatically.`);
      }
    } else {
      if (item.type === 'employee_loan') {
        reminders.push(`Connected to Employee Loan ledger for "${item.employeeId?.name || 'Employee'}". Deleting this disbursement will recalculate their loan balance.`);
      }
      if (item.billId?.billNumber) {
        reminders.push(`Connected to Master Bill #${item.billId.billNumber}. Project cost & cash-out totals will be recalculated.`);
      }
      if (item.vendorBillId?.billRef || item.vendorBillId) {
        reminders.push(`Connected to Vendor Purchase Bill${item.vendorBillId?.billRef ? ' (Ref: ' + item.vendorBillId.billRef + ')' : ''}. Paid & due vendor balances will be reversed.`);
      }
      if (item.vendorId?.name || item.beneficiaryName) {
        reminders.push(`Payee / supplier balance for "${item.vendorId?.name || item.beneficiaryName}" will be adjusted.`);
      }
    }
    return reminders;
  }

  // -------------------------------------------------------------
  // Employee Loan Helpers & Computed Ledger
  // -------------------------------------------------------------

  getEmployeeObjectId(emp: any): string {
    if (!emp) return '';
    if (typeof emp === 'string') return emp;
    return String(emp._id || emp.id || '');
  }

  getEmployeeLoanSummary(
    employeeId: string,
    opts?: { excludeCashOutId?: string; excludeCashInId?: string }
  ): { totalGiven: number; totalReturned: number; outstanding: number } {
    if (!employeeId) return { totalGiven: 0, totalReturned: 0, outstanding: 0 };
    const totalGiven = this.cashOutList()
      .filter((c: any) => {
        if (opts?.excludeCashOutId && c._id === opts.excludeCashOutId) return false;
        return c.type === 'employee_loan' && this.getEmployeeObjectId(c.employeeId) === employeeId;
      })
      .reduce((acc, c: any) => acc + (Number(c.amount) || 0), 0);
    const totalReturned = this.cashInList()
      .filter((c: any) => {
        if (opts?.excludeCashInId && c._id === opts.excludeCashInId) return false;
        return c.type === 'employee_loan_return' && this.getEmployeeObjectId(c.employeeId) === employeeId;
      })
      .reduce((acc, c: any) => acc + (Number(c.amount) || 0), 0);
    const g = Number(totalGiven.toFixed(2));
    const r = Number(totalReturned.toFixed(2));
    return {
      totalGiven: g,
      totalReturned: r,
      outstanding: Math.max(0, Number((g - r).toFixed(2))),
    };
  }

  get selectedOutLoanSummary() {
    if (this.formOut.type !== 'employee_loan' || !this.formOut.employeeId) return null;
    return this.getEmployeeLoanSummary(this.formOut.employeeId, {
      excludeCashOutId: this.editingOutId() || undefined,
    });
  }

  get isOutLoanEditReductionBlocked(): boolean {
    const editId = this.editingOutId();
    if (!editId || this.editingOutOriginalType !== 'employee_loan' || !this.editingOutOriginalEmployeeId) {
      return false;
    }
    const baseState = this.getEmployeeLoanSummary(this.editingOutOriginalEmployeeId, {
      excludeCashOutId: editId,
    });
    const stillSameEmpLoan =
      this.formOut.type === 'employee_loan' && this.formOut.employeeId === this.editingOutOriginalEmployeeId;
    const nextContribution = stillSameEmpLoan ? Math.max(0, Number(this.formOut.amount) || 0) : 0;
    return baseState.totalGiven + nextContribution < baseState.totalReturned - 0.001;
  }

  get selectedInLoanSummary() {
    if (this.formIn.type !== 'employee_loan_return' || !this.formIn.employeeId) return null;
    return this.getEmployeeLoanSummary(this.formIn.employeeId);
  }

  get isLoanRepaymentExceedingDue(): boolean {
    const s = this.selectedInLoanSummary;
    if (!s) return false;
    if (s.outstanding <= 0) return true;
    return Number(this.formIn.amount || 0) > s.outstanding;
  }

  get employeesWithLoanDue(): Array<{ id: string; name: string; employeeId: string; designation: string; outstanding: number }> {
    const ids = new Set<string>();
    this.cashOutList().forEach((c: any) => {
      if (c.type === 'employee_loan') {
        const id = this.getEmployeeObjectId(c.employeeId);
        if (id) ids.add(id);
      }
    });
    this.employees().forEach((e: any) => {
      const id = this.getEmployeeObjectId(e);
      if (id) ids.add(id);
    });

    const list: Array<{ id: string; name: string; employeeId: string; designation: string; outstanding: number }> = [];
    ids.forEach((id) => {
      const empObj =
        this.employees().find((e: any) => this.getEmployeeObjectId(e) === id) ||
        this.cashOutList().find((c: any) => this.getEmployeeObjectId(c.employeeId) === id)?.employeeId;
      const summary = this.getEmployeeLoanSummary(id);
      if (summary.outstanding > 0 || summary.totalGiven > 0) {
        list.push({
          id,
          name: empObj?.name || 'Employee',
          employeeId: empObj?.employeeId || '',
          designation: empObj?.designation || empObj?.role || '',
          outstanding: summary.outstanding,
        });
      }
    });
    return list.sort((a, b) => b.outstanding - a.outstanding || a.name.localeCompare(b.name));
  }

  get employeeLoanLedger(): Array<{
    employeeId: string;
    empCode: string;
    name: string;
    designation: string;
    phone: string;
    totalGiven: number;
    totalReturned: number;
    outstandingBalance: number;
    status: 'Settled' | 'Partial' | 'Active';
    lastDate: string;
    transactions: Array<{
      _id: string;
      direction: 'out' | 'in';
      refNumber: string;
      date: string;
      amount: number;
      paymentMethod: string;
      receivedByName: string;
      notes: string;
      raw: any;
    }>;
  }> {
    const map = new Map<string, any>();

    const ensureBucket = (empDoc: any) => {
      const id = this.getEmployeeObjectId(empDoc);
      if (!id) return null;
      if (!map.has(id)) {
        const catalogEmp = this.employees().find((e: any) => this.getEmployeeObjectId(e) === id);
        const src = (typeof empDoc === 'object' && empDoc) ? empDoc : catalogEmp;
        map.set(id, {
          employeeId: id,
          empCode: src?.employeeId || catalogEmp?.employeeId || '',
          name: src?.name || catalogEmp?.name || 'Employee',
          designation: src?.designation || catalogEmp?.designation || catalogEmp?.role || 'Staff',
          phone: src?.phone || catalogEmp?.phone || '',
          totalGiven: 0,
          totalReturned: 0,
          outstandingBalance: 0,
          status: 'Settled' as 'Settled' | 'Partial' | 'Active',
          lastDate: '',
          transactions: [],
        });
      }
      return map.get(id);
    };

    for (const c of this.cashOutList() as any[]) {
      if (c.type !== 'employee_loan') continue;
      const b = ensureBucket(c.employeeId);
      if (!b) continue;
      const amt = Number(c.amount) || 0;
      b.totalGiven = Number((b.totalGiven + amt).toFixed(2));
      if (!b.lastDate || new Date(c.date) > new Date(b.lastDate)) {
        b.lastDate = c.date;
      }
      b.transactions.push({
        _id: c._id,
        direction: 'out',
        refNumber: c.voucherNumber,
        date: c.date,
        amount: amt,
        paymentMethod: c.paymentMethod || 'cash',
        receivedByName: c.receivedByName || '—',
        notes: c.notes || '',
        raw: c,
      });
    }

    for (const c of this.cashInList() as any[]) {
      if (c.type !== 'employee_loan_return') continue;
      const b = ensureBucket(c.employeeId);
      if (!b) continue;
      const amt = Number(c.amount) || 0;
      b.totalReturned = Number((b.totalReturned + amt).toFixed(2));
      if (!b.lastDate || new Date(c.date) > new Date(b.lastDate)) {
        b.lastDate = c.date;
      }
      b.transactions.push({
        _id: c._id,
        direction: 'in',
        refNumber: c.receiptNumber,
        date: c.date,
        amount: amt,
        paymentMethod: c.paymentMethod || 'cash',
        receivedByName: c.receivedByName || c.receivedBy?.name || '—',
        notes: c.notes || '',
        raw: c,
      });
    }

    let result = Array.from(map.values()).map((entry) => {
      const out = Math.max(0, Number((entry.totalGiven - entry.totalReturned).toFixed(2)));
      entry.outstandingBalance = out;
      entry.status = out <= 0 ? 'Settled' : (entry.totalReturned > 0 ? 'Partial' : 'Active');
      entry.transactions.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());
      return entry;
    });

    const q = (this.employeeLoanSearch || '').trim().toLowerCase();
    if (q) {
      result = result.filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.empCode.toLowerCase().includes(q) ||
          e.designation.toLowerCase().includes(q)
      );
    }

    return result.sort((a, b) => {
      if (b.outstandingBalance !== a.outstandingBalance) {
        return b.outstandingBalance - a.outstandingBalance;
      }
      return new Date(b.lastDate || 0).getTime() - new Date(a.lastDate || 0).getTime();
    });
  }

  get totalEmployeeLoanGiven(): number {
    return Number(
      this.cashOutList()
        .filter((c: any) => c.type === 'employee_loan')
        .reduce((acc, c: any) => acc + (Number(c.amount) || 0), 0)
        .toFixed(2)
    );
  }

  get totalEmployeeLoanReturned(): number {
    return Number(
      this.cashInList()
        .filter((c: any) => c.type === 'employee_loan_return')
        .reduce((acc, c: any) => acc + (Number(c.amount) || 0), 0)
        .toFixed(2)
    );
  }

  get totalEmployeeLoanOutstanding(): number {
    return Math.max(0, Number((this.totalEmployeeLoanGiven - this.totalEmployeeLoanReturned).toFixed(2)));
  }

  openLoanAccountDetail(acc: any) {
    this.selectedLoanAccount.set(acc);
  }

  closeLoanAccountDetail() {
    this.selectedLoanAccount.set(null);
  }

  openLoanTransactionDetail(tx: any) {
    if (!tx?.raw) return;
    this.selectedLoanAccount.set(null);
    if (tx.direction === 'out') {
      this.openCashOutDetail(tx.raw);
    } else {
      this.openCashInDetail(tx.raw);
    }
  }

  onInTypeChange(type: string) {
    this.formIn.type = type;
    if (type === 'employee_loan_return') {
      this.clearBillSelection();
      this.formIn.customerId = '';
    } else {
      this.formIn.employeeId = '';
    }
  }

  onInEmployeeChange(empId: string) {
    this.formIn.employeeId = empId;
    if (empId) {
      const summary = this.getEmployeeLoanSummary(empId);
      if (summary.outstanding > 0) {
        this.formIn.amount = summary.outstanding;
      } else {
        this.formIn.amount = 0;
      }
    }
  }

  onOutEmployeeChange(empId: string) {
    this.formOut.employeeId = empId;
    const emp = this.employees().find((e: any) => this.getEmployeeObjectId(e) === empId);
    if (emp) {
      this.formOut.receivedByName = emp.name || '';
      if (emp.phone) {
        this.formOut.receivedByPhone = emp.phone;
      }
    }
  }

  setCashOutModalTab(mode: 'general' | 'employee_loan') {
    if (mode === 'employee_loan') {
      this.clearOutBill();
      this.clearOutVendorBill();
      this.selectedOutTypeKey = 'employee_loan';
      this.formOut.type = 'employee_loan';
      this.formOut.expenseCategory = 'Employee Loan';
    } else {
      this.formOut.employeeId = '';
      this.selectedOutTypeKey = 'purchase';
      this.formOut.type = 'purchase';
      this.formOut.expenseCategory = 'Supplier Payment';
    }
  }

  formatCashInType(type: string): string {
    const map: Record<string, string> = {
      customer_payment: 'Customer Payment',
      employee_loan_return: 'Employee Loan Return',
      investment: 'Investment',
      patty_return: 'Petty Cash Return',
      others: 'Other Receipt',
    };
    return map[type] || String(type || 'Receipt').replace(/_/g, ' ');
  }

  openDeleteDetailWarning() {
    if (!this.selectedDetailItem()?._id) return;
    this.showDeleteConfirm.set(true);
  }

  confirmDeleteDetailItem() {
    const item = this.selectedDetailItem();
    const type = this.detailModalType();
    if (!item?._id || !type || this.deletingRecord()) return;
    this.deletingRecord.set(true);

    const obs$ =
      type === 'in'
        ? this.commercialService.deleteCashIn(item._id)
        : this.commercialService.deleteCashOut(item._id);

    obs$.subscribe({
      next: () => {
        this.deletingRecord.set(false);
        this.showDeleteConfirm.set(false);
        const label = type === 'in' ? item.receiptNumber : item.voucherNumber;
        this.closeDetailModal();
        this.toastr.success(`${label || 'Record'} deleted successfully`, 'Deleted');
        this.loadData();
      },
      error: (err) => {
        this.deletingRecord.set(false);
        console.error(err);
        this.toastr.error(err?.error?.message || 'Failed to delete transaction record', 'Error');
      },
    });
  }

  formatExpenseType(type: string): string {
    const map: Record<string, string> = {
      purchase: 'Supplier Payment',
      transport: 'Transport Charge',
      sales_return: 'Sales Return',
      commission: 'Sales Commission',
      fitting_charge: 'Fitting Charge',
      petty_box: 'HPL Carrying / Petty Box',
      withdraw_profit: 'Shareholder Profit Withdrawal',
      operating_expense: 'Office & Admin Expense',
      showroom_rent: 'Office / Showroom Rent',
      salary: 'Staff Salary',
      electricity_bill: 'Electricity Bill',
      wasa_bill: 'WASA & Water Bill',
      mobile_bill: 'Mobile & Internet Bill',
      conveyance: 'Conveyance & Travel',
      entertainment: 'Guest Entertainment',
      guest_hospitality: 'Guest Hospitality',
      employee_entertainment: 'Employee Entertainment',
      daily_necessity: 'Daily Necessity',
      bank_charge: 'Bank Charge',
      business_association_fee: 'Business Association Fee',
      stock_purpose_payment: 'Stock Purpose Payment',
      showroom_expense: 'Showroom Supplies',
      vat: 'VAT & Taxes',
      petty_cash: 'Petty Cash Top-up',
      employee_loan: 'Employee Loan',
      others: 'Other Expenses',
    };
    if (map[type]) return map[type];
    return String(type || 'Expense').replace(/_/g, ' ');
  }

  // -------------------------------------------------------------
  // Cash Out Searchable Master Bill & Ref-wise Vendor Bill Helpers
  // -------------------------------------------------------------

  get filteredOutBills(): any[] {
    const q = (this.outBillSearch || '').trim().toLowerCase();
    const list = this.bills();
    if (!q) return list;
    return list.filter((b) => {
      const bNum = (b.billNumber || '').toLowerCase();
      const pName = (b.projectName || '').toLowerCase();
      const cName = this.getCustomerName(b).toLowerCase();
      const cMob = (b.customerMobile || b.customerId?.phone || '').toLowerCase();
      return bNum.includes(q) || pName.includes(q) || cName.includes(q) || cMob.includes(q);
    });
  }

  onOutBillSearchFocus(): void {
    this.showOutBillDropdown.set(true);
  }

  onOutBillSearchInput(): void {
    this.showOutBillDropdown.set(true);
    if (!this.outBillSearch.trim()) {
      this.formOut.billId = '';
      this.selectedOutBill.set(null);
    }
  }

  mapChargeNameToCashOutType(name: string): string {
    const clean = String(name || '').trim();
    if (/transport|carriage|delivery|load/i.test(clean)) return 'transport';
    if (/fitting|labor|labour|install/i.test(clean)) return 'fitting_charge';
    if (/commission/i.test(clean)) return 'commission';
    if (/return/i.test(clean)) return 'sales_return';
    if (/patty|petty|box/i.test(clean)) return 'petty_box';
    return 'others';
  }

  get selectedBillHasOtherCharges(): boolean {
    const b = this.selectedOutBill();
    if (!b) return false;
    if (Array.isArray(b.otherCharges) && b.otherCharges.some((c: any) => String(c?.name || '').trim())) {
      return true;
    }
    return Boolean(b.transportCharge || b.fittingCharge || b.salesCommission || b.salesReturn || b.pattyBoxCharge);
  }

  getPaidAmountForBillCharge(billId: string, chargeName: string, mappedType: string): number {
    if (!billId) return 0;
    const editingId = this.editingOutId();
    const cleanTarget = String(chargeName || '').trim().toLowerCase();
    const total = this.cashOutList().reduce((acc, c: any) => {
      if (editingId && c._id === editingId) return acc;
      const cBillId = c.billId?._id || c.billId || '';
      if (cBillId !== billId) return acc;
      const rowCat = String(c.expenseCategory || '').trim().toLowerCase();
      const matchesByName = cleanTarget && rowCat && rowCat === cleanTarget;
      const matchesByType = !rowCat && mappedType && mappedType !== 'others' && c.type === mappedType;
      return (matchesByName || matchesByType) ? acc + (Number(c.amount) || 0) : acc;
    }, 0);
    return Number(total.toFixed(2));
  }

  get outExpenseTypeOptions(): Array<{
    key: string;
    type: string;
    label: string;
    chargeName: string;
    billedAmount?: number;
    alreadyPaid?: number;
    remainingDue?: number;
    isFullyPaid?: boolean;
  }> {
    const options: Array<{
      key: string;
      type: string;
      label: string;
      chargeName: string;
      billedAmount?: number;
      alreadyPaid?: number;
      remainingDue?: number;
      isFullyPaid?: boolean;
    }> = [
      { key: 'purchase', type: 'purchase', label: 'Supplier Payment', chargeName: 'Supplier Payment' },
    ];

    const defaultCharges: Array<{ key: string; type: string; label: string; chargeName: string }> = [
      { key: 'transport', type: 'transport', label: 'Transport Charge', chargeName: 'Transport Charge' },
      { key: 'sales_return', type: 'sales_return', label: 'Sales Return', chargeName: 'Sales Return' },
      { key: 'commission', type: 'commission', label: 'Sales Commission', chargeName: 'Sales Commission' },
      { key: 'fitting_charge', type: 'fitting_charge', label: 'Fitting Charge', chargeName: 'Fitting Charge' },
    ];

    const bill = this.selectedOutBill();
    if (bill) {
      let billCharges: Array<{ name: string; amount: number }> = [];
      if (Array.isArray(bill.otherCharges) && bill.otherCharges.length > 0) {
        billCharges = bill.otherCharges
          .map((c: any) => ({ name: String(c?.name || '').trim(), amount: Number(c?.amount) || 0 }))
          .filter((c: { name: string; amount: number }) => c.name.length > 0);
      } else {
        const legacy: Array<{ name: string; amount: number }> = [
          { name: 'Transport Charge', amount: Number(bill.transportCharge) || 0 },
          { name: 'Fitting & Labor', amount: Number(bill.fittingCharge) || 0 },
          { name: 'Sales Commission', amount: Number(bill.salesCommission) || 0 },
          { name: 'Patty / Box', amount: Number(bill.pattyBoxCharge) || 0 },
          { name: 'Sales Return', amount: Number(bill.salesReturn) || 0 },
        ];
        billCharges = legacy.filter((c) => c.amount > 0);
      }

      if (billCharges.length > 0) {
        for (const c of billCharges) {
          const mappedType = this.mapChargeNameToCashOutType(c.name);
          const key = `charge::${mappedType}::${c.name}`;
          const alreadyPaid = this.getPaidAmountForBillCharge(bill._id, c.name, mappedType);
          const remainingDue = c.amount > 0 ? Math.max(0, Number((c.amount - alreadyPaid).toFixed(2))) : 0;
          const isFullyPaid = c.amount > 0 ? remainingDue <= 0 : alreadyPaid > 0;
          let label = c.name;
          if (isFullyPaid) {
            label = `${c.name} — ✓ Already Paid (৳${alreadyPaid.toLocaleString()})`;
          } else if (alreadyPaid > 0) {
            label = `${c.name} (Due: ৳${remainingDue.toLocaleString()} / Bill: ৳${c.amount.toLocaleString()})`;
          } else if (c.amount > 0) {
            label = `${c.name} (Bill: ৳${c.amount.toLocaleString()})`;
          }
          options.push({
            key,
            type: mappedType,
            label,
            chargeName: c.name,
            billedAmount: c.amount,
            alreadyPaid,
            remainingDue,
            isFullyPaid,
          });
        }
        if (!options.some((o) => o.type === 'commission')) {
          options.push({
            key: 'commission',
            type: 'commission',
            label: 'Sales Commission',
            chargeName: 'Sales Commission',
          });
        }
        if (!options.some((o) => o.type === 'sales_return')) {
          options.push({
            key: 'sales_return',
            type: 'sales_return',
            label: 'Sales Return',
            chargeName: 'Sales Return',
          });
        }
      } else {
        options.push(...defaultCharges);
      }
    } else {
      options.push(...defaultCharges);
    }

    if (this.editingOutId() && this.selectedOutTypeKey && !options.some((o) => o.key === this.selectedOutTypeKey)) {
      const fallbackLabel = this.formOut.expenseCategory || this.formatExpenseType(this.formOut.type);
      options.push({
        key: this.selectedOutTypeKey,
        type: this.formOut.type || 'others',
        label: fallbackLabel,
        chargeName: fallbackLabel,
      });
    }

    return options;
  }

  get selectedOutChargeOption() {
    if (!this.selectedOutBill() || this.formOut.type === 'purchase') return null;
    return this.outExpenseTypeOptions.find((o) => o.key === this.selectedOutTypeKey) || null;
  }

  get isOtherChargeBlocked(): boolean {
    const opt = this.selectedOutChargeOption;
    if (!opt) return false;
    if (opt.isFullyPaid && !this.editingOutId()) return true;
    const billed = Number(opt.billedAmount) || 0;
    if (billed > 0) {
      const maxAllowed = opt.remainingDue !== undefined ? opt.remainingDue : billed;
      if (Number(this.formOut.amount || 0) > maxAllowed) return true;
    }
    return false;
  }

  onOutTypeKeyChange(key: string): void {
    const opt = this.outExpenseTypeOptions.find((o) => o.key === key);
    if (!opt) return;
    if (opt.isFullyPaid && !this.editingOutId()) {
      this.toastr.error(
        `${opt.chargeName} is already fully paid (Paid: ৳${(opt.alreadyPaid || 0).toLocaleString()}). Duplicate payment is not allowed.`,
        'Already Paid'
      );
    }
    this.selectedOutTypeKey = opt.key;
    this.formOut.type = opt.type;
    this.formOut.expenseCategory = opt.chargeName;
    if (opt.type === 'employee_loan') {
      this.clearOutBill();
      this.clearOutVendorBill();
      return;
    }
    if (opt.type !== 'employee_loan') {
      this.formOut.employeeId = '';
    }
    if (opt.type !== 'purchase') {
      this.clearOutVendorBill();
      if (!this.editingOutId()) {
        if (opt.isFullyPaid) {
          this.formOut.amount = 0;
        } else if (opt.remainingDue && opt.remainingDue > 0) {
          this.formOut.amount = opt.remainingDue;
        } else if (opt.billedAmount && opt.billedAmount > 0) {
          this.formOut.amount = opt.billedAmount;
        }
      }
    }
  }

  selectOutBill(bill: any): void {
    this.selectedOutBill.set(bill);
    this.formOut.billId = bill._id;
    this.outBillSearch = `${bill.billNumber} — ${bill.projectName || this.getCustomerName(bill)}`;
    this.showOutBillDropdown.set(false);
    if (!this.editingOutId()) {
      const stillValid = this.outExpenseTypeOptions.find((o) => o.key === this.selectedOutTypeKey);
      if (!stillValid || stillValid.isFullyPaid) {
        this.selectedOutTypeKey = 'purchase';
        this.formOut.type = 'purchase';
        this.formOut.expenseCategory = 'Supplier Payment';
      }
    }
  }

  clearOutBill(): void {
    this.selectedOutBill.set(null);
    this.formOut.billId = '';
    this.outBillSearch = '';
    this.showOutBillDropdown.set(false);
    if (!this.editingOutId()) {
      const stillValid = this.outExpenseTypeOptions.find((o) => o.key === this.selectedOutTypeKey);
      if (!stillValid || stillValid.isFullyPaid) {
        this.selectedOutTypeKey = 'purchase';
        this.formOut.type = 'purchase';
        this.formOut.expenseCategory = 'Supplier Payment';
      }
    }
  }

  getVendorBillDue(vb: any): number {
    if (!vb) return 0;
    if (vb.vendorDue !== undefined && vb.vendorDue !== null) {
      return Number(vb.vendorDue) || 0;
    }
    const net =
      vb.netAmount !== undefined && vb.netAmount !== null
        ? Number(vb.netAmount)
        : Math.max(0, (Number(vb.totalAmount) || 0) - (Number(vb.discountAmount) || 0));
    return Math.max(0, Number((net - (Number(vb.paidAmount) || 0)).toFixed(2)));
  }

  getVendorBillNet(vb: any): number {
    if (!vb) return 0;
    return vb.netAmount !== undefined && vb.netAmount !== null
      ? Number(vb.netAmount)
      : Math.max(0, (Number(vb.totalAmount) || 0) - (Number(vb.discountAmount) || 0));
  }

  get filteredOutVendorBills(): any[] {
    const q = (this.outVendorBillSearch || '').trim().toLowerCase();
    const list = this.vendorBills();
    if (!q) return list;
    return list.filter((vb) => {
      const ref = (vb.billRef || '').toLowerCase();
      const bNum = (vb.billNumber || '').toLowerCase();
      const vName = (vb.vendorId?.name || vb.vendorName || '').toLowerCase();
      const mainBill = (vb.mainBillId?.billNumber || '').toLowerCase();
      return ref.includes(q) || bNum.includes(q) || vName.includes(q) || mainBill.includes(q);
    });
  }

  onOutVendorBillSearchFocus(): void {
    this.showOutVendorBillDropdown.set(true);
  }

  onOutVendorBillSearchInput(): void {
    this.showOutVendorBillDropdown.set(true);
    if (!this.outVendorBillSearch.trim()) {
      this.formOut.vendorBillId = '';
      this.selectedOutVendorBill.set(null);
    }
  }

  getMaxAllowedVendorBillDue(vb: any): number {
    if (!vb) return 0;
    const baseDue = this.getVendorBillDue(vb);
    if (this.editingOutId() && vb._id === this.editingOutOriginalVendorBillId) {
      return Math.min(this.getVendorBillNet(vb), Number((baseDue + this.editingOutOriginalAmount).toFixed(2)));
    }
    return baseDue;
  }

  get isDisbursementExceedingDue(): boolean {
    if (this.formOut.type !== 'purchase') return false;
    const svb = this.selectedOutVendorBill();
    if (!svb) return false;
    return Number(this.formOut.amount || 0) > this.getMaxAllowedVendorBillDue(svb);
  }

  selectOutVendorBill(vb: any): void {
    this.selectedOutVendorBill.set(vb);
    this.formOut.vendorBillId = vb._id;
    this.formOut.vendorId = vb.vendorId?._id || vb.vendorId || '';
    this.outVendorBillSearch = vb.billRef ? `Ref: ${vb.billRef} (${vb.billNumber})` : vb.billNumber;
    this.showOutVendorBillDropdown.set(false);

    if (vb.mainBillId && !this.formOut.billId) {
      const mId = vb.mainBillId?._id || vb.mainBillId;
      const foundBill = this.bills().find((b) => b._id === mId);
      if (foundBill) {
        this.selectOutBill(foundBill);
      }
    }

    const due = this.getVendorBillDue(vb);
    if (due > 0) {
      this.formOut.amount = due;
    }

    if (vb._id && (!Array.isArray(vb.items) || vb.items.length === 0)) {
      this.commercialService.getVendorBill(vb._id).subscribe({
        next: (res: any) => {
          const full = res?.data?.bill || res?.bill || res?.data || res;
          if (full && this.selectedOutVendorBill()?._id === vb._id) {
            this.selectedOutVendorBill.set(full);
          }
        },
        error: () => {},
      });
    }
  }

  clearOutVendorBill(): void {
    this.selectedOutVendorBill.set(null);
    this.formOut.vendorBillId = '';
    this.outVendorBillSearch = '';
    this.showOutVendorBillDropdown.set(false);
  }

  submitCashIn() {
    if (this.submittingIn()) return;

    if (!this.formIn.date) {
      this.toastr.warning('Please select a payment receipt date', 'Warning');
      return;
    }

    if (this.formIn.type === 'employee_loan_return') {
      if (!this.formIn.employeeId) {
        this.toastr.warning('Please select an employee for loan repayment', 'Warning');
        return;
      }
      const loanState = this.getEmployeeLoanSummary(this.formIn.employeeId);
      if (loanState.outstanding <= 0) {
        this.toastr.warning('Selected employee has no outstanding loan balance.', 'No Loan Due');
        return;
      }
      if (Number(this.formIn.amount) > loanState.outstanding) {
        this.toastr.warning(
          `Loan repayment (৳${Number(this.formIn.amount).toLocaleString()}) exceeds outstanding loan due (৳${loanState.outstanding.toLocaleString()}).`,
          'Exceeds Loan Due'
        );
        return;
      }
    }

    if (!this.formIn.amount || this.formIn.amount <= 0) {
      this.toastr.warning('Please enter a valid receipt amount', 'Warning');
      return;
    }

    if (!this.formIn.receivedByName) {
      this.toastr.warning('Please specify who received this payment', 'Warning');
      return;
    }

    if (this.formIn.paymentMethod === 'mfs' && !isValidBdMobile(this.formIn.mobileNumber, true)) {
      this.toastr.warning(MOBILE_ERROR_MESSAGE, 'Invalid Mobile Number');
      return;
    }

    // Build method-specific audit notes
    let extraNotes = this.formIn.notes || '';
    if (this.formIn.paymentMethod === 'bank_transfer') {
      const bankDetails = [this.formIn.bankName, this.formIn.accountNumber, this.formIn.transactionRef]
        .filter(Boolean)
        .join(' | ');
      if (bankDetails) extraNotes = `[Bank Transfer: ${bankDetails}] ${extraNotes}`;
    } else if (this.formIn.paymentMethod === 'cheque') {
      const chqDetails = [this.formIn.chequeNumber, this.formIn.bankName, this.formIn.chequeDate]
        .filter(Boolean)
        .join(' | ');
      if (chqDetails) extraNotes = `[Cheque: ${chqDetails}] ${extraNotes}`;
    } else if (this.formIn.paymentMethod === 'mfs') {
      const mfsDetails = [this.formIn.mfsProvider, this.formIn.mobileNumber, this.formIn.transactionRef]
        .filter(Boolean)
        .join(' | ');
      if (mfsDetails) extraNotes = `[MFS: ${mfsDetails}] ${extraNotes}`;
    }

    const payload: any = {
      ...this.formIn,
      notes: extraNotes.trim(),
    };
    if (payload.type === 'employee_loan_return') {
      delete payload.billId;
      delete payload.customerId;
    } else {
      delete payload.employeeId;
    }

    this.submittingIn.set(true);
    this.commercialService.recordCashIn(payload).subscribe({
      next: () => {
        this.submittingIn.set(false);
        this.toastr.success('Cash In (Receipt) recorded successfully', 'Success');
        this.showInModal.set(false);
        this.loadData();
      },
      error: (err) => {
        this.submittingIn.set(false);
        console.error(err);
        this.toastr.error(err?.error?.message || 'Failed to record cash in', 'Error');
      },
    });
  }

  submitCashOut() {
    if (this.submittingOut()) return;

    if (!this.formOut.amount || Number(this.formOut.amount) <= 0) {
      this.toastr.warning('Enter a valid disbursement amount', 'Warning');
      return;
    }

    if (this.formOut.type === 'employee_loan') {
      if (!this.formOut.employeeId) {
        this.toastr.warning('Please select an employee for the loan', 'Warning');
        return;
      }
      this.formOut.expenseCategory = 'Employee Loan';
    }

    if (this.isOutLoanEditReductionBlocked) {
      const empId = this.editingOutOriginalEmployeeId;
      const base = this.getEmployeeLoanSummary(empId, { excludeCashOutId: this.editingOutId() || undefined });
      this.toastr.error(
        `Cannot reduce or unlink this loan because ৳${base.totalReturned.toLocaleString()} in repayments are already recorded for this employee.`,
        'Repayments Connected'
      );
      return;
    }

    if (this.formOut.type === 'purchase' && this.selectedOutVendorBill()) {
      const due = this.getMaxAllowedVendorBillDue(this.selectedOutVendorBill());
      if (due <= 0) {
        this.toastr.warning('This vendor bill is already fully paid (Due: ৳0.00).', 'No Due Remaining');
        return;
      }
      if (Number(this.formOut.amount) > due) {
        this.toastr.warning(
          `Disbursement amount (৳${Number(this.formOut.amount).toLocaleString()}) cannot exceed the due amount (৳${due.toLocaleString()}).`,
          'Exceeds Due Amount'
        );
        return;
      }
    }

    if (this.formOut.type !== 'purchase' && this.selectedOutChargeOption) {
      const opt = this.selectedOutChargeOption;
      if (opt.isFullyPaid && !this.editingOutId()) {
        this.toastr.error(
          `${opt.chargeName} is already fully paid (Paid: ৳${(opt.alreadyPaid || 0).toLocaleString()}). Duplicate payment is not allowed.`,
          'Already Paid'
        );
        return;
      }
      const billed = Number(opt.billedAmount) || 0;
      const remaining = opt.remainingDue !== undefined ? opt.remainingDue : billed;
      if (billed > 0 && Number(this.formOut.amount) > remaining) {
        this.toastr.error(
          `Disbursement amount (৳${Number(this.formOut.amount).toLocaleString()}) cannot exceed remaining due (৳${remaining.toLocaleString()}) for ${opt.chargeName}.`,
          'Exceeds Due Amount'
        );
        return;
      }
    }

    if (!this.isOfficeExpenseModal()) {
      if (!this.formOut.receivedByName || !this.formOut.receivedByName.trim()) {
        this.toastr.warning('Please enter Received By person name', 'Warning');
        return;
      }
    }

    if (this.formOut.receivedByPhone && this.formOut.receivedByPhone.trim()) {
      if (!isValidBdMobile(this.formOut.receivedByPhone, false)) {
        this.toastr.warning(MOBILE_ERROR_MESSAGE, 'Invalid Contact Number');
        return;
      }
    }

    const payload: any = {
      ...this.formOut,
      expenseCategory: (this.formOut.expenseCategory || '').trim(),
      receivedByName: (this.formOut.receivedByName || '').trim(),
      receivedByPhone: (this.formOut.receivedByPhone || '').trim(),
    };
    if (payload.type === 'employee_loan') {
      delete payload.billId;
      delete payload.vendorId;
      delete payload.vendorBillId;
    }

    const editingId = this.editingOutId();
    this.submittingOut.set(true);
    const request$ = editingId
      ? this.commercialService.updateCashOut(editingId, payload)
      : this.commercialService.recordCashOut(payload);

    request$.subscribe({
      next: () => {
        this.submittingOut.set(false);
        this.toastr.success(
          editingId ? 'Cash Out updated successfully' : 'Cash Out recorded successfully',
          'Success'
        );
        this.showOutModal.set(false);
        this.editingOutId.set(null);
        this.loadData();
      },
      error: (err) => {
        this.submittingOut.set(false);
        console.error(err);
        this.toastr.error(
          err?.error?.message || (editingId ? 'Failed to update disbursement' : 'Disbursement failed'),
          'Error'
        );
      },
    });
  }

  deleteCashOutItem(item: any) {
    if (!item?._id) return;
    this.openCashOutDetail(item);
    this.openDeleteDetailWarning();
  }

  exportCashInExcel() {
    const list = this.filteredCashInList;
    if (!list || list.length === 0) {
      this.toastr.warning('No cash-in records to export');
      return;
    }
    const rows = list.map((c: any) => [
      c.date ? new Date(c.date).toISOString().slice(0, 10) : '—',
      c.type === 'employee_loan_return' ? 'Employee Loan' : (c.billId?.billNumber || c.billNumber || '—'),
      c.customerId?.name || c.employeeId?.name || c.customerName || 'Customer',
      c.amount || 0,
      (c.paymentMethod || 'cash').toUpperCase(),
      c.bankName || c.mfsProvider || '—',
      c.transactionRef || c.chequeNumber || '—',
      c.note || '—',
    ]);
    this.exportService.exportToExcel({
      filename: 'InteriorCounsel_CashIn_Receipts',
      title: 'Commercial Inflows & Customer Receipts Ledger',
      subtitle: 'Total Receipts: ' + rows.length,
      headers: ['Receipt Date', 'Master Bill #', 'Customer Name', 'Amount (BDT)', 'Payment Mode', 'Bank / Gateway', 'Reference #', 'Remarks'],
      rows,
    });
    this.toastr.success('Cash-in records exported to Excel');
  }

  exportCashInPdf() {
    const list = this.filteredCashInList;
    if (!list || list.length === 0) {
      this.toastr.warning('No cash-in records to export');
      return;
    }
    const rows = list.map((c: any) => [
      c.date ? new Date(c.date).toISOString().slice(0, 10) : '—',
      c.type === 'employee_loan_return' ? 'Employee Loan' : (c.billId?.billNumber || c.billNumber || '—'),
      c.customerId?.name || c.employeeId?.name || c.customerName || 'Customer',
      (c.amount || 0).toLocaleString(),
      (c.paymentMethod || 'cash').toUpperCase(),
      c.transactionRef || c.chequeNumber || '—',
    ]);
    this.exportService.exportToPdf({
      filename: 'InteriorCounsel_CashIn_Receipts',
      title: 'Commercial Inflows & Customer Receipts Ledger',
      subtitle: 'Total Receipts: ' + rows.length,
      headers: ['Date', 'Bill #', 'Customer', 'Amount (Tk)', 'Method', 'Reference'],
      rows,
      orientation: 'landscape',
    });
    this.toastr.success('Cash-in records exported to PDF');
  }

  exportCashOutExcel() {
    const list = this.filteredCashOutList;
    if (!list || list.length === 0) {
      this.toastr.warning('No cash-out records to export');
      return;
    }
    const rows = list.map((c: any) => [
      c.date ? new Date(c.date).toISOString().slice(0, 10) : '—',
      c.expenseCategory || c.type || 'Operational',
      c.vendorId?.name || c.employeeId?.name || c.shareholderId?.name || c.vendorName || c.recipientName || '—',
      c.receivedByName ? `${c.receivedByName}${c.receivedByPhone ? ' (' + c.receivedByPhone + ')' : ''}` : '—',
      c.amount || 0,
      (c.paymentMethod || 'cash').toUpperCase(),
      c.bankName || c.mfsProvider || '—',
      c.transactionRef || c.voucherNumber || '—',
      c.notes || c.note || '—',
    ]);
    this.exportService.exportToExcel({
      filename: 'InteriorCounsel_CashOut_Payments',
      title: 'Expenses & Vendor Disbursements Ledger',
      subtitle: 'Total Payments: ' + rows.length,
      headers: ['Payment Date', 'Expense Category', 'Vendor / Recipient', 'Received By', 'Amount (BDT)', 'Mode', 'Bank / Gateway', 'Voucher / Ref', 'Remarks'],
      rows,
    });
    this.toastr.success('Cash-out records exported to Excel');
  }

  exportCashOutPdf() {
    const list = this.filteredCashOutList;
    if (!list || list.length === 0) {
      this.toastr.warning('No cash-out records to export');
      return;
    }
    const rows = list.map((c: any) => [
      c.date ? new Date(c.date).toISOString().slice(0, 10) : '—',
      c.expenseCategory || c.type || 'Expense',
      c.vendorId?.name || c.employeeId?.name || c.shareholderId?.name || c.vendorName || c.recipientName || '—',
      c.receivedByName ? `${c.receivedByName}${c.receivedByPhone ? ' / ' + c.receivedByPhone : ''}` : '—',
      (c.amount || 0).toLocaleString(),
      (c.paymentMethod || 'cash').toUpperCase(),
      c.transactionRef || c.voucherNumber || '—',
    ]);
    this.exportService.exportToPdf({
      filename: 'InteriorCounsel_CashOut_Payments',
      title: 'Expenses & Vendor Disbursements Ledger',
      subtitle: 'Total Disbursements: ' + rows.length,
      headers: ['Date', 'Category', 'Vendor / Payee', 'Received By', 'Amount (Tk)', 'Method', 'Ref #'],
      rows,
      orientation: 'landscape',
    });
    this.toastr.success('Cash-out records exported to PDF');
  }

}
