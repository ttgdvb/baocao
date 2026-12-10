import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import firebaseConfig from './firebase-applet-config.json';
import { vietBacService, SyncRequestBranch } from './server/vietbacService';
import { isAdminEmail, AttendanceDailyRecord } from './src/types';

export interface VerifiedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: VerifiedAuthUser;
    }
  }
}

const tokenCache = new Map<string, { user: VerifiedAuthUser; expiresAt: number }>();

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedAuthUser | null> {
  if (!idToken) return null;
  const cached = tokenCache.get(idToken);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        firebaseConfig.apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );

    if (!res.ok) return null;
    const data: any = await res.json();
    const acc = data?.users?.[0];
    if (!acc || !acc.localId) return null;

    const user: VerifiedAuthUser = {
      uid: String(acc.localId),
      email: String(acc.email || '').toLowerCase(),
      emailVerified: Boolean(acc.emailVerified),
      displayName: acc.displayName ? String(acc.displayName) : undefined,
    };

    tokenCache.set(idToken, {
      user,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    return user;
  } catch {
    return null;
  }
}

async function attachOptionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const user = await verifyFirebaseIdToken(token);
    if (user) {
      req.authUser = user;
    }
  }
  next();
}

async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Yêu cầu đăng nhập tài khoản Quản lý cơ sở để thực hiện thao tác này.',
    });
    return;
  }
  const token = authHeader.slice(7).trim();
  const user = await verifyFirebaseIdToken(token);
  if (!user || !user.emailVerified) {
    res.status(401).json({
      error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
    });
    return;
  }
  req.authUser = user;
  next();
}

async function requireAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  // 1. Check server-issued HMAC Admin Session Token (works on any deployed domain without Firebase OAuth domain restrictions)
  const headerAdminToken =
    (req.headers['x-admin-token'] as string | undefined) ||
    (req.headers.authorization?.startsWith('AdminToken ')
      ? req.headers.authorization.slice(11).trim()
      : undefined);

  if (headerAdminToken) {
    const verified = vietBacService.verifyAdminSessionToken(headerAdminToken);
    if (verified.valid) {
      req.authUser = {
        uid: `admin:${verified.username || 'vietbac'}`,
        email: 'hungdttn1991@gmail.com',
        emailVerified: true,
        displayName: verified.username || 'Quản trị viên',
      };
      next();
      return;
    }
  }

  // 2. Fallback to Firebase Google ID Token if signed in via Google
  await requireAuth(req, res, async () => {
    if (!req.authUser || !isAdminEmail(req.authUser.email)) {
      res.status(403).json({
        error: 'Chỉ Quản trị viên hệ thống (Admin) mới có quyền cấu hình tích hợp.',
      });
      return;
    }
    next();
  });
}

/**
 * Checks if a logged-in user is permitted to access/sync a specific branch when managerEmail is configured in Firestore.
 */
async function checkBranchPermissionFromFirestore(
  branchCode: string,
  user: VerifiedAuthUser
): Promise<boolean> {
  if (isAdminEmail(user.email)) return true;
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/branches/${encodeURIComponent(branchCode)}`;
    const res = await fetch(docUrl);
    if (!res.ok) return true; // If branch has no custom restriction document, allow verified manager
    const docData: any = await res.json();
    const managerEmail = docData?.fields?.managerEmail?.stringValue?.trim()?.toLowerCase();
    if (!managerEmail) return true;
    return managerEmail === user.email.toLowerCase();
  } catch {
    return true;
  }
}

export function createApiApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // 1. Admin Integration Auth & Config Endpoints
  app.post('/api/admin/login', async (req: Request, res: Response) => {
    const { apiUrl, username, password } = req.body || {};
    const result = await vietBacService.loginAdminSession({
      apiUrl,
      username,
      password,
    });
    res.status(result.ok ? 200 : 401).json(result);
  });

  app.get('/api/admin/integration-config', requireAdmin, (_req: Request, res: Response) => {
    res.json({
      status: vietBacService.getPublicStatus(),
    });
  });

  app.post('/api/admin/integration-config', requireAdmin, (req: Request, res: Response) => {
    const { apiUrl, username, password, syncIntervalSec } = req.body || {};
    const status = vietBacService.updateConfig({
      apiUrl,
      username,
      password,
      syncIntervalSec: syncIntervalSec !== undefined ? Number(syncIntervalSec) : undefined,
    });
    res.json({
      ok: true,
      status,
      message: 'Đã lưu cấu hình kết nối máy chủ API an toàn trên server.',
    });
  });

  app.post('/api/admin/test-connection', requireAdmin, async (req: Request, res: Response) => {
    const { apiUrl, username, password, syncIntervalSec } = req.body || {};
    const result = await vietBacService.testConnection({
      apiUrl,
      username,
      password,
      syncIntervalSec: syncIntervalSec !== undefined ? Number(syncIntervalSec) : undefined,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/admin/remote-branches', requireAdmin, async (req: Request, res: Response) => {
    try {
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const items = await vietBacService.fetchRemoteBranches(force);
      res.json({
        ok: true,
        items,
        status: vietBacService.getPublicStatus(),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        items: [],
        error: err instanceof Error ? err.message : 'Không thể lấy danh sách cơ sở từ API.',
        status: vietBacService.getPublicStatus(),
      });
    }
  });

  // 2. Attendance Daily Read & Sync Endpoints
  app.get('/api/attendance/daily', attachOptionalAuth, (req: Request, res: Response) => {
    const reportDate = String(req.query.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
      res.status(400).json({ error: 'Tham số ngày báo cáo (YYYY-MM-DD) không hợp lệ.' });
      return;
    }

    const recordsByBranch = vietBacService.getCachedRecordsForDate(reportDate);
    const pubStatus = vietBacService.getPublicStatus();

    res.json({
      reportDate,
      recordsByBranch,
      integrationStatus: {
        connectionStatus: pubStatus.connectionStatus,
        lastSuccessSyncAt: pubStatus.lastSuccessSyncAt,
        lastErrorReason: pubStatus.lastErrorReason,
        syncIntervalSec: pubStatus.syncIntervalSec,
      },
    });
  });

  app.post('/api/attendance/sync', attachOptionalAuth, async (req: Request, res: Response) => {
    const { reportDate, branches, forceRefresh, requireBranchAuth } = req.body || {};

    if (typeof reportDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
      res.status(400).json({ error: 'Ngày báo cáo (YYYY-MM-DD) không hợp lệ.' });
      return;
    }

    const branchList: SyncRequestBranch[] = Array.isArray(branches) ? branches : [];

    // When syncing for a specific branch report submission, enforce Firebase Auth & branch access check
    if (requireBranchAuth) {
      if (!req.authUser) {
        res.status(401).json({
          error: 'Vui lòng đăng nhập tài khoản Quản lý để đồng bộ và gửi báo cáo.',
        });
        return;
      }
      for (const b of branchList) {
        const allowed = await checkBranchPermissionFromFirestore(b.branchCode, req.authUser);
        if (!allowed) {
          res.status(403).json({
            error: `Tài khoản ${req.authUser.email} không được phân quyền báo cáo cho cơ sở ${
              b.branchName || b.branchCode
            }.`,
          });
          return;
        }
      }
    }

    const syncResults = await Promise.all(
      branchList.map((b) =>
        vietBacService.syncBranchAttendance({
          branchCode: String(b.branchCode || ''),
          branchName: b.branchName ? String(b.branchName) : undefined,
          attendanceBranchId: b.attendanceBranchId ? String(b.attendanceBranchId) : undefined,
          attendanceBranchName: b.attendanceBranchName ? String(b.attendanceBranchName) : undefined,
          reportDate,
          forceRefresh: Boolean(forceRefresh),
        })
      )
    );

    const recordsByBranch: Record<string, AttendanceDailyRecord> =
      vietBacService.getCachedRecordsForDate(reportDate);
    for (const r of syncResults) {
      if (r.record) {
        recordsByBranch[r.branchCode] = r.record;
      } else if (r.branchCode) {
        delete recordsByBranch[r.branchCode];
      }
    }

    const pubStatus = vietBacService.getPublicStatus();
    res.json({
      reportDate,
      results: syncResults,
      recordsByBranch,
      integrationStatus: {
        connectionStatus: pubStatus.connectionStatus,
        lastSuccessSyncAt: pubStatus.lastSuccessSyncAt,
        lastErrorReason: pubStatus.lastErrorReason,
        syncIntervalSec: pubStatus.syncIntervalSec,
      },
    });
  });

  return app;
}

export async function createAppServer() {
  const app = createApiApp();

  // 3. Vite Dev Middleware / Production Static Hosting
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Not Found');
      }
    });
  }

  return app;
}

const isMainModule =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isMainModule) {
  const PORT = 3000;
  createAppServer().then((app) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Server listening on http://0.0.0.0:${PORT}`);
    });
  });
}
