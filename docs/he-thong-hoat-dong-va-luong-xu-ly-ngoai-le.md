# Hệ thống xếp lịch thi — cách hoạt động và các luồng xử lý ngoại lệ

**Đối tượng đọc:** thành viên nhóm, người bảo trì, người chấm/đánh giá đồ án.
**Cập nhật:** 2026-12-08.
**Phạm vi:** toàn bộ mã nguồn trong repo (`src/ui`, `src/algo`, `src/backend`, `scripts`, `database`, `mysql-replication`).

> Tài liệu mô tả **đúng như code đang chạy**, không phải đề xuất thiết kế. Mỗi khẳng định đều
> kèm tên file để đối chiếu được.

---

## Mục lục

1. [Tổng quan kiến trúc](#1-tổng-quan-kiến-trúc)
2. [Danh mục thành phần và trách nhiệm](#2-danh-mục-thành-phần-và-trách-nhiệm)
3. [Mô hình dữ liệu](#3-mô-hình-dữ-liệu)
4. [Luồng 1 — Đăng nhập](#4-luồng-1--đăng-nhập)
5. [Luồng 2 — Đọc dữ liệu đầu vào](#5-luồng-2--đọc-dữ-liệu-đầu-vào)
6. [Luồng 3 — Xếp lịch](#6-luồng-3--xếp-lịch)
7. [Luồng 4 — Công bố và tra cứu lịch](#7-luồng-4--công-bố-và-tra-cứu-lịch)
8. [Luồng 5 — Import CSV cấm thi](#8-luồng-5--import-csv-cấm-thi)
9. [Luồng 6 — Trạng thái dự thi và danh sách dự thi](#9-luồng-6--trạng-thái-dự-thi-và-danh-sách-dự-thi)
10. [Luồng 7 — Tra cứu sinh viên](#10-luồng-7--tra-cứu-sinh-viên)
11. [Luồng 8 — Sinh dữ liệu mẫu](#11-luồng-8--sinh-dữ-liệu-mẫu)
12. [Bảng API đầy đủ](#12-bảng-api-đầy-đủ)
13. [Xử lý ngoại lệ theo tầng](#13-xử-lý-ngoại-lệ-theo-tầng)
14. [Bảng tra cứu ngoại lệ → hành động](#14-bảng-tra-cứu-ngoại-lệ--hành-động)
15. [Giới hạn đã biết](#15-giới-hạn-đã-biết)
16. [Phụ lục — lệnh kiểm tra nhanh](#16-phụ-lục--lệnh-kiểm-tra-nhanh)
17. [Quy mô 5.000 sinh viên: giới hạn và so sánh thuật toán](#17-quy-mô-5000-sinh-viên-giới-hạn-và-so-sánh-thuật-toán)
18. [Thuật toán tác động lên dữ liệu sẵn có: chia phòng, chia khung giờ](#18-thuật-toán-tác-động-lên-dữ-liệu-sẵn-có-chia-phòng-chia-khung-giờ)
19. [CP-SAT vs GA: đối chứng và bảng so sánh trong hệ thống](#19-cp-sat-vs-ga-đối-chứng-và-bảng-so-sánh-trong-hệ-thống)

---

## 1. Tổng quan kiến trúc

Hệ thống là **một ứng dụng Next.js nói trực tiếp với MySQL**, cộng thêm **một tiến trình Python chỉ
tồn tại trong lúc bấm "Xếp lịch thi"**. Không có backend Python thường trực.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Trình duyệt                                                                  │
│   Pages (client component) ── fetch ──▶ Route handlers                       │
│   localStorage: user đăng nhập + tham số bộ giải + kết quả xếp lịch           │
└───────────────────────────┬──────────────────────────────────────────────────┘
                            │ HTTP same-origin, /api/...
┌───────────────────────────▼──────────────────────────────────────────────────┐
│ Next.js server (node runtime) — src/ui                                       │
│   app/(app)/*        : 10 trang nghiệp vụ                                    │
│   app/api/*/route.ts : 9 endpoint                                            │
│   lib/repository.ts  : đọc dữ liệu đầu vào (SQL)                             │
│   lib/status.ts      : trạng thái dự thi, import CSV, tra cứu                 │
│   lib/schedule-persistence.ts : ghi + công bố phương án (1 transaction)       │
│   lib/db.ts          : pool mysql2 master/slave, tự đọc .env ở gốc repo       │
└──────┬───────────────────────────────────────────┬───────────────────────────┘
       │ mysql2 (pool 5 conn/role)                 │ spawn(stdin/stdout JSON)
┌──────▼───────────────────────┐      ┌───────────▼───────────────────────────┐
│ MySQL master 127.0.0.1:23306 │ repl │ Python (.venv / CPython, có ortools)  │
│ MySQL slave  127.0.0.1:23307 │─────▶│  src/algo/solve_cli.py                │
│  Docker: mysql-replication   │      │  src/algo/exam_scheduler.py (CP-SAT)  │
└──────────────────────────────┘      └───────────────────────────────────────┘
```

Quy tắc bất di bất dịch:

| Quy tắc | Lý do |
|---|---|
| **Đọc** thường đi `slave`; **ghi** và **đọc-sau-ghi** đi `master` | slave là bản sao chỉ đọc, đọc slave ngay sau khi ghi sẽ thấy dữ liệu cũ |
| Next.js chạy trên máy thật, MySQL chạy trong Docker | chuỗi kết nối của Next.js phải là `127.0.0.1:23306/23307`, không dùng `mysql-master` |
| Bộ giải là **child process mỗi request**, không phải service | đơn giản triển khai, nhưng request bị giữ tới hết `timeLimit` |
| Mọi thay đổi lịch đi qua **một transaction** trong `publishSchedule()` | không bao giờ có phương án nửa vời |

---

## 2. Danh mục thành phần và trách nhiệm

### 2.1. Tầng giao diện (`src/ui/app/**/page.tsx`)

| Trang | Vai trò | Nguồn dữ liệu |
|---|---|---|
| `/login` | Đăng nhập cả hai loại tài khoản | `POST /api/auth/login` (cookie HttpOnly `exam_session`) |
| `/overview` | Tổng quan số liệu kỳ thi | `useDataset()` → `/api/dataset` |
| `/exam-data` | Dữ liệu đầu vào (học phần, phòng, khung giờ, SV, đăng ký) | `/api/dataset` |
| `/schedule-settings` | Tham số mục tiêu (alpha, beta, gamma, skipPenalty, timeLimit, seed, workers) → `localStorage` | `lib/store.tsx` |
| `/schedule-run` | Chọn thuật toán (**Cả hai · chạy song song** (mặc định) / CP-SAT / GA) rồi xếp lịch; nút "So sánh hiệu năng" | `POST /api/solve`, `GET/POST /api/solve/compare` |
| `/published-schedule` | Phương án đã công bố + ngăn kéo danh sách dự thi | `/api/schedule/published`, `/api/session/[maLich]/roster` |
| `/algorithm-compare` | **Đối chứng**: chạy CP-SAT và GA trên dữ liệu hiện có, xem **biểu đồ thanh 9 chỉ số** + bảng chi tiết, chế độ 1 lần / **3 seed** (không ghi DB) | `POST /api/solve/compare` |
| `/exam-status-import` | Nạp CSV cấm thi (preview → commit), lịch sử nạp, tải file mẫu | `/api/exam-status/import` |
| `/students` | Tra cứu 3 tab (tất cả / chưa nộp học phí / cấm thi), sửa trạng thái, xuất CSV | `/api/students`, `/api/exam-status` |
| `/my-exams` | Sinh viên: lịch thi cá nhân (chỉ phương án đã công bố) | `/api/student/[maSv]/schedule` |
| `/my-exam-rooms` | Sinh viên: phòng máy của mình | như trên |

`app/(app)/layout.tsx` bọc mọi trang nghiệp vụ trong `AppShell`; `AppShell` **chặn truy cập** khi chưa
đăng nhập (`hydrated && !user → router.replace("/login")`) và chọn menu theo `role`
(`GIAOVU_NAV` / `SINHVIEN_NAV`).

### 2.2. Tầng API (`src/ui/app/api/**/route.ts`)

| Endpoint | Method | Tầng nghiệp vụ |
|---|---|---|
| `/api/dataset` | GET | `repository.fetchDataset("master")` |
| `/api/solve` | POST | `fetchDataset("master")` → spawn Python → `publishSchedule()` |
| `/api/solve/compare` | POST | spawn `compare_cli.py` → chạy CP-SAT **và** GA **song song** trên cùng dữ liệu, **KHÔNG ghi DB** |
| `/api/solve/compare` | GET | trả **kết quả so sánh đã lưu** gần nhất (`so_sanh_thuat_toan`) để UI hiện ngay |
| `/api/schedule/published` | GET | `db.query(..., "master")` trên `phuong_an`+`lich_thi`+`dang_ky_thi` |
| `/api/exam-status` | GET/POST/DELETE | `status.fetchAllStatuses / upsertStatus / clearStatus` |
| `/api/exam-status/import` | GET/POST | `status.fetchImportLog / previewImport / commitImport` |
| `/api/students` | GET | `status.searchStudents` + `fetchClasses` |
| `/api/student/login` | POST | `repository.findStudent` |
| `/api/student/[maSv]/schedule` | GET | `findStudent` + `fetchStudentExams` |
| `/api/session/[maLich]/roster` | GET | `status.fetchRoster` |

Mọi route khai báo `runtime = "nodejs"` (dùng `mysql2`, `child_process`) và `dynamic = "force-dynamic"`
(không cache vì dữ liệu đổi liên tục).

### 2.3. Tầng dữ liệu / thuật toán

| File | Trách nhiệm |
|---|---|
| `src/ui/lib/db.ts` | Đọc `.env` ở **gốc repo** (Next.js chỉ tự nạp `.env` trong `src/ui`); parse URL bằng cách tách `@` **cuối cùng** nên mật khẩu chứa `@` vẫn đúng; giữ pool trong `globalThis` để hot-reload không rò connection |
| `src/ui/lib/repository.ts` | Map bảng → kiểu TS (`Subject`, `Room`, `Slot`, `Student`, `Enrollment`, `StudentExam`); lịch sinh viên đọc qua view `v_lich_thi_cong_bo` |
| `src/ui/lib/status.ts` | Nghiệp vụ "trạng thái dự thi": đọc/ghi, preview/commit import, tra cứu, roster, lịch sử nạp |
| `src/ui/lib/status-shared.ts` | Bản thuần (không I/O) của `effectiveStatus()` để client dùng lại |
| `src/ui/lib/csv.ts` | Bộ đọc CSV tự viết: BOM, dấu phân cách, ô ngoặc kép, alias tiêu đề, alias trạng thái |
| `src/ui/lib/schedule-persistence.ts` | Kiểm tra chéo + ghi phương án trong 1 transaction + công bố |
| `src/ui/lib/store.tsx` | State client (`user`, `params`, `result`), lưu `localStorage` |
| `src/ui/lib/dataset.tsx` | `DatasetProvider` — nạp `/api/dataset` một lần cho cả cây component |
| `src/algo/exam_scheduler.py` | Mô hình CP-SAT: biến `x, y, w, skip, p`; ràng buộc C1–C8; mục tiêu Z1/Z2/skip |
| `src/algo/ga_scheduler.py` | **Đối chứng**: GA (chromosome = khung giờ mỗi môn, decoder chia phòng) cùng hợp đồng dữ liệu với CP-SAT |
| `src/algo/validator.py` | Kiểm tra độc lập một phương án (7 vi phạm như `v_vi_pham`) + Z1/Z2, không cần DB |
| `src/algo/compare_cli.py` | CLI so sánh CP-SAT vs GA: stdin JSON → stdout JSON (dùng cho API và script) |
| `src/algo/solve_cli.py` | Cầu nối JSON: payload từ stdin → `schedule_cp_sat()` → JSON ra stdout |
| `src/backend/db_helper.py` | PyMySQL cho script ngoài web, dùng `DB_MASTER_URL` / `DB_SLAVE_URL` |
| `scripts/generate_data.py` | Sinh dữ liệu mẫu (Faker) và ghi đè đầu vào trong 1 transaction |
| `database/01..07*.sql` | Schema, view, trigger khoá phương án, trạng thái dự thi, replication, validator |

---

## 3. Mô hình dữ liệu

### 3.1. Bảng và quan hệ (`database/01.schema.sql`, `03.trang_thai_thi.sql`)

```
sinh_vien ──┬── dang_ky_mon ──▶ mon_thi ◀── mon_thi_phan_mem ──▶ phan_mem
            │                     ▲                                ▲
            │                     │                                │
            └── dang_ky_thi ──▶ lich_thi ──▶ khung_gio        phong_may_phan_mem
                                   │                                ▲
                                   └──▶ phuong_an            phong_may (suc_chua)
            └── trang_thai_thi (ma_mon NULL = áp dụng toàn bộ học phần)
```

| Bảng | Khoá/điểm đáng chú ý |
|---|---|
| `sinh_vien` | PK `ma_sv`; `UNIQUE(email)`; `CHECK khoa_hoc BETWEEN 2020 AND 2026` |
| `phan_mem` | PK auto; `UNIQUE(ten_pm, phien_ban)` |
| `phong_may` | PK `ma_phong`; `tinh_trang ENUM('Working','Maintenance')`; `CHECK suc_chua > 0` |
| `phong_may_phan_mem`, `mon_thi_phan_mem` | bảng nối M:N phần mềm ↔ phòng/môn, `ON DELETE CASCADE` |
| `mon_thi` | PK `ma_mon`; `hinh_thuc ENUM('On-screen','Computer-based test','Practical')`; `CHECK thoi_luong_phut 15..240` |
| `dang_ky_mon` | **đầu vào của bộ giải**: sinh viên đăng ký môn nào (PK `ma_sv, ma_mon`) |
| `khung_gio` | PK `ma_khung` auto; `UNIQUE(ngay_thi, ca_thi)`; `CHECK gio_ket_thuc > gio_bat_dau` |
| `phuong_an` | vòng đời `NHAP → CHO_DUYET → DA_DUYET → DA_CONG_BO → LUU_TRU`; cột generated `cong_bo` + `UNIQUE uq_mot_cong_bo` ⇒ **tối đa 1 phương án được công bố tại một thời điểm** |
| `lich_thi` | một ca thi = (môn, phòng, khung) trong 1 phương án; `UNIQUE(ma_pa, ma_phong, ma_khung)` ⇒ 1 phòng không bị xếp 2 ca cùng khung |
| `dang_ky_thi` | sinh viên ngồi ca nào, `so_may`; `UNIQUE(ma_lich, so_may)` ⇒ **1 máy 1 người**; `CHECK diem 0..10`; FK `ON DELETE CASCADE` |
| `trang_thai_thi` | `ENUM('CHUA_NOP_HOC_PHI','CAM_THI')`, `ma_mon NULL` = toàn bộ; cột generated `ma_mon_key = IFNULL(ma_mon,'*')` + `UNIQUE(ma_sv, ma_mon_key)` để chặn 2 dòng "cấm toàn bộ" trùng nhau |
| `dot_import_cam_thi` | nhật ký import: `ten_file, tong_dong, so_thanh_cong, so_loi, nguoi_import, tao_luc` |
| `so_sanh_thuat_toan` | **đối chứng** (`09.luu_ket_qua_so_sanh.sql`): mỗi lần bấm "Xếp lịch" ở chế độ chạy cả hai thuật toán ghi 1 dòng — `tham_so/du_lieu/cp_sat/ga` (JSON), `ket_luan`, `ma_pa_cp_sat`, `ma_pa_ga`, `ma_pa_cong_bo`. Không FK để xoá phương án không mất lịch sử |

### 3.2. View — nơi luật nghiệp vụ được thực thi ở tầng DB

| View | Nội dung |
|---|---|
| `v_vi_pham` | 7 loại vi phạm cứng: `VUOT_SUC_CHUA`, `THIEU_PHAN_MEM`, `PHONG_BAO_TRI`, `SAI_LOAI_PHONG` (Paper ↔ Classroom, thi trên máy ↔ Lab), `PHONG_TRUNG_GIO`, `SV_TRUNG_KHUNG_GIO`, `SO_MAY_NGOAI_PHONG`. **Rỗng = phương án hợp lệ** |
| `v_lich_thi_cong_bo` | chỉ ca của phương án `DA_CONG_BO` — sinh viên đọc qua view này |
| `v_trang_thai_theo_ca` | trạng thái hiệu lực theo (ca, sinh viên): `CAM_THI` thắng `CHUA_NOP_HOC_PHI` |
| `vv_*` (07.validator.sql) | validator độc lập, kiểm tra dữ liệu **đã ghi**: C1/C1b/C1c/C1d (đủ ca, không thi ngoài đăng ký, không trùng môn, không ca rỗng), C2/C2b (phòng bảo trì, trùng phòng+khung), C3/C3b/C3c (sức chứa, số máy, thiếu phần mềm), C4 (SV 2 ca cùng khung) + bảng tóm tắt `OK/LOI` và chỉ số chất lượng Z1/Z2 |

### 3.3. Trigger khoá phương án (`02.views.sql`)

`trg_lt_bi/bu/bd` (trên `lich_thi`) và `trg_dk_bi/bu/bd` (trên `dang_ky_thi`) chặn INSERT/UPDATE/DELETE
nếu phương án cha **không ở trạng thái `NHAP`**, báo `SQLSTATE 45000`.

Hệ quả: một phương án đã công bố là **bất biến**; muốn sửa phải tạo phương án mới.
`scripts/generate_data.py` vì vậy phải chạy `UPDATE phuong_an SET trang_thai='NHAP'` trước khi xoá dữ liệu.

---

## 4. Luồng 1 — Đăng nhập

Một endpoint cho cả hai vai trò: **`POST /api/auth/login`**. `/api/student/login` được giữ lại làm
**alias tương thích ngược** (cùng logic, cùng cookie) cho script/curl và client cũ.

Sau khi xác thực, server đặt cookie **HttpOnly** `exam_session` chứa payload JSON có chữ ký
**HMAC-SHA256** (`payload.signature`, hạn 8 giờ). Client không đọc và không sửa được cookie; khi
tải trang, client hỏi `GET /api/auth/me` thay vì tin `localStorage`.

```
Người dùng nhập username + password  ──▶ POST /api/auth/login
        │
        ├─ 0. Rate limit: quá 10 lần sai trong 5 phút cho cùng (IP + username) ─▶ 429
        │      (khoá 15 phút; đếm trong RAM, neo vào globalThis để sống qua hot reload)
        │
        ├─ 1. Giáo vụ: username khớp GIAOVU_USERNAME (mặc định "giaovu")
        │      ├─ sai mật khẩu ─▶ 401 "Mật khẩu không đúng."
        │      └─ đúng ─▶ user role "giaovu" (tên/phòng ban lấy từ .env)
        │
        └─ 2. Sinh viên: mật khẩu phải trùng MSSV (quy ước của đồ án)
               ├─ thiếu trường ─▶ 400
               ├─ sai mật khẩu ─▶ 401 "Sai mã sinh viên hoặc mật khẩu."
               ├─ SELECT ... FROM sinh_vien WHERE ma_sv=? ─▶ không có ─▶ 401 (CÙNG thông báo, để không dò được MSSV)
               ├─ lỗi DB ─▶ 503
               └─ OK ─▶ user role "sinhvien"
        │
        └─▶ Set-Cookie: exam_session=<payload>.<hmac>; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800
            body: { user }        ← không chứa mật khẩu
```

Phân tầng kiểm soát quyền:

| Tầng | Chạy ở đâu | Kiểm tra gì |
|---|---|---|
| `src/ui/middleware.ts` | Edge, trước mọi request | có cookie và `exp` còn hạn → cho qua; ngược lại API trả `401`, trang chuyển `/login` |
| `requireRole()` trong route handler | Node runtime | verify **chữ ký HMAC** thật, so vai trò → `401` (chưa đăng nhập) / `403` (sai vai trò) |

Middleware không verify chữ ký vì Edge runtime không có `node:crypto`; nó chỉ đọc `role`/`exp` để
điều hướng. Quyết định cuối cùng luôn nằm ở route handler.

**Hạn chế đã biết** (chấp nhận trong phạm vi đồ án):

- Mật khẩu sinh viên vẫn là MSSV — quy ước tiện dụng, **không** phải xác thực mạnh.
- Cookie stateless nên **không thu hồi được một phiên**; muốn đăng xuất toàn bộ phải đổi `SESSION_SECRET`.
- Rate limit lưu trong bộ nhớ tiến trình: restart hoặc chạy nhiều instance là mất/không chia sẻ.

`AppShell` sau đó điều hướng theo role: `giaovu → /overview`, `sinhvien → /my-exams`.

---

## 5. Luồng 2 — Đọc dữ liệu đầu vào

```
DatasetProvider (chỉ khi user.role === "giaovu") ──▶ GET /api/dataset
                              └─ requireRole("giaovu")  ← verify chữ ký cookie phiên
                              └─ fetchDataset("master") + fetchStudentCount("master")  ← song song
                                   fetchSubjects : mon_thi ⨝ mon_thi_phan_mem ⨝ phan_mem  (GROUP_CONCAT '||')
                                   fetchRooms    : phong_may ⨝ phong_may_phan_mem ⨝ phan_mem
                                   fetchSlots    : khung_gio ORDER BY ngay_thi, ca_thi
                                   fetchStudents : sinh_vien   ← CHỈ dùng nội bộ, không trả ra client
                                   fetchStudentCount: SELECT COUNT(*) FROM sinh_vien
                                   fetchEnrollment: dang_ky_mon
```

`fetchStudents` vẫn cần cho các bước tính toán phía server (`datasetKey`, `/api/solve`), nhưng response
của `/api/dataset` chỉ trả `studentCount`: họ tên / ngày sinh / email của toàn bộ sinh viên không có
lý do gì đi xuống trình duyệt. Muốn xem chi tiết thì dùng `/api/students` (có lọc + giới hạn 200 dòng).

Chuẩn hoá ở biên: `"07:00:00" → "07:00"` (`hhmm()`), `GROUP_CONCAT` tách bằng `||`
(`splitList()`), `DATE` cắt 10 ký tự, mọi số đi qua `Number()` vì `mysql2` trả `DECIMAL` dạng chuỗi.

Ngoại lệ: bất kỳ truy vấn nào lỗi → `console.error` ở server, client nhận `503` với câu `error` chung
(không kèm message MySQL, tránh lộ host/user/cấu trúc bảng); `DatasetProvider` giữ `error` và các trang
hiển thị nó thay vì crash.

---

## 6. Luồng 3 — Xếp lịch

Đây là luồng phức tạp nhất: **4 tiến trình/tầng tham gia** (browser → Next.js → Python → MySQL) và
có tới 12 điểm có thể thất bại.

### 6.1. Trình tự end-to-end

```
[1] /schedule-run  bấm "Xếp lịch thi"
        │  POST /api/solve  body = SolverParams {alpha,beta,gamma,skipPenalty,timeLimit,seed,workers}
[2] route.ts: JSON.parse(body) ─── sai ─▶ 400 "Tham số gửi lên không phải JSON hợp lệ."
[3] fetchDataset("master") ─── lỗi DB ─▶ 503 "Không đọc được dữ liệu đầu vào từ MySQL."
[4] kiểm tra độ đầy đủ ─── thiếu môn/phòng/khung ─▶ 409 (gợi ý chạy generate_data.py)
        │                    ─── chưa có dang_ky_mon ─▶ 409 "Chưa có lượt đăng ký môn..."
[5] dựng payload JSON: subjects, rooms, slots, students(ma_sv, lop), enrollment, params,
        randomScores:false
[6] for each pythonCandidate():  (EXAM_SCHEDULER_PYTHON → %LOCALAPPDATA%\Programs\Python\Python3*
        │                          → py -3 → python3 → python)
        ├─ hasOrtools(): chạy `python -c "import ortools.sat.python.cp_model"` (timeout 20s)
        │     └─ fail ─▶ ghi lỗi vào danh sách, thử ứng viên kế tiếp
        └─ runSolver(): spawn CLI, ghi payload vào stdin, đọc stdout/stderr
              ├─ exit code != 0 hoặc stdout rỗng ─▶ 422 "Bộ giải không thể tạo lịch." + stderr
              ├─ stdout không phải JSON ─▶ 502 "Bộ giải trả về kết quả không hợp lệ."
              ├─ unscheduled.length > 0 ─▶ 409 "Còn N lượt đăng ký chưa xếp được" (KHÔNG lưu gì)
              ├─ sessions.length === 0 ─▶ 409 "Bộ giải không tạo được ca thi nào"
              └─ publishSchedule(sessions, registrations, dataset.slots)
                    ├─ ScheduleConflictError ─▶ 409 (message riêng từng trường hợp)
                    └─ lỗi khác ─▶ 500 "Không thể ghi và công bố phương án..."
[7] trả JSON đã ánh xạ lại mã ca thật (ma_lich mới do DB sinh) + maPa + python (nhãn trình đã dùng)
[8] client lưu kết quả vào state + localStorage; /published-schedule đọc lại từ DB
```

Hai chi tiết quan trọng:

* **`randomScores:false`** — khi chạy qua web, điểm thi để `NULL`; chế độ sinh điểm ngẫu nhiên chỉ
  dùng cho script/demo nội bộ.
* **Ánh xạ mã ca**: bộ giải đánh số ca 1..N trong bộ nhớ; DB cấp `ma_lich` thật. `publishSchedule()`
  trả `sessionIds: Map<ma_lich_tạm, ma_lich_thật>` và route map lại trước khi trả về client, nên UI
  luôn hiển thị mã ca đúng với DB.

### 6.2. Bên trong `publishSchedule()` — 9 bước kiểm tra + ghi

Tất cả nằm trong **một transaction** (`masterTransaction`), lỗi ở bất kỳ bước nào → `ROLLBACK`.

| Bước | Việc làm | Ngoại lệ được ném |
|---|---|---|
| 1 | `SELECT ... FROM khung_gio ... FOR UPDATE` (khoá dòng khung giờ) | – |
| 2 | So sánh khung giờ hiện tại với `slotSnapshot` client gửi lên (mã, ngày, ca, giờ bđ/kt) | `"Khung giờ đã thay đổi trong lúc đang xếp lịch. Hãy tải lại dữ liệu và chạy lại."` |
| 3 | Kiểm tra `ma_lich` bộ giải trả về không trùng | `"Bộ giải trả về mã ca thi bị trùng."` |
| 4 | Kiểm tra mỗi ca tham chiếu `ma_khung` còn tồn tại | `"Khung giờ X không còn tồn tại."` |
| 5 | Mỗi đăng ký phải trỏ tới ca có thật | `"Đăng ký thi tham chiếu ca thi không tồn tại."` |
| 6 | Mỗi ca phải có ít nhất 1 sinh viên | `"Có ca thi không có sinh viên được xếp."` |
| 7 | `INSERT INTO phuong_an (... trang_thai='NHAP')`, rồi `INSERT lich_thi` từng ca, rồi `INSERT dang_ky_thi` từng chỗ ngồi (map mã ca tạm → thật) | `"Không ánh xạ được ca thi cho đăng ký sinh viên."` |
| 8 | **Đọc lại `v_vi_pham WHERE ma_pa = ?`** — nếu > 0 vi phạm thì huỷ | `"Lịch do bộ giải tạo vi phạm ràng buộc dữ liệu; phương án chưa được công bố."` |
| 9 | `UPDATE phuong_an SET trang_thai='LUU_TRU' WHERE trang_thai='DA_CONG_BO'` rồi `UPDATE ... SET trang_thai='DA_CONG_BO' WHERE ma_pa=?` | (ràng buộc `uq_mot_cong_bo` bảo đảm chỉ 1 phương án công bố) |

Bước 8 là **lưới an toàn cuối cùng**: dù bộ giải có sai (hoặc dữ liệu thay đổi giữa lúc chạy), dữ liệu
vi phạm sức chứa / phần mềm / phòng bảo trì / trùng khung **không bao giờ** được công bố. Nhờ vậy
trigger + view + transaction tạo thành 3 lớp phòng thủ độc lập với thuật toán.

### 6.3. Mô hình CP-SAT (`src/algo/exam_scheduler.py`)

Ký hiệu: `C` = tập đơn vị xếp lịch (môn, hoặc phần `ma_mon#k` sau khi tách), `R` = phòng `Working`,
`T` = khung giờ, `n[c]` = sĩ số, `K[r]` = sức chứa, `f[c,r]` = phòng r có **đủ** phần mềm môn c yêu cầu.

| Biến | Ý nghĩa | Miền |
|---|---|---|
| `x[c,r,t]` | môn c dùng phòng r ở khung t | 0/1, chỉ tạo khi `f[c,r]` và khung đủ dài |
| `y[c,t]` | môn c thi ở khung t (có thể nhiều phòng) | 0/1 |
| `w[r]` | phòng r có được mở trong phương án | 0/1 |
| `skip[c]` | môn c bị bỏ (slack để bài toán luôn khả thi) | 0/1 |
| `p[g,d]` | số ca bị "dồn" của nhóm sinh viên g trong ngày d (≥ k−1) | 0..len(C) |

Ràng buộc:

| Mã | Nội dung |
|---|---|
| C1 | `Σ_t y[c,t] + skip[c] = 1` — mỗi môn (phần) được xếp **đúng một** khung, hoặc bị bỏ |
| C2 | `Σ_c x[c,r,t] ≤ 1` — một phòng chỉ chứa 1 ca trong một khung |
| C3 | `Σ_r K[r]·x[c,r,t] ≥ n[c]·y[c,t]` — tổng chỗ ngồi của các phòng dùng cho môn c đủ cho toàn bộ sĩ số (cho phép **tách môn sang nhiều phòng cùng khung**) |
| C4 | `Σ_{c∈g} y[c,t] ≤ 1` — một nhóm sinh viên (tập môn giống nhau) không thi 2 môn cùng khung |
| C5 | `y[c,t] ≤ Σ_r x[c,r,t]` và `x[c,r,t] ≤ y[c,t]` — nhất quán giữa "môn thi ở khung" và "phòng được dùng" |
| C7 | `x[c,r,t] ≤ w[r]` — dùng phòng thì phòng phải mở |
| C8 | `p[g,d] ≥ Σ_{t∈d} y[c,t] − 1` — dồn k ca trong cùng ngày thì phạt k−1 |
| khung | `ok_slot[c,t] = (độ dài khung ≥ thời lượng thi)` — không tạo biến cho cặp không hợp lệ |

Hàm mục tiêu (đã sửa để không "tách môn cho oai"):

```
minimize  alpha·|T|·Σw            ← mở ít phòng
        + (gamma−alpha)·Σx        ← hạn chế tách môn sang nhiều phòng
        + beta·Σ group_count[g]·p[g,d]   ← hạn chế dồn nhiều ca/ngày (theo số sinh viên bị ảnh hưởng)
        + skip_penalty·Σ n[c]·skip[c]    ← bỏ môn là điều tệ nhất
```

Thống kê trả về: `status`, `solve_time`, `objective`, `best_bound`, `rooms_opened`, `sessions`,
`unscheduled_subjects` (= số phần bị bỏ), `parts` (= |C| sau tách), `Z1` (khung trống của phòng đã mở),
`Z2` (số lần dồn ca). `Z1`, `Z2` khớp công thức trong `07.validator.sql` để so sánh thuật toán.

**Tách môn tự động**: môn c chỉ bị tách khi `n[c] > tổng sức chứa các phòng đủ phần mềm`
(`cap <= 0 or n[c] <= cap` → giữ nguyên). Khi tách: `k = ceil(n/cap)`, sĩ số mỗi phần
`ceil(n/k)`, sinh viên sắp theo `(lop, ma_sv)` để các bạn cùng lớp thi cùng ca; mã phần là
`<ma_mon>#1`, `<ma_mon>#2`… nhưng `sessions`/`unscheduled` **luôn báo mã môn gốc** nhờ map `parent[]`.

### 6.4. Giải mã kết quả (decode) trong Python

```
chosen[(c,t)] = các phòng được chọn
for mỗi (c,t): xếp sinh viên vào từng phòng theo sức chứa, thứ tự phòng giảm dần theo K
   → ma_lich tăng dần, sessions += {ma_lich, ma_mon(gốc), ma_phong, ma_khung}
   → registrations += {ma_sv, ma_lich, so_may=1..K, diem = null (web) hoặc random.gauss(6.8,1.6) (script)}
for mỗi c bị skip → unscheduled += (ma_sv, ma_mon gốc)
```

Nếu trạng thái không phải `OPTIMAL`/`FEASIBLE`: **toàn bộ** sinh viên bị đưa vào `unscheduled` và
`/api/solve` trả `409`, không ghi gì vào DB.

---

## 7. Luồng 4 — Công bố và tra cứu lịch

### 7.1. Giáo vụ xem phương án đang công bố

```
/published-schedule ──▶ GET /api/schedule/published
   SELECT p.ma_pa, l.*, d.ma_sv FROM phuong_an p
     LEFT JOIN lich_thi l ON l.ma_pa = p.ma_pa
     LEFT JOIN dang_ky_thi d ON d.ma_lich = l.ma_lich
    WHERE p.trang_thai = 'DA_CONG_BO'      -- đọc MASTER
   → gom lại thành { maPa, sessions[], registrations[] }; không có gì → trả `null`
```

`LEFT JOIN` là cố ý: phương án vừa tạo mà chưa có ca nào vẫn trả về được (thay vì 404 khó hiểu).

### 7.2. Sinh viên xem lịch cá nhân

```
/my-exams ──▶ GET /api/student/{maSv}/schedule
   findStudent(maSv)                  → 404 nếu không có
   fetchStudentExams(maSv):
      FROM v_lich_thi_cong_bo v        ← chỉ phương án DA_CONG_BO, KHÔNG thấy bản nháp
      JOIN dang_ky_thi d ON d.ma_lich = v.ma_lich AND d.ma_sv = ?
      JOIN mon_thi, khung_gio, phong_may, LEFT JOIN phần mềm
   → { student, exams[], published: exams.length > 0 }
```

Đi qua view chứ không đọc `lich_thi` là yêu cầu nghiệp vụ: sinh viên **không được thấy** phương án
đang xếp dở. Nếu sinh viên chưa có ca nào → `published:false`, UI hiện "chưa công bố".

---

## 8. Luồng 5 — Import CSV cấm thi

Luồng này là ví dụ rõ nhất về **tách "xem trước" khỏi "ghi thật"**.

### 8.1. Hai pha

```
Chọn/kéo file  ──▶ POST /api/exam-status/import (multipart: file, mode=preview)
                     └─ previewImport()  → KHÔNG ghi DB
                          parseCsv → missingColumns → toDraftRows → đối chiếu DB
                     ◀── {tongDong, hopLe, khop, khongTonTai, trungLap, errors[], rows[]}
Người dùng xem bảng, sửa file nếu cần  ──▶ POST (mode=commit)
                     └─ commitImport()   → ghi dòng hợp lệ + ghi nhật ký
                     ◀── {maDot, soThanhCong, soLoi, errors[]}
```

### 8.2. `parseCsv()` — những gì file thật của Phòng Đào tạo có

| Tình huống | Xử lý trong `lib/csv.ts` |
|---|---|
| BOM UTF-8 của Excel (`\uFEFFma_sv`) | cắt BOM trước khi parse |
| Dấu phân cách `,` / `;` / tab | đoán theo dòng tiêu đề (chọn dấu xuất hiện nhiều nhất) |
| Ô có ngoặc kép, bên trong có dấu phẩy / xuống dòng | máy trạng thái `inQuotes`, `""` → `"` |
| CRLF / LF / CR lẫn lộn | nhận cả 3, số dòng báo lỗi vẫn đúng dòng thật |
| Dòng trống giữa file | bỏ qua nhưng vẫn giữ số dòng gốc để báo lỗi đúng chỗ |
| Ngoặc kép không đóng | **dừng toàn bộ file** kèm `errors[{line}]` (không đoán) |
| Tiêu đề tiếng Việt có dấu | `normalizeKey()`: NFD → bỏ dấu → `đ→d` → `[^a-z0-9]+` → `_` |
| Tiêu đề khác tên | `COLUMN_ALIASES`: `ma_sv\|masv\|mssv\|ma_so_sinh_vien\|ma_sinh_vien\|student_id\|ma`, `ma_mon\|mamon\|ma_hoc_phan\|ma_hp\|mahp\|ma_mon_hoc\|subject_id\|mon`, `trang_thai\|trangthai\|status\|tinh_trang\|loai`, `ly_do\|lydo\|reason\|ghi_chu\|ghichu\|note\|noi_dung` |
| Trạng thái viết kiểu người | `STATUS_ALIASES`: `chua_nop_hoc_phi\|no_hoc_phi\|unpaid\|tam_hoan` → `CHUA_NOP_HOC_PHI`; `cam_thi\|ky_luat\|banned\|cam` → `CAM_THI` |

### 8.3. Đối chiếu với DB (chỉ trong `previewImport`)

| Kiểm tra | Cách làm | Thông điệp |
|---|---|---|
| Cột bắt buộc | `missingColumns(headers)` phải có `ma_sv` và `trang_thai` | `"File thiếu cột bắt buộc: …"` |
| Có dữ liệu | `drafts.length === 0` | `"File không có dòng dữ liệu nào."` |
| Thiếu mã SV | `!maSv` | `"Thiếu mã sinh viên"` |
| Trạng thái không hiểu | `parseStatus()` trả `null` | `Không hiểu trạng thái "…"` / `"Thiếu cột trạng thái"` |
| Trùng trong file | key `maSv::maMon-or-*` đã gặp | `"Trùng mã trong cùng file (đã có dòng trước đó)"` → `trungLap++` |
| Mã SV không tồn tại | `SELECT ... WHERE ma_sv IN (…)` một lần | `"Mã sinh viên không có trong hệ thống"` → `khongTonTai++` |
| Mã môn sai | `SELECT ma_mon FROM mon_thi WHERE ma_mon IN (…)` | `Mã học phần "X" không có trong danh mục môn thi` |

Kiểm tra mã môn ở bước preview là **cố ý**: nếu để tới lúc ghi, lỗi sẽ nổ dưới dạng
`FOREIGN KEY constraint fails` rất khó hiểu cho người dùng nghiệp vụ.

### 8.4. Ghi dữ liệu (`commitImport`)

1. `INSERT INTO dot_import_cam_thi (ten_file, tong_dong, so_thanh_cong=0, so_loi, nguoi_import)` → lấy `maDot`.
2. Với **từng dòng hợp lệ**: `upsertStatus(..., nguon='IMPORT_CSV')` — `INSERT ... ON DUPLICATE KEY UPDATE`
   trên `uq_tt_sv_mon`, nên nạp lại file nhiều lần **không tạo dòng trùng**, chỉ cập nhật.
   Lỗi một dòng → gom vào `failures[]`, **tiếp tục** các dòng sau (ghi theo dòng, không all-or-nothing).
3. `UPDATE dot_import_cam_thi SET so_thanh_cong, so_loi` — nhật ký phản ánh đúng thực tế.
4. Trả `{maDot, tongDong, soThanhCong, soLoi, errors[]}`; UI hiện bảng lỗi theo dòng để sửa và nạp lại.

Đánh đổi đã ghi trong code: nạp thiếu nhưng có nhật ký rõ ràng, tốt hơn "nạp nửa vời rồi im lặng".

---

## 9. Luồng 6 — Trạng thái dự thi và danh sách dự thi

### 9.1. Quy tắc "trạng thái hiệu lực"

Một sinh viên có thể có nhiều dòng: cấm **toàn bộ** (`ma_mon = NULL`) và cấm **một môn**.
Thứ tự ưu tiên (`effectiveStatus()` / view `v_trang_thai_theo_ca`):

```
rank = (CAM_THI ? 2 : 1) * 10 + (theo_môn ? 1 : 0)
```

⇒ `CAM_THI` thắng `CHUA_NOP_HOC_PHI`; cùng mức thì **phạm vi hẹp (theo môn) thắng phạm vi rộng**.
`lib/status-shared.ts` giữ bản thuần để client tính lại mà không kéo `mysql2` vào bundle trình duyệt.

### 9.2. Ghi trạng thái thủ công

```
/students (bấm Sửa, chọn trạng thái)
  └─ POST /api/exam-status  {maSv, maMon?, trangThai, lyDo?}
        ├─ body không phải JSON ─▶ 400
        ├─ thiếu maSv ─▶ 400 "Thiếu mã sinh viên."
        ├─ trangThai ∉ {CHUA_NOP_HOC_PHI, CAM_THI} ─▶ 400 kèm danh sách hợp lệ
        └─ upsertStatus(..., nguon='THU_CONG') ─ lỗi ─▶ 503 "Không lưu được trạng thái."
  └─ DELETE /api/exam-status?maSv=&maMon=  → clearStatus (xoá theo ma_mon_key, NULL ↔ '*')
        ├─ thiếu maSv ─▶ 400
        └─ lỗi ─▶ 503 "Không xoá được trạng thái."
```

Chuẩn hoá đầu vào ngay ở route: `maSv`/`maMon` → `trim().toUpperCase()`, `lyDo` → cắt 255 ký tự.
`upsertStatus` dựa vào `uq_tt_sv_mon`, nên "cấm toàn bộ" và "cấm môn X" là **hai dòng độc lập**,
không đè nhau.

### 9.3. Danh sách dự thi một ca (roster drawer)

```
/published-schedule bấm 1 ca ──▶ GET /api/session/{maLich}/roster
   ├─ maLich không phải số nguyên > 0 ─▶ 400 "Mã ca thi không hợp lệ."
   └─ fetchRoster(maLich):
        (1) dang_ky_thi ⨝ sinh_vien WHERE ma_lich = ?            → ngồi theo so_may
        (2) lấy ma_mon của ca (lich_thi)                          → cần để khớp trạng thái theo môn
        (3) trạng thái của CẢ ca trong 1 truy vấn (đọc MASTER)    → tránh N+1 query
      → mỗi dòng: {maSv, hoTen, lop, khoa, soMay, diem, trangThai, lyDo}
      → tổng hợp: total, biCamThi, chuaNopHocPhi
```

Quan điểm nghiệp vụ (ghi trong cả SQL và code): **sinh viên bị cấm thi vẫn nằm trong danh sách ca
thi** — phòng thi cần đủ người để đối chiếu giấy tờ; trạng thái chỉ để tô màu và ghi chú.

---

## 10. Luồng 7 — Tra cứu sinh viên

```
/students (3 tab: tất cả / chưa nộp học phí / cấm thi)
  └─ GET /api/students?q=&maMon=&lop=&trangThai=&limit=
        ├─ trangThai ∉ {CHUA_NOP_HOC_PHI, CAM_THI, BINH_THUONG} ─▶ 400
        └─ searchStudents(): WHERE động
              q           → ma_sv LIKE / ho_ten LIKE / lop LIKE / EXISTS(môn khớp mã hoặc tên)
              lop         → sv.lop = ?
              maMon       → EXISTS(dang_ky_mon)
              BINH_THUONG → NOT EXISTS(trang_thai_thi)   ← "bình thường" = không có dòng nào
              limit       → kẹp trong [1, 1000], mặc định 200
           + fetchClasses() (DISTINCT lop) để đổ ô chọn
        → { students[], classes[], total, fetchedAt }
```

Sau khi lấy danh sách, `searchStudents` nạp trạng thái của đúng các mã đó trong **một** truy vấn
(`IN (...)`) rồi gom trong bộ nhớ: `trangThai` = dòng `CAM_THI` nếu có, ngược lại dòng đầu tiên;
`monBiAnhHuong` = các môn bị ảnh hưởng. Nút "Xuất CSV" xuất đúng tập đang lọc, có BOM UTF-8 để
Excel mở không lỗi font.

---

## 11. Luồng 8 — Sinh dữ liệu mẫu

```
scripts/run_generate.py [n_sv] [n_mon] [n_phong] [n_ngày] [seed]
  └─ scripts/generate_data.py: generate_all(connection, ...)
        [0] GUARD: SELECT @@read_only → nếu = 1 ─▶ RuntimeError "Node hiện tại ở chế độ chỉ đọc..."
        [1] Phase 0 (thuần Python, chưa ghi): sinh phần mềm, sinh viên (Faker + unidecode),
            phòng (một số Maintenance), môn, khung giờ (n_ngày × 4 ca), phần mềm phòng/môn,
            đăng ký môn (3–5 môn/SV, dùng chung seed → tái lập được)
        [2] Phase 1: UPDATE phuong_an SET trang_thai='NHAP'   ← mở khoá để xoá được
            DELETE theo CLEAR_ORDER (bảng con trước): dang_ky_mon, dang_ky_thi, lich_thi,
            phuong_an, trang_thai_thi, mon_thi_phan_mem, phong_may_phan_mem, khung_gio,
            mon_thi, phong_may, phan_mem, sinh_vien
            rồi INSERT lại toàn bộ
        [3] COMMIT; lỗi bất kỳ ─▶ ROLLBACK (dữ liệu cũ được giữ nguyên)
  └─ in tóm tắt: students / subjects / rooms / rooms_maintenance / slots / course_registrations
```

Script **không** xếp lịch: lịch chỉ sinh ra khi bấm "Xếp lịch thi" trên UI, để tham số hiện hành
quyết định kết quả (điều này được ghi rõ trong docstring).

---

## 12. Bảng API đầy đủ

Mọi endpoint **đều cần cookie phiên** trừ 4 endpoint công khai: `/api/auth/login`, `/api/auth/logout`,
`/api/auth/me`, `/api/student/login` (alias). Thiếu cookie/hết hạn → `401`; sai vai trò → `403`.

| Endpoint | Quyền | Vào | Ra (thành công) | Mã lỗi có thể gặp |
|---|---|---|---|---|
| `POST /api/auth/login` | công khai | `{username\|maSv, password}` | `{user}` + `Set-Cookie: exam_session` | `400` thiếu trường · `401` sai thông tin · `429` sai quá nhiều lần · `503` lỗi DB |
| `POST /api/auth/logout` | công khai | – | `{ok}` + xoá cookie | – |
| `GET /api/auth/me` | công khai | – | `{user}` hoặc `{user:null}` | – |
| `GET /api/dataset` | giáo vụ | – | `{subjects, rooms, slots, studentCount, enrollment, source:"mysql", fetchedAt}` (**không** có `students[]`) | `401`/`403` · `503` lỗi DB |
| `POST /api/solve` | giáo vụ | `SolverParams` (+ `algorithm: "cp-sat"\|"ga"`, `gaPopulation`) | `{algorithm, sessions, registrations, unscheduled, stats, slotSnapshot, maPa, published, python}` | `400` body không phải JSON · `401`/`403` · `503` không đọc được DB / không có Python+ortools · `409` thiếu dữ liệu / còn đăng ký chưa xếp / bộ giải không tạo ca / conflict khi công bố · `422` solver lỗi (exit code) · `502` output không phải JSON · `500` lỗi ghi DB khác |
| `GET /api/solve/compare` | giáo vụ | – | `{latest: null}` hoặc `{latest:{...}}` | `401`/`403` · `503` |
| `POST /api/solve/compare` | giáo vụ | `CompareParams` | `{instance, cp_sat, ga, verdict, python}` | `400` JSON sai · `401`/`403` · `409` thiếu dữ liệu · `503` thiếu Python+ortools |
| `POST /api/solve/compare/report` | giáo vụ | `{results[], instance, params, source?}` (kết quả client đang hiển thị) | file `text/html` tự chứa (`Content-Disposition: attachment`) | `400` chưa có kết quả / quá nhiều dòng · `401`/`403` · `503` không chạy được Python |
| `GET /api/schedule/published` | giáo vụ | – | `{maPa, sessions, registrations}` hoặc `null` | `401`/`403` · `503` |
| `GET /api/schedule/drafts` | giáo vụ | `?id` (tuỳ chọn) | mảng phương án chờ duyệt / mảng ca của một phương án | `400` id sai · `401`/`403` · `503` |
| `POST /api/schedule/drafts` | giáo vụ | `{id}` | `{ok:true}` | `400` id sai · `401`/`403` · `409` conflict · `500` |
| `GET /api/exam-status` | giáo vụ | – | `{statuses[]}` | `401`/`403` · `503` |
| `POST /api/exam-status` | giáo vụ | `{maSv, maMon?, trangThai, lyDo?}` | `{ok, maSv, maMon, trangThai}` | `400` JSON sai / thiếu mã / trạng thái sai · `401`/`403` · `503` |
| `DELETE /api/exam-status?maSv&maMon` | giáo vụ | – | `{ok}` | `400` thiếu mã · `401`/`403` · `503` |
| `GET /api/exam-status/import` | giáo vụ | – | `{history[]}` | `401`/`403` · `503` |
| `POST /api/exam-status/import` | giáo vụ | multipart `file`, `mode` (người nạp lấy từ phiên) | preview: `{mode, tenFile, tongDong, hopLe, khop, khongTonTai, trungLap, errors, rows}` · commit: `{mode, maDot, soThanhCong, soLoi, errors}` | `400` không phải multipart / thiếu file / file rỗng / không đọc được · `401`/`403` · `413` > 5 MB · `503` lỗi xử lý |
| `GET /api/students?q&maMon&lop&trangThai&limit` | giáo vụ | – | `{students[], classes[], total, fetchedAt}` (`limit` kẹp trong 1..200) | `400` `trangThai` sai · `401`/`403` · `503` |
| `POST /api/student/login` | công khai | `{maSv, password}` | `{user, student}` + `Set-Cookie` (alias của `/api/auth/login`; `student` là hình dạng cũ để client cũ không phải sửa) | `400`/`401`/`429`/`503` như trên |
| `GET /api/student/{maSv}/schedule` | sinh viên (chính mình) hoặc giáo vụ | – | `{student, exams[], published, fetchedAt}` (`student` không có `email`/`ngaySinh`/`gioiTinh`) | `400` thiếu mã · `401` · `403` xem lịch người khác · `404` không có SV · `503` |
| `GET /api/session/{maLich}/roster` | giáo vụ | – | `{maLich, roster[], total, biCamThi, chuaNopHocPhi}` | `400` mã ca sai · `401`/`403` · `503` |

---

## 13. Xử lý ngoại lệ theo tầng

### 13.1. Triết lý chung

1. **Fail fast ở biên**: validate định dạng (JSON, multipart, mã ca, trạng thái) trước khi chạm DB.
2. **Không ghi nửa vời**: thay đổi lịch đi qua 1 transaction; sinh dữ liệu mẫu cũng 1 transaction.
3. **Preview trước, commit sau** với dữ liệu hàng loạt (CSV).
4. **Báo lỗi theo dòng** kèm số dòng thật của file, để người dùng sửa được file.
5. **Không tin bộ giải**: kết quả solver luôn được kiểm tra lại bằng DB (`v_vi_pham`) trước khi công bố.
6. **Phân biệt 4xx và 5xx**: `400/401/403/404/409/413/422/429/502` là "người dùng/dữ liệu",
   `500/503` là "hệ thống". Response chỉ chứa câu `error` đã soạn sẵn; chi tiết kỹ thuật (message MySQL,
   stderr của Python) ghi vào `console.error` phía server, không gửi xuống trình duyệt.
   Ngoại lệ có chủ đích: `/api/solve` vẫn trả `detail` là stderr/đường dẫn Python khi thiếu `ortools`,
   vì đây là chẩn đoán môi trường phía server (không có dữ liệu cá nhân) và người dùng cần nó để tự sửa.

### 13.2. Tầng DB (`lib/db.ts`)

| Ngoại lệ | Cơ chế |
|---|---|
| Thiếu `.env` / thiếu biến | `configFor()` ném `Thiếu biến môi trường DB_MASTER_URL…` kèm ví dụ đúng |
| Chuỗi URL sai (không có `@`) | `parseDbUrl()` ném `Chuỗi kết nối DB không hợp lệ: thiếu '@'` |
| Mật khẩu chứa `@` | tách theo `@` **cuối cùng** → không cần URL-encode |
| Hot reload làm rò pool → `Too many connections` | pool neo vào `globalThis`, mỗi role đúng 1 pool (`connectionLimit: 5`, `maxIdle: 2`, `idleTimeout 60s`) |
| Transaction lỗi | `masterTransaction()` rollback; nếu rollback cũng lỗi → ném `AggregateError` gồm cả 2 lỗi; connection luôn `release()` trong `finally` |
| Ngày thi bị lệch múi giờ | `dateStrings: true` → DATE/TIME trả về chuỗi, không thành `Date` |

### 13.3. Tầng nghiệp vụ lịch thi

| Ngoại lệ | Phát hiện ở | Kết quả |
|---|---|---|
| Khung giờ bị sửa/xoá trong lúc xếp | `publishSchedule` bước 2 (`FOR UPDATE` + so snapshot) | `409` "Khung giờ đã thay đổi…" |
| Solver trả mã ca trùng / khung không tồn tại / ca rỗng | bước 3–6 | `409` với thông điệp riêng |
| Solver xếp vượt sức chứa / thiếu phần mềm / phòng bảo trì / SV trùng khung | bước 8 (`v_vi_pham`) | `409` "…phương án chưa được công bố." + rollback |
| Phương án cũ đang công bố | bước 9 | chuyển `LUU_TRU`, chỉ 1 phương án công bố nhờ `uq_mot_cong_bo` |
| Trigger chặn ghi (phương án đã khoá) | MySQL `SIGNAL 45000` | lỗi DB → `500` kèm câu chung; message SQL ghi vào log server (chỉ xảy ra khi code khác cố sửa phương án đã công bố) |

### 13.4. Tầng bộ giải (Python)

| Ngoại lệ | Xử lý |
|---|---|
| `import ortools` fail ở ứng viên này | thử ứng viên Python kế tiếp (`pythonCandidates()`), lỗi gom lại và ghi vào log server |
| Probe `import ortools` treo | `setTimeout 20s` rồi `child.kill()` → coi như fail |
| Không ứng viên nào có ortools | `503` kèm hướng dẫn cài ortools / đặt `EXAM_SCHEDULER_PYTHON` |
| CLI exit code ≠ 0 | `422` + stderr (cắt 1000 ký tự) |
| stdout rỗng / không phải JSON | `502` |
| Model infeasible hoặc hết thời gian | Python trả toàn bộ `unscheduled` + `status`; route trả `409`, **không ghi DB** |
| Môn không thể xếp | bị `skip[c]` và báo trong `unscheduled` ⇒ toàn bộ lượt xếp bị coi là thất bại (không lưu) |
| `ValueError` đầu vào (vd. `max_part_size < 1`) | exit code ≠ 0 → `422` |

### 13.5. Tầng import CSV

| Ngoại lệ | Xử lý |
|---|---|
| Không phải `multipart/form-data` | `400` |
| Thiếu file / file 0 byte / > 5 MB | `400` / `400` / `413` kèm số KB thực tế |
| Không đọc được nội dung | `400` |
| Ngoặc kép chưa đóng | **huỷ toàn bộ file**, trả `errors[{dong, lyDo}]`, `rows: []` |
| Thiếu cột `ma_sv`/`trang_thai` | `errors` mô tả đúng cột thiếu, `tongDong: 0` |
| File chỉ có tiêu đề | `"File không có dòng dữ liệu nào."` |
| Trạng thái lạ | dòng thành lỗi, **không** đoán bừa (giá trị dự phòng `CAM_THI` chỉ dùng để hiển thị) |
| Mã SV / mã môn không tồn tại | dòng thành lỗi trước khi ghi |
| Lỗi DB khi commit một dòng | ghi vào `failures[]`, các dòng khác vẫn được ghi |

### 13.6. Tầng hạ tầng / vận hành (đã gặp thật)

| Ngoại lệ | Nguyên nhân | Cách xử lý |
|---|---|---|
| `getaddrinfo ENOTFOUND mysql-master` | Next.js (ngoài Docker) dùng hostname Docker | dùng `127.0.0.1:23306/23307` trong `DB_*_URL` |
| `ECONNREFUSED 127.0.0.1:3306` | dùng cổng 3306 thay vì cổng đã map | 23306 (master) / 23307 (slave) |
| `Access denied for user 'app_user'` | volume MySQL giữ mật khẩu lúc tạo, `.env` mới đổi | `docker compose down -v` rồi `up -d`, hoặc `ALTER USER` |
| `/bin/bash: line 4: set: -: invalid option` trong log container | `entrypoint.sh` bị CRLF (`core.autocrlf=true`) | chuyển `.sh`/`.cnf` sang LF (hoặc thêm `.gitattributes` `*.sh text eol=lf`) |
| `Table 'quan_ly_thi.trang_thai_thi' doesn't exist` | replication dừng (lỗi 1062) hoặc chưa `CHANGE REPLICATION SOURCE` | xem `docs/huong-dan-chay-va-ket-noi-db.md` mục 5; hoặc đọc thẳng master |
| Volume cũ còn schema lỗi thời | `docker-entrypoint-initdb.d` chỉ chạy khi volume rỗng | `docker compose down -v` rồi `up -d` |
| `read_only=1` khi chạy `run_generate.py` | đang trỏ vào slave | sửa `DB_MASTER_URL`; guard trong script báo lỗi rõ |
| `Too many connections` | pool rò khi hot reload | đã xử lý bằng `globalThis`; nếu vẫn gặp thì restart dev server |

---

## 14. Bảng tra cứu ngoại lệ → hành động

| Người dùng thấy | Nghĩa là | Việc cần làm |
|---|---|---|
| "Dữ liệu trong DB chưa đủ để xếp lịch…" | thiếu môn/phòng/khung | chạy `run_generate.py` |
| "Chưa có lượt đăng ký môn để xếp lịch." | `dang_ky_mon` rỗng | chạy `run_generate.py` |
| "Còn N lượt đăng ký chưa xếp được" | có môn bị `skip` (thiếu khung đủ dài, thiếu phòng đủ phần mềm, thiếu sức chứa) | bổ sung khung giờ/phòng; không nên chỉ hạ `skipPenalty` |
| "Khung giờ đã thay đổi trong lúc đang xếp lịch" | ai đó sửa `khung_gio` khi solver đang chạy | reload trang rồi chạy lại |
| "Lịch do bộ giải tạo vi phạm ràng buộc dữ liệu" | dữ liệu đầu vào đổi giữa chừng, hoặc solver sai | chạy lại; nếu lặp lại thì kiểm tra `v_vi_pham` |
| "Không chạy được bộ giải CP-SAT…" | thiếu ortools ở mọi ứng viên Python | cài ortools hoặc đặt `EXAM_SCHEDULER_PYTHON` trỏ `.venv` |
| "Bộ giải không thể tạo lịch." + detail | CLI Python lỗi | đọc `detail` (stderr) |
| "File thiếu cột bắt buộc: …" | CSV không có `ma_sv`/`trang_thai` | sửa tiêu đề (dùng nút "Tải file mẫu") |
| "Mã sinh viên không có trong hệ thống" | MSSV sai hoặc chưa sinh dữ liệu | sửa file / sinh dữ liệu |
| `Mã học phần "X" không có trong danh mục môn thi` | mã môn sai | sửa file |
| "Ngoặc kép chưa được đóng." | CSV hỏng ở một dòng | mở đúng dòng đó, sửa dấu `"` |
| "File quá lớn (N KB). Giới hạn 5 MB." | vượt `MAX_BYTES` | tách file |
| "Mật khẩu không đúng." | giáo vụ gõ sai `GIAOVU_PASSWORD` | xem lại `.env` |
| "Sai mã sinh viên hoặc mật khẩu." | MSSV sai, hoặc mật khẩu khác MSSV | mật khẩu = MSSV |
| "Sai quá nhiều lần. Thử lại sau N phút." | quá 10 lần sai / 5 phút | chờ hết thời gian khoá (15 phút) hoặc khởi động lại server dev |
| "Phiên đăng nhập đã hết hạn…" | cookie quá 8 giờ | đăng nhập lại |
| "Không đọc được dữ liệu từ MySQL." | sai `.env`, Docker tắt, sai cổng | kiểm tra theo mục 13.6; chi tiết nằm ở log server |

---

## 15. Giới hạn đã biết

1. **Không có xác thực thật**: giáo vụ dùng tài khoản hard-code trong `lib/data.ts`; sinh viên "mật
   khẩu = MSSV"; không cookie/session, mọi API đều gọi được nếu biết URL.
2. **Chỉ một phương án được công bố** tại một thời điểm (ràng buộc `uq_mot_cong_bo`); phương án cũ bị
   đẩy sang `LUU_TRU` và **không thể sửa** vì trigger.
3. **Xếp lịch chạy đồng bộ trong request HTTP**: `timeLimit` mặc định 20–30s; dữ liệu lớn hơn nữa sẽ
   bị timeout ở trình duyệt/proxy trước khi solver xong.
4. **`/api/solve` không lưu phương án nếu còn bất kỳ đăng ký chưa xếp** — muốn lưu "phương án một
   phần" phải đổi quyết định nghiệp vụ này.
5. **Import CSV không all-or-nothing**: dòng lỗi bị bỏ qua, dòng hợp lệ vẫn ghi (có nhật ký).
6. **Không có file CSV sinh sẵn thông tin sinh viên**: dữ liệu test đi thẳng vào MySQL qua
   `run_generate.py`; CSV duy nhất có sẵn là 5 file cấm thi trong `data/mock_data_100/`.
7. **Slave phụ thuộc replication thủ công**: `06.replication_setup.sql` phần 2 phải chạy tay (hoặc
   dump master → slave). Nếu replication dừng, các màn hình đọc slave sẽ thấy dữ liệu cũ.
8. **`fetchDataset()` mặc định role `slave`**, nhưng `/api/dataset` và `/api/solve` gọi
   `fetchDataset("master")` — nhất quán cho luồng xếp lịch, nghĩa là web **không dùng slave** ở hai
   màn hình chính.
9. **Chú thích trong `repository.ts`** ghi "dang_ky_thi" trong khi code dùng `dang_ky_mon` — chỉ là
   lỗi chú thích, hành vi đúng là `dang_ky_mon`.
10. **Unit test Python**: `tests/test_exam_scheduler.py` và `tests/test_solve.py` import
    `ProblemInstance/solve/solve_greedy` — các tên này **không còn** trong `exam_scheduler.py` hiện tại
    (bản của nhánh `feat_create_proctor_algo`), nên hai file test sẽ `ImportError` cho tới khi hợp nhất
    lại hai phiên bản solver.

> Giới hạn **khi quy mô lên 5.000 sinh viên** (phòng/giảng viên hữu hạn, thiếu ràng buộc giám thị,
> mô hình vỡ ở đâu) và so sánh với các họ thuật toán khác được phân tích riêng ở **mục 17**.

---

## 16. Phụ lục — lệnh kiểm tra nhanh

```powershell
# 1. Hạ tầng
docker compose -f mysql-replication/docker-compose.yml ps
docker compose -f mysql-replication/docker-compose.yml logs --tail 20 mysql-master

# 2. Đếm dữ liệu đầu vào trong DB
.\.venv\Scripts\python.exe -c "import sys; sys.path.insert(0,'src/backend'); from db_helper import fetch_data; print(fetch_data('SELECT COUNT(*) AS n FROM sinh_vien'), fetch_data('SELECT COUNT(*) AS n FROM dang_ky_mon'))"

# 3. Sinh lại dữ liệu mẫu (sv, môn, phòng, số ngày, seed)
.\.venv\Scripts\python.exe scripts\run_generate.py 200 16 8 5 20261111

# 4. Chạy validator độc lập (mỗi dòng phải OK; Z1/Z2 là chỉ số chất lượng)
Get-Content database\07.validator.sql | docker exec -i mysql-master bash -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD"'

# 5. Vi phạm của phương án đang công bố (rỗng = hợp lệ)
docker exec mysql-master mysql -uroot -p"Root_Pass@123" -e "SELECT * FROM quan_ly_thi.v_vi_pham;"

# 6. Gọi API kiểm tra (mọi route đều cần cookie phiên, trừ /api/auth/*)
$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$body = @{ username = "giaovu"; password = $env:GIAOVU_PASSWORD } | ConvertTo-Json
Invoke-RestMethod -Uri http://localhost:3000/api/auth/login -Method Post -WebSession $session `
  -ContentType "application/json" -Body $body | Out-Null
curl.exe -s -o NUL -w "dataset=%{http_code}`n" -c cookies.txt http://localhost:3000/api/dataset
curl.exe -s -b cookies.txt http://localhost:3000/api/schedule/published
curl.exe -s -b cookies.txt -X POST http://localhost:3000/api/solve -H "Content-Type: application/json" `
  -d "{\"alpha\":1,\"beta\":3,\"gamma\":1,\"skipPenalty\":1000,\"timeLimit\":20,\"seed\":42,\"workers\":8}"
# Không có cookie -> phải là 401
curl.exe -s -o NUL -w "khong-cookie=%{http_code}`n" http://localhost:3000/api/dataset
```

**Thứ tự debug khuyến nghị khi "xếp lịch không ra":**

```
docker compose ps  →  đăng nhập được? (401 ở /api/dataset nghĩa là chưa có phiên)
→  /api/dataset (200 và có dữ liệu?)  →  run_generate.py  →  ortools import OK?
→  POST /api/solve đọc `error` + log server  →  SELECT * FROM v_vi_pham  →  replication (nếu màn hình đọc slave)
```

---

## 17. Quy mô 5.000 sinh viên: giới hạn và so sánh thuật toán

Mục này trả lời hai câu hỏi: **(a)** mô hình hiện tại chịu được bao nhiêu sinh viên và vỡ ở đâu khi
phòng/giảng viên có hạn; **(b)** có cơ sở nào để nói bộ giải CP-SAT của đồ án là "tối ưu", và nó so
với các họ thuật toán khác thế nào.

> Tất cả số liệu dưới đây là **đo thật** trên máy dev (Windows, CPython 3.14, `ortools 9.15.6755`,
> `workers=8`, `seed=42`, `randomScores=false`) bằng script `scripts/bench_solver.py` — chạy lại được
> bất cứ lúc nào (mục 17.10). Đây là số liệu của **một máy**, dùng để so sánh tương đối, không phải
> benchmark tuyệt đối.

### 17.1. Cách dựng kịch bản đo

* Dữ liệu sinh bằng chính `scripts/generate_data.py`: phòng 30–60 chỗ, 4 ca/ngày, nghỉ Chủ nhật,
  ~5% phòng `Maintenance`, mỗi SV đăng ký 3–5 môn.
* **Cảnh báo về catalogue**: `SUBJECT_CATALOG` của repo chỉ có **22 môn** (`generated_subjects(60)`
  in ra `Warning: Subject count cannot exceed 22`). Vì vậy để mô phỏng campus thật (hàng trăm học
  phần), các kịch bản F/G dùng **môn tổng hợp** `SUB0001…` với thời lượng 60–150 phút và 0–2 phần mềm
  ngẫu nhiên (cùng phân phối như catalogue).
* Mỗi kịch bản chạy 2 bộ giải trên **cùng một dữ liệu**:
  * **Greedy** — `generated_exam_schedule()` có sẵn trong repo (xếp tuần tự, không có hàm mục tiêu).
  * **CP-SAT** — `schedule_cp_sat()` của đồ án (mô hình ở mục 6.3).
* Chỉ số so sánh: số ca, số chỗ xếp được, `Z1` (ghế/khung trống của phòng đã mở), `Z2` (số lần một SV
  bị dồn > 1 ca/ngày), và **`status` + `gap`** — bằng chứng tối ưu.

### 17.2. Bảng số liệu đo thật

| # | Kịch bản (SV / môn / phòng / ngày = khung) | Đăng ký | Nhóm SV | Biến `x` (cận trên) | Ràng buộc C4 | Greedy | CP-SAT |
|---|---|---|---|---|---|---|---|
| A | 60 / 6 / 4 / 3 = 12 | 244 | 26 | 288 | 312 | 0,00s · 7 ca · Z1=29 · Z2=79 | **OPTIMAL** 0,04s · 6 ca · Z1=6 · Z2=73 · **gap 0%** |
| B | 200 / 16 / 8 / 5 = 20 | 806 | 197 | 2.560 | 3.940 | 0,00s · 28 ca · Z1=132 · Z2=185 | FEASIBLE 30s · 28 ca · Z1=52 · Z2=143 · gap 72,7% |
| C | 1.000 / 22 / 20 / 10 = 40 | 4.000 | 961 | 17.600 | 38.440 | 0,02s · 110 ca · Z1=690 · Z2=429 | FEASIBLE 60s · 91 ca · Z1=309 · Z2=347 · gap 88,9% |
| D | 3.000 / 22 / 30 / 15 = 60 | 11.943 | 2.642 | 39.600 | 158.520 | 0,10s · 278 ca · Z1=1522 · Z2=968 | FEASIBLE 60s · 207 ca · **2.437 chỗ chưa xếp được** · gap 99,97% |
| E | 5.000 / 22 / 40 (36 hoạt động) / 20 = 80 | 20.018 | 4.149 | 63.360 | 331.920 | 0,25s · 474 ca · Z1=2406 · Z2=1167 | **UNKNOWN** · 41s solve + 48,6s dựng mô hình · 0 ca · 20.018 chỗ bị bỏ |
| F | 2.000 / 120 môn tổng hợp / 25 (24) / 12 = 48 | 7.982 | 2.000 | 138.240 | 96.000 | 0,06s · 297 ca · Z1=855 · Z2=745 | **UNKNOWN** · 59,5s solve + 17,7s dựng mô hình |
| G | 5.000 / 300 môn tổng hợp / 40 (36) / 20 = 80 | 19.997 | 5.000 | **864.000** | **400.000** | 0,41s · 691 ca · Z1=2189 · Z2=1227 | **UNKNOWN** · 99,2s solve + 88,3s dựng mô hình |

(`status` do CP-SAT trả: `OPTIMAL` = đã chứng minh tối ưu, `FEASIBLE` = có lời giải nhưng chưa chứng
minh, `UNKNOWN` = hết thời gian mà chưa tìm được lời giải khả thi. `x` (cận trên) = |môn| × |phòng| ×
|khung|; C4 = |nhóm SV| × |khung|.)

### 17.3. Ba kết luận đọc được từ bảng số liệu

**(1) Vùng "tối ưu có chứng nhận" rất nhỏ.** Chỉ kịch bản A (60 SV, 6 môn, 4 phòng, 12 khung) đạt
`OPTIMAL` với `gap = 0%`: CP-SAT chứng minh **231 là giá trị tốt nhất có thể** và lời giải đó tốt hơn
greedy trên cả 3 chỉ số (6 ca so với 7, Z1 = 6 so với 29, Z2 = 73 so với 79). Đó là bằng chứng toán học
đúng nghĩa — nhưng chỉ cho bài toán nhỏ.

**(2) Từ ~1.000 SV, CP-SAT chỉ còn là "tốt hơn greedy", không còn là "tối ưu".** Ở B/C (và cả D nếu bỏ
qua phần chưa xếp), `gap` là 72–99,97% ⇒ lời giải **chưa được chứng minh là tối ưu**, chỉ là
*best-known* trong thời gian cho phép. Chất lượng vẫn vượt greedy rõ rệt (Z1 giảm ~2,2 lần ở C, Z2
giảm ~19% ở C), nhưng phải trả giá bằng 30–60 giây CPU.

**(3) Từ ~2.000 SV với nhiều học phần (hoặc ~3.000 SV với catalogue 22 môn), mô hình nguyên thuỷ
"vỡ".** Không phải "kém tối ưu" mà là **không ra được lời giải**: `UNKNOWN` (F, G) hoặc ra lời giải
nhưng bỏ tới 2.437 chỗ ngồi (D). Vì `/api/solve` trả `409` khi còn `unscheduled`, **người dùng sẽ
không lưu được phương án nào** cho quy mô 5.000 SV. Greedy thì luôn ra lời giải đầy đủ trong < 0,5s —
đó là lý do nên dùng nó làm **fallback** (xem 17.9).

> Lưu ý về `gap` khi có môn bị bỏ: hàm mục tiêu có `skip_penalty × n[c]`, nên objective bị chi phối bởi
> phần bỏ; `best_bound` có thể **âm** (ví dụ kịch bản 1.000 SV chạy 30s: objective 889.840, bound
> −59.839.000, "gap" 6.824%). Con số gap trong trường hợp đó **không có ý nghĩa so sánh** — chỉ dùng
> được khi lời giải không có môn nào bị bỏ. Đây là điều phải nói rõ khi báo cáo kết quả.

### 17.4. Vì sao mô hình vỡ: phân tích độ phức tạp

| Đại lượng | Công thức | A (60) | C (1.000) | E (5.000) | G (5.000, 300 môn) |
|---|---|---|---|---|---|
| Biến `x` | \|C\|·\|R\|·\|T\| | 288 | 17.600 | 63.360 | 864.000 |
| Biến `y` | \|C\|·\|T\| | 72 | 880 | 1.760 | 24.000 |
| Ràng buộc C4 (nhóm SV) | \|groups\|·\|T\| | 312 | 38.440 | 331.920 | 400.000 |
| Biến `p[g,d]` (nguyên) | \|groups\|·\|days\| | 78 | 9.610 | 82.980 | 100.000 |
| Thời gian **dựng mô hình** (Python) | – | 0,02s | ~1,2s | **48,6s** | **88,3s** |
| Thời gian solve | – | 0,04s | 60s (hết giờ) | 41s (hết giờ) | 99s (hết giờ) |

Nguyên nhân gốc: ràng buộc chống trùng khung **C4 được viết theo nhóm sinh viên**, không theo môn.
Số nhóm ≈ số sinh viên (vì 3–5 môn/SV tạo ra gần như tập môn duy nhất cho từng em: kịch bản G có
**5.000 nhóm**). Đó là hệ quả trực tiếp của mô hình hoá "chính xác" và là thứ khiến bài toán phình
theo bậc hai khi số môn tăng. Thêm nữa, `p[g,d]` là biến **nguyên** cho mỗi (nhóm, ngày) nên miền tìm
kiếm cực rộng và đối xứng cao (các phòng có cùng sức chứa/phần mềm hoán vị cho nhau vô nghĩa).

Về lý thuyết, bài toán này **NP-hard** vì chứa:
* tô màu đồ thị (mỗi môn 1 khung, môn trùng SV không cùng màu) — bài toán xếp thời khoá biểu;
* bin packing (chia SV của một môn vào nhiều phòng theo sức chứa);
* assignment (gán từng SV vào từng máy, `so_may`).

Không có thuật toán nào bảo đảm tối ưu trong thời gian đa thức; mọi tuyên bố "tối ưu" chỉ đúng khi
kèm **chứng nhận** (`status=OPTIMAL`, `gap=0`) và **giới hạn thời gian**.

### 17.5. Hạn chế mô hình khi phòng và **giảng viên** có hạn (tình huống thực tế)

Bảng dưới là những ràng buộc thực tế mà **mô hình hiện tại chưa có**, xếp theo mức độ ảnh hưởng khi
quy mô lên 5.000 SV:

| # | Ràng buộc thực tế | Hiện trạng trong code | Hệ quả ở 5.000 SV |
|---|---|---|---|
| 1 | **Giám thị / giảng viên coi thi** (mỗi phòng 1–2 người/ca; mỗi người ≤ N ca/tuần; không coi 2 phòng cùng khung; không coi 2 ca liền nhau ở 2 toà khác nhau; đúng chuyên môn) | **Không tồn tại**: schema không có bảng `giang_vien`, mô hình không có biến/ràng buộc. `tests/test_solver_scenarios.py` còn một test `test_s8_proctor_assignment_not_implemented` đang `@pytest.mark.skip(reason="Chức năng giám thị chưa triển khai…")` | Đây là **lỗ hổng lớn nhất**. 5.000 SV ⇒ hàng trăm ca; với ~150–200 giảng viên, việc gán giám thị là bài toán thứ hai (assignment + fairness) mà đồ án **phải làm tay/Excel**; lịch xếp ra có thể **bất khả thi về nhân sự** dù hợp lệ về phòng |
| 2 | Số ca tối đa/ngày của mỗi **phòng** (bảo trì, vệ sinh, đổi ca) | Chỉ có `tinh_trang` Working/Maintenance, không có giới hạn ca/ngày | Ở 5.000 SV solver sẽ "vắt" phòng tới 4 ca/ngày (hết khung) — thực tế thường chỉ cho 3 |
| 3 | **Sinh viên bị cấm thi / nợ học phí** không được xếp chỗ | `trang_thai_thi` **không** được đưa vào đầu vào solver; chỉ dùng để tô màu sau khi xếp | Lãng phí sức chứa: nếu 5% trong 5.000 em bị cấm thi ⇒ ~250 ghế bị chiếm vô ích, trong khi phòng là nguồn lực khan hiếm nhất |
| 4 | Khoảng nghỉ tối thiểu / di chuyển giữa 2 ca của **một sinh viên** (khác toà nhà, ca sát nhau) | C4 chỉ chặn **trùng khung**; dồn ca trong ngày chỉ bị **phạt mềm** qua `p[g,d]`/`beta` | Với 3–5 môn/SV và `beta=3`, solver có thể xếp 3–4 ca/ngày cho một em, hoặc 2 ca liền kề khác toà |
| 5 | Khung giờ linh hoạt, ca tối, ngày nghỉ/lễ, ngày thi riêng của khoa | `khung_gio` sinh cứng 4 ca/ngày, T2–T7, 07:00–17:30 | Không mô phỏng được "thi ca 3 ngày Chủ nhật" hay "khoa X chỉ thi buổi sáng" |
| 6 | Thi lại / thi bù / cải thiện điểm (một SV có nhiều **lần** thi cùng môn) | Không có `lan_thi`; `dang_ky_mon` là (SV, môn) duy nhất | Không biểu diễn được nghiệp vụ phổ biến ở quy mô lớn |
| 7 | Máy hỏng / số máy thực dùng < `suc_chua`; phần mềm theo **phiên bản** | C3 dùng `suc_chua`, `so_may` gán tuần tự 1..K; `f[c,r]` chỉ "có/không" phần mềm | Có thể xếp vượt số máy thật; phần mềm đúng tên nhưng sai phiên bản |
| 8 | Xung đột **giảng viên dạy** (một GV không thể ở 2 phòng cùng lúc nếu dạy 2 môn khác nhau) | Không có | Không phát hiện được; phát hiện muộn sau khi công bố |
| 9 | Chia môn lớn qua **nhiều ngày** (để chấm/coi thi) thay vì nhiều phòng cùng khung | Tách môn chỉ khi `n[c] > tổng sức chứa 1 khung` | Với môn ~900 SV (kịch bản E) solver dồn 20+ phòng vào **một** khung ⇒ nghẽn phòng và không thể điều giám thị |
| 10 | Ràng buộc công bằng (mỗi GV/ mỗi khoa số ca chênh lệch ≤ k) | Không có | Khiếu nại nội bộ; phải cân bằng tay |

**Hệ quả tổng hợp**: ở 5.000 SV, dù bộ giải có chạy xong, phương án vẫn **chưa dùng được trong thực
tế** vì thiếu ràng buộc giám thị (mục 1) và thiếu giới hạn ca/phòng (mục 2), cộng thêm việc xếp chỗ
cho SV bị cấm thi (mục 3) làm sai lệch sức chứa.

### 17.6. Hạn chế kỹ thuật của hệ thống khi 5.000 SV

| Vấn đề | Bằng chứng | Ảnh hưởng |
|---|---|---|
| **Dựng mô hình Python quá lâu** | 1,2s (1.000 SV) → 48,6s (5.000 SV) → 88,3s (5.000 SV/300 môn) | Chưa kịp solve đã hết thời gian của HTTP request; UI quay vòng |
| **Xếp lịch đồng bộ trong 1 request HTTP** | `POST /api/solve` spawn Python rồi `await` | `timeLimit` mặc định `20s` (DEFAULT_PARAMS) ⇒ 5.000 SV **luôn** thất bại (`409`/`422`) |
| **Probe Python 20s/ứng viên** | `hasOrtools()` có `setTimeout 20_000` | Máy có nhiều Python thiếu ortools ⇒ cộng dồn 20s × số ứng viên trước khi báo lỗi |
| **Kết quả JSON rất lớn** | 20.018 chỗ ngồi + 474 ca ⇒ cỡ vài MB | Trình duyệt phải parse; `localStorage` (giới hạn ~5 MB/origin) có thể `QuotaExceededError` — code đã `try/catch` nên **âm thầm không lưu** kết quả |
| **Ghi DB từng dòng trong một transaction** | `publishSchedule` INSERT từng ca, từng chỗ ngồi (~20.500 câu lệnh) | Rất chậm, giữ transaction lâu, dễ timeout; nên dùng `executemany`/`INSERT ... VALUES (...),(...)` theo lô |
| **Một tiến trình solver cho mỗi request** | `spawn` mỗi lần bấm | 3 người bấm cùng lúc = 3 mô hình 63k–864k biến trong RAM; máy dev dễ tràn |
| **`/api/dataset` không phân trang** | trả toàn bộ SV + đăng ký | 5.000 SV + 20.000 đăng ký ≈ 1–2 MB mỗi lần tải trang |
| **Tìm kiếm `LIKE %kw%` không index** | `searchStudents` | 5.000 dòng còn ổn; 50.000 sẽ chậm rõ |
| **Catalogue dữ liệu mẫu bị chặn** | `SUBJECT_CATALOG` = 22 môn, giới hạn 500 phòng | Không thể **thử** quy mô thật bằng `run_generate.py` (phải tự sinh môn như 17.1) |
| **`/api/solve` bỏ toàn bộ phương án nếu còn 1 chỗ chưa xếp** | điều kiện `unscheduled.length > 0 → 409` | Ở 5.000 SV, khó có lời giải hoàn hảo ⇒ không bao giờ lưu được |
| **Không lưu lịch sử chạy solver** | kết quả chỉ nằm ở `localStorage` và phương án mới nhất | Không so sánh được nhiều lần chạy (A/B tham số) trên cùng dữ liệu |

### 17.7. So sánh với các họ thuật toán khác

| Họ thuật toán | Bảo đảm tối ưu | Thời gian (5.000 SV) | Chất lượng (Z1/Z2) | Thêm ràng buộc mới | Nhận xét cho bài toán này |
|---|---|---|---|---|---|
| **CP-SAT (đồ án đang dùng)** | **Có**, khi `status=OPTIMAL` (kèm `best_bound`) | 41–99s chỉ để ra "chưa có lời giải"; dựng mô hình 48–88s | Tốt nhất trong vùng ≤ 1.000 SV | Rất dễ (khai báo `Add`, `Minimize`) | Đúng lựa chọn cho vùng nhỏ/trung bình; cần phân rã để lên 5.000 |
| **Greedy (có sẵn trong repo)** | Không | **0,25–0,41s** | Kém hơn CP-SAT: Z1 gấp ~2,2–4,4 lần; Z2 cao hơn ~10–30% | Dễ, nhưng phải sửa thủ tục | Luôn ra lời giải đầy đủ ⇒ **fallback + warm start** lý tưởng |
| **ILP / MIP** (HiGHS, Cbc, Gurobi) | Có (branch-and-bound) | Thường chậm hơn CP-SAT với mô hình 0/1 thuần và ràng buộc logic; Gurobi nhanh nhưng cần license | Tương đương CP-SAT | Dễ | Không có lợi thế rõ so với CP-SAT ở đây (ràng buộc dạng "nếu–thì", biến boolean nhiều) |
| **Graph coloring** (DSATUR, RLF, tabu-coloring) | Không (heuristic) | < 1s | Chỉ tối ưu "không trùng khung"; **không** biết sức chứa/phần mềm/Z1/Z2 | Khó (mỗi ràng buộc mới phải "nhét" vào đồ thị) | Nhanh nhưng phải chạy thêm bước bin-packing; chất lượng thấp hơn CP-SAT, không chứng minh được |
| **Genetic Algorithm / Simulated Annealing / Tabu search** | Không | Vài giây–vài phút (phụ thuộc tham số) | Trung bình; dao động mạnh theo seed | Trung bình (phạt mềm) | Phù hợp khi đã có lời giải khởi tạo; không thay được chứng nhận tối ưu |
| **Local search / min-conflicts** | Không | Rất nhanh | Trung bình, dễ kẹt cực trị địa phương | Dễ (sửa hàm vi phạm) | Tốt để **cải thiện** lời giải greedy |
| **Hungarian / Assignment** | Có (cho bài gán 1–1) | Nhanh | Không áp dụng được | – | Chỉ dùng được cho bài con: gán giám thị ↔ ca (sau khi đã có lịch) |
| **Column generation / Branch-and-price** | Có (nếu hội tụ) | Không phù hợp đồ án, cần nhiều tuần triển khai | Rất tốt | Khó | Hướng nghiên cứu; không cần cho 5.000 SV nếu phân rã tốt |
| **CP-SAT + phân rã theo ngày (rolling horizon)** | Có **theo từng ngày** (không phải toàn cục) | Mỗi ngày một bài nhỏ: 5–20s/ngày | Gần bằng CP-SAT toàn cục, ổn định hơn nhiều | Dễ (truyền trạng thái giữa các ngày) | **Khuyến nghị chính** cho 5.000 SV (xem 17.9) |
| **CP-SAT + gom nhóm theo lớp** | Có (theo mô hình rút gọn) | Giảm mạnh kích thước | Gần tương đương, mất chi tiết từng SV | Dễ | Giảm số nhóm từ 5.000 xuống ~100 lớp ⇒ C4 giảm ~50 lần |

Kết luận so sánh:

* Nếu tiêu chí là **"tối ưu có chứng nhận"** → chỉ nhóm mô hình đúng (CP-SAT, ILP/MIP) làm được, và
  chỉ ở quy mô nhỏ. Trong nhóm này, CP-SAT là lựa chọn hợp lý nhất cho bài toán nhiều ràng buộc logic.
* Nếu tiêu chí là **"chạy được ở 5.000 SV"** → greedy/heuristic thắng tuyệt đối về thời gian, nhưng
  **không tối ưu**. Cách đúng là **kết hợp**: greedy (hoặc rolling horizon) để có lời giải nhanh, rồi
  dùng CP-SAT để tối ưu từng phần/nhận lời giải đó làm `hint`.
* Không có thuật toán nào "vừa tối ưu tuyệt đối, vừa nhanh, vừa mở rộng vô hạn" cho bài toán NP-hard
  này. Mọi so sánh phải nêu rõ **quy mô**, **giới hạn thời gian** và **trạng thái kết thúc**.

### 17.8. Phát biểu trung thực về "tính tối ưu" của đồ án

**Điều đã chứng minh được (có số liệu):**

1. Mô hình là **quy hoạch nguyên đúng** (exact), không phải heuristic: mọi ràng buộc cứng (C1–C5, C7)
   được phát biểu tường minh, nên khi solver trả `OPTIMAL`, đó là **tối ưu toàn cục** theo hàm mục
   tiêu đã chọn (kịch bản A: 231, gap 0%).
2. Ở quy mô nhỏ (≤ ~200 SV) CP-SAT **vượt greedy** trên mọi chỉ số đo được (A: Z1 6 vs 29; B: Z1 52
   vs 132, Z2 143 vs 185) trong khi vẫn kiểm chứng được bằng validator `vv_*`.
3. Lời giải luôn được **kiểm tra lại bằng DB** (`v_vi_pham`) trước khi công bố, nên "tối ưu" không bao
   giờ đánh đổi bằng dữ liệu sai.

**Điều KHÔNG được tuyên bố (và phải nói rõ trong báo cáo):**

4. Không có "tối ưu" ở 1.000–5.000 SV: chỉ có *best-known trong thời gian cho phép* (gap 72–99,97%).
5. Không có "tối ưu" cho những ràng buộc **chưa mô hình hoá** (giám thị, giới hạn ca/phòng, nghỉ giữa
   ca…). Tối ưu theo mô hình ≠ tối ưu theo nghiệp vụ thật.
6. Với 5.000 SV, mô hình nguyên thuỷ **không giải được** trong 20–100s ⇒ kết quả thực tế là "không có
   phương án" (API trả 409), chứ không phải "phương án kém".

Cách phát biểu an toàn và vẫn mạnh khi bảo vệ:

> "Đồ án mô hình hoá bài toán xếp lịch thi dưới dạng CP-SAT **đúng** (exact), có khả năng **chứng minh
> tối ưu** (`OPTIMAL`, gap 0%) ở quy mô nhỏ và cho lời giải **tốt hơn hẳn greedy** ở quy mô 1.000 SV
> trong 60s. Ở quy mô 5.000 SV, mô hình cần phân rã (rolling horizon) và cần bổ sung ràng buộc giám
> thị; đó là hướng phát triển, không phải điểm yếu của mô hình."

### 17.9. Lộ trình để chạy được 5.000 SV (giữ tinh thần tối ưu)

Xếp theo tỉ lệ "lợi ích / công sức":

| Ưu tiên | Việc cần làm | Tác động ước tính |
|---|---|---|
| 1 | **Phân rã theo ngày (rolling horizon)**: mỗi lần giải 1 ngày (4 khung), truyền sang ngày sau danh sách môn/SV đã xếp | C4 giảm từ `nhóm×80` xuống `nhóm×4` ⇒ mô hình nhỏ ~20 lần; mỗi ngày solve vài giây |
| 2 | **Greedy làm warm start + fallback**: nếu CP-SAT `UNKNOWN`/còn `unscheduled` thì vẫn trả lời giải greedy (kèm nhãn "chưa tối ưu") | Luôn có phương án trong < 1s; người dùng không bị 409 |
| 3 | **Gom nhóm theo lớp** thay vì theo tập môn (hoặc thêm ràng buộc mềm theo lớp) | Số nhóm 5.000 → ~100–200 ⇒ biến `p` và ràng buộc C4 giảm hàng chục lần |
| 4 | **Siết mô hình**: symmetry breaking (`w[r1] ≥ w[r2]` cho phòng tương đương), `AddHint()` từ greedy, `max_part_size` để tách môn lớn theo lớp ngay từ đầu | Giảm mạnh thời gian tìm nghiệm đầu tiên |
| 5 | **Bổ sung bảng `giang_vien` + ràng buộc giám thị** (biến `z[gv, ca]`, giới hạn ca/tuần, cấm trùng khung) | Điều kiện để phương án dùng được thật (đang là lỗ hổng lớn nhất) |
| 6 | **Đưa `trang_thai_thi` vào đầu vào solver** (trừ SV bị cấm thi khỏi `n[c]`) | Giải phóng sức chứa (5% × 5.000 ≈ 250 ghế), giảm `unscheduled` |
| 7 | **Bất đồng bộ hoá**: đưa solve vào job/queue (`POST /api/solve` trả `maJob`, UI poll) hoặc CLI chạy nền ghi `phuong_an` trạng thái `CHO_DUYET` | Không còn phụ thuộc timeout HTTP; cho phép `timeLimit` 5–30 phút |
| 8 | **Ghi DB theo lô** (`executemany`, `INSERT ... VALUES` nhiều dòng), chia transaction theo 1.000 dòng | 20.500 câu lệnh → ~20–40 câu lệnh; thời gian ghi từ phút xuống giây |
| 9 | **Phân trang `/api/dataset`** và giới hạn dữ liệu đẩy xuống solver (chỉ SV có ca trong ngày đang xét) | Payload từ MB xuống chục KB |
| 10 | **Báo `gap` cho người dùng** thay vì chỉ "thành công" | Minh bạch chất lượng; đúng chuẩn học thuật |

### 17.10. Tái lập số liệu (reproducible)

Script đo đã được thêm vào repo: **`scripts/bench_solver.py`** (không chạm DB, chỉ dùng dữ liệu sinh
trong bộ nhớ).

```powershell
# Kịch bản A — nơi CP-SAT chứng minh tối ưu (OPTIMAL, gap 0%)
.\.venv\Scripts\python.exe scripts\bench_solver.py 60 6 4 3 30

# Kịch bản B/C — CP-SAT trả FEASIBLE, gap lớn
.\.venv\Scripts\python.exe scripts\bench_solver.py 200 16 8 5 30
.\.venv\Scripts\python.exe scripts\bench_solver.py 1000 22 20 10 60

# Kịch bản E — 5.000 SV, catalogue 22 môn (UNKNOWN)
.\.venv\Scripts\python.exe scripts\bench_solver.py 5000 22 40 20 60

# Kịch bản G — 5.000 SV với 300 học phần tổng hợp (UNKNOWN, mô hình 864.000 biến)
.\.venv\Scripts\python.exe scripts\bench_solver.py 5000 0 40 20 90 42 300
```

Tham số: `<n_sv> <n_mon> <n_phong> <n_ngay> <time_limit_giây> [seed] [synth_mon]`.

Cách đọc kết quả:

* `status=OPTIMAL` **và** `gap=0,00%` → được phép nói "tối ưu".
* `status=FEASIBLE` → nói "lời giải tốt nhất tìm được trong X giây" (**kèm gap**).
* `status=UNKNOWN` → **không có lời giải**; đừng trình bày như một kết quả.
* So sánh công bằng với greedy: cùng dữ liệu, cùng seed; greedy luôn chạy < 1s nên nên so **chất
  lượng** (Z1, Z2, số chỗ xếp được) chứ không chỉ so thời gian.

---

## 18. Thuật toán tác động lên dữ liệu sẵn có: chia phòng, chia khung giờ

Mục này trả lời: bộ giải **đọc gì**, **ghi gì**, có **sửa dữ liệu cũ hay không**, và bằng cách nào nó
quyết định **một môn nằm ở phòng nào, khung nào** — tức là "chia phòng" và "chia khung giờ".

### 18.1. Dữ liệu bộ giải ĐỌC (chỉ đọc — tuyệt đối không sửa)

| Bảng | Dùng để tạo ra | Có bị thuật toán sửa? |
|---|---|---|
| `mon_thi` (`ma_mon`, `thoi_luong_phut`) | tập môn `C`, thời lượng `duration[c]`, sức ép `n[c]` | **Không** |
| `mon_thi_phan_mem` + `phan_mem` | `sw_need[c]` — môn cần phần mềm gì (so theo **tên** phần mềm) | **Không** |
| `phong_may` (`suc_chua`, `tinh_trang`) | tập phòng `R` (chỉ `Working`), sức chứa `K[r]` | **Không** |
| `phong_may_phan_mem` + `phan_mem` | `sw_room[r]` — phòng có phần mềm gì | **Không** |
| `khung_gio` (`ma_khung`, `ngay_thi`, `ca_thi`, giờ) | tập khung `T`, `slot_day[t]`, `slot_len[t]` | **Không** |
| `dang_ky_mon` | `n[c]` và danh sách sinh viên của từng môn (đầu vào chính) | **Không** |
| `sinh_vien` (chỉ `ma_sv`, `lop`) | sắp sinh viên theo lớp khi tách môn thành phần | **Không** |

`/api/solve` đọc các bảng trên qua `fetchDataset("master")` (đọc master để không lệch với lần ghi sắp
tới). Nếu thiếu học phần / phòng / khung / đăng ký → dừng trước khi gọi bộ giải (`409`).

### 18.2. Dữ liệu bộ giải GHI (trong MỘT transaction)

| Bảng | Thao tác | Số dòng (ví dụ 200 SV) | Ghi chú |
|---|---|---|---|
| `phuong_an` | INSERT 1 dòng `trang_thai='NHAP'` → sau khi kiểm tra xong UPDATE thành `'DA_CONG_BO'` | 1 | tiêu đề phương án |
| `lich_thi` | INSERT mỗi ca (môn, phòng, khung) | 16 | `UNIQUE(ma_pa, ma_phong, ma_khung)` |
| `dang_ky_thi` | INSERT mỗi chỗ ngồi (sinh viên, ca, `so_may`, `diem`) | 799 | `UNIQUE(ma_lich, so_may)` |
| `phuong_an` (cũ) | UPDATE `trang_thai='LUU_TRU'` cho phương án đang công bố | 0–1 | giữ lịch sử, không xoá |
| `trang_thai_thi`, `mon_thi`, `phong_may`, `khung_gio`, `dang_ky_mon`, `sinh_vien` | **không đụng tới** | 0 | dữ liệu gốc nguyên vẹn |

Điều này nghĩa là: **thuật toán không bao giờ sửa dữ liệu đầu vào** — nó chỉ sinh ra một *phương án*
mới. Nếu transaction thất bại (vi phạm `v_vi_pham`, khung giờ đổi, lỗi DB) thì `ROLLBACK`, lịch đang
công bố vẫn nguyên.

Ba tác động nghiệp vụ cần lưu ý khi công bố phương án mới:

1. **Sinh viên thấy lịch mới ngay**: `fetchStudentExams` đọc view `v_lich_thi_cong_bo`, view lọc
   `trang_thai='DA_CONG_BO'` ⇒ ngay sau commit, màn hình `/my-exams` đổi theo.
2. **Điểm thi của phương án cũ không còn hiển thị**: `diem` nằm trong `dang_ky_thi` của từng phương án.
   Phương án cũ bị đẩy sang `LUU_TRU` nên dữ liệu vẫn còn trong DB nhưng UI (chỉ đọc phương án công bố)
   không thấy nữa. Muốn giữ điểm phải chép điểm sang phương án mới — hiện **chưa làm**.
3. **Trigger khoá**: phương án `LUU_TRU` không sửa/xoá được nữa (`trg_lt_*`, `trg_dk_*`), nên mỗi lần
   xếp lại là một phương án mới, không ghi đè.

### 18.3. Cách thuật toán "chia phòng"

Chia phòng xảy ra ở **hai mức**: (a) một môn dùng nhiều phòng trong *cùng một khung*; (b) một môn quá
lớn bị **tách thành nhiều phần** (`<ma_mon>#1`, `#2`…) đặt ở các khung khác nhau.

**(a) Nhiều phòng cùng một khung** — quyết định bởi biến `x[c,r,t]`:

```
f[c,r] = (phần mềm môn c yêu cầu) ⊆ (phần mềm phòng r có)      ← lọc trước, không tạo biến nếu sai
C3:  Σ_r K[r] · x[c,r,t]  ≥  n[c] · y[c,t]                     ← tổng ghế phải đủ cho cả môn
C2:  Σ_c x[c,r,t] ≤ 1                                          ← 1 phòng chỉ 1 ca/khung
```

Ví dụ với dữ liệu mẫu (phòng 30–60 chỗ): môn 200 SV, phòng đủ phần mềm có sức chứa 45 ⇒ solver buộc
phải chọn **≥ 5 phòng** trong cùng khung (`5 × 45 = 225 ≥ 200`), hoặc dùng phòng lớn hơn nếu có.

**(b) Tách môn thành phần** — chỉ khi *không thể* nhét cả môn vào một khung:

```
cap = min(max_part_size, Σ K[r] với r đủ phần mềm)     (max_part_size mặc định = Σ K)
nếu n[c] <= cap  → giữ nguyên môn
nếu n[c] >  cap  → k = ceil(n[c] / cap) phần, mỗi phần ceil(n[c]/k) sinh viên
                   sắp sinh viên theo (lop, ma_sv) để cùng lớp thi cùng ca
                   mã phần = "<ma_mon>#<i>", nhưng lich_thi luôn ghi mã môn GỐC
```

Ví dụ: môn 900 SV, tổng sức chứa phòng đủ phần mềm = 480 ⇒ `k = 2`, mỗi phần 450 SV, đặt ở 2 khung
khác nhau (mỗi khung vẫn có thể dùng nhiều phòng).

**Gán chỗ ngồi** (`so_may`) là bước cuối, sau khi đã biết (môn, phòng, khung):

```
for mỗi (c, t) đã chọn: lấy danh sách phòng, sắp GIẢM dần theo sức chứa
   pending = sinh viên của môn (xáo trộn)   → cắt dần từng phòng theo K[r]
   so_may = 1..len(nhóm) trong từng phòng    → INSERT dang_ky_thi
```

Ràng buộc DB bảo vệ bước này: `UNIQUE(ma_lich, so_may)` (1 máy 1 người),
`v_vi_pham.VUOT_SUC_CHUA` và `v_vi_pham.SO_MAY_NGOAI_PHONG` (không vượt `suc_chua`).

### 18.4. Cách thuật toán "chia khung giờ"

```
ok_slot[c,t] = (độ dài khung t) ≥ (thời lượng thi môn c)     ← chỉ tạo biến y/x cho cặp hợp lệ
C1:  Σ_t y[c,t] + skip[c] = 1                                ← mỗi môn đúng 1 khung (hoặc bỏ)
C4:  Σ_{c ∈ nhóm SV g} y[c,t] ≤ 1                            ← 1 SV không thi 2 môn cùng khung
C8:  p[g,d] ≥ Σ_{t ∈ ngày d} y[c,t] − 1                      ← phạt dồn nhiều ca/ngày (mềm, beta)
```

* **Lọc theo thời lượng trước**: dữ liệu mẫu có 4 ca × 120 phút (07:00–09:00, 09:30–11:30,
  13:00–15:00, 15:30–17:30) và môn 45–90 phút ⇒ mọi khung đều hợp lệ. Nếu một môn dài hơn **mọi**
  khung (ví dụ 150 phút), mọi `ok_slot` đều `false` ⇒ môn đó buộc bị `skip` và rơi vào `unscheduled`
  (API trả `409`). Cách sửa là dữ liệu, không phải thuật toán: thêm khung 150 phút vào `khung_gio`.
* **Một khung cho nhiều phòng, nhưng một phòng chỉ một ca**: đây là lý do "chia khung" và "chia phòng"
  phải giải đồng thời; tách rời hai bước sẽ mất tính tối ưu.
* **Ưu tiên khung**: solver không có thứ tự ưu tiên ngày/ca cứng; nó chọn theo hàm mục tiêu
  (`alpha` phạt mở phòng, `beta` phạt dồn ca/ngày). Muốn "ưu tiên thi sớm" phải thêm trọng số theo
  `ca_thi` vào hàm mục tiêu — hiện chưa có.
* **"Chia đều" khung**: `Z1 = |T|·(số phòng mở) − (số ca)` đo mức lãng phí ghế-khung; `Z2` đo số lần một
  SV bị dồn > 1 ca/ngày. Hai chỉ số này chính là thứ solver tối thiểu hoá (xem 6.3).

### 18.5. Tác động thực tế lên dữ liệu sẵn có (đo trên DB đang chạy)

| Dữ liệu đầu vào | Kết quả thuật toán chia ra | Số dòng ghi vào DB |
|---|---|---|
| 200 SV · 16 môn · 8 phòng · 20 khung · 799 đăng ký | **16 ca**, dùng **2 phòng**, cả 16 môn xếp đủ, 0 chỗ bỏ | 1 `phuong_an` + 16 `lich_thi` + 799 `dang_ky_thi` |
| 500 SV · 16 môn · 12 phòng (32 khung) · 2.003 đăng ký | **49 ca**, **7 phòng**, 0 chỗ bỏ | 1 + 49 + 2.003 |
| 60 SV · 6 môn · 4 phòng · 12 khung | **6 ca**, **1–2 phòng** (CP-SAT chứng minh tối ưu: Z1 = 18) | 1 + 6 + 243 |

Đọc bảng này theo hướng: **dữ liệu sẵn có quyết định toàn bộ kết quả**. Ví dụ cùng 200 SV nhưng chỉ
cần 2 phòng vì sức chứa 30–60 chỗ/khung × 20 khung = 6.820 ghế-khung, gấp ~8,5 lần nhu cầu 799; nếu
giảm còn 2 phòng thì solver buộc phải tách môn hoặc bỏ chỗ. Đó cũng là lý do khi phòng/giảng viên là
"nút thắt" (mục 17.5), chất lượng phương án phụ thuộc dữ liệu chứ không phụ thuộc thuật toán.

---

## 19. CP-SAT vs GA: đối chứng và bảng so sánh trong hệ thống

### 19.1. Vì sao thêm GA

Yêu cầu của hội đồng là *"trình bày thuật toán ảnh hưởng tới dữ liệu ra sao"* và *"chứng minh CP-SAT
tốt hơn một thuật toán khác"*. GA (Genetic Algorithm) là đối chứng phù hợp vì:

* cùng là **metaheuristic trên không gian rời rạc** nhưng **không có bảo đảm tối ưu** — đối lập trực
  tiếp với CP-SAT (mô hình đúng, có chứng nhận);
* là thuật toán **phổ biến trong các báo cáo xếp thời khoá biểu**, nên so sánh có ý nghĩa học thuật;
* có thể **luôn tạo ra phương án** nhờ bộ giải mã (decoder) tất định, nên so sánh được cả khi CP-SAT
  hết thời gian.

### 19.2. GA được cài đặt như thế nào (`src/algo/ga_scheduler.py`)

| Thành phần | Thiết kế | Ghi chú công bằng với CP-SAT |
|---|---|---|
| Nhiễm sắc thể | mỗi **môn** là một gene = **khung giờ** (chọn trong các khung đủ dài) | cùng không gian "môn → khung" của CP-SAT |
| Giải mã (decoder) | xếp môn theo khung; **chia phòng** bằng first-fit giảm dần sức chứa, chỉ dùng phòng đúng loại và đủ phần mềm/đang bận; SV trùng khung → `unscheduled` | bảo đảm C1, C2, C3, C4, C7 luôn đúng ⇒ phương án GA **không vi phạm ràng buộc cứng** |
| Hàm thích nghi | `alpha·daily_excess + beta·short_rest + gamma·room_sessions + skipPenalty·len(unscheduled)` | cùng công thức **chi phí chung** dùng để so thắng thua; CP-SAT cộng thêm big-M cho chỗ bỏ nên `objective` nội bộ khác thang |
| Chọn lọc | tournament 3 | – |
| Lai ghép | uniform crossover (50/50 mỗi gene) | – |
| Đột biến | mỗi gene 8% đổi sang khung hợp lệ khác | – |
| Ưu tú | giữ 2 cá thể tốt nhất mỗi thế hệ | – |
| Quần thể / thời gian | 40 cá thể, chạy tới `gaTimeLimit` (mặc định = `timeLimit` của CP-SAT) | **cùng ngân sách thời gian** |
| Chứng nhận tối ưu | **Không có** (`best_bound = null`) | khác biệt bản chất |

Hai bộ giải dùng **cùng dữ liệu, cùng seed, cùng hàm mục tiêu**, chỉ khác thuật toán ⇒ phép so sánh là
công bằng ở mức "cùng bài toán, cùng ngân sách".

### 19.3. Bảng so sánh đo thật (cùng dữ liệu, cùng thời gian, seed 42)

| Dữ liệu | CP-SAT | GA | Bên tốt hơn |
|---|---|---|---|
| **60 SV · 6 môn · 4 phòng · 12 khung** (243 chỗ) | `OPTIMAL` 0,14s · obj **246** · Z1 18 · Z2 74 · 0 vi phạm | 20s · obj **246** · Z1 18 · Z2 74 · 0 vi phạm · 0 chứng nhận | **hòa về chất lượng**, CP-SAT thắng vì chứng minh được tối ưu và nhanh hơn ~140 lần |
| **200 SV · 16 môn · 8 phòng · 20 khung** (809 chỗ, dữ liệu sinh) | 10s · obj **533** · Z1 52 · Z2 151 · 0 vi phạm | 10s · obj **610** · Z1 80 · Z2 170 · 0 vi phạm | **CP-SAT** (obj −12,6%; Z1 −35%; Z2 −11%) |
| **200 SV · 16 môn · 8 phòng · 20 khung** (799 chỗ, **DB thật**) | 10s · obj **478** · Z1 24 · Z2 146 · bound 139 · 0 vi phạm | 10s · obj **520** · Z1 24 · Z2 160 · 22 thế hệ · 0 vi phạm | **CP-SAT** (obj −8,1%; Z2 −8,8%) |
| **500 SV · 16 môn · 12 phòng · 32 khung** (2.003 chỗ) | 15s · obj **884** · Z1 175 · Z2 218 · 0 vi phạm | 15s · obj **982** · Z1 210 · Z2 242 · 0 vi phạm | **CP-SAT** (obj −10,0%; Z1 −16,7%; Z2 −9,9%) |

Bảng trên do chính hệ thống sinh ra (xem 19.5) và được ghi lại ở `data/exports/so-sanh-cp-sat-va-ga.csv`.

#### 19.3.1. Mục đích từng thang so sánh (dùng ở bảng trên và trên UI)

| Thang đo | Đo cái gì (nghiệp vụ) | Đơn vị | Chiều tốt | Vì sao phải so sánh |
|---|---|---|---|---|
| **Hàm mục tiêu** | Tổng "cái giá" của phương án: mở phòng (α) + dồn ca/ngày (β) + tách môn sang nhiều phòng (γ) + số chỗ bỏ (skipPenalty) | điểm (không đơn vị) | **thấp hơn** | Đây là **một con số duy nhất** gói cả 4 mục tiêu; cả 2 thuật toán cùng tối thiểu hoá nó ⇒ so sánh trực tiếp được |
| **Z1 · ghế-khung trống** | Số ghế bị bỏ phí: `|T|·(số phòng mở) − (số ca)` | ghế-khung | **thấp hơn** | Đo hiệu quả sử dụng phòng — mở nhiều phòng mà ít ca là lãng phí điện, giám thị, vệ sinh |
| **Z2 · dồn ca/ngày** | Số lần một sinh viên phải thi > 1 ca trong cùng ngày (cộng dồn phần dư) | lần | **thấp hơn** | Đo **trải nghiệm sinh viên**: dồn 3–4 ca/ngày dễ vi phạm quy chế và gây áp lực thi cử |
| **Thời gian chạy** | Thời gian tường để ra phương án (gồm cả dựng mô hình của CP-SAT) | giây | **thấp hơn** | Đo chi phí vận hành: người dùng phải chờ bao lâu mỗi lần bấm xếp lịch |
| **Chỗ chưa xếp được** | Số lượt đăng ký không có ca/phòng | lượt | **thấp hơn (0 là bắt buộc)** | Nếu > 0 thì phương án **không dùng được** — `/api/solve` từ chối lưu; đây là chỉ số "sống còn", ưu tiên số 1 |
| **Chỗ ngồi đã xếp** | Số lượt đăng ký được gán vào một ca cụ thể | lượt | **cao hơn** | Đối trọng của chỉ số trên: phải xếp được tối đa số lượt đăng ký thật |
| **Vi phạm ràng buộc cứng** | Số lỗi theo 5 luật của `v_vi_pham`: vượt sức chứa, thiếu phần mềm, phòng bảo trì, SV trùng khung, số máy ngoài phòng | lỗi | **thấp hơn (0 là bắt buộc)** | Kiểm tra **độc lập** với bộ giải (không tin lời bộ giải) ⇒ chứng minh phương án dùng được |
| **Ca thi** | Số buổi thi được tạo | ca | chỉ để mô tả | Không phải chỉ số chất lượng: ít ca có thể do dùng phòng to, nhiều ca do chia nhỏ; đọc cùng Z1 mới có nghĩa |
| **Phòng mở** | Số phòng khác nhau được dùng | phòng | thấp hơn (mô tả) | Phản ánh chi phí mở phòng; cũng là mô tả, đừng so tuyệt đối một mình |
| **Trạng thái kết thúc** | CP-SAT: `OPTIMAL` / `FEASIBLE` / `UNKNOWN`; GA: luôn `GA` | – | `OPTIMAL` là tốt nhất | Cho biết **có chứng nhận tối ưu** hay không — thứ mà GA không bao giờ có |
| **Cận dưới (best_bound)** | Giá trị nhỏ nhất mà mô hình chứng minh không thể tốt hơn | điểm | – | Khoảng cách `objective − best_bound` là **độ xa tối ưu**; GA không có cận ⇒ để trống |

Nguyên tắc đọc: **3 chỉ số quyết định** là *chỗ chưa xếp = 0*, *vi phạm = 0*, rồi mới so *hàm mục tiêu*
(và Z1, Z2 để giải thích vì sao mục tiêu thấp hơn). Thời gian chỉ dùng để so chi phí chờ, không dùng để
nói thuật toán nào "tốt hơn".

### 19.4. Đọc bảng so sánh cho đúng

1. **CP-SAT thắng về chất lượng ở mọi cỡ ≥ 200 SV**: hàm mục tiêu thấp hơn 8–13%, Z2 (số lần dồn ca/ngày)
   thấp hơn ~9–11%, Z1 (ghế-khung lãng phí) thấp hơn tới 35%. Vì hàm mục tiêu là thứ cả hai cùng tối
   thiểu, thấp hơn = phương án tốt hơn cho sinh viên và nhà trường.
2. **Ở cỡ rất nhỏ (60 SV), GA cũng chạm được tối ưu** — nhưng phải chạy hết 20 giây và **không biết**
   mình đã tối ưu; CP-SAT chứng minh (gap 0%) trong 0,14 giây. Đây là điểm mạnh bản chất: *tối ưu có
   bằng chứng*, không phải "chạy lâu rồi hy vọng".
3. **GA không hề "chơi bẩn"**: bộ giải mã giữ đúng mọi ràng buộc cứng nên GA cũng có 0 vi phạm, và cả
   hai dùng cùng ngân sách thời gian. Chênh lệch là do chất lượng tìm kiếm, không do luật chơi.
4. **GA có ưu thế riêng**: luôn trả về phương án (không bao giờ `UNKNOWN`), thời gian chạy có thể cắt
   tùy ý, và không cần mô hình hoá chặt — nên nó là **fallback** tốt khi dữ liệu quá lớn (xem 17.9).
5. **Không được nói "CP-SAT tối ưu" khi `status=FEASIBLE`**: lúc đó chỉ được nói *"CP-SAT cho phương án
   tốt hơn GA trong cùng thời gian, và có cận dưới (best_bound) để đánh giá độ xa tối ưu"*.

### 19.5. Cách chạy so sánh trên hệ thống (5 cách)

**(1) Chạy trực tiếp hai thuật toán trên UI — trang "Xếp lịch thi" (chế độ mặc định):**

```
/schedule-run → "Thuật toán xếp lịch": [ Cả hai · chạy song song ] [ CP-SAT ] [ GA ]
   • CẢ HAI (mặc định): chạy CP-SAT và GA SONG SONG (2 tiến trình Python độc lập),
     lưu CẢ HAI phương án trong 1 transaction:
         - phương án thắng → DA_CONG_BO (sinh viên thấy)
         - phương án còn lại → NHAP (bản nháp, để đối chiếu/kiểm toán)
     đồng thời ghi 1 dòng vào bảng `so_sanh_thuat_toan`.
   • CP-SAT / GA riêng: chỉ chạy 1 thuật toán và công bố như trước.
   • Nút "So sánh hiệu năng" → mở /algorithm-compare, đọc kết quả ĐÃ LƯU và hiện ngay.
```

Ví dụ đo được trên chính hệ thống (`algorithm=both`, `timeLimit=6s`, 200 SV/16 môn/8 phòng/20 khung):

| Kết quả | Giá trị |
|---|---|
| Thời gian chạy song song (2 tiến trình) | **8,16s** (tuần tự sẽ là ~12s) |
| Thuật toán được công bố | CP-SAT — phương án **#4** (`DA_CONG_BO`) |
| Phương án lưu kèm (nháp) | GA — phương án **#5** (`NHAP`) |
| Bảng so sánh | `so_sanh_thuat_toan` **#1** (verdict CP-SAT) |
| CP-SAT | 16 ca, 799/799 chỗ, obj 469, Z1 24, Z2 140, 0 vi phạm |
| GA (6s) | obj 4559 ⇒ thấy rõ GA cần nhiều thời gian hơn / chất lượng kém hơn |

**(2) Trang đối chứng trực quan — menu "Đối chứng thuật toán" (`/algorithm-compare`):**

```
/algorithm-compare   (mở là hiện NGAY kết quả đã lưu từ lần "Xếp lịch" gần nhất;
                      nếu chưa có, dùng ?auto=1 để chạy mới)
  → chọn chế độ: [1 lần chạy] hoặc [3 seed]  → bấm "Chạy so sánh" để đo lại
  → BIỂU ĐỒ THANH 9 chỉ số, mỗi chỉ số 2 thanh (xanh lá = CP-SAT, xanh dương = GA):
        Hàm mục tiêu · Z1 · Z2 · Thời gian · Chỗ chưa xếp · Chỗ đã xếp ·
        Vi phạm ràng buộc · Ca thi · Phòng mở
     kèm nhãn "bên nào tốt hơn + %" cho từng chỉ số
  → huy hiệu tổng kết: "CP-SAT thắng k/6 chỉ số chất lượng" và "Kết luận: CP-SAT/GA tốt hơn"
  → BẢNG CHI TIẾT 11 dòng: trạng thái, cận dưới, hàm mục tiêu, Z1, Z2, vi phạm, ...
   → chế độ "3 seed": biểu đồ + bảng **trung bình 3 seed** và bảng kết quả từng seed,
      kèm số lần thắng của mỗi bên (xử lý việc GA dao động theo seed)
   → nút "Xuất báo cáo HTML": tải file HTML tự chứa của kết quả đang hiển thị (KPI, thống kê
      qua seed, 9 biểu đồ, 5 nhóm vi phạm, hội tụ GA, bảng chi tiết); không chạy lại bộ giải
```

Trang gọi `POST /api/solve/compare`, đọc dữ liệu **đang có trong DB**, chạy CP-SAT và GA **trong bộ nhớ**
rồi trả bảng. **Không công bố lịch, không ghi DB** — nên bấm nhiều lần vẫn an toàn.

**(3) Gọi API trực tiếp:**

```powershell
# 3a. Đăng nhập lấy cookie phiên (bỏ qua nếu đã có cookies.txt)
curl.exe -s -c cookies.txt -X POST http://localhost:3000/api/auth/login `
  -H "Content-Type: application/json" -d "{\"username\":\"giaovu\",\"password\":\"mat_khau_trong_env\"}"

# 3b. Xếp lịch bằng thuật toán mong muốn (kết quả được công bố)
#     algorithm = "cp-sat" (mặc định) | "ga" | "both" (chạy song song, lưu cả hai)
curl.exe -s -b cookies.txt -X POST http://localhost:3000/api/solve `
  -H "Content-Type: application/json" `
  -d "{\"alpha\":1,\"beta\":3,\"gamma\":1,\"skipPenalty\":1000,\"timeLimit\":10,\"seed\":42,\"workers\":8,\"algorithm\":\"both\"}"

# 3c. Chỉ so sánh, không công bố (POST) / đọc kết quả đã lưu gần nhất (GET)
curl.exe -s -b cookies.txt -X POST http://localhost:3000/api/solve/compare `
  -H "Content-Type: application/json" `
  -d "{\"alpha\":1,\"beta\":3,\"gamma\":1,\"skipPenalty\":1000,\"timeLimit\":10,\"seed\":42,\"workers\":8,\"gaTimeLimit\":10,\"gaPopulation\":40}"
curl.exe -s -b cookies.txt http://localhost:3000/api/solve/compare
```

**(4) Chạy bằng CLI (xuất bảng markdown + CSV để chèn báo cáo):**

```powershell
# Dữ liệu THẬT trong MySQL (mặc định), 20s cho mỗi bộ giải
.\.venv\Scripts\python.exe scripts\compare_solvers.py --cp-time 20 --ga-time 20 `
    --out docs/so-sanh-cp-sat-va-ga.md

# Không cần DB: sinh dữ liệu trong bộ nhớ
.\.venv\Scripts\python.exe scripts\compare_solvers.py --memory 500 16 12 8 --cp-time 15 --ga-time 15
```

Kết quả: bảng markdown in ra màn hình, `data/exports/so-sanh-cp-sat-va-ga.csv`, và (tuỳ chọn) file `.md`.

**(5) Báo cáo HTML nhiều seed (`scripts/compare_report.py`):**

Cùng hai bộ giải, cùng dữ liệu, nhưng chạy **nhiều seed song song** và xuất một báo cáo HTML tự chứa
(không cần mạng, in được) với đầy đủ chỉ số thay vì bảng markdown 12 dòng:

```powershell
# Dữ liệu thật trong MySQL, 5 seed, mỗi bộ giải 20s, 2 tiến trình song song
.\.venv\Scripts\python.exe scripts\compare_report.py --seeds 1-5 --cp-time 20 --jobs 2

# Nhiều seed hơn + nhiều tiến trình (đánh đổi CPU, xem ghi chú trong báo cáo)
.\.venv\Scripts\python.exe scripts\compare_report.py --seeds 1-20 --cp-time 30 --jobs 4 `
    --out data/exports/so-sanh-ga-cp-sat.html

# Không cần DB
.\.venv\Scripts\python.exe scripts\compare_report.py --memory 500 16 12 8 --seeds 1-3 --cp-time 10
```

Báo cáo gồm: KPI tổng kết; thống kê **mean ± std / median / min / max** qua các seed; tỉ lệ thắng theo
từng chỉ số; bảng so sánh từng seed (thanh ngang); tổng hợp **5 nhóm vi phạm** do `validator.py`
kiểm tra độc lập; biểu đồ hội tụ 50 thế hệ cuối của GA kèm mốc mục tiêu CP-SAT; bảng chi tiết từng lần
chạy (trạng thái, cận, gap, độ phủ chỗ thi, số thế hệ, ...). Nếu truyền `--json` sẽ ghi thêm dữ liệu thô.
Mặc định ghi `data/exports/so-sanh-ga-cp-sat.html`; không ghi gì vào DB và không sửa logic hai bộ giải.

### 19.6. Cách trình bày trong báo cáo + giới hạn của phép so sánh

**Nên viết trong báo cáo:**

> "Hai bộ giải chạy trên cùng dữ liệu, cùng hàm mục tiêu, cùng ngân sách thời gian và cùng seed. Ở quy mô
> 200–500 sinh viên, CP-SAT cho hàm mục tiêu thấp hơn GA 8–13% và Z2 thấp hơn ~9–11%. Ở quy mô nhỏ
> (60 SV) cả hai đạt cùng giá trị, nhưng CP-SAT chứng minh được tối ưu (gap 0%) trong 0,14 giây so với
> 20 giây của GA. GA không có cận dưới nên không bao giờ chứng minh được tối ưu."

**Giới hạn phải nói rõ (để không bị phản biện):**

| Giới hạn | Ảnh hưởng | Cách xử lý nếu bị hỏi |
|---|---|---|
| Mới chạy **1 seed** | GA dao động theo seed | chạy 5 seed, báo trung bình ± độ lệch chuẩn (`compare_report.py --seeds 1-5`) |
| GA **chưa được tune** (population 40, mutation 8%) | có thể bất lợi cho GA | nêu rõ đây là GA "chuẩn, không tune"; hoặc thử population 100/200 để chứng minh chất lượng bão hoà |
| Thời gian **bằng nhau** nhưng CP-SAT có overhead dựng mô hình | ở bài lớn CP-SAT bị thiệt | báo cáo cả `wall_time` và `solver_time` |
| Dữ liệu sinh chỉ có **22 học phần** (catalogue repo) | chưa đại diện campus lớn | dùng `--memory ... --synth`/mục 17.1 để mô phỏng 120–300 học phần |
| Kết quả phụ thuộc **máy và số worker** | không so sánh tuyệt đối giữa các máy | nêu cấu hình máy khi báo cáo |
| GA có thể **vượt** CP-SAT khi CP-SAT `UNKNOWN` | phải trung thực | trình bày như "GA là fallback", không giấu |

---

*Tài liệu liên quan:* `docs/huong-dan-chay-va-ket-noi-db.md` (dựng môi trường, MySQL master/slave),
`docs/use-case-import-csv.md` (đặc tả tính năng import CSV), `scripts/bench_solver.py` (đo quy mô, mục 17),
`scripts/compare_solvers.py` + `src/algo/ga_scheduler.py` (đối chứng CP-SAT vs GA, mục 19).
