import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { environment } from '../../../environments/environment';

export interface SalaryStructureSnapshot {
  basic: number;
  houseRent: number;
  medical: number;
  transport: number;
  food: number;
  otherAllowance: number;
  providentFund: number;
  tax: number;
  grossSalary: number;
}

export interface SalaryStructureEmployee {
  _id: string;
  employeeId: string;
  name: string;
  email: string;
  designation?: string;
  department?: string;
  role?: string;
  status?: string;
  salary: number;
  salaryStructure?: SalaryStructureSnapshot;
  yearlyLeaveAllowance?: number;
  monthlyTargetHours?: number;
  hourlyDeductionEnabled?: boolean;
  unusedLeaveEncashmentEnabled?: boolean;
  excessLeaveDeductionEnabled?: boolean;
  attendanceDeductionDays?: number;
}

export interface SalaryOverviewRecord {
  _id: string;
  employeeId: {
    _id: string;
    employeeId: string;
    name: string;
    designation?: string;
    department?: string;
    email: string;
    salary: number;
    salaryStructure?: SalaryStructureSnapshot;
    yearlyLeaveAllowance?: number;
    monthlyTargetHours?: number;
    hourlyDeductionEnabled?: boolean;
    unusedLeaveEncashmentEnabled?: boolean;
    excessLeaveDeductionEnabled?: boolean;
  };
  month: string;
  workingDays: number;
  attendedDays: number;
  lateDays: number;
  deductedDays: number;
  approvedLeaveDays: number;
  baseSalary: number;
  dailySalary: number;
  salaryStructure?: SalaryStructureSnapshot;
  monthlyTargetHours?: number;
  workedHours?: number;
  paidLeaveCreditedHours?: number;
  effectiveHours?: number;
  shortfallHours?: number;
  hourlyRate?: number;
  hourlyDeductionAmount?: number;
  yearlyLeaveAllowance?: number;
  yearlyLeaveUsed?: number;
  dueLeaveDays?: number;
  excessLeaveDays?: number;
  excessLeaveDeductionAmount?: number;
  lateDeductionAmount?: number;
  fixedDeductionAmount?: number;
  leaveEncashmentDays?: number;
  encashmentIncluded?: boolean;
  deductionAmount: number;
  leaveEncashmentAmount: number;
  finalPayableSalary: number;
  status: 'Draft' | 'Paid';
  processedAt: string;
}

export interface DeductionLogRecord {
  _id: string;
  employeeId: {
    _id: string;
    employeeId: string;
    name: string;
    designation?: string;
  };
  category?: 'late' | 'hourly_shortfall' | 'excess_leave';
  triggerReason: string;
  deductedDays: number;
  shortfallHours?: number;
  deductedAmount: number;
  linkedAttendance: Array<{
    _id: string;
    attendanceDate: string;
    checkIn?: {
      time: string;
      status: string;
    };
  }>;
  month: string;
  timestamp: string;
}

@Injectable({ providedIn: 'root' })
export class SalaryService {
  private http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/salary`;

  getOverview(month: string): Observable<SalaryOverviewRecord[]> {
    const params = new HttpParams().set('month', month);
    return this.http.get<SalaryOverviewRecord[]>(`${this.baseUrl}/overview`, { params });
  }

  getReports(month: string): Observable<SalaryOverviewRecord[]> {
    const params = new HttpParams().set('month', month);
    return this.http.get<SalaryOverviewRecord[]>(`${this.baseUrl}/reports`, { params });
  }

  getSalaryStructures(): Observable<SalaryStructureEmployee[]> {
    return this.http.get<SalaryStructureEmployee[]>(`${this.baseUrl}/structures`);
  }

  recalculate(month: string, includeLeaveEncashment?: boolean): Observable<SalaryOverviewRecord[]> {
    const body: any = { month };
    if (includeLeaveEncashment !== undefined) {
      body.includeLeaveEncashment = includeLeaveEncashment;
    }
    return this.http.post<SalaryOverviewRecord[]>(`${this.baseUrl}/recalculate`, body);
  }

  toggleEncashment(id: string, include: boolean): Observable<SalaryOverviewRecord> {
    return this.http.post<SalaryOverviewRecord>(`${this.baseUrl}/encashment/${id}`, { include });
  }

  pay(id: string): Observable<SalaryOverviewRecord> {
    return this.http.post<SalaryOverviewRecord>(`${this.baseUrl}/pay/${id}`, {});
  }

  getDeductions(month?: string, employeeId?: string): Observable<DeductionLogRecord[]> {
    let params = new HttpParams();
    if (month) params = params.set('month', month);
    if (employeeId) params = params.set('employeeId', employeeId);

    return this.http.get<DeductionLogRecord[]>(`${this.baseUrl}/deductions`, { params });
  }
}
