import { Component, OnInit, inject, signal, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CommercialService, VendorBill, BillItem } from '../../../core/services/commercial.service';
import { ExportService } from '../../../core/services/export.service';
import { isValidBdMobile, MOBILE_ERROR_MESSAGE } from '../../../core/utils/mobile-validation.util';

@Component({
  selector: 'wfm-vendor-bills',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './vendor-bills.component.html',
})
export class VendorBillsComponent implements OnInit {
  private commercialService = inject(CommercialService);
  private exportService = inject(ExportService);

  readonly vendorBills = signal<VendorBill[]>([]);
  readonly vendors = signal<any[]>([]);
  readonly masterBills = signal<any[]>([]);
  readonly selectedMasterBill = signal<any | null>(null);
  readonly linkedVendorBills = signal<any[]>([]);
  readonly matchingBills = signal<any[]>([]);
  billSearch = '';
  listSearch = '';
  readonly loading = signal(false);
  readonly showModal = signal(false);
  readonly isEditing = signal(false);
  readonly editingBillId = signal<string | null>(null);
  readonly showDetailsModal = signal(false);
  readonly selectedBillForDetails = signal<any | null>(null);
  readonly detailPayments = signal<any[]>([]);
  readonly loadingDetails = signal(false);
  readonly showDeleteConfirm = signal(false);
  readonly deletingBill = signal(false);

  get filteredVendorBills(): VendorBill[] {
    const q = (this.listSearch || '').trim().toLowerCase();
    const list = this.vendorBills();
    if (!q) return list;
    return list.filter((bill: any) => {
      const supplierName = (bill.vendorId?.name || bill.vendorName || '').toLowerCase();
      const masterBillNum = (bill.mainBillId?.billNumber || '').toLowerCase();
      const masterProject = (bill.mainBillId?.projectName || '').toLowerCase();
      const supplierRef = (bill.billRef || '').toLowerCase();
      return (
        supplierName.includes(q) ||
        masterBillNum.includes(q) ||
        masterProject.includes(q) ||
        supplierRef.includes(q)
      );
    });
  }

  // Inline Supplier / Vendor Combobox + Inline Create State
  vendorSearch = '';
  readonly showVendorDropdown = signal(false);
  readonly showAllVendors = signal(false);
  readonly isCreatingNewVendorInline = signal(false);
  inlineVendor = {
    phone: '',
    email: '',
    address: '',
  };

  readonly mobileErrorMsg = MOBILE_ERROR_MESSAGE;
  isMobileValid(val: string, required = false): boolean {
    return isValidBdMobile(val, required);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (!target.closest('.cb-vb-vendor')) {
      this.showVendorDropdown.set(false);
      this.showAllVendors.set(false);
    }
  }

  viewDetails(bill: any) {
    if (!bill) return;
    this.selectedBillForDetails.set(bill);
    this.detailPayments.set([]);
    this.showDeleteConfirm.set(false);
    this.showDetailsModal.set(true);

    if (bill._id) {
      this.loadingDetails.set(true);
      this.commercialService.getVendorBill(bill._id).subscribe({
        next: (res: any) => {
          this.loadingDetails.set(false);
          const payload = res?.data || res;
          const fullBill = payload?.bill || payload;
          const payments = Array.isArray(payload?.payments) ? payload.payments : [];
          if (this.selectedBillForDetails()?._id === bill._id) {
            if (fullBill) this.selectedBillForDetails.set(fullBill);
            this.detailPayments.set(payments);
          }
        },
        error: () => {
          this.loadingDetails.set(false);
        },
      });
    }
  }

  closeDetailsModal() {
    this.showDetailsModal.set(false);
    this.showDeleteConfirm.set(false);
    this.selectedBillForDetails.set(null);
    this.detailPayments.set([]);
  }

  editFromDetails(bill: any) {
    if (!bill) return;
    this.closeDetailsModal();
    this.openEditModal(bill);
  }

  get detailHasConnectedPayments(): boolean {
    const b = this.selectedBillForDetails();
    return this.detailPayments().length > 0 || (Number(b?.paidAmount) || 0) > 0;
  }

  requestDeleteFromDetails() {
    if (!this.selectedBillForDetails()) return;
    this.showDeleteConfirm.set(true);
  }

  cancelDeleteConfirm() {
    this.showDeleteConfirm.set(false);
  }

  confirmDeleteSelectedBill() {
    const bill = this.selectedBillForDetails();
    if (!bill?._id || this.deletingBill() || this.detailHasConnectedPayments) return;
    this.deletingBill.set(true);
    this.commercialService.deleteVendorBill(bill._id).subscribe({
      next: () => {
        this.deletingBill.set(false);
        this.closeDetailsModal();
        this.loadVendorBills();
        this.loadMasterBills();
      },
      error: (err) => {
        this.deletingBill.set(false);
        alert(err?.error?.message || 'Failed to delete purchase bill');
      },
    });
  }

  // Form State
  formBill: any = {
    billNumber: '',
    billRef: '',
    vendorId: '',
    mainBillId: '',
    category: 'wood_board',
    discountAmount: 0,
    items: [],
  };

  // Quick Vendor Modal
  readonly showVendorModal = signal(false);
  quickVendor: any = {
    name: '',
    category: 'wood_board',
    phone: '',
    email: '',
    address: '',
    bankName: '',
    bankAccountName: '',
    bankAccountNumber: '',
    branch: '',
    notes: '',
  };

  ngOnInit() {
    this.loadVendorBills();
    this.loadVendors();
    this.loadMasterBills();
  }

  loadVendorBills() {
    this.loading.set(true);
    this.commercialService.getVendorBills().subscribe({
      next: (res) => {
        this.vendorBills.set(res.data || []);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  loadVendors() {
    this.commercialService.getVendors().subscribe({
      next: (res) => this.vendors.set(res.data || []),
    });
  }

  loadMasterBills() {
    this.commercialService.getBills().subscribe({
      next: (res) => this.masterBills.set(res.data || []),
    });
  }

  onBillSearchChange(): void {
    const term = (this.billSearch || '').trim().toLowerCase();
    if (!term) {
      this.matchingBills.set([]);
      return;
    }

    const matches = this.masterBills().filter((b) => {
      const bNum = (b.billNumber || '').toLowerCase();
      const pName = (b.projectName || '').toLowerCase();
      const cName = this.getCustomerName(b).toLowerCase();
      return bNum.includes(term) || pName.includes(term) || cName.includes(term);
    });

    this.matchingBills.set(matches);

    // If exact match on billNumber, select and link immediately!
    const exact = this.masterBills().find((b) => (b.billNumber || '').toLowerCase() === term);
    if (exact) {
      this.selectMasterBill(exact);
    }
  }

  selectMasterBill(bill: any): void {
    this.matchingBills.set([]);
    this.billSearch = bill.billNumber;
    this.formBill.mainBillId = bill._id;
    this.onMasterBillSelected(bill._id);
  }

  clearMasterBill(): void {
    this.billSearch = '';
    this.matchingBills.set([]);
    this.formBill.mainBillId = '';
    this.onMasterBillSelected('');
  }

  // Product Line Mirroring from Master Sales Bill
  onMasterBillSelected(billId: string, existingEditItems?: any[]) {
    if (!billId) {
      this.selectedMasterBill.set(null);
      this.linkedVendorBills.set([]);
      this.formBill.mainBillId = '';
      this.formBill.items = existingEditItems ? existingEditItems.map((it: any) => ({ ...it, isSelected: true, isFromMasterBill: false })) : [];
      this.billSearch = '';
      this.matchingBills.set([]);
      return;
    }

    this.formBill.mainBillId = billId;
    const bill = this.masterBills().find((b) => b._id === billId || b.id === billId || (b.billNumber && b.billNumber.toLowerCase() === billId.toLowerCase()));
    this.selectedMasterBill.set(bill || null);
    if (bill && !this.billSearch) {
      this.billSearch = bill.billNumber;
    }
    this.matchingBills.set([]);

    const currentEditId = this.isEditing() ? this.editingBillId() : null;

    const getLocalLinkedVbs = (id: string) =>
      this.vendorBills().filter(
        (vb: any) =>
          ((vb.mainBillId?._id || vb.mainBillId) === id) &&
          vb.status !== 'Cancelled' &&
          (!currentEditId || vb._id !== currentEditId)
      );

    const buildMirroredItems = (masterItems: any[], priorVbs: any[]) => {
      const purchasedMap = new Map<string, { qty: number; amount: number }>();
      for (const vb of priorVbs || []) {
        for (const pIt of vb.items || []) {
          if (pIt.isSelected === false) continue;
          const k = (pIt.description || '').trim().toLowerCase();
          if (!k) continue;
          const curr = purchasedMap.get(k) || { qty: 0, amount: 0 };
          curr.qty += Number(pIt.quantity) || 0;
          curr.amount += Number(pIt.amount) || (Number(pIt.quantity) || 0) * (Number(pIt.unitPrice) || 0);
          purchasedMap.set(k, curr);
        }
      }

      const editMap = new Map<string, any>();
      if (Array.isArray(existingEditItems)) {
        for (const eIt of existingEditItems) {
          const k = (eIt.description || '').trim().toLowerCase();
          if (k) editMap.set(k, eIt);
        }
      }

      const mirrored: any[] = (masterItems || [])
        .map((it: any) => {
          const key = (it.description || '').trim().toLowerCase();
          const prev = purchasedMap.get(key) || { qty: 0, amount: 0 };
          const existingLine = editMap.get(key);
          const masterQty = Number(it.quantity) || 0;
          const masterUnitPrice = Number(it.unitPrice) || 0;
          const masterAmount = Number(it.amount) || Number((masterQty * masterUnitPrice).toFixed(2));
          const purchasedQty = Number(prev.qty.toFixed(4));
          const purchasedAmount = Number(prev.amount.toFixed(2));
          const remainingQty = Math.max(0, Number((masterQty - purchasedQty).toFixed(4)));
          const remainingAmount = Math.max(0, Number((masterAmount - purchasedAmount).toFixed(2)));
          const defaultRate =
            existingLine
              ? (Number(existingLine.unitPrice) || 0)
              : (it.purchaseAmount && masterQty
                ? Number((it.purchaseAmount / masterQty).toFixed(2))
                : masterUnitPrice);
          const defaultQty = existingLine ? (Number(existingLine.quantity) || 0) : remainingQty;
          const defaultAmount = Number((defaultQty * defaultRate).toFixed(2));

          return {
            description: it.description || '',
            unit: existingLine?.unit || it.unit || 'pcs',
            quantity: defaultQty,
            unitPrice: defaultRate,
            amount: defaultAmount,
            isSelected: existingLine ? true : remainingQty > 0,
            isFromMasterBill: true,
            isInEditBill: !!existingLine,
            masterQty,
            masterUnitPrice,
            masterAmount,
            purchasedQty,
            purchasedAmount,
            remainingQty,
            remainingAmount,
          };
        })
        // In New Purchase mode, hide items already completely purchased (shown in bottom history);
        // in Edit mode, show items on the edited bill or items still having remaining due qty.
        .filter((item: any) => (existingEditItems ? (item.isInEditBill || item.remainingQty > 0) : item.remainingQty > 0));

      // Preserve any custom non-master lines already on the edited bill
      if (Array.isArray(existingEditItems)) {
        const masterKeys = new Set((masterItems || []).map((m: any) => (m.description || '').trim().toLowerCase()));
        for (const eIt of existingEditItems) {
          const k = (eIt.description || '').trim().toLowerCase();
          if (!masterKeys.has(k)) {
            mirrored.push({
              description: eIt.description || '',
              unit: eIt.unit || 'pcs',
              quantity: Number(eIt.quantity) || 1,
              unitPrice: Number(eIt.unitPrice) || 0,
              amount: Number(eIt.amount) || 0,
              isSelected: true,
              isFromMasterBill: false,
            });
          }
        }
      }

      return mirrored;
    };

    // 1. Immediately mirror lines & prior purchases cached locally
    const localPrior = getLocalLinkedVbs(billId);
    this.linkedVendorBills.set(localPrior);
    if (bill && Array.isArray(bill.items) && bill.items.length > 0) {
      this.formBill.items = buildMirroredItems(bill.items, localPrior);
    }

    // 2. Fetch full bill by ID (including up-to-date items & linked vendorBills)
    this.commercialService.getBillById(billId).subscribe({
      next: (res: any) => {
        const payload = res?.data || res;
        const fullBill = payload?.bill || payload;
        const priorVbs = Array.isArray(payload?.vendorBills)
          ? payload.vendorBills.filter(
              (vb: any) => vb.status !== 'Cancelled' && (!currentEditId || vb._id !== currentEditId)
            )
          : localPrior;

        if (fullBill) {
          this.selectedMasterBill.set(fullBill);
        }
        this.linkedVendorBills.set(priorVbs);

        if (fullBill && Array.isArray(fullBill.items) && fullBill.items.length > 0) {
          this.formBill.items = buildMirroredItems(fullBill.items, priorVbs);
        }
      },
      error: () => {
        // Fallback to getBillLinesForVendor
        this.commercialService.getBillLinesForVendor(billId).subscribe({
          next: (r: any) => {
            const lines = r?.data || r || [];
            if (Array.isArray(lines) && lines.length > 0) {
              this.formBill.items = buildMirroredItems(lines, localPrior);
            }
          },
        });
      },
    });
  }

  getSalespersonName(bill: any): string {
    if (!bill) return '—';
    const directName = String(bill.salespersonName || bill.salesperson || '').trim();
    if (directName) return directName;
    if (bill.salespersonId && typeof bill.salespersonId === 'object') {
      return bill.salespersonId.name || '—';
    }
    return '—';
  }

  getSalespersonSubtitle(bill: any): string {
    if (!bill) return 'Salesperson';
    const displayed = this.getSalespersonName(bill).toLowerCase();
    const popObj = bill.salespersonId && typeof bill.salespersonId === 'object' ? bill.salespersonId : null;
    const popName = String(popObj?.name || '').trim().toLowerCase();
    if (popObj?.employeeId && (!popName || popName === displayed)) {
      return 'ID: ' + popObj.employeeId;
    }
    return 'Salesperson';
  }

  getCustomerName(bill: any): string {
    if (!bill) return 'General Client';
    if (bill.customerId && typeof bill.customerId === 'object') {
      return bill.customerId.name || bill.customerId.companyName || 'General Client';
    }
    return bill.customerName || 'General Client';
  }

  addItem() {
    this.formBill.items.push({
      description: '',
      unit: 'pcs',
      quantity: 1,
      unitPrice: 0,
      amount: 0,
      isSelected: true,
    });
  }

  removeItem(index: number) {
    this.formBill.items.splice(index, 1);
  }

  calculateItemAmount(item: BillItem | any) {
    const qty = Number(item.quantity) || 0;
    const rate = Number(item.unitPrice) || 0;
    item.amount = Number((qty * rate).toFixed(2));
  }

  get alreadyPurchasedBillTotal(): number {
    return (this.linkedVendorBills() || []).reduce((acc: number, vb: any) => {
      const net =
        vb.netAmount !== undefined && vb.netAmount !== null
          ? Number(vb.netAmount)
          : Math.max(0, (Number(vb.totalAmount) || 0) - (Number(vb.discountAmount) || 0));
      return acc + (isNaN(net) ? 0 : net);
    }, 0);
  }

  get remainingMasterBillBudget(): number {
    const mb = this.selectedMasterBill();
    if (!mb) return Infinity;
    return Math.max(0, Number(((Number(mb.totalAmount) || 0) - this.alreadyPurchasedBillTotal).toFixed(2)));
  }

  getItemQtyError(item: any): string | null {
    if (!item || item.isSelected === false) return null;
    const qty = Number(item.quantity);
    if (isNaN(qty) || qty <= 0) {
      return 'Quantity must be greater than 0.';
    }
    if (item.isFromMasterBill) {
      if ((item.remainingQty || 0) <= 0) {
        return 'Already fully purchased for this bill.';
      }
      if (qty > Number(item.remainingQty) + 0.0001) {
        return item.purchasedQty > 0
          ? `Max due purchase qty is ${item.remainingQty} ${item.unit} (Master: ${item.masterQty}, Purchased: ${item.purchasedQty})`
          : `Cannot exceed master bill qty (${item.masterQty} ${item.unit})`;
      }
    }
    return null;
  }

  getItemAmountError(item: any): string | null {
    if (!item || item.isSelected === false) return null;
    const rate = Number(item.unitPrice);
    const amt = Number(item.amount);
    if (isNaN(rate) || rate <= 0 || isNaN(amt) || amt <= 0) {
      return 'Rate and amount must be greater than 0.';
    }
    if (item.isFromMasterBill && amt > Number(item.remainingAmount) + 0.01) {
      return `Amount (৳${amt.toLocaleString()}) exceeds remaining master item amount (৳${Number(item.remainingAmount).toLocaleString()}).`;
    }
    return null;
  }

  get discountError(): string | null {
    const d = Number(this.formBill.discountAmount) || 0;
    if (d < 0) return 'Discount cannot be negative.';
    if (d > this.formTotal) return 'Supplier discount cannot exceed total material cost.';
    return null;
  }

  get totalAmountError(): string | null {
    if (this.selectedMasterBill() && this.formNetAmount > this.remainingMasterBillBudget + 0.01) {
      return `Net payable (৳${this.formNetAmount.toLocaleString()}) exceeds remaining bill purchase limit (৳${this.remainingMasterBillBudget.toLocaleString()}).`;
    }
    return null;
  }

  get selectedItemsCount(): number {
    return (this.formBill.items || []).filter((i: any) => i.isSelected !== false).length;
  }

  get hasValidationErrors(): boolean {
    const selected = (this.formBill.items || []).filter((i: any) => i.isSelected !== false);
    if (selected.length === 0) return true;
    for (const it of selected) {
      if (this.getItemQtyError(it) || this.getItemAmountError(it)) {
        return true;
      }
    }
    return !!(this.discountError || this.totalAmountError);
  }

  get formTotal(): number {
    return (this.formBill.items || [])
      .filter((i: any) => i.isSelected !== false)
      .reduce((acc: number, item: any) => acc + (item.amount || 0), 0);
  }

  get formNetAmount(): number {
    return Math.max(0, Number((this.formTotal - (Number(this.formBill.discountAmount) || 0)).toFixed(2)));
  }

  openCreateModal() {
    this.isEditing.set(false);
    this.editingBillId.set(null);
    this.billSearch = '';
    this.matchingBills.set([]);
    this.selectedMasterBill.set(null);
    this.linkedVendorBills.set([]);
    this.vendorSearch = '';
    this.showVendorDropdown.set(false);
    this.showAllVendors.set(false);
    this.isCreatingNewVendorInline.set(false);
    this.inlineVendor = { phone: '', email: '', address: '' };
    this.formBill = {
      billNumber: `VB-${Date.now().toString().slice(-4)}`,
      billRef: '',
      vendorId: '',
      mainBillId: '',
      category: 'general_supply',
      discountAmount: 0,
      items: [
        { description: '18mm Gorjan Ply Board', unit: 'sheets', quantity: 20, unitPrice: 2200, amount: 44000, isSelected: true },
      ],
    };
    this.showModal.set(true);
  }

  openEditModal(bill: any) {
    if (!bill) return;
    this.isEditing.set(true);
    this.editingBillId.set(bill._id);
    this.showVendorDropdown.set(false);
    this.showAllVendors.set(false);
    this.isCreatingNewVendorInline.set(false);
    this.inlineVendor = { phone: '', email: '', address: '' };
    this.matchingBills.set([]);

    const vendorId = bill.vendorId?._id || bill.vendorId || '';
    const mainBillId = bill.mainBillId?._id || bill.mainBillId || '';
    this.vendorSearch = bill.vendorId?.name || bill.vendorName || '';

    const clonedItems = (bill.items || []).map((it: any) => ({
      description: it.description || '',
      unit: it.unit || 'pcs',
      quantity: Number(it.quantity) || 1,
      unitPrice: Number(it.unitPrice) || 0,
      amount: Number(it.amount) || Number(((Number(it.quantity) || 1) * (Number(it.unitPrice) || 0)).toFixed(2)),
      isSelected: true,
    }));

    this.formBill = {
      billNumber: bill.billNumber || '',
      billRef: bill.billRef || '',
      vendorId,
      mainBillId,
      category: bill.category || 'general_supply',
      discountAmount: Number(bill.discountAmount) || 0,
      items: clonedItems,
    };

    if (mainBillId) {
      this.billSearch = bill.mainBillId?.billNumber || '';
      this.onMasterBillSelected(mainBillId, clonedItems);
    } else {
      this.billSearch = '';
      this.selectedMasterBill.set(null);
      this.linkedVendorBills.set([]);
    }

    this.showModal.set(true);
  }

  // Inline Supplier / Vendor Combobox Helpers
  get filteredVendors(): any[] {
    const q = (this.vendorSearch || '').trim().toLowerCase();
    const list = this.vendors();
    if (this.showAllVendors() || !q) return list;
    return list.filter(
      (v) =>
        (v.name || '').toLowerCase().includes(q) ||
        (v.phone || '').toLowerCase().includes(q) ||
        (v.vendorCode || '').toLowerCase().includes(q)
    );
  }

  get canCreateNewInlineVendor(): boolean {
    const q = (this.vendorSearch || '').trim();
    if (!q) return false;
    return !this.vendors().some((v) => (v.name || '').trim().toLowerCase() === q.toLowerCase());
  }

  onVendorFocus(): void {
    this.showAllVendors.set(true);
    this.showVendorDropdown.set(true);
  }

  onVendorInput(): void {
    this.showAllVendors.set(false);
    this.showVendorDropdown.set(true);
    const q = (this.vendorSearch || '').trim();
    const exact = this.vendors().find((v) => (v.name || '').trim().toLowerCase() === q.toLowerCase());
    if (exact) {
      this.formBill.vendorId = exact._id;
      this.isCreatingNewVendorInline.set(false);
    } else {
      this.formBill.vendorId = '';
      this.isCreatingNewVendorInline.set(!!q);
    }
  }

  toggleVendorDropdown(): void {
    const next = !this.showVendorDropdown();
    this.showAllVendors.set(next);
    this.showVendorDropdown.set(next);
  }

  selectVendor(v: any): void {
    this.formBill.vendorId = v._id;
    this.vendorSearch = v.name || '';
    this.isCreatingNewVendorInline.set(false);
    this.showAllVendors.set(false);
    this.showVendorDropdown.set(false);
  }

  startCreateInlineVendor(): void {
    this.formBill.vendorId = '';
    this.isCreatingNewVendorInline.set(true);
    this.showAllVendors.set(false);
    this.showVendorDropdown.set(false);
  }

  clearVendorSelection(): void {
    this.formBill.vendorId = '';
    this.vendorSearch = '';
    this.inlineVendor = { phone: '', email: '', address: '' };
    this.isCreatingNewVendorInline.set(false);
    this.showAllVendors.set(true);
    this.showVendorDropdown.set(true);
  }

  closeModal() {
    this.showModal.set(false);
    this.isEditing.set(false);
    this.editingBillId.set(null);
  }

  openQuickVendorModal() {
    this.quickVendor = {
      name: '',
      category: this.formBill.category || 'wood_board',
      phone: '',
      email: '',
      address: '',
      bankName: '',
      bankAccountName: '',
      bankAccountNumber: '',
      branch: '',
      notes: '',
    };
    this.showVendorModal.set(true);
  }

  saveQuickVendor() {
    if (!this.quickVendor.name || !this.quickVendor.name.trim()) {
      alert('Please enter Vendor / Supplier Name');
      return;
    }
    if (!isValidBdMobile(this.quickVendor.phone, true)) {
      alert(MOBILE_ERROR_MESSAGE);
      return;
    }

    const payload = {
      name: this.quickVendor.name.trim(),
      category: this.quickVendor.category || 'general_supply',
      phone: this.quickVendor.phone.trim(),
      email: (this.quickVendor.email || '').trim(),
      address: (this.quickVendor.address || '').trim(),
      bankDetails: {
        bankName: (this.quickVendor.bankName || '').trim(),
        accountName: (this.quickVendor.bankAccountName || '').trim(),
        accountNumber: (this.quickVendor.bankAccountNumber || '').trim(),
        branch: (this.quickVendor.branch || '').trim(),
      },
      notes: (this.quickVendor.notes || '').trim(),
    };

    this.commercialService.createVendor(payload).subscribe({
      next: (res: any) => {
        const created = res.data || res;
        this.loadVendors();
        if (created?._id) {
          this.formBill.vendorId = created._id;
          this.vendorSearch = created.name || payload.name;
          this.isCreatingNewVendorInline.set(false);
        }
        this.showVendorModal.set(false);
      },
      error: (err) => alert(err?.error?.message || 'Failed to save vendor'),
    });
  }

  submitVendorBill() {
    const vendorNameTrimmed = (this.vendorSearch || '').trim();
    if (!this.formBill.vendorId && !vendorNameTrimmed) {
      alert('Please select or enter a Supplier / Vendor');
      return;
    }
    if (!this.formBill.billNumber) {
      alert('Please fill in Bill Number');
      return;
    }

    const selectedItems = (this.formBill.items || []).filter((i: any) => i.isSelected !== false);
    if (selectedItems.length === 0) {
      alert('Please select at least one product line with remaining quantity to purchase.');
      return;
    }

    for (const it of selectedItems) {
      const qtyErr = this.getItemQtyError(it);
      if (qtyErr) {
        alert(`${it.description || 'Item'}: ${qtyErr}`);
        return;
      }
      const amtErr = this.getItemAmountError(it);
      if (amtErr) {
        alert(`${it.description || 'Item'}: ${amtErr}`);
        return;
      }
    }

    if (this.discountError) {
      alert(this.discountError);
      return;
    }

    if (this.totalAmountError) {
      alert(this.totalAmountError);
      return;
    }

    const cleanItems = selectedItems.map((it: any) => ({
      description: (it.description || '').trim(),
      unit: it.unit || 'pcs',
      quantity: Number(it.quantity) || 0,
      unitPrice: Number(it.unitPrice) || 0,
      amount: Number(it.amount) || 0,
      isSelected: true,
    }));

    const buildAndSaveBill = (resolvedVendorId: string) => {
      const payload = {
        ...this.formBill,
        items: cleanItems,
        vendorId: resolvedVendorId,
        totalAmount: this.formTotal,
        discountAmount: Number(this.formBill.discountAmount) || 0,
        netAmount: this.formNetAmount,
        vendorDue: this.formNetAmount,
      };

      const req$ =
        this.isEditing() && this.editingBillId()
          ? this.commercialService.updateVendorBill(this.editingBillId()!, payload)
          : this.commercialService.createVendorBill(payload);

      req$.subscribe({
        next: () => {
          this.closeModal();
          this.loadVendorBills();
        },
        error: (err) =>
          alert(
            err?.error?.message ||
              (this.isEditing() ? 'Failed to update purchase bill' : 'Failed to create purchase bill')
          ),
      });
    };

    // If newly typed supplier not yet in DB, create vendor first then save bill
    if (!this.formBill.vendorId) {
      if (!isValidBdMobile(this.inlineVendor.phone, true)) {
        alert(MOBILE_ERROR_MESSAGE);
        return;
      }

      const vendorPayload = {
        name: vendorNameTrimmed,
        category: this.formBill.category || 'general_supply',
        phone: this.inlineVendor.phone.trim(),
        email: (this.inlineVendor.email || '').trim(),
        address: (this.inlineVendor.address || '').trim(),
      };

      this.commercialService.createVendor(vendorPayload).subscribe({
        next: (res: any) => {
          const created = res.data || res;
          if (!created?._id) {
            alert('Supplier saved, but missing vendor ID');
            return;
          }
          this.loadVendors();
          buildAndSaveBill(created._id);
        },
        error: (err) => alert(err?.error?.message || 'Failed to create supplier'),
      });
      return;
    }

    buildAndSaveBill(this.formBill.vendorId);
  }

  deleteVendorBill(id: string) {
    if (confirm('Delete this vendor bill?')) {
      this.commercialService.deleteVendorBill(id).subscribe({
        next: () => this.loadVendorBills(),
        error: (err) => alert(err?.error?.message || 'Failed to delete'),
      });
    }
  }

  exportExcel() {
    const list = this.vendorBills();
    if (!list || list.length === 0) {
      alert('No vendor purchase bills to export');
      return;
    }
    const rows = list.map((vb: any) => [
      vb.billNumber || vb.billRef || '—',
      vb.date ? new Date(vb.date).toISOString().slice(0, 10) : '—',
      vb.vendorId?.name || vb.vendorName || 'Supplier',
      vb.billRef || '—',
      vb.mainBillId?.billNumber ? `${vb.mainBillId.billNumber} (${vb.mainBillId.projectName || ''})` : 'General Stock',
      vb.totalAmount || 0,
      vb.discountAmount || 0,
      vb.netAmount !== undefined ? vb.netAmount : Math.max(0, (vb.totalAmount || 0) - (vb.discountAmount || 0)),
      vb.paidAmount || 0,
      vb.vendorDue !== undefined ? vb.vendorDue : Math.max(0, (vb.totalAmount || 0) - (vb.discountAmount || 0) - (vb.paidAmount || 0)),
      vb.paymentState || 'not_paid',
    ]);
    this.exportService.exportToExcel({
      filename: 'InteriorCounsel_Vendor_Purchase_Bills',
      title: 'Material & Vendor Procurement Register',
      subtitle: 'Total Bills: ' + rows.length,
      headers: ['Bill #', 'Date', 'Supplier / Vendor', 'Vendor Ref', 'Linked Project', 'Purchase Amount (BDT)', 'Discount (BDT)', 'Net Amount (BDT)', 'Paid (BDT)', 'Vendor Due (BDT)', 'Status'],
      rows,
    });
  }

  exportPdf() {
    const list = this.vendorBills();
    if (!list || list.length === 0) {
      alert('No vendor purchase bills to export');
      return;
    }
    const rows = list.map((vb: any) => [
      vb.billNumber || vb.billRef || '—',
      vb.date ? new Date(vb.date).toISOString().slice(0, 10) : '—',
      vb.vendorId?.name || vb.vendorName || 'Supplier',
      (vb.totalAmount || 0).toLocaleString(),
      (vb.discountAmount || 0).toLocaleString(),
      (vb.netAmount !== undefined ? vb.netAmount : Math.max(0, (vb.totalAmount || 0) - (vb.discountAmount || 0))).toLocaleString(),
      (vb.paidAmount || 0).toLocaleString(),
      (vb.vendorDue !== undefined ? vb.vendorDue : Math.max(0, (vb.totalAmount || 0) - (vb.discountAmount || 0) - (vb.paidAmount || 0))).toLocaleString(),
      vb.paymentState || 'not_paid',
    ]);
    this.exportService.exportToPdf({
      filename: 'InteriorCounsel_Vendor_Purchase_Bills',
      title: 'Material & Vendor Procurement Register',
      subtitle: 'Total Purchase Invoices: ' + rows.length,
      headers: ['Bill #', 'Date', 'Supplier', 'Purchase (Tk)', 'Discount (Tk)', 'Net (Tk)', 'Paid (Tk)', 'Due (Tk)', 'Status'],
      rows,
      orientation: 'landscape',
    });
  }

}
