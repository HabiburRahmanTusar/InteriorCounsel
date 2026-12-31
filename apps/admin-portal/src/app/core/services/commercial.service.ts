import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface BillItem {
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  isSelected?: boolean;
}

export interface Bill {
  _id: string;
  billNumber: string;
  date: string;
  customerId: any;
  salespersonId: any;
  projectName: string;
  siteLocation?: string;
  items: BillItem[];
  otherCharges?: Array<{ name: string; amount: number }>;
  subtotal: number;
  discountType: 'percent' | 'fixed' | 'none';
  discountValue: number;
  discountAmount: number;
  vatPercent: number;
  vatAmount: number;
  totalAmount: number;
  transportCharge: number;
  fittingCharge: number;
  salesCommission: number;
  pattyBoxCharge: number;
  salesReturn?: number;
  directCosts: number;
  vendorTotalPurchase: number;
  billProfit: number;
  totalCashIn: number;
  customerDue: number;
  paymentState: 'not_paid' | 'partial' | 'paid';
  status: 'Draft' | 'Confirmed' | 'Completed' | 'Cancelled';
  notes?: string;
}

export interface VendorBill {
  _id: string;
  billNumber: string;
  billRef?: string;
  stockPurposeNumber?: string;
  date: string;
  vendorId: any;
  vendorName?: string;
  mainBillId?: any;
  category: string;
  items: BillItem[];
  totalAmount: number;
  discountAmount?: number;
  netAmount?: number;
  paidAmount: number;
  vendorDue: number;
  paymentState: 'not_paid' | 'partial' | 'paid';
  status: 'Draft' | 'Confirmed' | 'Paid' | 'Cancelled';
  notes?: string;
}

export interface CashInRecord {
  _id: string;
  receiptNumber: string;
  date: string;
  type: 'customer_payment' | 'investment' | 'patty_return' | 'employee_loan_return' | 'others';
  customerId?: any;
  billId?: any;
  employeeId?: any;
  amount: number;
  paymentMethod: string;
  receivedBy?: any;
  receivedByName?: string;
  notes?: string;
}

export interface CashOutRecord {
  _id: string;
  voucherNumber: string;
  date: string;
  type: string;
  expenseCategory?: string;
  amount: number;
  paymentMethod: string;
  vendorId?: any;
  vendorBillId?: any;
  billId?: any;
  employeeId?: any;
  shareholderId?: any;
  recipientName?: string;
  receivedByName?: string;
  receivedByPhone?: string;
  paidBy?: any;
  notes?: string;
}

export interface ShareholderWallet {
  _id: string;
  shareholderId: any;
  sharePercentage: number;
  totalDistributed: number;
  totalWithdrawn: number;
  currentBalance: number;
  transactions: Array<{
    date: string;
    type: 'distribution' | 'withdrawal';
    amount: number;
    month?: string;
    reference?: string;
    notes?: string;
  }>;
}

@Injectable({
  providedIn: 'root',
})
export class CommercialService {
  private http = inject(HttpClient);
  private readonly baseUrl = environment.apiBaseUrl;

  // ---------------- Bills ----------------
  getBills(params?: any): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/billing`, { params });
  }

  getBillById(id: string): Observable<any> {
    return this.getBill(id);
  }

  getBill(id: string): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/billing/${id}`);
  }

  getBillLinesForVendor(billId: string): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/billing/${billId}/lines-for-vendor`);
  }

  createBill(data: Partial<Bill>): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/billing`, data);
  }

  updateBill(id: string, data: Partial<Bill>): Observable<any> {
    return this.http.put<any>(`${this.baseUrl}/billing/${id}`, data);
  }

  deleteBill(id: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/billing/${id}`);
  }

  // ---------------- Vendor Bills ----------------
  getVendorBills(params?: any): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/vendor-bills`, { params });
  }

  getVendorBill(id: string): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/vendor-bills/${id}`);
  }

  createVendorBill(data: Partial<VendorBill>): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/vendor-bills`, data);
  }

  updateVendorBill(id: string, data: Partial<VendorBill>): Observable<any> {
    return this.http.put<any>(`${this.baseUrl}/vendor-bills/${id}`, data);
  }

  deleteVendorBill(id: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/vendor-bills/${id}`);
  }

  // ---------------- Clients & Vendors ----------------
  getClients(params?: any): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/clients`, { params });
  }

  createClient(data: any): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/clients`, data);
  }

  deleteClient(id: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/clients/${id}`);
  }

  getVendorById(id: string): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/vendors/${id}`);
  }

  getVendors(params?: any): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/vendors`, { params });
  }

  createVendor(data: any): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/vendors`, data);
  }

  deleteVendor(id: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/vendors/${id}`);
  }

  // ---------------- Cash Flow ----------------
  getCashIn(params?: any): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/cash-flow/in`, { params });
  }

  recordCashIn(data: any): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/cash-flow/in`, data);
  }

  deleteCashIn(id: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/cash-flow/in/${id}`);
  }

  getCashOut(params?: any): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/cash-flow/out`, { params });
  }

  recordCashOut(data: any): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/cash-flow/out`, data);
  }

  updateCashOut(id: string, data: any): Observable<any> {
    return this.http.put<any>(`${this.baseUrl}/cash-flow/out/${id}`, data);
  }

  deleteCashOut(id: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/cash-flow/out/${id}`);
  }

  getEmployeeLoans(params?: any): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/cash-flow/employee-loans`, { params });
  }

  // ---------------- Shareholder Wallets & Profit ----------------
  getShareholders(): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/shareholders`);
  }

  getWallet(shareholderId?: string): Observable<any> {
    const url = shareholderId
      ? `${this.baseUrl}/shareholders/wallet/${shareholderId}`
      : `${this.baseUrl}/shareholders/wallet`;
    return this.http.get<any>(url);
  }

  registerShareholder(data: any): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/shareholders`, data);
  }

  removeShareholder(shareholderId: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/shareholders/${shareholderId}`);
  }

  updateSharePercentage(shareholderId: string, sharePercentage: number): Observable<any> {
    return this.http.put<any>(`${this.baseUrl}/shareholders/percentage/${shareholderId}`, { sharePercentage });
  }

  getMonthlyProfit(fromMonth?: string, toMonth?: string): Observable<any> {
    let params = new HttpParams();
    if (fromMonth) params = params.set('fromMonth', fromMonth);
    if (toMonth) params = params.set('toMonth', toMonth);
    return this.http.get<any>(`${this.baseUrl}/shareholders/monthly-profit`, { params });
  }

  getProfitDraft(fromMonth: string, toMonth: string): Observable<any> {
    let params = new HttpParams().set('fromMonth', fromMonth).set('toMonth', toMonth);
    return this.http.get<any>(`${this.baseUrl}/shareholders/monthly-profit`, { params });
  }

  distributeProfit(payload: string | { month?: string; fromMonth?: string; toMonth?: string; distributableAmount?: number; notes?: string; reference?: string }): Observable<any> {
    const body = typeof payload === 'string' ? { month: payload } : payload;
    return this.http.post<any>(`${this.baseUrl}/shareholders/distribute-profit`, body);
  }

  getShareholderPortalSummary(shareholderId?: string): Observable<any> {
    let params = new HttpParams();
    if (shareholderId) params = params.set('shareholderId', shareholderId);
    return this.http.get<any>(`${this.baseUrl}/shareholders/portal-summary`, { params });
  }

  requestShareholderWithdrawal(payload: {
    shareholderId?: string;
    amount: number;
    paymentMethod: string;
    bankName?: string;
    chequeNumber?: string;
    notes?: string;
  }): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/shareholders/request-withdrawal`, payload);
  }

  // ---------------- Quotations ----------------
  getQuotations(params?: any): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/quotations`, { params });
  }

  getQuotation(id: string): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/quotations/${id}`);
  }

  createQuotation(data: any): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/quotations`, data);
  }

  updateQuotation(id: string, data: any): Observable<any> {
    return this.http.put<any>(`${this.baseUrl}/quotations/${id}`, data);
  }

  deleteQuotation(id: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/quotations/${id}`);
  }

  convertQuotationToBill(id: string): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/quotations/${id}/convert-to-bill`, {});
  }

  // ---------------- Supplier Discounts ----------------
  applySupplierDiscount(vendorId: string, data: any): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/vendors/${vendorId}/discounts`, data);
  }

  reverseSupplierDiscount(vendorId: string, discountId: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/vendors/${vendorId}/discounts/${discountId}`);
  }

  // ---------------- Products & Inventory ----------------
  getProducts(params?: any): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/products`, { params });
  }

  getProduct(id: string): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/products/${id}`);
  }

  createProduct(data: any): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/products`, data);
  }

  updateProduct(id: string, data: any): Observable<any> {
    return this.http.put<any>(`${this.baseUrl}/products/${id}`, data);
  }

  deleteProduct(id: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/products/${id}`);
  }

  // ---------------- Bank / Cash Transfers ----------------
  getTransfers(params?: any): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/transfers`, { params });
  }

  getTransfer(id: string): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/transfers/${id}`);
  }

  createTransfer(data: any): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/transfers`, data);
  }

  deleteTransfer(id: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/transfers/${id}`);
  }

  // ---------------- Financial Dashboard ----------------
  getFinancialSummary(period: string = 'this_month', year?: number, month?: number): Observable<any> {
    let params = new HttpParams().set('period', period);
    if (year !== undefined && year !== null) {
      params = params.set('year', String(year));
    }
    if (month !== undefined && month !== null) {
      params = params.set('month', String(month));
    }
    return this.http.get<any>(`${this.baseUrl}/financial-analytics/summary`, { params });
  }

  getDailyTopSheet(date: string): Observable<any> {
    const params = new HttpParams().set('date', date);
    return this.http.get<any>(`${this.baseUrl}/financial-analytics/topsheet`, { params });
  }

  // ---------------- Projects ----------------
  getProjects(params?: any): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/projects`, { params });
  }

  getProject(id: string): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/projects/${id}`);
  }

  createProject(data: any): Observable<any> {
    return this.http.post<any>(`${this.baseUrl}/projects`, data);
  }

  updateProject(id: string, data: any): Observable<any> {
    return this.http.put<any>(`${this.baseUrl}/projects/${id}`, data);
  }

  deleteProject(id: string): Observable<any> {
    return this.http.delete<any>(`${this.baseUrl}/projects/${id}`);
  }
}

