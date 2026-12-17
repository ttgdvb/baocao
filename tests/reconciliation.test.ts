import assert from 'node:assert/strict';
import {
  CURRENT_CALCULATION_VERSION,
  ClassIncidentReport,
  DEFAULT_VIET_BAC_BRANCHES,
  DailyReport,
  RawCalendarClass,
  RawCalendarSession,
  RemoteBranchItem,
  aggregateCalendarSessions,
  buildClassSummariesFromCalendar,
  computeClassIncidentSummary,
  evaluateReconciliation,
  extractCarryOverIncidents,
  findDuplicateBranchLinks,
  getAvailableSoftwareStudentCount,
  getRecalculatedSnapshotMetrics,
  hasAttendanceChangedSinceSnapshot,
  mergeDefaultBranchesPreservingLinks,
  sanitizeClassIncidentReport,
  suggestRemoteBranchMatch,
  toCleanSnapshot,
  validateClassIncidentReport,
} from '../src/types';
import { VietBacConnectorService } from '../server/vietbacService';

async function runAllTests() {
  console.log('=== BẮT ĐẦU CHẠY BỘ KIỂM THỬ ĐỐI SOÁT, ĐỒNG BỘ & BÁO CÁO SỰ VỤ LỚP HỌC (28 KỊCH BẢN) ===\n');

  // ---------------------------------------------------------------------------
  // 1. Đăng nhập API và tự động đăng nhập lại khi phiên hết hạn (HTTP 401)
  // ---------------------------------------------------------------------------
  {
    let loginCallCount = 0;
    let branchesCallCount = 0;
    let simulateExpiredSessionOnce = true;

    const mockFetch: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers || {}) as Record<string, string>;

      // Verify Origin header is always present to prevent CSRF_ORIGIN_MISSING
      assert.ok(headers.Origin, 'Origin header must be included on API requests');

      if (url.endsWith('/api/auth/login')) {
        loginCallCount += 1;
        return new Response(
          JSON.stringify({
            data: { id: 1, username: 'admin_vb', fullName: 'Quản trị Việt Bắc', role: 'admin' },
          }),
          {
            status: 200,
            headers: { 'set-cookie': `vb_session=token_v${loginCallCount}; Path=/; HttpOnly` },
          }
        );
      }

      if (url.endsWith('/api/branches')) {
        branchesCallCount += 1;
        if (simulateExpiredSessionOnce) {
          simulateExpiredSessionOnce = false;
          return new Response(
            JSON.stringify({ error: { code: 'MISSING_TOKEN', message: 'Phiên hết hạn' } }),
            { status: 401 }
          );
        }
        assert.equal(headers.Cookie, 'vb_session=token_v2');
        return new Response(
          JSON.stringify({
            data: {
              items: [
                { id: 101, name: 'Cơ sở Lâm Thao' },
                { id: 102, name: 'Cơ sở Hà Thượng' },
              ],
            },
          }),
          { status: 200 }
        );
      }

      return new Response('{}', { status: 404 });
    };

    const connector = new VietBacConnectorService({
      customFetch: mockFetch,
      skipDiskLoad: true,
      enableStructuredLogs: false,
    });
    connector.updateConfig({
      apiUrl: 'https://app.giaoducvietbac.edu.vn',
      username: 'admin_vb',
      password: 'secret_password_123',
      syncIntervalSec: 60,
    });

    // Verify public status NEVER leaks password
    const pubStatus = connector.getPublicStatus() as unknown as Record<string, unknown>;
    assert.equal(pubStatus.password, undefined, 'Password must never be exposed in public status');
    assert.equal(pubStatus.hasPassword, true);

    const remoteBranches = await connector.fetchRemoteBranches(true);
    assert.equal(loginCallCount, 2, 'Should login initially and automatically re-login on 401');
    assert.equal(branchesCallCount, 2, 'Should retry /api/branches after re-login');
    assert.equal(remoteBranches.length, 2);
    console.log('✓ [1/11] Đăng nhập API & tự động đăng nhập lại khi phiên hết hạn (HTTP 401): PASS');
  }

  // ---------------------------------------------------------------------------
  // 2. Lấy danh sách cơ sở, gợi ý ghép nối, phát hiện trùng & bảo toàn liên kết mặc định
  // ---------------------------------------------------------------------------
  {
    const remoteList: RemoteBranchItem[] = [
      { id: '11', name: 'Trung tâm Việt Bắc - Cơ sở Lâm Thao' },
      { id: '12', name: 'Cơ sở Hà Thượng' },
      { id: '13', name: 'Chi nhánh Hùng Sơn' },
      { id: '14', name: 'Cơ sở Thanh Miếu' },
    ];

    const matchLamThao = suggestRemoteBranchMatch('Lâm Thao', remoteList);
    assert.equal(matchLamThao?.id, '11');

    const matchHungSon = suggestRemoteBranchMatch('Hùng Sơn', remoteList);
    assert.equal(matchHungSon?.id, '13');

    // Duplicate detection
    const dupes = findDuplicateBranchLinks([
      { branchCode: 'lam-thao', branchName: 'Lâm Thao', attendanceBranchId: '11' },
      { branchCode: 'ha-thuong', branchName: 'Hà Thượng', attendanceBranchId: '11' },
      { branchCode: 'hung-son', branchName: 'Hùng Sơn', attendanceBranchId: '13' },
    ]);
    assert.deepEqual(dupes['11'], ['Lâm Thao', 'Hà Thượng']);
    assert.equal(dupes['13'], undefined);

    // Non-destructive default branch sync
    const existingBranches = DEFAULT_VIET_BAC_BRANCHES.map((b) => ({
      ...b,
      id: b.branchCode,
      attendanceBranchId: b.branchCode === 'lam-thao' ? '11' : undefined,
      attendanceBranchName: b.branchCode === 'lam-thao' ? 'Cơ sở Lâm Thao' : undefined,
    }));

    const merged = mergeDefaultBranchesPreservingLinks(
      DEFAULT_VIET_BAC_BRANCHES,
      existingBranches
    );
    const mergedLamThao = merged.find((b) => b.branchCode === 'lam-thao');
    assert.equal(
      mergedLamThao?.attendanceBranchId,
      '11',
      'Default branch sync must NOT erase existing attendanceBranchId'
    );
    console.log('✓ [2/11] Lấy danh sách cơ sở, gợi ý ghép nối, cảnh báo trùng & bảo toàn liên kết: PASS');
  }

  // ---------------------------------------------------------------------------
  // 3. Tổng hợp dữ liệu điểm danh (đã điểm danh, chưa điểm danh, chưa diễn ra, dời lịch, học bù, khử trùng)
  // ---------------------------------------------------------------------------
  {
    const reportDate = '2026-12-06';
    const rawSessions: RawCalendarSession[] = [
      // Buổi 1: Đã điểm danh đầy đủ (C=20, B=2, Nghỉ=3 trong đó KLL=1 => Nghỉ có phép=2, Tăng cường=1)
      {
        date: reportDate,
        classId: 10,
        shiftId: 1,
        sessionId: 501,
        state: 'marked',
        due: true,
        isExtra: false,
        present: 20,
        makeup: 2,
        absent: 3,
        unreachable: 1,
        supplementary: 1,
        expected: 23,
        recorded: 23,
      },
      // Bản ghi trùng của Buổi 1 (cùng date + classId + shiftId + sessionId) -> phải bị loại bỏ không tính trùng
      {
        date: reportDate,
        classId: 10,
        shiftId: 1,
        sessionId: 501,
        state: 'marked',
        due: true,
        isExtra: false,
        present: 20,
        makeup: 2,
        absent: 3,
        unreachable: 1,
        supplementary: 1,
        expected: 23,
        recorded: 23,
      },
      // Buổi 2: Buổi học bù ngoài thời khóa biểu (isExtra = true) -> vẫn tính học bù (B=5) và tăng cường (2)
      {
        date: reportDate,
        classId: 11,
        shiftId: 2,
        sessionId: 502,
        state: 'marked',
        due: true,
        isExtra: true,
        present: 0,
        makeup: 5,
        absent: 0,
        unreachable: 0,
        supplementary: 2,
        expected: 5,
        recorded: 5,
      },
      // Buổi 3: Đã kết thúc nhưng chưa điểm danh (state = 'missed', expected = 15) -> unmarkedCount += 15
      {
        date: reportDate,
        classId: 12,
        shiftId: 1,
        sessionId: 503,
        state: 'missed',
        due: true,
        isExtra: false,
        present: 0,
        makeup: 0,
        absent: 0,
        unreachable: 0,
        supplementary: 0,
        expected: 15,
        recorded: 0,
      },
      // Buổi 4: Điểm danh một phần (state = 'partial', expected = 10, recorded = 7, C=6, Nghỉ=1) -> unmarkedCount += 3
      {
        date: reportDate,
        classId: 13,
        shiftId: 1,
        sessionId: 504,
        state: 'partial',
        due: true,
        isExtra: false,
        present: 6,
        makeup: 0,
        absent: 1,
        unreachable: 0,
        supplementary: 0,
        expected: 10,
        recorded: 7,
      },
      // Buổi 5: Buổi đã dời đi (state = 'moved') -> tuyệt đối không tính
      {
        date: reportDate,
        classId: 14,
        shiftId: 1,
        sessionId: 505,
        state: 'moved',
        due: false,
        isExtra: false,
        present: 30,
        makeup: 0,
        absent: 5,
        unreachable: 0,
        supplementary: 0,
        expected: 35,
        recorded: 0,
      },
      // Buổi 6: Buổi chưa diễn ra (state = 'upcoming') -> tính vào upcomingSessions, KHÔNG tính là chưa điểm danh
      {
        date: reportDate,
        classId: 15,
        shiftId: 3,
        sessionId: null,
        state: 'upcoming',
        due: false,
        isExtra: false,
        present: 0,
        makeup: 0,
        absent: 0,
        unreachable: 0,
        supplementary: 0,
        expected: 25,
        recorded: 0,
      },
    ];

    const agg = aggregateCalendarSessions(rawSessions, reportDate, '101');
    assert.equal(agg.present, 26, 'Số có mặt (C) = 20 + 6 = 26');
    assert.equal(agg.makeup, 7, 'Số học bù (B) = 2 + 5 = 7');
    assert.equal(agg.supplementary, 3, 'Số lượt học tăng cường (TC) = 1 + 2 = 3');
    assert.equal(agg.totalAttending, 36, 'Tổng số lượt đi học (C + B + TC) = 26 + 7 + 3 = 36');
    assert.equal(agg.absent, 4, 'Tổng số lượt nghỉ = 3 + 1 = 4');
    assert.equal(agg.unreachable, 1, 'Số lượt nghỉ không liên hệ được = 1');
    assert.equal(agg.excusedAbsent, 3, 'Số lượt nghỉ có phép = 4 - 1 = 3');
    assert.equal(agg.unmarkedCount, 18, 'Số lượt chưa điểm danh = 15 (missed) + 3 (partial) = 18');
    assert.equal(agg.totalRecorded, 40, 'Tổng số lượt đã ghi nhận (C + B + TC + nghỉ) = 36 + 4 = 40');
    assert.equal(agg.upcomingSessions, 1, 'Số buổi chưa diễn ra = 1');
    assert.equal(agg.calculationVersion, CURRENT_CALCULATION_VERSION);
    console.log('✓ [3/17] Tổng hợp dữ liệu điểm danh (C, B, TC, C+B+TC, nghỉ, chưa ĐD, dời lịch, học bù): PASS');
  }

  // ---------------------------------------------------------------------------
  // 4. Đối soát số liệu khớp hoàn toàn ('Số liệu khớp')
  // ---------------------------------------------------------------------------
  {
    const snap = aggregateCalendarSessions(
      [
        {
          date: '2026-12-06',
          classId: 1,
          shiftId: 1,
          sessionId: 1,
          state: 'marked',
          due: true,
          isExtra: false,
          present: 48,
          makeup: 2,
          absent: 3,
          unreachable: 1,
          supplementary: 0,
          expected: 53,
          recorded: 53,
        },
      ],
      '2026-12-06',
      '101'
    );

    const evalRes = evaluateReconciliation({
      actualAttending: 50, // Khớp C+B = 48+2 = 50
      actualAbsent: 3, // Khớp absent = 3
      branch: { attendanceBranchId: '101' },
      savedSnapshot: snap,
    });

    assert.equal(evalRes.status, 'matched');
    assert.equal(evalRes.statusLabel, 'Số liệu khớp');
    assert.equal(evalRes.attendingDiff, 0);
    assert.equal(evalRes.absentDiff, 0);
    assert.equal(evalRes.totalDiff, 0);
    assert.equal(evalRes.requiresExplanation, false);
    console.log('✓ [4/11] Đối soát số liệu khớp hoàn toàn: PASS');
  }

  // ---------------------------------------------------------------------------
  // 5. Đối soát khi lệch số đi học hoặc lệch số nghỉ ('Số liệu chênh lệch')
  // ---------------------------------------------------------------------------
  {
    const snap = aggregateCalendarSessions(
      [
        {
          date: '2026-12-06',
          classId: 1,
          shiftId: 1,
          sessionId: 1,
          state: 'marked',
          due: true,
          isExtra: false,
          present: 45,
          makeup: 0,
          absent: 3,
          unreachable: 0,
          supplementary: 0,
          expected: 48,
          recorded: 48,
        },
      ],
      '2026-12-06',
      '101'
    );

    const evalRes = evaluateReconciliation({
      actualAttending: 50,
      actualAbsent: 3,
      branch: { attendanceBranchId: '101' },
      savedSnapshot: snap,
    });

    assert.equal(evalRes.status, 'mismatched');
    assert.equal(evalRes.statusLabel, 'Số liệu chênh lệch');
    assert.equal(evalRes.attendingDiff, 5);
    assert.equal(evalRes.absentDiff, 0);
    assert.equal(evalRes.totalDiff, 5);
    assert.equal(evalRes.requiresExplanation, true);
    console.log('✓ [5/11] Đối soát khi lệch số đi học hoặc số nghỉ: PASS');
  }

  // ---------------------------------------------------------------------------
  // 6. Đối soát khi TỔNG SỐ HỌC SINH BẰNG NHAU nhưng số đi học và số nghỉ lệch nhau
  // ---------------------------------------------------------------------------
  {
    // Phần mềm: Đi học (C+B) = 55, Nghỉ = 5 => Tổng ghi nhận = 60
    const snap = aggregateCalendarSessions(
      [
        {
          date: '2026-12-06',
          classId: 1,
          shiftId: 1,
          sessionId: 1,
          state: 'marked',
          due: true,
          isExtra: false,
          present: 55,
          makeup: 0,
          absent: 5,
          unreachable: 0,
          supplementary: 0,
          expected: 60,
          recorded: 60,
        },
      ],
      '2026-12-06',
      '101'
    );

    // Thực tế Quản lý nhập: Đi học = 50, Nghỉ = 10 => Tổng thực tế = 60 (bằng tổng PM!)
    const evalRes = evaluateReconciliation({
      actualAttending: 50,
      actualAbsent: 10,
      branch: { attendanceBranchId: '101' },
      savedSnapshot: snap,
    });

    assert.equal(evalRes.totalDiff, 0, 'Tổng số học sinh bằng nhau (chênh lệch tổng = 0)');
    assert.equal(evalRes.attendingDiff, -5, 'Chênh lệch đi học = -5');
    assert.equal(evalRes.absentDiff, 5, 'Chênh lệch nghỉ = +5');
    assert.equal(
      evalRes.status,
      'mismatched',
      'Tuyệt đối KHÔNG đánh giá là khớp khi chỉ trùng tổng số học sinh nhưng lệch số đi học/nghỉ'
    );
    assert.equal(evalRes.statusLabel, 'Số liệu chênh lệch');
    assert.equal(evalRes.requiresExplanation, true);
    console.log('✓ [6/11] Đối soát khi tổng số HS bằng nhau nhưng số đi học và số nghỉ lệch nhau: PASS');
  }

  // ---------------------------------------------------------------------------
  // 7. Trường hợp cơ sở chưa được liên kết ('Chưa liên kết cơ sở')
  // ---------------------------------------------------------------------------
  {
    const evalRes = evaluateReconciliation({
      actualAttending: 30,
      actualAbsent: 2,
      branch: { attendanceBranchId: '' },
      liveAttendance: null,
      savedSnapshot: null,
    });

    assert.equal(evalRes.status, 'unlinked');
    assert.equal(evalRes.statusLabel, 'Chưa liên kết cơ sở');
    assert.equal(evalRes.hasSoftwareMetrics, false);
    assert.equal(evalRes.attendingDiff, null);
    console.log('✓ [7/11] Trường hợp cơ sở chưa được liên kết: PASS');
  }

  // ---------------------------------------------------------------------------
  // 8. Trường hợp chưa có dữ liệu điểm danh ('Dữ liệu chưa được cập nhật')
  // ---------------------------------------------------------------------------
  {
    const evalRes = evaluateReconciliation({
      actualAttending: 30,
      actualAbsent: 2,
      branch: { attendanceBranchId: '105' },
      liveAttendance: null,
      savedSnapshot: null,
    });

    assert.equal(evalRes.status, 'not_updated');
    assert.equal(evalRes.statusLabel, 'Dữ liệu chưa được cập nhật');
    assert.equal(evalRes.hasSoftwareMetrics, false);
    console.log('✓ [8/11] Trường hợp chưa có dữ liệu điểm danh: PASS');
  }

  // ---------------------------------------------------------------------------
  // 9. Trường hợp kết nối API thất bại (giữ lại số liệu cũ, cảnh báo stale, không gán bằng 0)
  // ---------------------------------------------------------------------------
  {
    let shouldFailApi = false;
    const mockFetch: typeof fetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ data: { id: 1, username: 'admin' } }), {
          status: 200,
          headers: { 'set-cookie': 'sid=ok; Path=/' },
        });
      }
      if (url.includes('/api/class-sessions/calendar')) {
        if (shouldFailApi) {
          return new Response(JSON.stringify({ message: 'Database gateway timeout' }), {
            status: 502,
          });
        }
        return new Response(
          JSON.stringify({
            data: {
              classes: [],
              sessions: [
                {
                  date: '2026-12-06',
                  classId: 1,
                  shiftId: 1,
                  sessionId: 10,
                  state: 'marked',
                  due: true,
                  isExtra: false,
                  present: 85,
                  makeup: 5,
                  absent: 4,
                  unreachable: 1,
                  supplementary: 0,
                  expected: 94,
                  recorded: 94,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const connector = new VietBacConnectorService({
      customFetch: mockFetch,
      skipDiskLoad: true,
      enableStructuredLogs: false,
    });
    connector.updateConfig({
      apiUrl: 'https://app.giaoducvietbac.edu.vn',
      username: 'admin',
      password: 'pwd',
      syncIntervalSec: 60,
    });

    // Lần 1: Đồng bộ thành công
    const firstSync = await connector.syncBranchAttendance({
      branchCode: 'ha-thuong',
      branchName: 'Hà Thượng',
      attendanceBranchId: '102',
      reportDate: '2026-12-06',
      forceRefresh: true,
    });
    assert.equal(firstSync.status, 'synced');
    assert.equal(firstSync.record?.totalAttending, 90);

    // Lần 2: Máy chủ API gặp sự cố 502 khi forceRefresh
    shouldFailApi = true;
    const secondSync = await connector.syncBranchAttendance({
      branchCode: 'ha-thuong',
      branchName: 'Hà Thượng',
      attendanceBranchId: '102',
      reportDate: '2026-12-06',
      forceRefresh: true,
    });
    assert.equal(secondSync.status, 'stale');
    assert.equal(secondSync.record?.isStale, true);
    assert.equal(
      secondSync.record?.totalAttending,
      90,
      'Phải giữ nguyên số liệu đã đồng bộ trước đó (90), tuyệt đối không gán về 0'
    );

    // Lần 3: Cơ sở mới chưa từng có dữ liệu trong cache khi API lỗi -> trả về record: null, không gán bằng 0
    const uncachedFail = await connector.syncBranchAttendance({
      branchCode: 'tam-nong',
      branchName: 'Tam Nông',
      attendanceBranchId: '107',
      reportDate: '2026-12-06',
      forceRefresh: true,
    });
    assert.equal(uncachedFail.status, 'error');
    assert.equal(uncachedFail.record, null, 'Chưa lấy được dữ liệu thì record phải là null, không gán bằng 0');
    console.log('✓ [9/11] Trường hợp kết nối API thất bại (giữ dữ liệu cũ + cảnh báo stale, không gán 0): PASS');
  }

  // ---------------------------------------------------------------------------
  // 10. Trường hợp nhiều người dùng truy cập đồng thời (In-flight deduplication & Server cache)
  // ---------------------------------------------------------------------------
  {
    let calendarApiHits = 0;
    const mockFetch: typeof fetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ data: { id: 1, username: 'admin' } }), {
          status: 200,
          headers: { 'set-cookie': 'sid=ok; Path=/' },
        });
      }
      if (url.includes('/api/class-sessions/calendar')) {
        calendarApiHits += 1;
        await new Promise((r) => setTimeout(r, 40));
        return new Response(
          JSON.stringify({
            data: {
              classes: [],
              sessions: [
                {
                  date: '2026-12-06',
                  classId: 1,
                  shiftId: 1,
                  sessionId: 99,
                  state: 'marked',
                  due: true,
                  isExtra: false,
                  present: 120,
                  makeup: 0,
                  absent: 5,
                  unreachable: 0,
                  supplementary: 0,
                  expected: 125,
                  recorded: 125,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const connector = new VietBacConnectorService({
      customFetch: mockFetch,
      skipDiskLoad: true,
      enableStructuredLogs: false,
    });
    connector.updateConfig({
      apiUrl: 'https://app.giaoducvietbac.edu.vn',
      username: 'admin',
      password: 'pwd',
      syncIntervalSec: 60,
    });

    // 10 người dùng cùng lúc mở trang báo cáo của cơ sở Hùng Sơn
    const concurrentCalls = Array.from({ length: 10 }, () =>
      connector.syncBranchAttendance({
        branchCode: 'hung-son',
        branchName: 'Hùng Sơn',
        attendanceBranchId: '104',
        reportDate: '2026-12-06',
        forceRefresh: false,
      })
    );

    const results = await Promise.all(concurrentCalls);
    assert.equal(
      calendarApiHits,
      1,
      '10 yêu cầu đồng thời chỉ được phép tạo 1 request duy nhất tới máy chủ API điểm danh'
    );
    for (const r of results) {
      assert.equal(r.record?.present, 120);
    }
    console.log('✓ [10/11] Nhiều người dùng truy cập đồng thời (In-flight deduplication & Cache): PASS');
  }

  // ---------------------------------------------------------------------------
  // 11. Trường hợp dữ liệu điểm danh thay đổi sau khi đã gửi báo cáo (Snapshot vs Live)
  // ---------------------------------------------------------------------------
  {
    const snapshotAtSubmission = aggregateCalendarSessions(
      [
        {
          date: '2026-12-06',
          classId: 1,
          shiftId: 1,
          sessionId: 1,
          state: 'partial',
          due: true,
          isExtra: false,
          present: 45,
          makeup: 0,
          absent: 3,
          unreachable: 0,
          supplementary: 0,
          expected: 50,
          recorded: 48,
        },
      ],
      '2026-12-06',
      '101',
      '2026-12-06T17:00:00.000Z'
    );

    // Sau khi gửi báo cáo, giáo viên điểm danh bổ sung 2 học sinh còn lại
    const latestLiveRecord = {
      ...aggregateCalendarSessions(
        [
          {
            date: '2026-12-06',
            classId: 1,
            shiftId: 1,
            sessionId: 1,
            state: 'marked',
            due: true,
            isExtra: false,
            present: 47,
            makeup: 0,
            absent: 3,
            unreachable: 0,
            supplementary: 0,
            expected: 50,
            recorded: 50,
          },
        ],
        '2026-12-06',
        '101',
        '2026-12-06T18:30:00.000Z'
      ),
      id: '2026-12-06_lam-thao',
      reportDate: '2026-12-06',
      branchCode: 'lam-thao',
    };

    const changed = hasAttendanceChangedSinceSnapshot(snapshotAtSubmission, latestLiveRecord);
    assert.equal(changed, true, 'Phải phát hiện thay đổi dữ liệu điểm danh sau khi gửi báo cáo');

    const evalWithSnapshot = evaluateReconciliation({
      actualAttending: 47,
      actualAbsent: 3,
      branch: { attendanceBranchId: '101' },
      liveAttendance: latestLiveRecord,
      savedSnapshot: snapshotAtSubmission,
    });

    assert.equal(evalWithSnapshot.snapshotDiverged, true);
    assert.equal(
      evalWithSnapshot.effectiveMetrics?.present,
      45,
      'Bản chụp lịch sử (snapshot) lúc gửi báo cáo phải được giữ nguyên (45)'
    );
    assert.equal(
      evalWithSnapshot.latestLiveMetrics?.present,
      47,
      'Đồng thời cung cấp số liệu mới nhất (47) để đối chiếu'
    );
    console.log('✓ [11/17] Phát hiện thay đổi điểm danh sau khi gửi báo cáo & bảo toàn Snapshot lịch sử: PASS');
  }

  // ---------------------------------------------------------------------------
  // 12. Học tăng cường (TC): buổi chính khóa có C+B+TC, buổi chỉ có TC, isExtra=true, due=false
  // ---------------------------------------------------------------------------
  {
    const reportDate = '2026-12-08';
    const rawSessions: RawCalendarSession[] = [
      // Buổi 1: Chính khóa có đồng thời C=12, B=2, TC=3, Nghỉ=1
      {
        date: reportDate,
        classId: 101,
        shiftId: 1,
        sessionId: 1001,
        state: 'marked',
        due: true,
        isExtra: false,
        present: 12,
        makeup: 2,
        absent: 1,
        unreachable: 0,
        supplementary: 3,
        expected: 13,
        recorded: 13,
      },
      // Buổi 2: Buổi chỉ có học tăng cường (TC=6, C=0, B=0)
      {
        date: reportDate,
        classId: 102,
        shiftId: 2,
        sessionId: 1002,
        state: 'marked',
        due: true,
        isExtra: false,
        present: 0,
        makeup: 0,
        absent: 0,
        unreachable: 0,
        supplementary: 6,
        expected: 0,
        recorded: 0,
      },
      // Buổi 3: Buổi ngoài thời khóa biểu (isExtra = true) giữ nguyên C=4, B=5, TC=2
      {
        date: reportDate,
        classId: 103,
        shiftId: 3,
        sessionId: 1003,
        state: 'marked',
        due: true,
        isExtra: true,
        present: 4,
        makeup: 5,
        absent: 0,
        unreachable: 0,
        supplementary: 2,
        expected: 9,
        recorded: 9,
      },
      // Buổi 4: Đã điểm danh nhưng due = false (vẫn phải tổng hợp TC=4, C=8)
      {
        date: reportDate,
        classId: 104,
        shiftId: 4,
        sessionId: 1004,
        state: 'marked',
        due: false,
        isExtra: false,
        present: 8,
        makeup: 0,
        absent: 1,
        unreachable: 0,
        supplementary: 4,
        expected: 9,
        recorded: 9,
      },
      // Buổi 5: Đã dời đi (state='moved') có TC=9 -> tuyệt đối không tính
      {
        date: reportDate,
        classId: 105,
        shiftId: 1,
        sessionId: 1005,
        state: 'moved',
        due: false,
        isExtra: false,
        present: 10,
        makeup: 0,
        absent: 0,
        unreachable: 0,
        supplementary: 9,
        expected: 10,
        recorded: 10,
      },
    ];

    const agg = aggregateCalendarSessions(rawSessions, reportDate, '201');
    assert.equal(agg.present, 24, 'Giữ nguyên C = 12 + 0 + 4 + 8 = 24');
    assert.equal(agg.makeup, 7, 'Giữ nguyên B = 2 + 0 + 5 + 0 = 7');
    assert.equal(agg.supplementary, 15, 'Tổng TC = 3 + 6 + 2 + 4 = 15 (loại bỏ moved)');
    assert.equal(agg.totalAttending, 46, 'Tổng đi học (C + B + TC) = 24 + 7 + 15 = 46');
    assert.equal(agg.absent, 2, 'Không tính TC vào absent');
    assert.equal(agg.totalRecorded, 48, 'Tổng đã ghi nhận (C + B + TC + nghỉ) = 46 + 2 = 48');
    console.log('✓ [12/17] Học tăng cường trong chính khóa, buổi chỉ có TC, isExtra=true, due=false & loại moved: PASS');
  }

  // ---------------------------------------------------------------------------
  // 13. Không dùng tăng cường (TC) để bù trừ & không suy đoán recorded khi partial thiếu recorded
  // ---------------------------------------------------------------------------
  {
    const reportDate = '2026-12-08';
    const aggUnknown = aggregateCalendarSessions(
      [
        {
          date: reportDate,
          classId: 201,
          shiftId: 1,
          sessionId: 2001,
          state: 'partial',
          due: true,
          isExtra: false,
          present: 6,
          makeup: 0,
          absent: 1,
          unreachable: 0,
          supplementary: 5,
          expected: 10,
          recorded: null, // Khi recorded thiếu ở partial -> không suy diễn từ present+absent+makeup
        },
      ],
      reportDate,
      '202'
    );

    assert.equal(aggUnknown.present, 6);
    assert.equal(aggUnknown.supplementary, 5);
    assert.equal(aggUnknown.totalAttending, 11, 'Tổng đi học (C + B + TC) = 6 + 0 + 5 = 11');
    assert.equal(aggUnknown.unmarkedCount, 0, 'Không tự suy đoán recorded khi recorded = null trên partial');
    assert.equal(aggUnknown.unmarkedStatus, 'unknown', 'Phải đánh dấu unmarkedStatus = unknown khi partial thiếu recorded');
    assert.equal(aggUnknown.totalRecorded, 12);

    const aggExplicit = aggregateCalendarSessions(
      [
        {
          date: reportDate,
          classId: 201,
          shiftId: 1,
          sessionId: 2002,
          state: 'partial',
          due: true,
          isExtra: false,
          present: 6,
          makeup: 0,
          absent: 1,
          unreachable: 0,
          supplementary: 5, // 5 lượt TC không được phép bù trừ vào 3 lượt chính khóa chưa ĐD
          expected: 10,
          recorded: 7,
        },
      ],
      reportDate,
      '202'
    );
    assert.equal(
      aggExplicit.unmarkedCount,
      3,
      'Chưa điểm danh phải là expected(10) - recorded(7) = 3, tuyệt đối không lấy TC=5 bù trừ'
    );
    assert.equal(aggExplicit.unmarkedStatus, 'known');
    console.log('✓ [13/24] Không dùng TC bù trừ unmarkedCount & xử lý partial thiếu recorded = unknown: PASS');
  }

  // ---------------------------------------------------------------------------
  // 14. Đối soát với công thức C + B + TC (khớp, lệch khi quên TC, chưa hoàn thành ĐD)
  // ---------------------------------------------------------------------------
  {
    const snap = aggregateCalendarSessions(
      [
        {
          date: '2026-12-08',
          classId: 301,
          shiftId: 1,
          sessionId: 3001,
          state: 'marked',
          due: true,
          isExtra: false,
          present: 40,
          makeup: 3,
          absent: 2,
          unreachable: 0,
          supplementary: 5,
          expected: 45,
          recorded: 45,
        },
      ],
      '2026-12-08',
      '301'
    );

    // Trường hợp A: Thực tế nhập 48 (40 C + 3 B + 5 TC) -> Số liệu khớp
    const matchRes = evaluateReconciliation({
      actualAttending: 48,
      actualAbsent: 2,
      branch: { attendanceBranchId: '301' },
      savedSnapshot: snap,
    });
    assert.equal(matchRes.status, 'matched');
    assert.equal(matchRes.attendingDiff, 0);
    assert.equal(matchRes.absentDiff, 0);
    assert.equal(matchRes.totalDiff, 0);

    // Trường hợp B: Thực tế chỉ nhập 43 (quên 5 TC) -> Số liệu chênh lệch -5
    const forgotTcRes = evaluateReconciliation({
      actualAttending: 43,
      actualAbsent: 2,
      branch: { attendanceBranchId: '301' },
      savedSnapshot: snap,
    });
    assert.equal(forgotTcRes.status, 'mismatched');
    assert.equal(forgotTcRes.attendingDiff, -5);
    assert.equal(forgotTcRes.totalDiff, -5);
    assert.equal(forgotTcRes.requiresExplanation, true);

    // Trường hợp C: Khớp C+B+TC nhưng vẫn còn lượt chưa điểm danh -> Chưa hoàn thành điểm danh
    const incompleteSnap = aggregateCalendarSessions(
      [
        {
          date: '2026-12-08',
          classId: 302,
          shiftId: 1,
          sessionId: 3002,
          state: 'partial',
          due: true,
          present: 20,
          makeup: 0,
          absent: 1,
          supplementary: 4,
          expected: 25,
          recorded: 21,
        },
      ],
      '2026-12-08',
      '301'
    );
    const incompleteRes = evaluateReconciliation({
      actualAttending: 24, // = 20 + 0 + 4
      actualAbsent: 1,
      branch: { attendanceBranchId: '301' },
      savedSnapshot: incompleteSnap,
    });
    assert.equal(incompleteRes.status, 'incomplete_attendance');
    assert.equal(incompleteRes.attendingDiff, 0);
    console.log('✓ [14/17] Đối soát theo công thức C + B + TC (khớp, lệch, chưa hoàn thành ĐD): PASS');
  }

  // ---------------------------------------------------------------------------
  // 15. Chuyển đổi công thức v1 -> v2 không gây cảnh báo giả & bảo toàn snapshot lịch sử
  // ---------------------------------------------------------------------------
  {
    const legacyV1Snapshot = {
      attendanceBranchId: '401',
      present: 20,
      makeup: 2,
      totalAttending: 22, // Công thức cũ (chỉ C + B)
      absent: 3,
      excusedAbsent: 2,
      unreachable: 1,
      supplementary: 4, // Đã có TC = 4 nhưng v1 chưa cộng vào totalAttending
      unmarkedCount: 0,
      totalRecorded: 25,
      dueSessions: 1,
      markedSessions: 1,
      partialSessions: 0,
      missedSessions: 0,
      upcomingSessions: 0,
      syncStatus: 'synced',
      syncedAt: '2026-12-07T17:00:00.000Z',
    };

    const liveV2Record = {
      ...aggregateCalendarSessions(
        [
          {
            date: '2026-12-07',
            classId: 401,
            shiftId: 1,
            sessionId: 4001,
            state: 'marked',
            due: true,
            present: 20,
            makeup: 2,
            absent: 3,
            unreachable: 1,
            supplementary: 4,
            expected: 25,
            recorded: 25,
          },
        ],
        '2026-12-07',
        '401',
        '2026-12-07T18:00:00.000Z'
      ),
      id: '2026-12-07_lam-thao',
      reportDate: '2026-12-07',
      branchCode: 'lam-thao',
    };

    assert.equal(
      hasAttendanceChangedSinceSnapshot(legacyV1Snapshot, liveV2Record),
      false,
      'Không được cảnh báo sửa điểm danh khi chênh lệch totalAttending chỉ do đổi công thức v1 -> v2'
    );

    const liveV2Modified = {
      ...liveV2Record,
      supplementary: 5,
      totalAttending: 27,
      totalRecorded: 30,
    };
    assert.equal(
      hasAttendanceChangedSinceSnapshot(legacyV1Snapshot, liveV2Modified),
      true,
      'Phải cảnh báo khi số lượt TC thực sự thay đổi (4 -> 5)'
    );

    const recalc = getRecalculatedSnapshotMetrics(legacyV1Snapshot);
    assert.equal(recalc.isLegacyFormula, true);
    assert.equal(recalc.totalAttending, 26, 'Tính lại v2 = 20 + 2 + 4 = 26');
    assert.equal(recalc.totalRecorded, 29, 'Tính lại tổng ghi nhận = 26 + 3 = 29');

    // Đối soát lịch sử v1 vẫn giữ nguyên kết quả đã lưu lúc gửi (22 + 3)
    const historicalEval = evaluateReconciliation({
      actualAttending: 22,
      actualAbsent: 3,
      branch: { attendanceBranchId: '401' },
      savedSnapshot: legacyV1Snapshot,
      liveAttendance: liveV2Record,
    });
    assert.equal(historicalEval.status, 'matched');
    assert.equal(historicalEval.snapshotDiverged, false);
    console.log('✓ [15/17] Chuyển đổi v1 -> v2 không báo giả & bảo toàn snapshot lịch sử: PASS');
  }

  // ---------------------------------------------------------------------------
  // 16. Helper getAvailableSoftwareStudentCount phân biệt chưa có dữ liệu (null) và bằng 0
  // ---------------------------------------------------------------------------
  {
    assert.equal(
      getAvailableSoftwareStudentCount(
        { attendanceSnapshot: undefined, softwareStudentCount: undefined },
        null
      ),
      null,
      'Không có dữ liệu phần mềm thì phải trả về null, không tự gán 0'
    );

    assert.equal(
      getAvailableSoftwareStudentCount(
        {
          attendanceSnapshot: {
            attendanceBranchId: '1',
            present: 0,
            makeup: 0,
            totalAttending: 0,
            absent: 0,
            excusedAbsent: 0,
            unreachable: 0,
            supplementary: 0,
            unmarkedCount: 0,
            totalRecorded: 0,
            dueSessions: 0,
            markedSessions: 0,
            partialSessions: 0,
            missedSessions: 0,
            upcomingSessions: 0,
            syncStatus: 'synced',
            syncedAt: '2026-12-08T10:00:00.000Z',
            calculationVersion: 2,
          },
        },
        null
      ),
      0,
      'Đã đồng bộ với 0 lượt ghi nhận thì trả về 0'
    );
    console.log('✓ [16/17] Helper getAvailableSoftwareStudentCount (null vs 0): PASS');
  }

  // ---------------------------------------------------------------------------
  // 17. Backend sync service trả về totalAttending = C + B + TC & calculationVersion = 3
  // ---------------------------------------------------------------------------
  {
    const mockFetch: typeof fetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ data: { id: 1, username: 'admin' } }), {
          status: 200,
          headers: { 'set-cookie': 'sid=ok; Path=/' },
        });
      }
      if (url.includes('/api/class-sessions/calendar')) {
        return new Response(
          JSON.stringify({
            data: {
              classes: [{ classId: 1, name: 'Lớp mẫu' }],
              sessions: [
                {
                  date: '2026-12-08',
                  classId: 1,
                  shiftId: 1,
                  sessionId: 88,
                  state: 'marked',
                  due: true,
                  isExtra: false,
                  present: 30,
                  makeup: 4,
                  absent: 2,
                  unreachable: 1,
                  supplementary: 6,
                  expected: 36,
                  recorded: 36,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const connector = new VietBacConnectorService({
      customFetch: mockFetch,
      skipDiskLoad: true,
      enableStructuredLogs: false,
    });
    connector.updateConfig({
      apiUrl: 'https://app.giaoducvietbac.edu.vn',
      username: 'admin',
      password: 'pwd',
      syncIntervalSec: 60,
    });

    const res = await connector.syncBranchAttendance({
      branchCode: 'lam-thao',
      branchName: 'Lâm Thao',
      attendanceBranchId: '6',
      reportDate: '2026-12-08',
      forceRefresh: true,
    });

    assert.equal(res.status, 'synced');
    assert.equal(res.record?.present, 30);
    assert.equal(res.record?.makeup, 4);
    assert.equal(res.record?.supplementary, 6);
    assert.equal(res.record?.totalAttending, 40, 'Backend totalAttending = 30 + 4 + 6 = 40');
    assert.equal(res.record?.totalRecorded, 42, 'Backend totalRecorded = 40 + 2 = 42');
    assert.equal(res.record?.calculationVersion, CURRENT_CALCULATION_VERSION);
    assert.equal(res.record?.unmarkedStatus, 'known');
    assert.equal(res.record?.dataSource, 'api');
    assert.ok(res.record?.signature && res.record.signature.length >= 16);
    console.log('✓ [17/24] Backend sync service trả về C + B + TC và calculationVersion = 3: PASS');
  }

  // ---------------------------------------------------------------------------
  // 18. Đủ 6 trạng thái buổi học, due=false, isExtra=true và giữ nguyên absentMadeUp
  // ---------------------------------------------------------------------------
  {
    const reportDate = '2026-12-09';
    const rawSessions: RawCalendarSession[] = [
      // marked + absentMadeUp / unreachableMadeUp (không được trừ vào absent!)
      {
        date: reportDate,
        classId: 10,
        shiftId: 1,
        sessionId: 601,
        state: 'marked',
        due: true,
        isExtra: false,
        present: 10,
        makeup: 2,
        supplementary: 1,
        absent: 4,
        unreachable: 1,
        absentMadeUp: 3,
        unreachableMadeUp: 1,
        expected: 14,
        recorded: 14,
      },
      // due = false, isExtra = false nhưng state = marked -> vẫn cộng C, B, TC, absent; KHÔNG tăng dueSessions
      {
        date: reportDate,
        classId: 11,
        shiftId: 1,
        sessionId: 602,
        state: 'marked',
        due: false,
        isExtra: false,
        present: 5,
        makeup: 1,
        supplementary: 2,
        absent: 1,
        unreachable: 0,
        expected: 6,
        recorded: 6,
      },
      // due = false, isExtra = true -> vẫn cộng C, B, TC, absent; KHÔNG tăng dueSessions
      {
        date: reportDate,
        classId: 12,
        shiftId: 2,
        sessionId: 603,
        state: 'marked',
        due: false,
        isExtra: true,
        present: 0,
        makeup: 3,
        supplementary: 4,
        absent: 0,
        unreachable: 0,
        expected: 3,
        recorded: 3,
      },
      // notTaught -> bỏ qua hoàn toàn khỏi cả 2 track
      {
        date: reportDate,
        classId: 13,
        shiftId: 1,
        sessionId: 604,
        state: 'notTaught',
        due: true,
        isExtra: false,
        present: 20,
        makeup: 5,
        supplementary: 5,
        absent: 2,
        expected: 22,
        recorded: 22,
      },
      // not_taught alias -> bỏ qua hoàn toàn
      {
        date: reportDate,
        classId: 14,
        shiftId: 1,
        sessionId: 605,
        state: 'not_taught',
        due: true,
        isExtra: false,
        present: 15,
        makeup: 0,
        supplementary: 0,
        absent: 1,
        expected: 16,
        recorded: 16,
      },
      // moved -> bỏ qua hoàn toàn
      {
        date: reportDate,
        classId: 15,
        shiftId: 1,
        sessionId: 606,
        state: 'moved',
        due: false,
        isExtra: false,
        present: 12,
        makeup: 0,
        supplementary: 0,
        absent: 0,
        expected: 12,
        recorded: 12,
        movedTo: { date: '2026-12-11', shiftId: 2 },
      },
      // upcoming -> chỉ tăng upcomingSessions
      {
        date: reportDate,
        classId: 16,
        shiftId: 4,
        sessionId: null,
        state: 'upcoming',
        due: false,
        isExtra: false,
        present: null,
        makeup: null,
        supplementary: null,
        absent: null,
        expected: 18,
        recorded: null,
      },
    ];

    const agg = aggregateCalendarSessions(rawSessions, reportDate, '1');
    assert.equal(agg.present, 15, 'C = 10 + 5 + 0 = 15 (không mất due=false, bỏ notTaught/moved)');
    assert.equal(agg.makeup, 6, 'B = 2 + 1 + 3 = 6');
    assert.equal(agg.supplementary, 7, 'TC = 1 + 2 + 4 = 7');
    assert.equal(agg.absent, 5, 'Absent = 4 + 1 = 5 (KHÔNG trừ absentMadeUp=3)');
    assert.equal(agg.unreachable, 1, 'Unreachable = 1 (KHÔNG trừ unreachableMadeUp=1)');
    assert.equal(agg.dueSessions, 1, 'Chỉ buổi sessionId=601 có due=true hợp lệ');
    assert.equal(agg.markedSessions, 1);
    assert.equal(agg.upcomingSessions, 1);
    assert.equal(agg.totalAttending, 28);
    assert.equal(agg.totalRecorded, 33);
    console.log('✓ [18/24] Đủ 6 trạng thái (marked/partial/missed/upcoming/moved/notTaught), due=false, absentMadeUp: PASS');
  }

  // ---------------------------------------------------------------------------
  // 19. Edge cases unmarkedCount & unmarkedStatus ('known' vs 'unknown')
  // ---------------------------------------------------------------------------
  {
    const d = '2026-12-09';

    // a) expected = 0 -> unmarkedCount = 0, known
    const caseA = aggregateCalendarSessions(
      [{ date: d, classId: 1, shiftId: 1, sessionId: 1, state: 'missed', due: true, expected: 0, recorded: 0 }],
      d,
      '1'
    );
    assert.equal(caseA.unmarkedCount, 0);
    assert.equal(caseA.unmarkedStatus, 'known');

    // b) expected = null -> unmarkedCount = 0, unknown (tuyệt đối không +1)
    const caseB = aggregateCalendarSessions(
      [{ date: d, classId: 2, shiftId: 1, sessionId: 2, state: 'missed', due: true, expected: null, recorded: null }],
      d,
      '1'
    );
    assert.equal(caseB.unmarkedCount, 0, 'Không được gán +1 khi expected = null');
    assert.equal(caseB.unmarkedStatus, 'unknown');

    // c) partial với expected === recorded -> unmarkedCount = 0, known (tuyệt đối không +1)
    const caseC = aggregateCalendarSessions(
      [
        {
          date: d,
          classId: 3,
          shiftId: 1,
          sessionId: 3,
          state: 'partial',
          due: true,
          present: 12,
          absent: 0,
          expected: 12,
          recorded: 12,
        },
      ],
      d,
      '1'
    );
    assert.equal(caseC.unmarkedCount, 0, 'Không được gán +1 khi diff = 0');
    assert.equal(caseC.unmarkedStatus, 'known');

    // d) real missed contract: due=true, sessionId=null, present=0, absent=0, makeup=0, expected=14, recorded=null -> 14 / known
    const caseD = aggregateCalendarSessions(
      [
        {
          date: d,
          classId: 4,
          shiftId: 1,
          sessionId: null,
          state: 'missed',
          due: true,
          present: 0,
          absent: 0,
          makeup: 0,
          expected: 14,
          recorded: null,
        },
      ],
      d,
      '1'
    );
    assert.equal(caseD.unmarkedCount, 14);
    assert.equal(caseD.unmarkedStatus, 'known');

    // e) evaluateReconciliation không được phép kết luận 'matched' khi unmarkedStatus === 'unknown'
    const evalUnknown = evaluateReconciliation({
      actualAttending: 0,
      actualAbsent: 0,
      branch: { attendanceBranchId: '1' },
      savedSnapshot: caseB,
    });
    assert.equal(evalUnknown.status, 'incomplete_attendance');
    assert.equal(evalUnknown.statusLabel, 'Chưa xác định số chưa ĐD');
    console.log('✓ [19/24] Edge cases unmarkedCount & unmarkedStatus (known vs unknown, không +1 giả): PASS');
  }

  // ---------------------------------------------------------------------------
  // 20. Khử trùng theo sessionId, xung đột markedAt & tách biệt slot sessionId=null
  // ---------------------------------------------------------------------------
  {
    const d = '2026-12-09';
    let conflictCount = 0;

    const agg = aggregateCalendarSessions(
      [
        // Trùng sessionId=900 nhưng markedAt mới hơn có present ít hơn (không chọn theo recorded lớn hơn!)
        {
          date: d,
          classId: 50,
          shiftId: 1,
          sessionId: 900,
          state: 'marked',
          due: true,
          present: 25,
          recorded: 25,
          expected: 25,
          markedAt: '2026-12-09T09:00:00.000Z',
        },
        {
          date: d,
          classId: 50,
          shiftId: 1,
          sessionId: 900,
          state: 'marked',
          due: true,
          present: 19,
          recorded: 19,
          expected: 25,
          markedAt: '2026-12-09T10:30:00.000Z',
        },
        // 2 slot khác nhau cùng classId=51, shiftId=2, đều sessionId=null (một regular missed, một extra hoặc khác khung giờ) -> không được gộp mất
        {
          date: d,
          classId: 51,
          shiftId: 2,
          sessionId: null,
          state: 'missed',
          due: true,
          isExtra: false,
          startTime: '17:30',
          endTime: '19:00',
          present: 0,
          absent: 0,
          makeup: 0,
          expected: 11,
          recorded: null,
        },
        {
          date: d,
          classId: 51,
          shiftId: 2,
          sessionId: null,
          state: 'upcoming',
          due: false,
          isExtra: true,
          startTime: '19:15',
          endTime: '20:45',
          present: 0,
          absent: 0,
          makeup: 0,
          expected: 9,
          recorded: null,
        },
      ],
      d,
      '1',
      {
        onDuplicateConflict: () => {
          conflictCount += 1;
        },
      }
    );

    assert.equal(conflictCount, 1, 'Phải phát hiện và log xung đột duplicate sessionId');
    assert.equal(agg.present, 19, 'Phải ưu tiên bản ghi có markedAt mới hơn (19) thay vì recorded lớn hơn (25)');
    assert.equal(agg.dueSessions, 2, 'Slot sessionId=null missed + sessionId=900 phải đều được giữ');
    assert.equal(agg.missedSessions, 1);
    assert.equal(agg.unmarkedCount, 11);
    assert.equal(agg.upcomingSessions, 1, 'Slot sessionId=null upcoming không bị gộp mất');
    console.log('✓ [20/24] Khử trùng sessionId, ưu tiên markedAt & bảo toàn slot sessionId=null: PASS');
  }

  // ---------------------------------------------------------------------------
  // 21. Kiểm tra hợp đồng JSON calendar (ngày rỗng hợp lệ vs payload sai cấu trúc/HTML)
  // ---------------------------------------------------------------------------
  {
    let mode: 'valid_data' | 'valid_empty' | 'missing_classes' | 'array' | 'html_200' = 'valid_data';

    const mockFetch: typeof fetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ data: { id: 1, username: 'admin' } }), {
          status: 200,
          headers: { 'set-cookie': 'sid=ok; Path=/' },
        });
      }
      if (url.includes('/api/class-sessions/calendar')) {
        if (mode === 'valid_data') {
          return new Response(
            JSON.stringify({
              data: {
                classes: [{ classId: 1 }],
                sessions: [
                  {
                    date: '2026-12-09',
                    classId: 1,
                    shiftId: 1,
                    sessionId: 701,
                    state: 'marked',
                    due: true,
                    present: 42,
                    makeup: 3,
                    supplementary: 2,
                    absent: 1,
                    expected: 46,
                    recorded: 46,
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }
        if (mode === 'valid_empty') {
          return new Response(JSON.stringify({ data: { classes: [], sessions: [] } }), { status: 200 });
        }
        if (mode === 'missing_classes') {
          return new Response(JSON.stringify({ data: { sessions: [] } }), { status: 200 });
        }
        if (mode === 'array') {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response('<html><body>The page could not be found</body></html>', { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    const connector = new VietBacConnectorService({
      customFetch: mockFetch,
      skipDiskLoad: true,
      enableStructuredLogs: false,
    });
    connector.updateConfig({
      apiUrl: 'https://app.giaoducvietbac.edu.vn',
      username: 'admin',
      password: 'pwd',
      syncIntervalSec: 60,
    });

    // Ngày chưa từng có cache trả về { classes: [], sessions: [] } -> hợp lệ với 0
    mode = 'valid_empty';
    const emptyRes = await connector.syncBranchAttendance({
      branchCode: 'chan-mong',
      branchName: 'Chân Mộng',
      attendanceBranchId: '9',
      reportDate: '2026-12-09',
      forceRefresh: true,
    });
    assert.equal(emptyRes.status, 'synced');
    assert.equal(emptyRes.record?.totalRecorded, 0);

    // Chưa có cache mà trả về missing_classes -> error (record: null), không cache 0
    mode = 'missing_classes';
    const malformedUncached = await connector.syncBranchAttendance({
      branchCode: 'quang-vinh',
      branchName: 'Quang Vinh',
      attendanceBranchId: '10',
      reportDate: '2026-12-09',
      forceRefresh: true,
    });
    assert.equal(malformedUncached.status, 'error');
    assert.equal(malformedUncached.record, null);

    // Đã có dữ liệu hợp lệ (47) rồi API trả missing_classes / array / HTML 200 -> giữ stale_cache=47, không ghi đè 0
    mode = 'valid_data';
    const okRes = await connector.syncBranchAttendance({
      branchCode: 'lam-thao',
      branchName: 'Lâm Thao',
      attendanceBranchId: '6',
      reportDate: '2026-12-09',
      forceRefresh: true,
    });
    assert.equal(okRes.status, 'synced');
    assert.equal(okRes.record?.totalAttending, 47);

    for (const badMode of ['missing_classes', 'array', 'html_200'] as const) {
      mode = badMode;
      const badRes = await connector.syncBranchAttendance({
        branchCode: 'lam-thao',
        branchName: 'Lâm Thao',
        attendanceBranchId: '6',
        reportDate: '2026-12-09',
        forceRefresh: true,
      });
      assert.equal(badRes.status, 'stale', `Payload lỗi (${badMode}) phải fallback về stale`);
      assert.equal(badRes.record?.dataSource, 'stale_cache');
      assert.equal(badRes.record?.totalAttending, 47, `Không được ghi đè số 0 khi ${badMode}`);
    }
    console.log('✓ [21/24] Xác thực hợp đồng JSON calendar & bảo vệ cache trước payload lỗi/HTML: PASS');
  }

  // ---------------------------------------------------------------------------
  // 22. Cô lập cache theo attendanceBranchId, forceRefresh & monotonic syncSeq
  // ---------------------------------------------------------------------------
  {
    let apiCount = 0;
    let slowFirst = false;

    const mockFetch: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers || {}) as Record<string, string>;
      if (url.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ data: { id: 1, username: 'admin' } }), {
          status: 200,
          headers: { 'set-cookie': 'sid=ok; Path=/' },
        });
      }
      if (url.includes('/api/class-sessions/calendar')) {
        apiCount += 1;
        const callIndex = apiCount;
        const branchHeader = headers['X-Branch-Id'];

        if (slowFirst && callIndex === 3) {
          await new Promise((r) => setTimeout(r, 60));
          return new Response(
            JSON.stringify({
              data: {
                classes: [],
                sessions: [
                  {
                    date: '2026-12-09',
                    classId: 1,
                    shiftId: 1,
                    sessionId: 801,
                    state: 'marked',
                    due: true,
                    present: 11,
                    expected: 11,
                    recorded: 11,
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }

        const presentVal = branchHeader === '66' ? 88 : slowFirst ? 22 : 10;
        return new Response(
          JSON.stringify({
            data: {
              classes: [],
              sessions: [
                {
                  date: '2026-12-09',
                  classId: 1,
                  shiftId: 1,
                  sessionId: 801,
                  state: 'marked',
                  due: true,
                  present: presentVal,
                  expected: presentVal,
                  recorded: presentVal,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const connector = new VietBacConnectorService({
      customFetch: mockFetch,
      skipDiskLoad: true,
      enableStructuredLogs: false,
    });
    connector.updateConfig({
      apiUrl: 'https://app.giaoducvietbac.edu.vn',
      username: 'admin',
      password: 'pwd',
      syncIntervalSec: 60,
    });

    // Lần 1 với attendanceBranchId = '6' -> present = 10
    const b6 = await connector.syncBranchAttendance({
      branchCode: 'lam-thao',
      attendanceBranchId: '6',
      reportDate: '2026-12-09',
      forceRefresh: false,
    });
    assert.equal(b6.record?.present, 10);
    assert.equal(apiCount, 1);

    // Đổi attendanceBranchId = '66' (cùng branchCode & reportDate) -> KHÔNG được lấy cache của '6'
    const b66 = await connector.syncBranchAttendance({
      branchCode: 'lam-thao',
      attendanceBranchId: '66',
      reportDate: '2026-12-09',
      forceRefresh: false,
    });
    assert.equal(b66.record?.present, 88);
    assert.equal(apiCount, 2);

    // Out-of-order response check: call 3 (chậm -> 11) không được ghi đè call 4 (mới hơn -> 22)
    slowFirst = true;
    const pSlowOlder = connector.syncBranchAttendance({
      branchCode: 'ha-thuong',
      attendanceBranchId: '2',
      reportDate: '2026-12-09',
      forceRefresh: true,
    });
    await new Promise((r) => setTimeout(r, 10));
    // Force a new distinct in-flight task by passing forceRefresh=false (ttl key) right after forceRefresh=true started
    const pFastNewer = connector.syncBranchAttendance({
      branchCode: 'ha-thuong',
      attendanceBranchId: '2',
      reportDate: '2026-12-09',
      forceRefresh: false,
    });

    await Promise.all([pSlowOlder, pFastNewer]);
    const finalCached = connector.getCachedRecord('2026-12-09', 'ha-thuong', '2');
    assert.equal(
      finalCached?.present,
      22,
      'Phản hồi chậm từ yêu cầu cũ hơn không được ghi đè kết quả mới hơn trong cache'
    );
    console.log('✓ [22/24] Cô lập cache theo attendanceBranchId & bảo vệ thứ tự syncSeq: PASS');
  }

  // ---------------------------------------------------------------------------
  // 23. preferLatest trong evaluateReconciliation & helper toCleanSnapshot
  // ---------------------------------------------------------------------------
  {
    const savedSnapshot = aggregateCalendarSessions(
      [
        {
          date: '2026-12-09',
          classId: 1,
          shiftId: 1,
          sessionId: 1,
          state: 'partial',
          due: true,
          present: 15,
          absent: 2,
          expected: 20,
          recorded: 17,
        },
      ],
      '2026-12-09',
      '6',
      '2026-12-09T17:00:00.000Z'
    );

    const liveAttendance = {
      ...aggregateCalendarSessions(
        [
          {
            date: '2026-12-09',
            classId: 1,
            shiftId: 1,
            sessionId: 1,
            state: 'marked',
            due: true,
            present: 18,
            absent: 2,
            expected: 20,
            recorded: 20,
          },
        ],
        '2026-12-09',
        '6',
        '2026-12-09T19:00:00.000Z'
      ),
      id: '2026-12-09_lam-thao',
      reportDate: '2026-12-09',
      branchCode: 'lam-thao',
      dataSource: 'api' as const,
      isStale: false,
    };

    const evalLatest = evaluateReconciliation({
      actualAttending: 18,
      actualAbsent: 2,
      branch: { attendanceBranchId: '6' },
      savedSnapshot,
      liveAttendance,
      preferLatest: true,
    });
    assert.equal(evalLatest.snapshotDiverged, true);
    assert.equal(evalLatest.effectiveMetrics?.present, 18, 'preferLatest phải dùng liveAttendance');
    assert.equal(evalLatest.status, 'matched');
    assert.equal(savedSnapshot.present, 15, 'savedSnapshot gốc không bị biến đổi');

    const cleaned = toCleanSnapshot(liveAttendance) as unknown as Record<string, unknown>;
    assert.equal(cleaned.dataSource, undefined, 'toCleanSnapshot phải loại bỏ trường transient dataSource');
    assert.equal(cleaned.isStale, undefined);
    assert.equal(cleaned.unmarkedStatus, 'known');
    console.log('✓ [23/24] evaluateReconciliation(preferLatest) & toCleanSnapshot: PASS');
  }

  // ---------------------------------------------------------------------------
  // 24. Đối soát chéo /api/reports/dashboard chỉ trong ngày hôm nay (giờ VN) & nhiều cơ sở
  // ---------------------------------------------------------------------------
  {
    const vietnamToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
      new Date()
    );
    let dashboardCalls = 0;

    const mockFetch: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers || {}) as Record<string, string>;
      if (url.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ data: { id: 1, username: 'admin' } }), {
          status: 200,
          headers: { 'set-cookie': 'sid=ok; Path=/' },
        });
      }
      if (url.includes('/api/class-sessions/calendar')) {
        const bId = headers['X-Branch-Id'];
        const dateParam = new URL(url).searchParams.get('from') || vietnamToday;
        return new Response(
          JSON.stringify({
            data: {
              classes: [],
              sessions:
                bId === '1'
                  ? [
                      {
                        date: dateParam,
                        classId: 1,
                        shiftId: 1,
                        sessionId: 1001,
                        state: 'marked',
                        due: true,
                        present: 100,
                        makeup: 5,
                        supplementary: 3,
                        absent: 6,
                        unreachable: 2,
                        expected: 111,
                        recorded: 111,
                      },
                    ]
                  : [
                      {
                        date: dateParam,
                        classId: 2,
                        shiftId: 1,
                        sessionId: 1002,
                        state: 'marked',
                        due: false,
                        isExtra: true,
                        present: 0,
                        makeup: 4,
                        supplementary: 6,
                        absent: 0,
                        expected: 4,
                        recorded: 4,
                      },
                    ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/reports/dashboard')) {
        dashboardCalls += 1;
        return new Response(
          JSON.stringify({
            data: {
              todayMarking: {
                totals: { due: 1, marked: 1, partial: 0, missed: 0 },
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const connector = new VietBacConnectorService({
      customFetch: mockFetch,
      skipDiskLoad: true,
      enableStructuredLogs: false,
    });
    connector.updateConfig({
      apiUrl: 'https://app.giaoducvietbac.edu.vn',
      username: 'admin',
      password: 'pwd',
      syncIntervalSec: 60,
    });

    // Ngày quá khứ -> KHÔNG gọi /api/reports/dashboard
    await connector.syncBranchAttendance({
      branchCode: 'hung-son',
      attendanceBranchId: '1',
      reportDate: '2026-12-01',
      forceRefresh: true,
    });
    assert.equal(dashboardCalls, 0, 'Không được gọi /api/reports/dashboard cho ngày quá khứ');

    // Ngày hôm nay -> có gọi /api/reports/dashboard & đồng bộ nhiều cơ sở
    const [r1, r2] = await Promise.all([
      connector.syncBranchAttendance({
        branchCode: 'hung-son',
        attendanceBranchId: '1',
        reportDate: vietnamToday,
        forceRefresh: true,
      }),
      connector.syncBranchAttendance({
        branchCode: 'thanh-mieu',
        attendanceBranchId: '5',
        reportDate: vietnamToday,
        forceRefresh: true,
      }),
    ]);

    assert.equal(dashboardCalls, 2);
    assert.equal(r1.record?.totalAttending, 108);
    assert.equal(r2.record?.totalAttending, 10);
    assert.equal((r1.record?.totalAttending || 0) + (r2.record?.totalAttending || 0), 118);
    console.log('✓ [24/28] Đối soát /api/reports/dashboard theo ngày VN & tổng hợp nhiều cơ sở: PASS');
  }

  // ---------------------------------------------------------------------------
  // 25. Tự động tổng hợp danh sách lớp & sĩ số từ API điểm danh (buildClassSummariesFromCalendar + VietBacConnectorService)
  // ---------------------------------------------------------------------------
  {
    const d = '2026-12-10';
    const rawClasses: RawCalendarClass[] = [
      {
        classId: 501,
        name: 'Toán 9A1',
        subjectName: 'Toán',
        teachers: [{ fullName: 'Nguyễn Thị Lan' }],
      },
      {
        classId: 502,
        name: 'Tiếng Anh 8B',
        subjectName: 'Tiếng Anh',
        teachers: [{ name: 'Trần Văn Minh' }, { fullName: 'Lê Thu Hà' }],
      },
      {
        classId: 503,
        name: 'Vật Lý 9C (Dời lịch)',
        subjectName: 'Vật Lý',
        teachers: [{ fullName: 'Phạm Văn Nam' }],
      },
    ];
    const rawSessions: RawCalendarSession[] = [
      {
        date: d,
        classId: 501,
        shiftId: 1,
        sessionId: 9001,
        startTime: '17:30',
        endTime: '19:00',
        state: 'marked',
        due: true,
        present: 14,
        makeup: 1,
        supplementary: 2,
        absent: 2,
        unreachable: 1,
        expected: 19,
        recorded: 19,
      },
      // Duplicate session -> must be deduplicated
      {
        date: d,
        classId: 501,
        shiftId: 1,
        sessionId: 9001,
        state: 'marked',
        due: true,
        present: 14,
        makeup: 1,
        supplementary: 2,
        absent: 2,
        unreachable: 1,
        expected: 19,
        recorded: 19,
      },
      {
        date: d,
        classId: 502,
        shiftId: 2,
        sessionId: 9002,
        state: 'marked',
        due: true,
        present: 10,
        makeup: 0,
        supplementary: 0,
        absent: 1,
        unreachable: 0,
        expected: 11,
        recorded: 11,
      },
      // Moved session -> must be excluded from classSummaries
      {
        date: d,
        classId: 503,
        shiftId: 1,
        sessionId: 9003,
        state: 'moved',
        due: false,
        present: 12,
        expected: 12,
        recorded: 12,
      },
    ];

    const summaries = buildClassSummariesFromCalendar(rawClasses, rawSessions, d);
    assert.equal(summaries.length, 2, 'Chỉ tổng hợp 2 lớp hoạt động (loại lớp moved)');
    const anh8b = summaries.find((c) => c.classId === '502');
    const toan9a1 = summaries.find((c) => c.classId === '501');
    assert.ok(toan9a1);
    assert.equal(toan9a1.className, 'Toán 9A1');
    assert.equal(toan9a1.subjectName, 'Toán');
    assert.equal(toan9a1.teacherName, 'Nguyễn Thị Lan');
    assert.equal(toan9a1.attendingCount, 17, 'Có mặt = 14 C + 1 B + 2 TC = 17');
    assert.equal(toan9a1.totalStudents, 19);
    assert.equal(toan9a1.shiftLabel, '17:30-19:00');
    assert.ok(anh8b);
    assert.equal(anh8b.teacherName, 'Trần Văn Minh, Lê Thu Hà');
    assert.equal(anh8b.attendingCount, 10);
    assert.equal(anh8b.totalStudents, 11);

    // Verify VietBacConnectorService attaches classSummaries on sync
    const mockFetch: typeof fetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ data: { id: 1, username: 'admin' } }), {
          status: 200,
          headers: { 'set-cookie': 'sid=ok; Path=/' },
        });
      }
      if (url.includes('/api/class-sessions/calendar')) {
        return new Response(
          JSON.stringify({ data: { classes: rawClasses, sessions: rawSessions } }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };
    const connector = new VietBacConnectorService({
      customFetch: mockFetch,
      skipDiskLoad: true,
      enableStructuredLogs: false,
    });
    connector.updateConfig({
      apiUrl: 'https://app.giaoducvietbac.edu.vn',
      username: 'admin',
      password: 'pwd',
      syncIntervalSec: 60,
    });
    const syncRes = await connector.syncBranchAttendance({
      branchCode: 'lam-thao',
      attendanceBranchId: '6',
      reportDate: d,
      forceRefresh: true,
    });
    assert.equal(syncRes.record?.classSummaries?.length, 2);
    assert.equal(syncRes.record?.classSummaries?.[1].className, 'Toán 9A1');
    console.log('✓ [25/28] Tự động tổng hợp danh sách lớp & sĩ số từ API điểm danh: PASS');
  }

  // ---------------------------------------------------------------------------
  // 26. Kế thừa sự vụ chưa xong sang ngày hôm sau & tự chuyển trạng thái Quá hạn
  // ---------------------------------------------------------------------------
  {
    const priorReport: DailyReport = {
      id: '2026-12-09_lam-thao',
      reportDate: '2026-12-09',
      branchCode: 'lam-thao',
      branchName: 'Lâm Thao',
      attendingCount: 50,
      absentCount: 2,
      generalNotes: 'Ổn định',
      teacherWorkNotes: 'Ổn định',
      issuesAndProposals: 'Không có',
      hasUrgentIssue: false,
      authorUid: 'u1',
      authorName: 'QL Lâm Thao',
      classIncidentReport: {
        summary: { newCount: 1, inProgressCount: 1, overdueCount: 0, resolvedCount: 1 },
        classRows: [],
        incidents: [
          {
            id: 'inc_1',
            category: 'attendance',
            className: 'Toán 9A1',
            studentName: 'Nguyễn Văn A',
            issueDescription: 'Nghỉ không phép',
            occurrenceCount: 2,
            actionsTaken: 'Đã gọi điện PH',
            parentFeedback: 'PH xin cho con học bù',
            proposedPlan: 'Sắp xếp học bù thứ 6',
            owner: 'QL Lâm Thao',
            dueDate: '2026-12-12',
            status: 'new',
          },
          {
            id: 'inc_2',
            category: 'academic',
            className: 'Anh 8B',
            studentName: 'Trần Thị B',
            issueDescription: 'Không làm bài tập 2 buổi liên tiếp',
            occurrenceCount: 2,
            actionsTaken: 'GV đã nhắc',
            parentFeedback: 'Chưa nghe máy',
            proposedPlan: 'Gọi lại PH và ở lại 15 phút hoàn thành bài',
            owner: 'GVCN',
            dueDate: '2026-12-09', // Past due relative to 2026-12-10
            status: 'in_progress',
          },
          {
            id: 'inc_done',
            category: 'conduct',
            className: 'Văn 7A',
            studentName: 'Lê Văn C',
            issueDescription: 'Nói chuyện riêng',
            occurrenceCount: 1,
            actionsTaken: 'Nhắc nhở',
            parentFeedback: 'PH đồng thuận',
            proposedPlan: 'Theo dõi thêm',
            owner: 'GVCN',
            dueDate: '2026-12-09',
            status: 'resolved',
          },
        ],
        boardSupportRequests: '',
      },
    };

    const carry = extractCarryOverIncidents([priorReport], 'lam-thao', '2026-12-10');
    assert.equal(carry.sourceDate, '2026-12-09');
    assert.equal(carry.incidents.length, 2, 'Chỉ giữ lại sự vụ chưa xong, loại bỏ sự vụ đã xong');
    const c1 = carry.incidents.find((i) => i.id === 'inc_1');
    const c2 = carry.incidents.find((i) => i.id === 'inc_2');
    assert.equal(c1?.status, 'in_progress', 'Sự vụ mới từ hôm trước chuyển sang Đang xử lý');
    assert.equal(c1?.carriedOverFromDate, '2026-12-09');
    assert.equal(c2?.status, 'overdue', 'Sự vụ hết hạn (09/12 < 10/12) tự động chuyển sang Quá hạn');
    assert.equal(c2?.carriedOverFromDate, '2026-12-09');
    console.log('✓ [26/28] Kế thừa sự vụ chưa xong sang ngày hôm sau & tự đánh dấu Quá hạn: PASS');
  }

  // ---------------------------------------------------------------------------
  // 27. Kiểm tra ràng buộc bắt buộc: mọi sự vụ phải có đề xuất phương án xử lý; quá hạn phải có lý do + phương án khác
  // ---------------------------------------------------------------------------
  {
    const baseReport: ClassIncidentReport = {
      summary: { newCount: 1, inProgressCount: 0, overdueCount: 0, resolvedCount: 0 },
      classRows: [],
      incidents: [
        {
          id: 'inc_missing_plan',
          category: 'retention',
          className: 'Toán 9A1',
          studentName: 'Phạm Minh D',
          issueDescription: 'Học sinh có ý định nghỉ học',
          occurrenceCount: 1,
          actionsTaken: 'Đã trao đổi sơ bộ',
          parentFeedback: 'Chưa chốt',
          proposedPlan: '   ', // Missing proposed plan!
          owner: 'QL cơ sở',
          dueDate: '2026-12-11',
          status: 'new',
        },
      ],
      boardSupportRequests: '',
    };

    const errMissingPlan = validateClassIncidentReport(baseReport, '2026-12-10');
    assert.ok(
      errMissingPlan && errMissingPlan.includes('Đề xuất phương án xử lý'),
      'Phải chặn gửi báo cáo khi sự vụ thiếu đề xuất phương án xử lý'
    );

    const overdueWithoutReason: ClassIncidentReport = {
      ...baseReport,
      incidents: [
        {
          ...baseReport.incidents[0],
          proposedPlan: 'Hẹn gặp phụ huynh trực tiếp',
          dueDate: '2026-12-08', // Past due on 2026-12-10!
          status: 'in_progress',
          overdueReason: '',
          alternativePlan: '',
        },
      ],
    };
    const errOverdue = validateClassIncidentReport(overdueWithoutReason, '2026-12-10');
    assert.ok(
      errOverdue && errOverdue.includes('QUÁ HẠN'),
      'Phải yêu cầu lý do quá hạn và đề xuất phương án khác khi quá hạn'
    );

    const validOverdue: ClassIncidentReport = {
      ...overdueWithoutReason,
      incidents: [
        {
          ...overdueWithoutReason.incidents[0],
          overdueReason: 'Phụ huynh đi công tác đến 11/12 mới về',
          alternativePlan: 'Gọi video trao đổi với phụ huynh lúc 20h00 tối nay và mời dự giờ thứ 7',
        },
      ],
    };
    assert.equal(validateClassIncidentReport(validOverdue, '2026-12-10'), null);
    console.log('✓ [27/28] Ràng buộc bắt buộc đề xuất phương án xử lý & lý do + phương án khác khi quá hạn: PASS');
  }

  // ---------------------------------------------------------------------------
  // 28. Chuẩn hóa dữ liệu sự vụ (sanitizeClassIncidentReport & computeClassIncidentSummary) trước khi lưu Firestore
  // ---------------------------------------------------------------------------
  {
    const dirty: ClassIncidentReport = {
      summary: { newCount: 99, inProgressCount: 99, overdueCount: 99, resolvedCount: 99 },
      classRows: [
        {
          classId: '501',
          className: '  Toán 9A1  ',
          subjectName: 'Toán',
          teacherName: 'Cô Lan',
          attendingCount: 15,
          totalStudents: 16,
          source: 'app',
          anomalyNote: '  1 HS nghỉ không phép  ',
        },
        {
          classId: 'empty_manual',
          className: '   ',
          subjectName: '',
          teacherName: '',
          attendingCount: 0,
          totalStudents: 0,
          source: 'manual',
          anomalyNote: '',
        },
      ],
      incidents: [
        {
          id: 'inc_a',
          category: 'parent',
          className: 'Toán 9A1',
          studentName: 'Nguyễn A',
          issueDescription: 'Đã gọi 2 lần không liên lạc được',
          occurrenceCount: 2,
          actionsTaken: 'Gọi 2 lần, nhắn Zalo',
          parentFeedback: 'Chưa phản hồi',
          proposedPlan: 'Nhờ GVCN nhắn nhóm phụ huynh và gọi lại lúc 19h',
          owner: 'QL cơ sở',
          dueDate: '2026-12-10',
          status: 'new',
          overdueReason: '',
          alternativePlan: undefined,
        },
        {
          id: 'inc_b',
          category: 'class_facility',
          className: 'Anh 8B',
          studentName: 'GV Trần B',
          issueDescription: 'Giáo viên đi muộn 10 phút',
          occurrenceCount: 1,
          actionsTaken: 'QL vào ổn định lớp',
          parentFeedback: 'Không có',
          proposedPlan: 'Nhắc nhở bằng văn bản và kiểm tra chấm công tuần này',
          owner: 'QL cơ sở',
          dueDate: '2026-12-09',
          status: 'in_progress',
          overdueReason: 'Chưa họp được với GV cuối buổi',
          alternativePlan: 'Họp trực tiếp đầu giờ sáng mai lúc 8h30',
        },
      ],
      parentSignature: {
        signedCount: 142,
        totalCount: 150,
        ratePercent: null,
        note: '  Còn 8 HS chưa có chữ ký ở lớp Toán 8A  ',
      },
      boardSupportRequests: '  Đề nghị BGĐ duyệt sửa điều hòa phòng 202  ',
    };

    const clean = sanitizeClassIncidentReport(dirty, '2026-12-10');
    assert.equal(clean.classRows.length, 1, 'Loại bỏ dòng lớp trống');
    assert.equal(clean.classRows[0].className, 'Toán 9A1');
    assert.equal(clean.classRows[0].anomalyNote, '1 HS nghỉ không phép');
    assert.equal(clean.summary.newCount, 1);
    assert.equal(clean.summary.overdueCount, 1, 'Tự tính lại summary chuẩn theo reportDate');
    assert.equal(clean.incidents[1].status, 'overdue');
    assert.equal(
      Object.prototype.hasOwnProperty.call(clean.incidents[0], 'overdueReason'),
      false,
      'Không lưu trường optional rỗng lên Firestore'
    );
    assert.equal(clean.parentSignature?.signedCount, 142);
    assert.equal(clean.parentSignature?.totalCount, 150);
    assert.equal(clean.parentSignature?.ratePercent, 94.7, 'Tự tính tỉ lệ chữ ký = 142/150 = 94.7%');
    assert.equal(clean.parentSignature?.note, 'Còn 8 HS chưa có chữ ký ở lớp Toán 8A');
    assert.equal(clean.boardSupportRequests, 'Đề nghị BGĐ duyệt sửa điều hòa phòng 202');

    // Validate signedCount > totalCount is rejected
    const invalidSigErr = validateClassIncidentReport(
      {
        ...clean,
        parentSignature: { signedCount: 160, totalCount: 150, ratePercent: 100 },
      },
      '2026-12-10'
    );
    assert.ok(invalidSigErr && invalidSigErr.includes('chữ ký'), 'Phải báo lỗi khi số đã ký > tổng cần ký');

    const recomputed = computeClassIncidentSummary(clean.incidents, '2026-12-10');
    assert.deepEqual(recomputed, {
      newCount: 1,
      inProgressCount: 0,
      overdueCount: 1,
      resolvedCount: 0,
    });
    console.log('✓ [28/28] Chuẩn hóa ClassIncidentReport, tỉ lệ chữ ký PH & tính thống kê sự vụ: PASS');
  }

  console.log('\n=== TẤT CẢ 28/28 KỊCH BẢN KIỂM THỬ ĐỀU THÀNH CÔNG (100% PASS) ===');
}

runAllTests().catch((err) => {
  console.error('Kiểm thử thất bại:', err);
  process.exit(1);
});
