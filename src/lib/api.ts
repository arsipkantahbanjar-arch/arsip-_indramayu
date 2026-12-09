import { auth } from './firebase.ts';
import * as fs from './firestoreService.ts';
import type { AuthUser } from '../types/sipar.ts';

async function requireCurrentUser(): Promise<AuthUser> {
  const fbUser = auth.currentUser;
  if (!fbUser) {
    throw new Error('Sesi telah berakhir. Silakan masuk kembali dengan Google.');
  }
  const profile = await fs.getUserProfile(fbUser.uid);
  if (!profile || !profile.isActive) {
    throw new Error('Profil pengguna tidak ditemukan atau sedang dinonaktifkan.');
  }
  return profile;
}

function parseUrl(url: string) {
  const parsed = new URL(url, window.location.origin);
  const params: Record<string, string | undefined> = {};
  parsed.searchParams.forEach((value, key) => {
    params[key] = value;
  });
  return { pathname: parsed.pathname, params };
}

function parseJsonBody(body: BodyInit | null | undefined): Record<string, any> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      return JSON.parse(body) as Record<string, any>;
    } catch {
      return {};
    }
  }
  return {};
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const { pathname, params } = parseUrl(url);

  // Public verification endpoint (QR scan)
  const verifyMatch = pathname.match(/^\/api\/loans\/verify\/([^/]+)$/);
  if (method === 'GET' && verifyMatch) {
    return (await fs.verifyDocumentToken(decodeURIComponent(verifyMatch[1]))) as T;
  }

  const actor = await requireCurrentUser();

  // Dashboard & Notifications
  if (method === 'GET' && pathname === '/api/dashboard/stats') {
    return (await fs.getDashboardStats(actor)) as T;
  }
  if (method === 'GET' && pathname === '/api/dashboard/notifications') {
    return { notifications: await fs.listNotifications(actor.id) } as T;
  }
  const notifMatch = pathname.match(/^\/api\/dashboard\/notifications\/([^/]+)\/read$/);
  if (method === 'PATCH' && notifMatch) {
    await fs.markNotificationRead(actor.id, decodeURIComponent(notifMatch[1]));
    return { success: true } as T;
  }

  // Categories & Archives
  if (method === 'GET' && pathname === '/api/archives/categories') {
    return { categories: await fs.listCategories() } as T;
  }
  if (method === 'POST' && pathname === '/api/archives/categories') {
    const body = parseJsonBody(options.body);
    const category = await fs.createCategory(actor, body as Parameters<typeof fs.createCategory>[1]);
    return { category } as T;
  }
  const catMatch = pathname.match(/^\/api\/archives\/categories\/([^/]+)$/);
  if (method === 'PATCH' && catMatch) {
    const body = parseJsonBody(options.body);
    const category = await fs.updateCategory(
      decodeURIComponent(catMatch[1]),
      body as Parameters<typeof fs.updateCategory>[1]
    );
    return { category } as T;
  }

  if (method === 'POST' && pathname === '/api/archives/import/excel') {
    if (!(options.body instanceof FormData)) {
      throw new Error('File Excel wajib dikirimkan.');
    }
    const file = options.body.get('file');
    if (!(file instanceof File)) {
      throw new Error('File Excel tidak valid.');
    }
    return (await fs.importArchivesExcel(actor, file)) as T;
  }

  if (method === 'POST' && pathname === '/api/archives/bulk-delete') {
    const body = parseJsonBody(options.body);
    return (await fs.bulkDeleteArchives(actor, Array.isArray(body.ids) ? body.ids : [])) as T;
  }

  if (method === 'GET' && pathname === '/api/archives') {
    return (await fs.listArchives(params)) as T;
  }
  if (method === 'POST' && pathname === '/api/archives') {
    const body = parseJsonBody(options.body);
    return (await fs.createArchive(actor, body as fs.ArchiveInputPayload)) as T;
  }

  const archiveMatch = pathname.match(/^\/api\/archives\/([^/]+)$/);
  if (archiveMatch) {
    const archiveId = decodeURIComponent(archiveMatch[1]);
    if (method === 'GET') {
      return (await fs.getArchiveDetail(archiveId)) as T;
    }
    if (method === 'PATCH') {
      const body = parseJsonBody(options.body);
      return (await fs.updateArchive(
        actor,
        archiveId,
        body as Partial<fs.ArchiveInputPayload>
      )) as T;
    }
    if (method === 'DELETE') {
      return (await fs.deleteArchive(actor, archiveId)) as T;
    }
  }

  // Returns
  if (method === 'GET' && pathname === '/api/loans/returns/pending') {
    return (await fs.listPendingReturns()) as T;
  }
  if (method === 'GET' && pathname === '/api/loans/returns/history') {
    return (await fs.listCompletedReturns()) as T;
  }
  const returnConfirmMatch = pathname.match(/^\/api\/loans\/returns\/([^/]+)\/confirm$/);
  if (method === 'POST' && returnConfirmMatch) {
    const body = parseJsonBody(options.body);
    return (await fs.confirmReturn(
      actor,
      decodeURIComponent(returnConfirmMatch[1]),
      body as Parameters<typeof fs.confirmReturn>[2]
    )) as T;
  }

  // Loan workflow actions
  const reviseDocMatch = pathname.match(/^\/api\/loans\/([^/]+)\/documents\/revise$/);
  if (method === 'POST' && reviseDocMatch) {
    const body = parseJsonBody(options.body);
    return (await fs.reviseLoanDocument(
      actor,
      decodeURIComponent(reviseDocMatch[1]),
      String(body.reason || '')
    )) as T;
  }

  const loanActionMatch = pathname.match(
    /^\/api\/loans\/([^/]+)\/(approve|reject|handover|return-request)$/
  );
  if (method === 'POST' && loanActionMatch) {
    const loanId = decodeURIComponent(loanActionMatch[1]);
    const action = loanActionMatch[2];
    const body = parseJsonBody(options.body);
    if (action === 'approve') {
      return (await fs.approveLoan(actor, loanId, String(body.notes || ''))) as T;
    }
    if (action === 'reject') {
      return (await fs.rejectLoan(actor, loanId, String(body.reason || ''))) as T;
    }
    if (action === 'handover') {
      return (await fs.handoverLoan(actor, loanId, String(body.notes || ''))) as T;
    }
    if (action === 'return-request') {
      return (await fs.requestReturn(
        actor,
        loanId,
        body as Parameters<typeof fs.requestReturn>[2]
      )) as T;
    }
  }

  if (method === 'POST' && pathname === '/api/loans/bulk-delete') {
    const body = parseJsonBody(options.body);
    return (await fs.bulkDeleteLoanLogs(actor, Array.isArray(body.ids) ? body.ids : [])) as T;
  }

  if (method === 'GET' && pathname === '/api/loans') {
    return (await fs.listLoans(actor, params.status || 'ALL')) as T;
  }
  if (method === 'POST' && pathname === '/api/loans') {
    const body = parseJsonBody(options.body);
    return (await fs.createLoan(actor, body as Parameters<typeof fs.createLoan>[1])) as T;
  }

  const loanMatch = pathname.match(/^\/api\/loans\/([^/]+)$/);
  if (loanMatch) {
    const loanId = decodeURIComponent(loanMatch[1]);
    if (method === 'GET') {
      return (await fs.getLoanDetail(actor, loanId)) as T;
    }
    if (method === 'PATCH') {
      const body = parseJsonBody(options.body);
      return (await fs.updateLoanDraft(
        actor,
        loanId,
        body as Parameters<typeof fs.updateLoanDraft>[2]
      )) as T;
    }
    if (method === 'DELETE') {
      return (await fs.deleteLoanLog(actor, loanId)) as T;
    }
  }

  // Reports
  if (method === 'GET' && pathname === '/api/reports') {
    return (await fs.buildReport(params)) as T;
  }

  // Users
  if (method === 'GET' && pathname === '/api/users') {
    return { users: await fs.listUsers() } as T;
  }
  const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
  if (userMatch) {
    const targetUserId = decodeURIComponent(userMatch[1]);
    if (method === 'PATCH') {
      const body = parseJsonBody(options.body);
      const user = await fs.updateUserByAdmin(
        actor,
        targetUserId,
        body as Parameters<typeof fs.updateUserByAdmin>[2]
      );
      return { user } as T;
    }
    if (method === 'DELETE') {
      await fs.deleteUserByAdmin(actor, targetUserId);
      return { success: true } as T;
    }
  }

  // Admin System
  if (method === 'GET' && pathname === '/api/admin/audit-logs') {
    return (await fs.listAuditLogs({
      page: params.page ? Number(params.page) : 1,
      limit: params.limit ? Number(params.limit) : 25,
      action: params.action,
      search: params.search,
    })) as T;
  }
  if (method === 'GET' && pathname === '/api/admin/settings') {
    return (await fs.getAdminSystemStatus()) as T;
  }
  if (method === 'PATCH' && pathname === '/api/admin/settings') {
    const body = parseJsonBody(options.body);
    const settings = await fs.updateOfficeSettings(
      actor,
      body as Parameters<typeof fs.updateOfficeSettings>[1]
    );
    return { settings } as T;
  }
  if (method === 'POST' && pathname === '/api/admin/demo/seed') {
    return (await fs.seedDemoData(actor)) as T;
  }
  if (method === 'POST' && pathname === '/api/admin/demo/clear') {
    return (await fs.clearDemoData(actor)) as T;
  }

  throw new Error(`Operasi API tidak dikenali: ${method} ${pathname}`);
}

export async function apiDownloadBlob(url: string): Promise<Blob> {
  const { pathname, params } = parseUrl(url);
  const actor = await requireCurrentUser();

  if (pathname === '/api/archives/template/excel') {
    return await fs.downloadExcelTemplateBlob();
  }

  const archiveExportMatch = pathname.match(/^\/api\/archives\/export\/(excel|pdf)$/);
  if (archiveExportMatch) {
    return await fs.exportArchivesBlob(
      archiveExportMatch[1] as 'excel' | 'pdf',
      params
    );
  }

  const reportExportMatch = pathname.match(/^\/api\/reports\/export\/(excel|pdf)$/);
  if (reportExportMatch) {
    return await fs.exportReportBlob(
      reportExportMatch[1] as 'excel' | 'pdf',
      params
    );
  }

  const baPdfMatch = pathname.match(/^\/api\/loans\/([^/]+)\/documents\/([^/]+)\/pdf$/);
  if (baPdfMatch) {
    return await fs.getBeritaAcaraPdfBlob(
      actor,
      decodeURIComponent(baPdfMatch[1]),
      decodeURIComponent(baPdfMatch[2]),
      params.download === '1'
    );
  }

  throw new Error(`Dokumen unduhan tidak ditemukan: ${pathname}`);
}

export function triggerBlobDownload(blob: Blob, fileName: string) {
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
}
