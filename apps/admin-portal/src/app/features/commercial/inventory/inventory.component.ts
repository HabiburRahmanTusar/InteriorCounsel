import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CommercialService } from '../../../core/services/commercial.service';
import { ExportService } from '../../../core/services/export.service';
import { DeleteConfirmModalComponent } from '../../../shared/components/delete-confirm-modal/delete-confirm-modal.component';

@Component({
  selector: 'wfm-inventory',
  standalone: true,
  imports: [CommonModule, FormsModule, DeleteConfirmModalComponent],
  templateUrl: './inventory.component.html',
})
export class InventoryComponent implements OnInit {
  private commercialService = inject(CommercialService);
  private exportService = inject(ExportService);

  readonly products = signal<any[]>([]);
  readonly loading = signal(false);
  readonly showModal = signal(false);
  readonly isEditing = signal(false);
  readonly currentId = signal<string | null>(null);
  readonly showDetailsModal = signal(false);
  readonly detailProduct = signal<any | null>(null);
  readonly showDeleteConfirm = signal(false);
  readonly deletingProduct = signal(false);

  searchQuery = '';
  selectedCategory = 'All';
  selectedType = '';

  readonly categories = [
    'All',
    'Gypsum & Ceiling',
    'Board & Plywood',
    'Paint & Polish',
    'Glass & Mirror',
    'Hardware & Fittings',
    'Electrical & Wiring',
    'Lighting Fixtures',
    'Fabrication & Metal',
    'Labor & Services',
    'General',
  ];

  formProduct: any = {
    name: '',
    productType: 'Storable Product',
    invoicingPolicy: 'Ordered quantities',
    category: 'General',
    salesPrice: 0,
    cost: 0,
    unit: 'sft',
    stockQuantity: 0,
    minStockAlert: 5,
    internalRef: '',
    barcode: '',
    canBeSold: true,
    canBePurchased: true,
    notes: '',
  };

  ngOnInit() {
    this.loadProducts();
  }

  loadProducts() {
    this.loading.set(true);
    const params: any = {};
    if (this.searchQuery) params.search = this.searchQuery;
    if (this.selectedCategory && this.selectedCategory !== 'All') params.category = this.selectedCategory;
    if (this.selectedType) params.productType = this.selectedType;

    this.commercialService.getProducts(params).subscribe({
      next: (res) => {
        this.products.set(res.data || []);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  readonly filteredProducts = computed(() => {
    let list = this.products();
    if (this.selectedCategory && this.selectedCategory !== 'All') {
      list = list.filter((p) => p.category === this.selectedCategory);
    }
    if (this.selectedType) {
      list = list.filter((p) => p.productType === this.selectedType);
    }
    if (this.searchQuery) {
      const q = this.searchQuery.toLowerCase();
      list = list.filter(
        (p) =>
          p.name?.toLowerCase().includes(q) ||
          p.category?.toLowerCase().includes(q) ||
          p.internalRef?.toLowerCase().includes(q)
      );
    }
    return list;
  });

  readonly totalProducts = computed(() => this.products().length);
  readonly lowStockCount = computed(() =>
    this.products().filter(
      (p) => p.productType === 'Storable Product' && (p.stockQuantity || 0) <= (p.minStockAlert || 5)
    ).length
  );
  readonly totalStockValue = computed(() =>
    this.products().reduce(
      (acc, p) => acc + (p.cost || p.salesPrice || 0) * (p.stockQuantity || 0),
      0
    )
  );

  openNewModal() {
    this.isEditing.set(false);
    this.currentId.set(null);
    this.formProduct = {
      name: '',
      productType: 'Storable Product',
      invoicingPolicy: 'Ordered quantities',
      category: 'General',
      salesPrice: 0,
      cost: 0,
      unit: 'sft',
      stockQuantity: 0,
      minStockAlert: 5,
      internalRef: `PRD-${Date.now().toString().slice(-4)}`,
      barcode: '',
      canBeSold: true,
      canBePurchased: true,
      notes: '',
    };
    this.showModal.set(true);
  }

  editProduct(p: any) {
    this.isEditing.set(true);
    this.currentId.set(p._id);
    this.formProduct = { ...p };
    this.showModal.set(true);
  }

  saveProduct() {
    if (!this.formProduct.name) {
      alert('Product Name is required');
      return;
    }

    if (this.isEditing() && this.currentId()) {
      this.commercialService.updateProduct(this.currentId()!, this.formProduct).subscribe({
        next: () => {
          this.showModal.set(false);
          this.loadProducts();
        },
        error: (err) => alert(err?.error?.message || 'Failed to update product'),
      });
    } else {
      this.commercialService.createProduct(this.formProduct).subscribe({
        next: () => {
          this.showModal.set(false);
          this.loadProducts();
        },
        error: (err) => alert(err?.error?.message || 'Failed to create product'),
      });
    }
  }

  openDetailsModal(p: any) {
    if (!p) return;
    this.detailProduct.set(p);
    this.showDetailsModal.set(true);
  }

  closeDetailsModal() {
    this.showDetailsModal.set(false);
    this.detailProduct.set(null);
    this.showDeleteConfirm.set(false);
  }

  get productDeleteReminders(): string[] {
    const p = this.detailProduct();
    if (!p) return [];
    const list: string[] = [];
    if ((p.stockQuantity || 0) > 0) {
      list.push(`Current stock on hand is ${p.stockQuantity} ${p.unit || 'pcs'} (estimated stock value ৳${((p.cost || p.salesPrice || 0) * (p.stockQuantity || 0)).toLocaleString()}).`);
    }
    list.push('This item may be referenced inside existing Master Sales Bills, Quotations, or Vendor Purchase Bills.');
    return list;
  }

  openDeleteWarning() {
    if (!this.detailProduct()?._id) return;
    this.showDeleteConfirm.set(true);
  }

  confirmDeleteProduct() {
    const p = this.detailProduct();
    if (!p?._id || this.deletingProduct()) return;
    this.deletingProduct.set(true);
    this.commercialService.deleteProduct(p._id).subscribe({
      next: () => {
        this.deletingProduct.set(false);
        this.closeDetailsModal();
        this.loadProducts();
      },
      error: (err) => {
        this.deletingProduct.set(false);
        alert(err?.error?.message || 'Failed to delete product');
      },
    });
  }

  deleteProduct(id: string) {
    const found = this.products().find((x) => x._id === id);
    if (found) {
      this.openDetailsModal(found);
      this.openDeleteWarning();
      return;
    }
    this.commercialService.deleteProduct(id).subscribe({
      next: () => this.loadProducts(),
      error: (err) => alert(err?.error?.message || 'Failed to delete product'),
    });
  }

  exportExcel() {
    const list = this.filteredProducts();
    if (!list || list.length === 0) {
      alert('No inventory products to export');
      return;
    }
    const rows = list.map((p) => [
      p.internalRef || '—',
      p.name || '—',
      p.category || 'General',
      p.productType || 'Storable',
      p.stockQuantity !== undefined ? p.stockQuantity : 0,
      p.unit || 'pcs',
      p.cost || 0,
      p.salesPrice || 0,
      (p.cost || p.salesPrice || 0) * (p.stockQuantity || 0),
    ]);
    this.exportService.exportToExcel({
      filename: 'InteriorCounsel_Inventory_Stock',
      title: 'Products & Materials Inventory Stock List',
      subtitle: 'Category: ' + this.selectedCategory + ' | Total Items: ' + rows.length,
      headers: ['Ref Code', 'Product / Material Name', 'Category', 'Type', 'In Stock', 'Unit', 'Unit Cost (BDT)', 'Sales Price (BDT)', 'Total Valuation (BDT)'],
      rows,
    });
  }

  exportPdf() {
    const list = this.filteredProducts();
    if (!list || list.length === 0) {
      alert('No inventory products to export');
      return;
    }
    const rows = list.map((p) => [
      p.internalRef || '—',
      p.name || '—',
      p.category || 'General',
      (p.stockQuantity || 0) + ' ' + (p.unit || 'pcs'),
      (p.cost || 0).toLocaleString(),
      (p.salesPrice || 0).toLocaleString(),
      ((p.cost || p.salesPrice || 0) * (p.stockQuantity || 0)).toLocaleString(),
    ]);
    this.exportService.exportToPdf({
      filename: 'InteriorCounsel_Inventory_Stock',
      title: 'Materials & Products Inventory Stock',
      subtitle: 'Total Items: ' + rows.length + ' | Valuation: Tk ' + this.totalStockValue().toLocaleString(),
      headers: ['Ref', 'Product Name', 'Category', 'Stock Qty', 'Cost (Tk)', 'Price (Tk)', 'Valuation (Tk)'],
      rows,
      orientation: 'landscape',
    });
  }

}
