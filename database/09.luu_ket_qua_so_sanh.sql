-- =====================================================================
-- 09.luu_ket_qua_so_sanh.sql — lưu kết quả so sánh CP-SAT vs GA
--
-- Mục đích: khi bấm "Xếp lịch" ở chế độ chạy CẢ HAI thuật toán, kết quả so sánh
-- được lưu lại để màn hình "So sánh hiệu năng" hiện ngay, không phải chạy lại.
--
-- Không phụ thuộc bảng khác (không FK): so sánh là dữ liệu quan sát, xoá phương án
-- không được làm mất lịch sử đối chứng.
-- =====================================================================
USE quan_ly_thi;

CREATE TABLE IF NOT EXISTS so_sanh_thuat_toan (
    ma_ss        INT AUTO_INCREMENT PRIMARY KEY,
    tao_luc      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    tham_so      JSON NULL,          -- alpha/beta/gamma/timeLimit/seed/gaPopulation...
    du_lieu      JSON NULL,          -- số SV, môn, phòng, khung, lượt đăng ký, ghế
    cp_sat       JSON NULL,          -- chỉ số của CP-SAT (objective, Z1, Z2, time, violations...)
    ga           JSON NULL,          -- chỉ số của GA
    ket_luan     VARCHAR(16) NULL,   -- "CP-SAT" | "GA" | "HÒA"
    ma_pa_cp_sat INT NULL,           -- phương án đã lưu cho CP-SAT (nếu có)
    ma_pa_ga     INT NULL,           -- phương án đã lưu cho GA (nếu có)
    ma_pa_cong_bo INT NULL,          -- phương án được công bố
    KEY idx_ss_tao_luc (tao_luc)
) ENGINE=InnoDB;
