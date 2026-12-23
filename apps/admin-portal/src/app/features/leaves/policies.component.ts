import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AdminPolicyService, LeavePolicy, EmployeeType } from '../../core/services/admin-policy.service';
import { LeavePolicyFormComponent } from './policy-form.component';
import { DeleteConfirmModalComponent } from '../../shared/components/delete-confirm-modal/delete-confirm-modal.component';

@Component({
  selector: 'app-leave-policies',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, LeavePolicyFormComponent, DeleteConfirmModalComponent],
  templateUrl: './policies.component.html',
})
export class LeavePoliciesComponent implements OnInit {
  private policyService = inject(AdminPolicyService);
  
  policies = signal<LeavePolicy[]>([]);
  loading = signal(false);
  syncing = signal(false);
  yearFilter = signal(new Date().getFullYear());

  isModalOpen = signal(false);
  selectedPolicyId = signal<string | null>(null);
  isViewOnly = signal(false);
  yearOptions = signal<number[]>([]);
  detailPolicy = signal<LeavePolicy | null>(null);
  showDeleteConfirm = signal(false);
  deletingPolicy = signal(false);

  // Add Leave Type Modal
  showLeaveTypeModal = signal(false);
  savingLeaveType = signal(false);
  newLeaveType = { name: '', code: '', isPaid: true, deductsFromBalance: true };

  ngOnInit() {
    const currentYear = new Date().getFullYear();
    const startYear = currentYear - 3;
    const years = [];
    for (let i = 0; i < 6; i++) {
      years.push(startYear + i);
    }
    this.yearOptions.set(years);
    this.loadPolicies();
  }

  loadPolicies() {
    this.loading.set(true);
    this.policyService.getPolicies({ year: this.yearFilter() }).subscribe({
      next: (data) => {
        this.policies.set(data);
        this.loading.set(false);
      },
      error: () => this.loading.set(false)
    });
  }

  getEmployeeTypeNames(employeeTypes: EmployeeType[] | string[]): string {
    if (!employeeTypes || employeeTypes.length === 0) return 'None';
    if (typeof employeeTypes[0] === 'string') return `${employeeTypes.length} types selected`;
    return (employeeTypes as EmployeeType[]).map(et => et.label).join(', ');
  }

  getAllocationName(alloc: any): string {
    if (!alloc) return 'Leave';
    if (typeof alloc.leaveType === 'object' && alloc.leaveType) {
      return alloc.leaveType.name || alloc.leaveType.code || 'Leave';
    }
    return alloc.leaveType || 'Leave';
  }

  activatePolicy(id: string | undefined) {
    if (!id) return;
    if (confirm('Are you sure you want to activate this policy? This will make it immutable and start applying it to users.')) {
      this.policyService.activatePolicy(id).subscribe(() => this.loadPolicies());
    }
  }

  archivePolicy(id: string | undefined) {
    if (!id) return;
    if (confirm('Are you sure you want to archive this policy?')) {
      this.policyService.archivePolicy(id).subscribe(() => this.loadPolicies());
    }
  }

  openDetailsModal(policy: LeavePolicy) {
    this.detailPolicy.set(policy);
  }

  closeDetailsModal() {
    this.detailPolicy.set(null);
    this.showDeleteConfirm.set(false);
  }

  get policyDeleteReminders(): string[] {
    const p = this.detailPolicy();
    if (!p) return [];
    const list = [`This leave policy (${p.status}) contains ${p.leaveAllocations?.length || 0} leave type allocation(s).`];
    if (p.status === 'Active') {
      list.push('This policy is currently ACTIVE and governs connected employee leave balances and accruals.');
    }
    return list;
  }

  openDeleteWarning() {
    if (!this.detailPolicy()?._id) return;
    this.showDeleteConfirm.set(true);
  }

  confirmDeletePolicy() {
    const p = this.detailPolicy();
    if (!p?._id || this.deletingPolicy()) return;
    this.deletingPolicy.set(true);
    this.policyService.deletePolicy(p._id).subscribe({
      next: () => {
        this.deletingPolicy.set(false);
        this.closeDetailsModal();
        this.loadPolicies();
      },
      error: (err) => {
        this.deletingPolicy.set(false);
        alert('Error deleting policy: ' + (err.error?.message || 'Unknown error'));
      },
    });
  }

  deletePolicy(id: string | undefined) {
    if (!id) return;
    const found = this.policies().find((x) => x._id === id);
    if (found) {
      this.openDetailsModal(found);
      this.openDeleteWarning();
      return;
    }
  }

  syncBalances() {
    if (confirm(`Are you sure you want to re-sync all balances for ${this.yearFilter()}? This may take a moment.`)) {
      this.syncing.set(true);
      this.policyService.syncBalancesBulk(this.yearFilter()).subscribe({
        next: (res) => {
          alert(`Successfully synced balances for ${res.count} employees.`);
          this.syncing.set(false);
        },
        error: (err) => {
          alert('Error syncing balances: ' + (err.error?.message || 'Unknown error'));
          this.syncing.set(false);
        }
      });
    }
  }

  openCreateModal() {
    this.selectedPolicyId.set('new');
    this.isViewOnly.set(false);
    this.isModalOpen.set(true);
  }

  openEditModal(id: string | undefined) {
    if (!id) return;
    this.selectedPolicyId.set(id);
    this.isViewOnly.set(false);
    this.isModalOpen.set(true);
  }

  openViewModal(id: string | undefined) {
    if (!id) return;
    this.selectedPolicyId.set(id);
    this.isViewOnly.set(true);
    this.isModalOpen.set(true);
  }

  closeModal() {
    this.isModalOpen.set(false);
    this.selectedPolicyId.set(null);
  }

  onModalSaved() {
    this.closeModal();
    this.loadPolicies();
  }

  openLeaveTypeModal() {
    this.newLeaveType = { name: '', code: '', isPaid: true, deductsFromBalance: true };
    this.showLeaveTypeModal.set(true);
  }

  closeLeaveTypeModal() {
    this.showLeaveTypeModal.set(false);
  }

  saveLeaveType() {
    if (!this.newLeaveType.name.trim() || !this.newLeaveType.code.trim()) {
      alert('Leave type name and code are required');
      return;
    }
    this.savingLeaveType.set(true);
    this.policyService
      .createLeaveType({
        name: this.newLeaveType.name.trim(),
        code: this.newLeaveType.code.trim().toLowerCase(),
        isPaid: this.newLeaveType.isPaid,
        deductsFromBalance: this.newLeaveType.deductsFromBalance,
        isActive: true,
      })
      .subscribe({
        next: () => {
          this.savingLeaveType.set(false);
          this.closeLeaveTypeModal();
          alert('Custom leave type created successfully.');
        },
        error: (err) => {
          this.savingLeaveType.set(false);
          alert('Error creating leave type: ' + (err.error?.message || 'Unknown error'));
        },
      });
  }
}
