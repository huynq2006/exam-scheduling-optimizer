-- Existing databases after 08.room-policy.sql. Check old assignments before reducing capacity.
USE quan_ly_thi;
UPDATE phong_may p
SET suc_chua = 30
WHERE loai_phong = 'Lab' AND suc_chua > 30
  AND NOT EXISTS (
      SELECT 1 FROM lich_thi l JOIN dang_ky_thi d ON d.ma_lich = l.ma_lich
      WHERE l.ma_phong = p.ma_phong AND d.so_may > 30
  );

-- If any room still has assignments above 30, the constraint fails until they are reviewed.
SET @lab_check = IF(EXISTS(
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = DATABASE() AND table_name = 'phong_may'
      AND constraint_name = 'chk_lab_machine_limit' AND constraint_type = 'CHECK'
), 'SELECT 1', 'ALTER TABLE phong_may ADD CONSTRAINT chk_lab_machine_limit CHECK (loai_phong <> ''Lab'' OR suc_chua <= 30)');
PREPARE lab_rule FROM @lab_check;
EXECUTE lab_rule;
DEALLOCATE PREPARE lab_rule;
