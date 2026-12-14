# Kiến trúc hệ thống & thuật toán xếp lịch thi

Tài liệu này giải thích **cách hệ thống được lắp ghép** và **cách bộ giải CP-SAT ra quyết định**, kèm
sơ đồ Excalidraw cho từng phần. Toàn bộ mô tả bám theo mã nguồn đang chạy trong repo; chỗ nào tài liệu
cũ ([`he-thong-hoat-dong-va-luong-xu-ly-ngoai-le.md`](./he-thong-hoat-dong-va-luong-xu-ly-ngoai-le.md))
khác code thì cuối tài liệu có mục liệt kê khác biệt.

## 1. Sơ đồ (mở trực tiếp trong VS Code)

Cài extension **Excalidraw** (`pomdtr.excalidraw-editor`), rồi bấm vào từng file dưới đây. Mỗi file là
một scene Excalidraw chuẩn, sửa và `Ctrl+S` là lưu lại; menu editor → **Export image** để xuất PNG/SVG.

| # | Sơ đồ | Trả lời câu hỏi |
|---|---|---|
| 00 | [`excalidraw/00-tong-quan.excalidraw`](./excalidraw/00-tong-quan.excalidraw) | Hệ thống gồm tầng nào, nói chuyện với nhau bằng gì? |
| 01 | [`excalidraw/01-luong-xep-lich.excalidraw`](./excalidraw/01-luong-xep-lich.excalidraw) | Một lần bấm "Xếp lịch" chạy qua những bước nào, hỏng ở đâu thì mã lỗi nào? |
| 02 | [`excalidraw/02-thuat-toan-cp-sat.excalidraw`](./excalidraw/02-thuat-toan-cp-sat.excalidraw) | CP-SAT đọc gì, biến/ràng buộc/mục tiêu ra sao, giải mã thế nào? |
| 03 | [`excalidraw/03-ga-va-doi-chung.excalidraw`](./excalidraw/03-ga-va-doi-chung.excalidraw) | GA đối chứng được cài đặt và so sánh với CP-SAT thế nào? |
| 04 | [`excalidraw/04-co-so-du-lieu.excalidraw`](./excalidraw/04-co-so-du-lieu.excalidraw) | Bảng nào, view/trigger nào thực thi luật nghiệp vụ? |
| 05 | [`excalidraw/05-dang-nhap-phan-quyen.excalidraw`](./excalidraw/05-dang-nhap-phan-quyen.excalidraw) | Phiên đăng nhập, cookie và phân quyền nằm ở đâu? |
| 06 | [`excalidraw/06-ngoai-le-va-su-co.excalidraw`](./excalidraw/06-ngoai-le-va-su-co.excalidraw) | Lỗi được xử lý theo tầng nào, sửa ca sự cố ra sao? |
| 07 | [`excalidraw/07-ha-tang-trien-khai.excalidraw`](./excalidraw/07-ha-tang-trien-khai.excalidraw) | Docker, replication, `.env`, script chạy ở đâu? |

Quy ước màu: **xanh dương** = UI/route/bước chính · **tím** = module nghiệp vụ & Python · **xanh lá** =
dữ liệu/kết quả · **vàng** = điều kiện/tham số · **đỏ** = lỗi/ràng buộc chặn · **xám** = ghi chú/công cụ.
Làn nét đứt là một tầng hoặc một nhóm chức năng.

---

## 2. Kiến trúc tổng thể

Xem [`00-tong-quan`](./excalidraw/00-tong-quan.excalidraw). Hệ thống có **bốn tầng**, không có backend
Python thường trực:

```
Trình duyệt  --HTTP /api/* + cookie-->  Next.js (node)  --spawn stdin/stdout-->  Python (CP-SAT/GA)
                                              |                                      |
                                              +---------- mysql2 pool ----------------+-->  MySQL master :23306
                                                                                            |
                                                                                     replication
                                                                                            v
                                                                                     MySQL slave :23307
```

Ba quy tắc chi phối mọi thứ còn lại:

1. **Đọc slave, ghi master.** Ghi và "đọc-sau-ghi" (xếp lịch, duyệt, roster) đi master; báo cáo/tra cứu
   có thể đi slave. Đọc slave ngay sau khi ghi sẽ thấy dữ liệu cũ.
2. **Bộ giải là child process mỗi request.** `lib/python.ts` spawn `solve_cli.py` / `compare_cli.py`,
   ghi payload JSON vào stdin, đọc JSON từ stdout. Không có hàng đợi, nên request HTTP giữ đến hết
   `timeLimit` (mặc định 60 giây trên UI; script có thể đặt 20–60).
3. **Mọi thay đổi lịch đi qua một transaction.** Không bao giờ có phương án nửa vời; trigger + view +
   transaction là ba lớp phòng thủ độc lập với thuật toán.

| Thành phần | File |
|---|---|
| 10 trang `(app)/*`, `/login` | `src/ui/app/(app)/*/page.tsx`, `src/ui/app/login/page.tsx` |
| 15 route handler | `src/ui/app/api/**/route.ts` |
| Chặn truy cập + menu theo role | `src/ui/components/app-shell.tsx` |
| Phiên HMAC, rate limit | `src/ui/lib/session.ts`, `auth.ts`, `rate-limit.ts` |
| Đọc dữ liệu, pool MySQL | `src/ui/lib/repository.ts`, `db.ts` |
| Ghi nháp / duyệt / công bố | `src/ui/lib/schedule-persistence.ts` |
| Gọi Python | `src/ui/lib/python.ts`, `src/ui/app/api/solve/route.ts` |
| Thuật toán | `src/algo/exam_scheduler.py`, `ga_scheduler.py`, `validator.py`, `timetable_metrics.py`, `exam_rules.py` |
| Sửa ca sự cố | `src/ui/lib/incident.ts` |
| Schema/luật DB | `database/01…09*.sql` |

---

## 3. Một lần xếp lịch, từ đầu đến cuối

Xem [`01-luong-xep-lich`](./excalidraw/01-luong-xep-lich.excalidraw).

1. `/schedule-run` gửi `POST /api/solve` với `SolverParams`: `dailyWeight`, `restWeight`, `roomWeight`,
   `skipPenalty`, `timeLimit`, `seed`, `workers`, `algorithm` (`cp-sat` | `ga` | `both`), `sameSlot`,
   và tuỳ chọn `incident` + `localRepair`.
2. Route kiểm tra quyền (`requireRole("giaovu")`), parse JSON, đọc dữ liệu bằng `fetchDataset("master")`,
   rồi kiểm tra đủ học phần/phòng/khung/đăng ký. Thiếu dữ liệu là `409`, DB lỗi là `503`.
3. `sameSlot` mặc định là các môn `hinhThuc = "Paper"`: các môn này **không được tách phần** và phải
   nằm cùng một khung.
4. Nếu có `incident` + `localRepair`, route gọi `incident.ts` để chuyển **duy nhất nhóm bị ảnh hưởng**,
   lưu bản nháp (`saveDraft(..., "Sửa cục bộ")`) và trả `published: false`.
5. Nếu `algorithm = "both"`, route gọi `compare_cli.py` chạy **hai tiến trình song song**; chỉ giữ
   phương án có `unscheduled = 0`; thắng = `objective` nhỏ hơn. `publishBothPlans()` ghi **cả hai**
   phương án trong một transaction và **công bố ngay** phương án thắng; phương án còn lại nằm ở `NHAP`.
   Một dòng `so_sanh_thuat_toan` được ghi thêm (lỗi ghi bảng này không làm hỏng việc công bố).
6. Ngược lại route gọi `solve_cli.py` (một thuật toán). Kiểm tra: exit code (`422`), stdout rỗng/không
   phải JSON (`502`), còn `unscheduled` (`409`, **không ghi gì**), không có ca nào (`409`).
7. `saveDraft()` mở transaction: khoá `khung_gio` bằng `FOR UPDATE` và so với snapshot client gửi lên
   (`409` nếu ai đó vừa sửa khung giờ), kiểm tra mã ca trùng/khung không tồn tại/đăng ký trỏ ca lạ/ca
   rỗng, chèn `phuong_an` (`NHAP`), `lich_thi` từng ca, `dang_ky_thi` từng chỗ ngồi, đọc lại `v_vi_pham`,
   rồi đổi trạng thái sang `CHO_DUYET`.
8. Route map `ma_lich` tạm của bộ giải sang `ma_lich` thật do DB sinh (`sessionIds`), trả JSON cho UI.
9. Người dùng xem bản nháp ở `/schedule-run` và bấm **"Duyệt và công bố"** → `POST /api/schedule/drafts`
   → `approveDraft()`: khoá toàn bộ `phuong_an`, tính lại `datasetKey` để chắc dữ liệu chưa đổi, kiểm
   tra bản nháp còn `CHO_DUYET` + đúng dấu `draft:<ma_pa_đang_công_bố>:<key>`, kiểm tra `v_vi_pham`
   rỗng và **độ phủ**: mọi dòng `dang_ky_mon` phải khớp đúng một lần trong `dang_ky_thi`; sau đó
   chuyển phương án cũ sang `LUU_TRU` và bản nháp sang `DA_CONG_BO`.
10. Sinh viên thấy lịch qua view `v_lich_thi_cong_bo` — view chỉ đọc phương án `DA_CONG_BO`.

Hai chi tiết dễ bỏ sót:

- **Bản nháp không dành cho sinh viên.** Nếu chưa duyệt, `phuong_an` ở `CHO_DUYET`, view không trả về.
- **Phương án đã công bố là bất biến** nhờ trigger; sửa lịch = tạo phương án mới.

Bảng mã lỗi đầy đủ nằm ở sơ đồ 01 và mục 9 của tài liệu này.

---

## 4. CP-SAT — logic chi tiết

Xem [`02-thuat-toan-cp-sat`](./excalidraw/02-thuat-toan-cp-sat.excalidraw). Toàn bộ phần này nằm trong
`src/algo/exam_scheduler.py::schedule_cp_sat` và các hàm dùng chung ở `exam_rules.py`,
`timetable_metrics.py`.

### 4.1. Ký hiệu

| Ký hiệu | Nghĩa |
|---|---|
| `C` | tập **đơn vị** cần xếp: một môn, hoặc một phần `ma_mon#k` sau khi tách |
| `n[c]` | số sinh viên của đơn vị `c` |
| `R`, `K[r]` | phòng `Working` và sức chứa dùng được: `K[r] = min(suc_chua, 30)` |
| `T`, `slot_len[t]`, `slot_day[t]` | khung giờ, độ dài (phút), ngày của khung |
| `eligible_rooms[c]` | phòng dùng được cho `c` (xem 4.2) |
| `groups`, `group_count[g]` | nhóm sinh viên theo **tập đơn vị** đăng ký, và sĩ số của nhóm |

### 4.2. Tiền xử lý (trước khi tạo biến)

1. **Chuẩn hoá đầu vào.** Trọng số phải hữu hạn và ≥ 0; `max_part_size ≥ 1`; mã môn lạ trong
   `enrolled` → `ValueError` (API trả `422`), không âm thầm bỏ qua.
2. **Phòng hợp lệ.** Chỉ phòng `Working`; `K[r]` bị chặn 30 chỗ/lab. `compatible()` trong
   `exam_rules.py` quyết định:
   - môn `Paper` → phòng `loai_phong = Classroom`;
   - môn thi trên máy → phòng `Lab` **và** phần mềm yêu cầu ⊆ phần mềm đã cài.
3. **Khung hợp lệ.** `ok_slot[c,t] = slot_len[t] ≥ thời lượng thi`; cặp không hợp lệ **không tạo biến**.
4. **Tách môn lớn.** `cap = min K[r]` trên các phòng đủ điều kiện (có thể bị `max_part_size` hạ thêm).
   Chỉ tách khi `n[c] > cap` và môn không nằm trong `same_slot`. Khi tách, sinh viên sắp theo
   `(lop, ma_sv)` để bạn cùng lớp thi cùng ca; đơn vị là `ma_mon#1`, `#2`…; `parent[]` giữ mã môn gốc.
5. **Nhóm sinh viên.** Mỗi sinh viên có tập đơn vị riêng; các tập giống nhau gộp thành một `group` với
   trọng số = sĩ số. Đây là chỗ mô hình "phình" theo số sinh viên chứ không theo số môn.

### 4.3. Biến quyết định

| Biến | Miền | Ý nghĩa |
|---|---|---|
| `y[c,t]` | 0/1, chỉ khi `ok_slot[c,t]` | đơn vị `c` thi ở khung `t` |
| `x[môn,r,t]` | 0/1 | phòng `r` phục vụ môn (gốc) ở khung `t`; chỉ tạo cho phòng đủ điều kiện, khung đủ dài và cặp `(r,t)` không bị `blocked` |
| `skip[c]` | 0/1 | đơn vị bị bỏ (slack để bài toán luôn khả thi) |
| `excess[g,ngày]` | nguyên `0..số đơn vị` | số lượt vượt **2 ca/ngày** của nhóm `g` |
| `rest[g,(i,j)]` | 0/1 | cặp ca `i,j` liền kề của nhóm `g` cách nhau **dưới 60 phút** |

Lưu ý: `x` đánh theo **môn gốc**, không theo từng phần. Nhờ vậy nhiều phần của cùng một môn có thể
nằm cùng khung nhưng không được dùng trùng một phòng.

### 4.4. Ràng buộc cứng

| Mã | Công thức | Diễn giải |
|---|---|---|
| C1 | `Σ_t y[c,t] + skip[c] = 1` | mỗi đơn vị đúng một khung, hoặc bị bỏ |
| C2 | `Σ_{môn, t ∈ nhóm trùng giờ} x[môn,r,t] ≤ 1` | một phòng chỉ một ca trong nhóm khung trùng giờ |
| C3 | `Σ_r K[r]·x[môn,r,t] ≥ Σ_{c∈môn} n[c]·y[c,t]` và `Σ_r x[môn,r,t] ≤ Σ n[c]·y[c,t]` | đủ ghế cho toàn bộ sinh viên của các phần trong khung; đồng thời không mở nhiều phòng hơn số người cần |
| C4 | `Σ_{c∈nhóm g, t ∈ nhóm trùng giờ} y[c,t] ≤ 1` | một sinh viên không thi hai ca cùng lúc |
| — | biến chỉ tồn tại cho cặp hợp lệ | C5 cũ (nhất quán `x`–`y`) được bảo đảm bằng cách **lọc biến**, không cần phương trình |

"**Nhóm trùng giờ**" do `overlap_groups()` sinh ra: các khung có giao nhau thực sự. Ca kết thúc **đúng
lúc** ca khác bắt đầu **không** bị coi là trùng — đây là quy ước quan trọng khi dữ liệu có các ca sát
nhau.

Hai ràng buộc mềm được tuyến tính hoá:

```
excess[g,d] ≥ Σ_{t ∈ ngày d} y[c,t] − 2          (và excess ≥ 0)
rest[g,(i,j)] ≥ y_i + y_j − 1 − Σ y_chen_giữa
```

`rest` chỉ xét các cặp ca "liền kề" theo thời gian (không có ca nào chen giữa), nên nếu sinh viên thi
3 ca liên tiếp thì chỉ tính 2 cặp — đúng với `timetable_metrics.short_rest`.

### 4.5. Hàm mục tiêu

```
min   M · Σ_c n[c]·skip[c]
    + α · Σ_g group_count[g] · excess[g,ngày]
    + β · Σ_g group_count[g] · rest[g,(i,j)]
    + γ · Σ_{môn,r,t} x[môn,r,t]

M = max(skipPenalty, bound + 1)
bound = (α + β) · Σ n[c] + γ · |x|
```

Giải thích:

- **`M` bảo đảm thứ tự ưu tiên**: bỏ chỗ luôn đắt hơn mọi cải thiện chất lượng cộng lại. Vì vậy CP-SAT
  tối đa độ phủ trước, rồi mới tối ưu trải nghiệm. Nếu cả hai đều không thể đạt 0 chỗ bỏ, API từ chối
  lưu phương án.
- **`α` (dailyWeight)** phạt số lượt vượt 2 ca/ngày, **nhân với sĩ số nhóm** — dồn 3 ca cho nhóm 200
  người tệ hơn nhiều so với nhóm 2 người.
- **`β` (restWeight)** phạt các cặp ca cách nhau dưới 1 giờ.
- **`γ` (roomWeight)** phạt mỗi ca phòng (tương đương số "ca phòng" trong `timetable_metrics`).
  Không còn biến `w[r]`; "phòng mở" chỉ là chỉ số suy ra từ `sessions`.

### 4.6. Hint và tham số solver

Trước khi giải, code dựng một lời giải greedy: duyệt đơn vị theo sĩ số giảm dần, chọn khung ít làm
tăng tải ngày của sinh viên và ít phòng nhất, rồi `AddHint()` cho `y`, `skip`, `x`. Nhờ vậy lần chạy
ngắn vẫn có lời giải khả thi thay vì `UNKNOWN`.

```python
solver.parameters.max_time_in_seconds = time_limit
solver.parameters.random_seed = seed
solver.parameters.num_workers = workers
```

`status` trả về một trong ba giá trị, và cách đọc rất khác nhau:

| `status` | Nghĩa | Được phép nói gì |
|---|---|---|
| `OPTIMAL` | đã chứng minh không thể tốt hơn | "tối ưu", kèm `best_bound` và `gap = 0` |
| `FEASIBLE` | có lời giải, chưa chứng minh | "tốt nhất tìm được trong X giây", kèm `gap` |
| `UNKNOWN` | hết giờ, chưa có lời giải khả thi | **không có phương án**; API trả `409` |

Nếu `status` không phải `OPTIMAL`/`FEASIBLE`, code trả **toàn bộ** sinh viên vào `unscheduled`, không
sinh ca nào — nghĩa là "không có phương án", không phải "phương án kém".

### 4.7. Giải mã (decode)

```
chosen[(đơn vị, t)] = các phòng được chọn
với mỗi (đơn vị, t):
    pending = sinh viên của các phần đang thi ở t   (xáo trộn theo seed)
    phòng sắp GIẢM dần theo K[r]
    count = min(K[r], len(pending) − số phòng còn lại)   # phòng cuối không bị rỗng
    session  = {ma_lich, ma_mon(gốc), ma_phong, ma_khung}
    registration = {ma_sv, ma_lich, so_may = 1..count, diem}
```

`diem` là `NULL` khi chạy qua web (`randomScores = false`); chế độ script có thể sinh điểm ngẫu nhiên
theo `gauss(6.8, 1.6)` trong `[0, 10]`. Mã ca trong bộ giải là số tạm; DB cấp `ma_lich` thật khi ghi.

### 4.8. Đầu ra

| Khoá | Nội dung |
|---|---|
| `sessions[]` | mỗi ca = `ma_lich`, `ma_mon`, `ma_phong`, `ma_khung` |
| `registrations[]` | `ma_sv`, `ma_lich`, `so_may`, `diem` |
| `unscheduled[]` | `(ma_sv, mã môn gốc)` của các phần bị bỏ |
| `stats` | `status`, `solve_time`, `objective`, `best_bound`, `rooms_opened`, `sessions`, `parts`, `unscheduled_subjects`, `capacity_shortages` |
| `stats` (metrics) | `daily_excess`, `short_rest`, `room_sessions`, `peak_rooms` |

`capacity_shortages` chỉ dành cho môn `same_slot`: nếu sĩ số vượt sức chứa lớn nhất của một khung, nó
báo phần thiếu để người dùng bổ sung phòng/khung thay vì đoán mò.

### 4.9. Vì sao mô hình vỡ ở quy mô lớn

Số biến `x` là `|môn| × |phòng| × |khung|`; ràng buộc C4 và biến `excess` tỉ lệ với **số nhóm sinh
viên** (xấp xỉ số sinh viên khi mỗi em có tập môn riêng). Ở 5.000 sinh viên, mô hình có hàng trăm
nghìn biến và hàng trăm nghìn ràng buộc; riêng việc dựng mô hình đã mất hàng chục giây, trước khi
solver kịp chạy. Số liệu đo thật và lộ trình phân rã (rolling horizon, greedy warm start, gom nhóm theo
lớp) nằm ở [mục 17 của tài liệu vận hành](./he-thong-hoat-dong-va-luong-xu-ly-ngoai-le.md#17-quy-mô-5000-sinh-viên-giới-hạn-và-so-sánh-thuật-toán).

### 4.10. Khác biệt so với mô tả cũ (mục 6.3 tài liệu vận hành)

| Điểm | Tài liệu cũ | Code hiện tại |
|---|---|---|
| Biến phòng | có `w[r]` và số hạng phạt số phòng mở (`α × số khung × Σw`) | **không có `w[r]`**; `γ·Σx` phạt số ca phòng |
| Dồn ca/ngày | `p[g,d] ≥ k−1`, phạt mọi ca thứ 2 trở đi | `excess ≥ Σca − 2`, chỉ phạt từ ca thứ **3** |
| Nghỉ giữa ca | không có | có `rest` cho cặp ca cách < 60 phút |
| Ưu tiên phủ | `skipPenalty` cố định | `M = max(skipPenalty, bound+1)` bảo đảm phủ luôn thắng |
| Chỉ số | `Z1`, `Z2` | Python trả `daily_excess`, `short_rest`, `room_sessions`, `peak_rooms`; `07.validator.sql` vẫn có `Z1_khung_trong` / `Z2_sv_don_ep` với định nghĩa riêng (Z2 đếm **sinh viên** bị dồn ca, không phải phần dư) |
| Chính sách phòng | `suc_chua` | thêm giới hạn **30 chỗ/lab** và phân loại `Lab`/`Classroom` |
| Công bố | `publishSchedule()` công bố ngay | `saveDraft()` → `CHO_DUYET` → `approveDraft()`; riêng `algorithm=both` công bố ngay |
| Số trang/endpoint | 10 trang, 9 endpoint | 10 trang `(app)/*` + `/login`, **15 route** |

---

## 5. GA và đối chứng

Xem [`03-ga-va-doi-chung`](./excalidraw/03-ga-va-doi-chung.excalidraw).

### 5.1. GA (`ga_scheduler.py`)

- **Nhiễm sắc thể**: mỗi môn một gene = mã khung giờ, chỉ chọn trong các khung đủ dài.
- **Decoder tất định**: xếp môn vào khung theo gene, chia phòng first-fit giảm dần sức chứa, bỏ qua
  phòng thiếu phần mềm/đang bận, tôn trọng `sameSlot` và `blocked`. Nhờ đó GA **luôn** thỏa C1–C4.
- **Fitness**: `α·daily_excess + β·short_rest + γ·room_sessions + skipPenalty·|unscheduled|`.
  Cùng bốn số hạng với CP-SAT, nhưng GA cộng **số lần** trên toàn bộ sinh viên, còn CP-SAT nhân với
  `group_count` của từng nhóm — đây là khác biệt cần nói rõ khi so sánh.
- **Tiến hoá**: tournament 3, crossover đều 50/50, đột biến 8% sang khung hợp lệ khác, elite 2,
  quần thể 40, chạy đến `timeLimit`.
- **Đánh giá**: decoder dùng RNG riêng theo nhiễm sắc thể, nên cùng một chromosome luôn cho cùng
  phương án; mỗi cá thể chỉ được đánh giá **một lần** mỗi thế hệ (trước đây tournament gọi lại
  `evaluate` ~7 lần/cá thể). Đo trên 200 SV/16 môn với `timeLimit=5s`: 4 → **55 thế hệ**, cùng ngân
  sách thời gian.
- **Không có `best_bound`**: GA không bao giờ chứng minh được tối ưu; đổi lại nó **luôn trả phương án**
  (không có trạng thái `UNKNOWN`).

### 5.2. Pipeline đối chứng

`compare_cli.py` chạy CP-SAT và GA trong hai tiến trình (`ProcessPoolExecutor`) trên **cùng dữ liệu,
cùng seed, cùng ngân sách thời gian**. Mỗi kết quả được đưa qua `validator.py` — bộ kiểm tra độc lập,
không tin lời bộ giải — tính 7 nhóm vi phạm (`vuot_suc_chua`, `thieu_phan_mem`, `phong_bao_tri`,
`sai_loai_phong`, `phong_trung_gio`, `sv_trung_khung`, `so_may_ngoai_phong`) và các chỉ số chất lượng.

`verdict` so **lexicographic** theo `(unscheduled, total_violations, cost)` — thấp hơn là tốt hơn;
bằng nhau cả ba thì `HÒA`. `cost` tính cùng một công thức cho cả hai bộ giải:
`α·daily_excess + β·short_rest + γ·room_sessions + skipPenalty·|unscheduled|`. Không so `objective`
nội bộ vì CP-SAT cộng big-M cho chỗ bỏ nên khác thang với GA. Nhờ vậy bên vi phạm ràng buộc không
thể "thắng" bằng chi phí đẹp.

Ngoài verdict, `performance_index.py` tính **điểm hiệu suất tổng hợp 0–100** trên cùng một seed:
mỗi tiêu chí chuẩn hoá theo cặp (bên tốt hơn = 100, bên còn lại theo tỉ lệ), trọng số
**độ phủ 35% · vi phạm 30% · chất lượng lịch 25% · tốc độ 10%**. Điểm được gắn vào từng dòng kết quả,
hiển thị ở trang Đối chứng thuật toán và trong báo cáo HTML.

### 5.3. Lưu và xem lại

- `algorithm=both` ghi 2 phương án (thắng → `DA_CONG_BO`, còn lại → `NHAP`) + 1 dòng
  `so_sanh_thuat_toan`.
- `/algorithm-compare` mở ra là đọc kết quả đã lưu (`GET /api/solve/compare`), không chạy lại solver;
  chế độ 1 lần/3 seed gọi `POST /api/solve/compare`.
- Xuất báo cáo: `POST /api/solve/compare/report` gọi `scripts/render_report.py` →
  `comparison_report.render_html()`; không ghi DB.
- Ngoài web: `compare_solvers.py` (markdown + CSV), `compare_report.py` (nhiều seed, HTML),
  `bench_solver.py` (đo quy mô).

---

## 6. Dữ liệu và giao ước giữa các tầng

Xem [`04-co-so-du-lieu`](./excalidraw/04-co-so-du-lieu.excalidraw).

### 6.1. Bộ giải chỉ đọc

`mon_thi`, `mon_thi_phan_mem`, `phan_mem`, `phong_may`, `phong_may_phan_mem`, `khung_gio`,
`dang_ky_mon`, `sinh_vien` (chỉ `ma_sv`, `lop`). Không có câu `UPDATE` nào trên các bảng này trong
luồng xếp lịch.

### 6.2. Bộ giải ghi (một transaction, qua Next.js)

| Bảng | Thao tác | Ghi chú |
|---|---|---|
| `phuong_an` | INSERT 1 dòng `NHAP` → `CHO_DUYET`; khi duyệt → `DA_CONG_BO`, phương án cũ → `LUU_TRU` | tối đa 1 dòng `DA_CONG_BO` nhờ `uq_mot_cong_bo` |
| `lich_thi` | INSERT mỗi ca | `UNIQUE(ma_pa, ma_phong, ma_khung)` |
| `dang_ky_thi` | INSERT mỗi chỗ ngồi | `UNIQUE(ma_lich, so_may)` |
| `so_sanh_thuat_toan` | INSERT 1 dòng khi `algorithm=both` | không FK, lỗi ghi không chặn công bố |

`trang_thai_thi`, `dang_ky_mon`, `sinh_vien`… **không bị thuật toán sửa**. Trạng thái cấm thi hiện
chưa được đưa vào đầu vào solver (xem giới hạn ở tài liệu vận hành).

### 6.3. Giao ước dữ liệu (payload)

| Hướng | Hình dạng |
|---|---|
| Next → Python | JSON camelCase: `subjects[]`, `rooms[]`, `slots[]`, `students[]`, `enrollment[]`, `params`, `blocked`, `sameSlot` |
| Python nhận | `solve_cli.py` đổi sang snake_case: `ma_mon`, `ma_phong`, `ma_khung`, `gio_bat_dau`… |
| Python → Next | `{sessions, registrations, unscheduled, stats}` (hoặc `{cp_sat, ga, verdict, instance}` cho `compare_cli`) |
| Next → DB | `ma_lich` tạm được map sang `ma_lich` thật; response trả bản đã map |

Trọng số đổi tên ở biên:

| UI / API | Python | Mặc định |
|---|---|---|
| `dailyWeight` | `alpha` | 10 |
| `restWeight` | `beta` | 1 |
| `roomWeight` | `gamma` | 3 |
| `skipPenalty` | `skip_penalty` | 1000 |

### 6.4. View và trigger

- `v_vi_pham`: 5 vi phạm cứng; được đọc **trong transaction** trước khi chuyển `CHO_DUYET` và trước khi
  công bố. Rỗng = hợp lệ.
- `v_lich_thi_cong_bo`: chỉ ca của phương án `DA_CONG_BO`, dùng cho `/my-exams`.
- `trg_lt_*`, `trg_dk_*`: chặn INSERT/UPDATE/DELETE trên `lich_thi`/`dang_ky_thi` nếu phương án cha
  không ở `NHAP` (`SIGNAL 45000`).

---

## 7. Các thành phần tương tác với nhau thế nào

### 7.1. Bốn "hợp đồng" giữa các tầng

1. **Dataset contract** — `repository.fetchDataset()` trả đúng các trường mà payload cần; `datasetKey`
   (SHA-256 của dataset) được lưu cùng bản nháp để phát hiện dữ liệu đổi giữa lúc xếp và lúc duyệt.
2. **Solver contract** — `solve_cli`/`compare_cli` chỉ nói JSON qua stdin/stdout; không truy cập DB,
   không đọc file. Nhờ đó có thể chạy cùng code trong script, test và API.
3. **Persistence contract** — `saveDraft()` / `approveDraft()` / `publishBothPlans()` là **cửa duy nhất**
   để ghi lịch; mọi kiểm tra chéo nằm trong transaction, không rải ở route.
4. **Verification contract** — kết quả solver luôn bị kiểm tra lại bằng `v_vi_pham` (DB) và
   `validator.py` (Python, cho phép so sánh). Không có đường tắt nào bỏ qua hai lớp này.

### 7.2. Luồng tương tác khi một thành phần thay đổi

| Nếu bạn sửa… | Phải cập nhật… | Vì sao |
|---|---|---|
| Thêm biến/ràng buộc CP-SAT | `validator.py` và `vv_*`/`v_vi_pham` | nếu không, lưới an toàn sẽ không kiểm tra ràng buộc mới |
| Đổi ý nghĩa `objective` | `ga_scheduler.objective_of`, UI biểu đồ, `comparison_report` | hai thuật toán phải tối thiểu cùng một hàm |
| Thêm cột vào payload | `solve_cli.py` + `compare_cli.py` + `DatasetPayload` | payload được đổi tên ở biên |
| Đổi trạng thái/duyệt | `schedule-persistence.ts` + `/api/schedule/drafts` + UI `/schedule-run` | trigger chỉ cho ghi phương án `NHAP` |
| Thêm bảng | `database/0x.sql` + `repository.ts` + sơ đồ 04 của tài liệu này | schema là nguồn sự thật của luật cứng |
| Thêm endpoint | sơ đồ 00/01, bảng API trong tài liệu vận hành | route mới cần quyền và mã lỗi rõ ràng |

### 7.3. Vì sao ba lớp phòng thủ lại độc lập

```
solver (Python)  --JSON-->  saveDraft (SQL)  --view-->  v_vi_pham  --trigger-->  MySQL
     |                          |                          |                      |
  tự kiểm tra              khoá khung giờ            kiểm tra dữ liệu       chặn sửa
  bằng validator           + 1 transaction           ĐÃ GHI                 phương án đã công bố
```

Solver có thể sai, dữ liệu có thể đổi giữa chừng, code khác có thể cố sửa phương án cũ — mỗi lớp chặn
một kiểu lỗi khác nhau. Đó là lý do không có "phương án nửa vời" và không có lịch vi phạm được công bố.

---

## 8. Đăng nhập và phân quyền

Xem [`05-dang-nhap-phan-quyen`](./excalidraw/05-dang-nhap-phan-quyen.excalidraw).

- `POST /api/auth/login` cho cả hai vai trò; rate limit 10 lần sai/5 phút theo (IP + username), khoá 15
  phút. Giáo vụ so `GIAOVU_USERNAME`/`GIAOVU_PASSWORD`; sinh viên có mật khẩu = MSSV.
- Cookie `exam_session` chứa `payload.signature` (HMAC-SHA256, TTL 8 giờ), `HttpOnly`, `SameSite=Lax`.
- `middleware.ts` (Edge) chỉ kiểm tra sự tồn tại và `exp` để điều hướng; **route handler** mới verify
  chữ ký và vai trò (`401` / `403`). Middleware không phải lớp bảo vệ cuối cùng.
- Cookie stateless: không thu hồi từng phiên; muốn huỷ tất cả phải đổi `SESSION_SECRET`.

## 9. Xử lý ngoại lệ (tóm tắt)

Xem [`06-ngoai-le-va-su-co`](./excalidraw/06-ngoai-le-va-su-co.excalidraw).

| Tầng | Cơ chế |
|---|---|
| Biên | validate JSON/multipart/mã ca/trạng thái → `400` trước khi chạm DB |
| Ghi DB | 1 transaction, lỗi bất kỳ → `ROLLBACK` |
| Dữ liệu hàng loạt | preview → commit, lỗi theo dòng, nhật ký import |
| Không tin solver | đọc lại `v_vi_pham` trong transaction |
| Solver | thử nhiều Python, probe OR-Tools 20s, `422`/`502` |
| Phản hồi | 4xx = dữ liệu/người dùng, 5xx = hệ thống; chi tiết kỹ thuật chỉ vào log |

Luồng sự cố: chọn ca → `POST /api/solve` với `incident` + `localRepair` → `repair()` giữ nguyên chỗ
ngồi của ca khác, thử khung cùng giờ → cùng ngày → ngày khác, chỉ dùng phòng `Working` đúng loại/phần
mềm, tôn trọng `sameSlot` và `blocked` → lưu bản nháp `NHAP` → duyệt như bình thường.

## 10. Hạ tầng

Xem [`07-ha-tang-trien-khai`](./excalidraw/07-ha-tang-trien-khai.excalidraw).

Next.js chạy trên máy thật (`:3000`), MySQL trong Docker (`23306` master, `23307` slave), `.env` ở gốc
repo, Python trong `.venv` có OR-Tools. `docker-entrypoint-initdb.d` chỉ chạy khi volume rỗng; phần 2
của `06.replication_setup.sql` phải chạy tay trên slave. Chi tiết lỗi thường gặp:
[`huong-dan-chay-va-ket-noi-db.md`](./huong-dan-chay-va-ket-noi-db.md).

## 11. Bảo trì sơ đồ

- Sửa sơ đồ trực tiếp bằng extension Excalidraw; lưu ý **đừng** gán `"*.svg": "editor.excalidraw"`
  trong `workbench.editorAssociations` (SVG thường sẽ mở rỗng).
- Khi thêm endpoint/bảng/biến, cập nhật sơ đồ tương ứng và bảng ở mục 1, 7 của tài liệu này.
- Sơ đồ là nguồn tham khảo phụ; **code là nguồn sự thật**. Nếu thấy lệch, sửa cả hai trong cùng commit.
