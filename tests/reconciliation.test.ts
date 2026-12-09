import assert from 'node:assert/strict';
import {
  CURRENT_CALCULATION_VERSION,
  DEFAULT_VIET_BAC_BRANCHES,
  RawCalendarSession,
  RemoteBranchItem,
  aggregateCalendarSessions,
  evaluateReconciliation,
  findDuplicateBranchLinks,
  getAvailableSoftwareStudentCount,
  getRecalculatedSnapshotMetrics,
  hasAttendanceChangedSinceSnapshot,
  mergeDefaultBranchesPreservingLinks,
  suggestRemoteBranchMatch,
} from '../src/types';
import { VietBacConnectorService } from '../server/vietbacService';

async function runAllTests() {
  console.log('=== BẮT ĐẦU CHẠY BỘ KIỂM THỬ ĐỐI SOÁT & ĐỒNG BỘ ĐIỂM DANH (17 KỊCH BẢN) ===\n');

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
  // 13. Không dùng tăng cường (TC) để bù trừ số học sinh chính khóa chưa điểm danh
  // ---------------------------------------------------------------------------
  {
    const reportDate = '2026-12-08';
    const agg = aggregateCalendarSessions(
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
          supplementary: 5, // 5 lượt TC không được phép bù trừ vào 3 lượt chính khóa chưa ĐD
          expected: 10,
          recorded: null, // Cố tình thiếu recorded để kiểm tra fallback
        },
      ],
      reportDate,
      '202'
    );

    assert.equal(agg.present, 6);
    assert.equal(agg.supplementary, 5);
    assert.equal(agg.totalAttending, 11, 'Tổng đi học (C + B + TC) = 6 + 0 + 5 = 11');
    assert.equal(
      agg.unmarkedCount,
      3,
      'Chưa điểm danh phải là 10 - (6 + 1) = 3, tuyệt đối không lấy TC=5 bù trừ'
    );
    assert.equal(agg.totalRecorded, 12);
    console.log('✓ [13/17] Không dùng TC bù trừ unmarkedCount khi thiếu recorded: PASS');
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
  // 17. Backend sync service trả về totalAttending = C + B + TC & calculationVersion = 2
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
    assert.equal(res.record?.calculationVersion, 2);
    assert.ok(res.record?.signature && res.record.signature.length >= 16);
    console.log('✓ [17/17] Backend sync service trả về C + B + TC và calculationVersion = 2: PASS');
  }

  console.log('\n=== TẤT CẢ 17/17 KỊCH BẢN KIỂM THỬ ĐỀU THÀNH CÔNG (100% PASS) ===');
}

runAllTests().catch((err) => {
  console.error('Kiểm thử thất bại:', err);
  process.exit(1);
});
