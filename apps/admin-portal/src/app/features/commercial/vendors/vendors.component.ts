import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ToastrService } from 'ngx-toastr';
import { CommercialService } from '../../../core/services/commercial.service';
import { ExportService } from '../../../core/services/export.service';
import { isValidBdMobile, MOBILE_ERROR_MESSAGE } from '../../../core/utils/mobile-validation.util';
import { DeleteConfirmModalComponent } from '../../../shared/components/delete-confirm-modal/delete-confirm-modal.component';

@Component({
  selector: 'wfm-vendors',
  standalone: true,
  imports: [CommonModule, FormsModule, DeleteConfirmModalComponent],
  templateUrl: './vendors.component.html',
})
export class VendorsComponent implements OnInit {
  private commercialService = inject(CommercialService);
  private exportService = inject(ExportService);
  private toastr = inject(ToastrService);

  readonly vendors = signal<any[]>([]);
  readonly vendorBills = signal<any[]>([]);
  readonly masterBills = signal<any[]>([]);
  readonly selectedMasterBill = signal<any | null>(null);
  readonly loading = signal(false);

  // Modals
  readonly showModal = signal(false);
  readonly showDiscountModal = signal(false);
  readonly showHistoryModal = signal(false);
  readonly showDetailsModal = signal(false);
  readonly selectedVendorDetails = signal<any | null>(null);
  readonly loadingDetails = signal(false);
  readonly showDeleteConfirm = signal(false);
  readonly deletingVendor = signal(false);
  readonly activeVendor = signal<any | null>(null);
  readonly mobileErrorMsg = MOBILE_ERROR_MESSAGE;

  isMobileValid(val: string, required = false): boolean {
    return isValidBdMobile(val, required);
  }

  // Vendor Mode: user can register new vendor OR select existing vendor
  vendorMode: 'new' | 'existing' = 'new';
  selectedExistingVendorId = '';
  selectedMasterBillId = '';

  // Master Bill Line Items & Search
  readonly matchingBills = signal<any[]>([]);
  billSearch = '';
  billItems: any[] = [];
  billRef = '';

  // New Vendor Form
  newVendor: any = {
    name: '',
    category: 'wood_board',
    phone: '',
    email: '',
    bankAccountName: '',
    bankAccountNumber: '',
    bankName: '',
    notes: '',
  };

  // Supplier Discount Form (Menu_RBAC Design)
  discountForm: any = {
    vendorBillId: '',
    type: 'Fixed',
    value: 0,
    date: new Date().toISOString().slice(0, 10),
    note: '',
  };

  ngOnInit() {
    this.loadVendors();
    this.loadMasterBills();
  }

  loadVendors() {
    this.loading.set(true);
    this.commercialService.getVendors().subscribe({
      next: (res) => {
        this.vendors.set(res.data || []);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  loadMasterBills() {
    this.commercialService.getBills().subscribe({
      next: (res) => {
        this.masterBills.set(res.data || []);
      },
    });
  }

  getVendorNetPurchased(v: any): number {
    if (!v) return 0;
    const gross = Number(v.grossPurchased !== undefined ? v.grossPurchased : v.totalPurchased) || 0;
    const discount = Number(v.totalDiscountReceived) || 0;
    if (v.grossPurchased !== undefined) {
      return Number(Math.max(0, gross - discount).toFixed(2));
    }
    // If totalPurchased was already net: (gross - totalPaid == dueBalance)
    if (v.dueBalance !== undefined && Math.abs(gross - (v.totalPaid || 0) - v.dueBalance) < 0.01) {
      return gross;
    }
    return Number(Math.max(0, gross - discount).toFixed(2));
  }

  openCreateModal() {
    this.newVendor = {
      name: '',
      category: 'wood_board',
      contactPerson: '',
      phone: '',
      email: '',
      address: '',
      tradeLicense: '',
      bankName: '',
      bankAccountName: '',
      bankAccountNumber: '',
      branch: '',
      notes: '',
    };
    this.showModal.set(true);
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

    // If exact match on billNumber (e.g. A748), immediately select and link!
    const exact = this.masterBills().find((b) => (b.billNumber || '').toLowerCase() === term);
    if (exact) {
      this.selectMasterBill(exact);
    }
  }

  selectMasterBill(bill: any): void {
    this.matchingBills.set([]);
    this.billSearch = bill.billNumber;
    this.selectedMasterBillId = bill._id;
    this.onMasterBillSelected(bill._id);
  }

  clearMasterBill(): void {
    this.billSearch = '';
    this.matchingBills.set([]);
    this.selectedMasterBillId = '';
    this.onMasterBillSelected('');
  }

  onMasterBillSelected(billId: string) {
    this.selectedMasterBillId = billId;
    if (!billId) {
      this.selectedMasterBill.set(null);
      this.billItems = [];
      this.billSearch = '';
      this.matchingBills.set([]);
      return;
    }

    const bill = this.masterBills().find((b) => b._id === billId);
    this.selectedMasterBill.set(bill || null);
    if (bill && !this.billSearch) {
      this.billSearch = bill.billNumber;
    }
    this.matchingBills.set([]);

    this.commercialService.getBillLinesForVendor(billId).subscribe({
      next: (res) => {
        const raw = res.data || bill?.items || [];
        this.billItems = raw.map((it: any) => ({
          description: it.description || '',
          unit: it.unit || 'pcs',
          quantity: it.quantity || 1,
          unitPrice: it.unitPrice || 0,
          amount: Number(((it.quantity || 1) * (it.unitPrice || 0)).toFixed(2)),
          isSelected: true,
        }));
      },
      error: () => {
        const raw = bill?.items || [];
        this.billItems = raw.map((it: any) => ({
          description: it.description || '',
          unit: it.unit || 'pcs',
          quantity: it.quantity || 1,
          unitPrice: it.unitPrice || 0,
          amount: Number(((it.quantity || 1) * (it.unitPrice || 0)).toFixed(2)),
          isSelected: true,
        }));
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

  getCustomerName(bill: any): string {
    if (!bill) return 'General Client';
    if (bill.customerId && typeof bill.customerId === 'object') {
      return bill.customerId.name || bill.customerId.companyName || 'General Client';
    }
    return bill.customerName || 'General Client';
  }

  addItem() {
    this.billItems.push({
      description: '',
      unit: 'pcs',
      quantity: 1,
      unitPrice: 0,
      amount: 0,
      isSelected: true,
    });
  }

  removeItem(index: number) {
    this.billItems.splice(index, 1);
  }

  calculateItemAmount(item: any) {
    item.amount = Number(((item.quantity || 0) * (item.unitPrice || 0)).toFixed(2));
  }

  get formItemsTotal(): number {
    return (this.billItems || [])
      .filter((i) => i.isSelected !== false)
      .reduce((acc, it) => acc + (it.amount || 0), 0);
  }

  get selectedItemsCount(): number {
    return (this.billItems || []).filter((i) => i.isSelected !== false).length;
  }

  saveVendor() {
    if (!this.newVendor.name || !this.newVendor.name.trim()) {
      this.toastr.warning('Please enter Vendor / Supplier Name', 'Warning');
      return;
    }
    if (!isValidBdMobile(this.newVendor.phone, true)) {
      this.toastr.warning(MOBILE_ERROR_MESSAGE, 'Invalid Contact Number');
      return;
    }

    const payload = {
      name: this.newVendor.name.trim(),
      category: this.newVendor.category || 'general_supply',
      contactPerson: (this.newVendor.contactPerson || '').trim(),
      phone: this.newVendor.phone.trim(),
      email: (this.newVendor.email || '').trim(),
      address: (this.newVendor.address || '').trim(),
      tradeLicense: (this.newVendor.tradeLicense || '').trim(),
      bankDetails: {
        bankName: (this.newVendor.bankName || '').trim(),
        accountName: (this.newVendor.bankAccountName || '').trim(),
        accountNumber: (this.newVendor.bankAccountNumber || '').trim(),
        branch: (this.newVendor.branch || '').trim(),
      },
      notes: (this.newVendor.notes || '').trim(),
    };

    this.commercialService.createVendor(payload).subscribe({
      next: () => {
        this.toastr.success(`Supplier "${payload.name}" saved successfully`, 'Success');
        this.showModal.set(false);
        this.loadVendors();
      },
      error: (err) => {
        console.error(err);
        this.toastr.error(err?.error?.message || 'Failed to save vendor', 'Error');
      },
    });
  }

  saveVendorAndProcurement() {
    this.saveVendor();
  }

  private createProcurementBill(vendorId: string, category: string) {
    const selectedItems = this.billItems.filter((i) => i.isSelected !== false);
    const billData: any = {
      vendorId,
      billNumber: `VB-${Date.now().toString().slice(-6)}`,
      mainBillId: this.selectedMasterBill()?._id || undefined,
      billRef: this.billRef || `REF-${Date.now().toString().slice(-4)}`,
      category: category || 'wood_board',
      items: selectedItems.length > 0 ? selectedItems : this.billItems,
      status: 'Confirmed',
    };

    this.commercialService.createVendorBill(billData).subscribe({
      next: () => {
        this.toastr.success('Material purchase bill linked and saved successfully', 'Success');
        this.showModal.set(false);
        this.loadVendors();
      },
      error: (err) => {
        console.error(err);
        this.toastr.error(err?.error?.message || 'Failed to create vendor bill', 'Error');
      },
    });
  }

  // --- Supplier Discount Handling (Odoo & Menu_RBAC Engine) ---
  openDetailsModal(vendor: any) {
    this.selectedVendorDetails.set(vendor);
    this.showDetailsModal.set(true);
    if (vendor?._id) {
      this.loadingDetails.set(true);
      this.commercialService.getVendorById(vendor._id).subscribe({
        next: (res: any) => {
          this.loadingDetails.set(false);
          const data = res.data || res;
          if (data?.vendor) {
            this.selectedVendorDetails.set({
              ...data.vendor,
              vendorBills: data.vendorBills || [],
              recentPayments: data.recentPayments || [],
            });
          }
        },
        error: () => this.loadingDetails.set(false),
      });
    }
  }

  closeDetailsModal() {
    this.showDetailsModal.set(false);
    this.selectedVendorDetails.set(null);
    this.showDeleteConfirm.set(false);
  }

  get vendorDeleteReminders(): string[] {
    const v = this.selectedVendorDetails();
    if (!v) return [];
    const list: string[] = [];
    const billsCount = v.vendorBills?.length || 0;
    const paid = v.totalPaid || 0;
    const purchased = this.getVendorNetPurchased(v);
    if (billsCount > 0 || purchased > 0) {
      list.push(`This supplier has ${billsCount} linked purchase bill(s) totaling ৳${purchased.toLocaleString()} and ৳${Number(paid).toLocaleString()} paid.`);
    }
    if ((v.discounts || []).length > 0) {
      list.push(`${v.discounts.length} supplier discount record(s) are associated with this vendor.`);
    }
    return list;
  }

  openDeleteWarning() {
    if (!this.selectedVendorDetails()?._id) return;
    this.showDeleteConfirm.set(true);
  }

  confirmDeleteVendor() {
    const v = this.selectedVendorDetails();
    const id = v?._id || v?.id;
    if (!id || this.deletingVendor()) return;
    this.deletingVendor.set(true);
    this.commercialService.deleteVendor(id).subscribe({
      next: () => {
        this.deletingVendor.set(false);
        this.closeDetailsModal();
        this.toastr.success(`Supplier "${v.name}" deleted`, 'Deleted');
        this.loadVendors();
      },
      error: (err) => {
        this.deletingVendor.set(false);
        this.toastr.error(err?.error?.message || 'Failed to delete supplier', 'Error');
      },
    });
  }

  openDiscountModal(vendor: any) {
    this.activeVendor.set(vendor);
    const vendorId = vendor._id || vendor.id;

    // Fetch confirmed bills for this vendor to give discount against
    this.commercialService.getVendorBills({ vendorId }).subscribe({
      next: (res) => {
        const bills = res.data || [];
        this.vendorBills.set(bills);
        this.discountForm = {
          vendorBillId: bills[0]?._id || '',
          type: 'Fixed',
          value: 0,
          date: new Date().toISOString().slice(0, 10),
          note: 'Supplier discount agreed on procurement',
        };
        this.showDiscountModal.set(true);
      },
    });
  }

  get selectedVendorBill(): any | null {
    return this.vendorBills().find((b) => b._id === this.discountForm.vendorBillId) || null;
  }

  get calculatedDiscountAmount(): number {
    const bill = this.selectedVendorBill;
    if (!bill) return 0;
    if (this.discountForm.type === 'Percent') {
      return Number(((bill.totalAmount * (this.discountForm.value || 0)) / 100).toFixed(2));
    }
    return Number((this.discountForm.value || 0).toFixed(2));
  }

  get remainingNetPurchase(): number {
    const bill = this.selectedVendorBill;
    if (!bill) return 0;
    const currentNet = Math.max(0, (bill.totalAmount || 0) - (bill.discountAmount || 0));
    return Math.max(0, currentNet - this.calculatedDiscountAmount);
  }

  applyDiscount() {
    if (!this.discountForm.vendorBillId) {
      this.toastr.warning('Please select a supplier bill / invoice', 'Warning');
      return;
    }

    if (this.calculatedDiscountAmount <= 0) {
      this.toastr.warning('Please enter a valid discount value', 'Warning');
      return;
    }

    const vendorId = this.activeVendor()._id || this.activeVendor().id;
    const payload = {
      vendorBillId: this.discountForm.vendorBillId,
      billNo: this.selectedVendorBill?.billNumber,
      supplierRef: this.selectedVendorBill?.billRef,
      type: this.discountForm.type,
      value: this.discountForm.value,
      date: this.discountForm.date,
      note: this.discountForm.note,
    };

    this.commercialService.applySupplierDiscount(vendorId, payload).subscribe({
      next: () => {
        this.toastr.success('Supplier discount applied successfully!', 'Success');
        this.showDiscountModal.set(false);
        this.loadVendors();
      },
      error: (err) => {
        this.toastr.error(err?.error?.message || 'Failed to apply supplier discount', 'Error');
      },
    });
  }

  openHistory(vendor: any) {
    this.activeVendor.set(vendor);
    this.showHistoryModal.set(true);
  }

  reverseDiscount(discountId: string) {
    if (!confirm('Are you sure you want to reverse this supplier discount? The purchase payable will go back up.')) {
      return;
    }

    const vendorId = this.activeVendor()._id || this.activeVendor().id;
    this.commercialService.reverseSupplierDiscount(vendorId, discountId).subscribe({
      next: () => {
        this.toastr.success('Discount reversed successfully', 'Success');
        this.showHistoryModal.set(false);
        this.loadVendors();
      },
      error: (err) => {
        this.toastr.error(err?.error?.message || 'Failed to reverse discount', 'Error');
      },
    });
  }

  exportExcel() {
    const list = this.vendors();
    if (!list || list.length === 0) {
      this.toastr.warning('No vendors to export');
      return;
    }
    const rows = list.map((v) => [
      v.name || '—',
      v.phone || '—',
      this.getVendorNetPurchased(v),
      v.totalPaid || 0,
      v.dueBalance !== undefined ? v.dueBalance : (v.outstandingDue || 0),
    ]);
    this.exportService.exportToExcel({
      filename: 'InteriorCounsel_Suppliers_Directory',
      title: 'Suppliers & Vendors Directory',
      subtitle: 'Total Suppliers: ' + rows.length,
      headers: ['Supplier Name', 'Contact Phone', 'Total Purchased (BDT)', 'Total Payment (BDT)', 'Outstanding Due (BDT)'],
      rows,
    });
    this.toastr.success('Suppliers directory exported to Excel');
  }

  exportPdf() {
    const list = this.vendors();
    if (!list || list.length === 0) {
      this.toastr.warning('No vendors to export');
      return;
    }
    const rows = list.map((v) => [
      v.name || '—',
      v.phone || '—',
      this.getVendorNetPurchased(v).toLocaleString(),
      (v.totalPaid || 0).toLocaleString(),
      (v.dueBalance !== undefined ? v.dueBalance : (v.outstandingDue || 0)).toLocaleString(),
    ]);
    this.exportService.exportToPdf({
      filename: 'InteriorCounsel_Suppliers_Directory',
      title: 'Suppliers Directory',
      subtitle: 'Total Registered Suppliers: ' + rows.length,
      headers: ['Supplier Name', 'Contact', 'Total Purchased (Tk)', 'Total Payment (Tk)', 'Outstanding Due (Tk)'],
      rows,
      orientation: 'landscape',
    });
    this.toastr.success('Suppliers directory exported to PDF');
  }

}
