# Hệ thống xếp lịch thi

Đồ án môn Khoa học dịch vụ của Nguyễn Quang Huy, Hoàng Sỹ Hùng và Đào Bá Anh Quân.

Hệ thống giúp Phòng Đào tạo lập lịch thi giấy và thi trên máy tính theo danh sách đăng ký học phần. Giáo vụ có thể chạy thử nhiều phương án, so sánh và chọn lịch để công bố. Sinh viên đăng nhập để xem ngày giờ, phòng thi, số ghế hoặc số máy của từng môn.

Ví dụ, trong kỳ thi thử của nhóm, 52 sinh viên đăng ký môn Xác suất thống kê. Môn này thi trên giấy và cả lớp dùng chung giờ thi. Với giới hạn 30 người mỗi phòng, hệ thống xếp 30 sinh viên vào PB2007 và 22 sinh viên vào PB4008. Cả hai phòng thi từ 13h đến 15h ngày 23/12/2026. Khi chọn khung giờ này, hệ thống còn phải kiểm tra lịch các môn khác của từng người trong số 52 sinh viên.

## Cách hệ thống xếp lịch

Mỗi lượt đăng ký gắn một sinh viên với một học phần. Một sinh viên học bốn môn cần có đủ bốn lượt thi. Trong lần thử nghiệm của nhóm, 200 sinh viên có tổng cộng 799 lượt đăng ký cho 16 học phần.

Bộ giải CP-SAT của Google OR-Tools chọn ca và phòng theo các điều kiện sau.

- Mỗi sinh viên chỉ thi một môn tại một thời điểm. Một phòng cũng chỉ phục vụ một buổi thi tại một thời điểm. Hệ thống kiểm tra giờ bắt đầu và kết thúc để phát hiện cả những ca khác mã nhưng chồng giờ.
- Ca thi phải đủ dài cho bài thi. Phòng được giữ trong suốt ca.
- Thi giấy dùng phòng thường. Thi máy cần phòng có đủ máy và phần mềm theo yêu cầu của môn. Phòng bảo trì được loại khỏi danh sách.
- Mỗi phòng nhận tối đa 30 sinh viên một ca. Phòng có 20 máy chỉ nhận được 20 người thi máy.
- Với môn bắt buộc thi cùng giờ, giáo vụ có thể dùng nhiều phòng trong cùng một ca. Với các môn còn lại, hệ thống có thể chia sinh viên sang nhiều ca.

Bộ giải ưu tiên xếp đủ các lượt đăng ký. Khi có nhiều lịch hợp lệ, giáo vụ có thể chọn một trong ba cấu hình để điều chỉnh cách tính điểm phạt.

| Cấu hình | Bài thi từ bài thứ ba trong ngày | Khoảng nghỉ dưới 60 phút | Lượt sử dụng phòng |
| --- | ---: | ---: | ---: |
| Cân bằng | 10 | 1 | 3 |
| Giãn cách các bài thi | 20 | 3 | 2 |
| Giảm số lượt sử dụng phòng | 10 | 1 | 8 |

Hai cột đầu tính theo từng sinh viên. Một phòng dùng trong hai ca được tính là hai lượt. Khi so sánh các cấu hình khác nhau, hãy xem số bài thi dồn trong ngày, số lần nghỉ ngắn và số lượt phòng vì mỗi cấu hình chấm điểm theo một bộ trọng số riêng.

## Chạy trên máy cá nhân

Các lệnh dưới đây dùng PowerShell trên Windows, bắt đầu từ thư mục gốc của repo. Cần có Docker Desktop đang chạy, Node.js 20 trở lên và Python 3.12.

Next.js phục vụ giao diện và API. Khi giáo vụ lập lịch, API gọi Python để chạy bộ giải. MySQL 8 lưu dữ liệu kỳ thi, các bản nháp và lịch đã công bố.

### 1. Cấu hình MySQL

Tạo tệp `.env` cùng cấp với `README.md`. Để chạy thử với một máy chủ, trỏ cả hai đường kết nối về cổng `23306`. Thay hai mật khẩu mẫu trước khi chạy và dùng cùng giá trị `MYSQL_PASSWORD` trong cả hai URL.

```dotenv
MYSQL_ROOT_PASSWORD=thay_mat_khau_root
MYSQL_DATABASE=quan_ly_thi
MYSQL_USER=app_user
MYSQL_PASSWORD=thay_mat_khau_app
DB_MASTER_URL=mysql+pymysql://app_user:thay_mat_khau_app@127.0.0.1:23306/quan_ly_thi
DB_SLAVE_URL=mysql+pymysql://app_user:thay_mat_khau_app@127.0.0.1:23306/quan_ly_thi
```

Nếu đã có `.env` và dữ liệu của nhóm, dùng thông tin kết nối hiện có. Với replica đã đồng bộ, `DB_SLAVE_URL` dùng cổng `23307`. Xem [thiết lập đồng bộ MySQL](database/06.replication_setup.sql) khi cần chạy hai máy chủ.

```powershell
docker compose -f mysql-replication/docker-compose.yml up -d mysql-master
docker logs --tail 30 mysql-master
```

Lần đầu khởi động với ổ dữ liệu trống, MySQL tự chạy các tệp trong [database/](database/). Đợi MySQL báo `ready for connections` trên cổng 3306 trong container. Từ máy cá nhân, ứng dụng kết nối qua cổng 23306.

> **Lưu ý khi dùng lại dữ liệu cũ**
>
> Tệp `database/01.schema.sql` có lệnh xóa và tạo lại cơ sở dữ liệu `quan_ly_thi`. Chỉ dùng tệp này khi khởi tạo mới.

### 2. Cài thư viện

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install ortools Faker Unidecode "PyMySQL[rsa]" python-dotenv pytest
npm.cmd --prefix src/ui ci
```

### 3. Tạo kỳ thi mẫu nếu cơ sở dữ liệu đang trống

> **Lệnh này xóa dữ liệu kỳ thi hiện có, bao gồm đăng ký học phần, trạng thái dự thi, bản nháp và lịch đã công bố.** Nếu đã có dữ liệu cần dùng, chuyển sang bước 4.

```powershell
.\.venv\Scripts\python.exe scripts/run_generate.py 200 16 8 5 20261111
```

Năm tham số lần lượt là số sinh viên, số học phần, số phòng, số ngày thi và giá trị khởi tạo ngẫu nhiên. Khi chạy xong, xem dòng `Course registrations` để biết có bao nhiêu lượt cần xếp. Giáo vụ sẽ tạo lịch trên giao diện ở bước tiếp theo.

### 4. Mở ứng dụng

```powershell
$env:EXAM_SCHEDULER_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
npm.cmd --prefix src/ui run dev
```

Mở [trang đăng nhập](http://localhost:3000/login). Mỗi lần mở PowerShell mới để chạy ứng dụng, chạy lại hai lệnh ở bước này.

| Vai trò | Tài khoản demo | Mật khẩu |
| --- | --- | --- |
| Giáo vụ | `giaovu` | `giaovu` |
| Sinh viên | Mã có trong **Danh sách sinh viên** | Chính mã sinh viên đó |

Cách đăng nhập này dành cho môi trường thực hành với dữ liệu giả lập. Mã sinh viên có thể thay đổi giữa các bộ dữ liệu.

## Thử lập và công bố một lịch thi

1. Đăng nhập bằng tài khoản giáo vụ. Mở **Dữ liệu kỳ thi** để kiểm tra sĩ số, hình thức thi, phòng và khung giờ.
2. Trong **Danh sách sinh viên**, chọn một sinh viên và ghi lại mã cùng các môn đã đăng ký để đối chiếu sau khi công bố.
3. Vào **Lập lịch thi**, chọn cấu hình **Cân bằng** và đánh dấu những học phần phải thi cùng giờ. Chạy xếp lịch để tạo bản nháp.
4. Mở **Duyệt và công bố lịch thi**. Kiểm tra số lượt đã xếp so với số lượt đăng ký. Có thể chạy thêm hai cấu hình còn lại và so sánh tối đa ba bản nháp trước khi duyệt.
5. Trong **Lịch thi đã công bố**, tìm sinh viên đã chọn ở bước 2 trong danh sách phòng. Đăng xuất, đăng nhập bằng mã sinh viên đó và đối chiếu giờ thi, phòng và vị trí trên **Lịch thi cá nhân**.

### Hai tình huống thường gặp

**Sinh viên nộp học phí sau khi danh sách phòng đã in.** Giáo vụ có thể nhập CSV để đánh dấu sinh viên bị cấm thi hoặc chưa nộp học phí. Danh sách đăng ký học phần đã có sẵn trong MySQL. Hệ thống vẫn giữ chỗ cho sinh viên có cảnh báo để giáo vụ cập nhật trạng thái sau khi xác minh. Xem [quy trình nhập CSV](docs/use-case-import-csv.md) và [các tệp mẫu](data/mock_data_100/).

**Phòng gặp sự cố sau khi công bố.** Hệ thống ưu tiên tìm chỗ trong cùng khung giờ. Chẳng hạn, nếu phòng A có 10 người và phòng B đang tổ chức cùng môn, cùng ca với 20 trên 30 chỗ, giáo vụ có thể xem xét chuyển cả nhóm sang B. Phương án điều chỉnh cần được duyệt trước khi công bố.

## Kiểm thử

Chạy từ thư mục gốc sau khi đã cài thư viện ở bước 2.

```powershell
.\.venv\Scripts\python.exe -m pytest
npm.cmd --prefix src/ui test
npm.cmd --prefix src/ui run typecheck
```

Các bài kiểm thử Python nằm trong [tests/](tests/). Phần web dùng Vitest để kiểm tra các quy tắc xử lý dữ liệu và TypeScript để kiểm tra kiểu.

## Các thư mục chính

| Thư mục | Nội dung |
| --- | --- |
| [src/ui/](src/ui/) | Giao diện Next.js, API, truy vấn dữ liệu và quy trình duyệt lịch |
| [src/algo/](src/algo/) | Bộ giải CP-SAT, quy tắc chọn phòng và chỉ số đánh giá lịch |
| [src/backend/](src/backend/) | Mã Python kết nối MySQL và xử lý dữ liệu |
| [scripts/](scripts/) | Các chương trình tạo dữ liệu thử nghiệm |
| [database/](database/) | Cấu trúc bảng, các view và truy vấn kiểm tra lịch |
| [mysql-replication/](mysql-replication/) | Docker Compose và cấu hình MySQL |
