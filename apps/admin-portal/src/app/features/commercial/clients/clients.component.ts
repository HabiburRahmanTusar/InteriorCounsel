import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CommercialService } from '../../../core/services/commercial.service';
import { ExportService } from '../../../core/services/export.service';
import { isValidBdMobile, MOBILE_ERROR_MESSAGE } from '../../../core/utils/mobile-validation.util';
import { DeleteConfirmModalComponent } from '../../../shared/components/delete-confirm-modal/delete-confirm-modal.component';

@Component({
  selector: 'wfm-clients',
  standalone: true,
  imports: [CommonModule, FormsModule, DeleteConfirmModalComponent],
  templateUrl: './clients.component.html',
})
export class ClientsComponent implements OnInit {
  private commercialService = inject(CommercialService);
  private exportService = inject(ExportService);

  readonly clients = signal<any[]>([]);
  readonly loading = signal(false);
  readonly showModal = signal(false);
  readonly showDetailsModal = signal(false);
  readonly selectedClient = signal<any | null>(null);
  readonly showDeleteConfirm = signal(false);
  readonly deletingClient = signal(false);
  readonly mobileErrorMsg = MOBILE_ERROR_MESSAGE;

  isMobileValid(val: string, required = false): boolean {
    return isValidBdMobile(val, required);
  }

  newClient: any = {
    name: '',
    phone: '',
    email: '',
    company: '',
    address: '',
    notes: '',
  };

  ngOnInit() {
    this.loadClients();
  }

  loadClients() {
    this.loading.set(true);
    this.commercialService.getClients().subscribe({
      next: (res) => {
        this.clients.set(res.data || []);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  openCreateModal() {
    this.newClient = {
      name: '',
      phone: '',
      email: '',
      company: '',
      address: '',
      notes: '',
    };
    this.showModal.set(true);
  }

  openDetailsModal(client: any) {
    if (!client) return;
    this.selectedClient.set(client);
    this.showDetailsModal.set(true);
  }

  closeDetailsModal() {
    this.showDetailsModal.set(false);
    this.selectedClient.set(null);
    this.showDeleteConfirm.set(false);
  }

  get clientDeleteReminders(): string[] {
    const c = this.selectedClient();
    if (!c) return [];
    const list: string[] = [];
    const billed = c.totalBilled || 0;
    const paid = c.totalPaid || 0;
    const due = c.dueBalance !== undefined ? c.dueBalance : (c.totalDue || 0);
    if (billed > 0 || paid > 0) {
      list.push(`This customer has ৳${Number(billed).toLocaleString()} billed and ৳${Number(paid).toLocaleString()} paid (Due: ৳${Number(due).toLocaleString()}).`);
      list.push('Connected Master Sales Bills, Projects, Quotations, or Cash-In receipts may reference this customer.');
    }
    return list;
  }

  openDeleteWarning() {
    if (!this.selectedClient()?._id) return;
    this.showDeleteConfirm.set(true);
  }

  confirmDeleteClient() {
    const c = this.selectedClient();
    if (!c?._id || this.deletingClient()) return;
    this.deletingClient.set(true);
    this.commercialService.deleteClient(c._id).subscribe({
      next: () => {
        this.deletingClient.set(false);
        this.closeDetailsModal();
        this.loadClients();
      },
      error: (err) => {
        this.deletingClient.set(false);
        alert(err?.error?.message || 'Failed to delete client');
      },
    });
  }

  saveClient() {
    if (!this.newClient.name || !this.newClient.name.trim()) {
      alert('Client Name is required');
      return;
    }

    if (!isValidBdMobile(this.newClient.phone, true)) {
      alert(MOBILE_ERROR_MESSAGE);
      return;
    }

    const payload = {
      ...this.newClient,
      name: this.newClient.name.trim(),
      phone: this.newClient.phone.trim(),
      companyName: this.newClient.company || this.newClient.companyName || '',
    };

    this.commercialService.createClient(payload).subscribe({
      next: () => {
        this.showModal.set(false);
        this.loadClients();
      },
      error: (err) => alert(err?.error?.message || 'Failed to save client'),
    });
  }

  exportExcel() {
    const list = this.clients();
    if (!list || list.length === 0) {
      alert('No clients to export');
      return;
    }
    const rows = list.map((c) => [
      c.name || '—',
      c.phone || '—',
      c.email || '—',
      c.companyName || c.company || 'Individual',
      c.address || '—',
      c.totalBilled || 0,
      c.totalPaid || 0,
      c.outstandingDue || (c.totalBilled - (c.totalPaid || 0)) || 0,
    ]);
    this.exportService.exportToExcel({
      filename: 'InteriorCounsel_Clients_Directory',
      title: 'Customers & Clients Register',
      subtitle: `Total Clients: ${rows.length}`,
      headers: ['Client Name', 'Phone', 'Email', 'Company', 'Address', 'Total Billed (BDT)', 'Total Paid (BDT)', 'Outstanding Due (BDT)'],
      rows,
    });
  }

  exportPdf() {
    const list = this.clients();
    if (!list || list.length === 0) {
      alert('No clients to export');
      return;
    }
    const rows = list.map((c) => [
      c.name || '—',
      c.phone || '—',
      c.companyName || c.company || 'Individual',
      (c.totalBilled || 0).toLocaleString(),
      (c.totalPaid || 0).toLocaleString(),
      ((c.totalBilled || 0) - (c.totalPaid || 0)).toLocaleString(),
    ]);
    this.exportService.exportToPdf({
      filename: 'InteriorCounsel_Clients_Directory',
      title: 'Interior Counsel — Customers CRM Directory',
      subtitle: `Total Active Clients: ${rows.length}`,
      headers: ['Client Name', 'Phone', 'Company', 'Billed (Tk)', 'Paid (Tk)', 'Due (Tk)'],
      rows,
      orientation: 'landscape',
    });
  }
}
