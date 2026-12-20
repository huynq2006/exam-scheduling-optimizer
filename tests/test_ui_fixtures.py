from scripts.load_ui_fixture import (
    DATABASE_FIXTURES,
    _database_records,
    _read_fixture,
)


def test_ui_database_fixtures_have_valid_references():
    for name in DATABASE_FIXTURES:
        fixture = _read_fixture(name)
        software, rooms, subjects, room_software, subject_software, slots, enrolled = (
            _database_records(fixture)
        )
        student_codes = set(fixture["students"])
        subject_codes = {subject["ma_mon"] for subject in subjects}
        software_ids = {item["ma_pm"] for item in software}

        assert {room["ma_phong"] for room in rooms} == {
            room["maPhong"] for room in fixture["rooms"]
        }
        assert subject_codes == set(enrolled)
        assert all(row["maSv"] in student_codes for row in fixture["enrollment"])
        assert all(row["maMon"] in subject_codes for row in fixture["enrollment"])
        assert all(link["ma_pm"] in software_ids for link in room_software)
        assert all(link["ma_pm"] in software_ids for link in subject_software)
        assert len({slot["ma_khung"] for slot in slots}) == len(slots)
