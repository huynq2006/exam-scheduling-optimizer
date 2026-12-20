-- Existing installations only. Run on the master, then apply 02.views.sql and 07.validator.sql.
USE quan_ly_thi;
SET @add_room_type = IF(
    EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = DATABASE() AND table_name = 'phong_may' AND column_name = 'loai_phong'),
    'SELECT 1',
    'ALTER TABLE phong_may ADD COLUMN loai_phong ENUM(''Lab'',''Classroom'') NOT NULL DEFAULT ''Lab'''
);
PREPARE room_migration FROM @add_room_type;
EXECUTE room_migration;
DEALLOCATE PREPARE room_migration;
ALTER TABLE phong_may ALTER COLUMN he_dieu_hanh SET DEFAULT '';
ALTER TABLE mon_thi MODIFY hinh_thuc ENUM('On-screen','Computer-based test','Practical','Paper')
    NOT NULL DEFAULT 'On-screen';
