# Exam Scheduling Optimizer

Hệ thống quản lý và tối ưu lịch thi, xây dựng bằng Next.js, Python CP-SAT và MySQL replication.

## Tính năng

- Quản lý sinh viên, học phần, phòng thi và khung giờ.
- Nhập trạng thái cấm thi từ CSV.
- Tự động xếp lịch bằng Google OR-Tools CP-SAT.
- Kiểm tra xung đột phòng, sức chứa, phần mềm và khung giờ.
- Tạo, xem xét, duyệt và công bố phương án thi.
- Hỗ trợ lịch thi cho sinh viên.
- Lưu lịch công bố và tra cứu danh sách dự thi.
- MySQL Master/Slave replication.

## Kiến trúc

```text
src/ui        Giao diện Next.js và API routes
src/algo      Mô hình tối ưu CP-SAT
src/backend   Kết nối và truy vấn MySQL
database      Schema, view, trigger và SQL replication
mysql-replication  Docker Compose cho MySQL Master/Slave
scripts       Sinh dữ liệu mẫu
tests          Kiểm thử Python