from scripts import check_content

PATH = "content/01_test/topic.md"


def test_editorial_warnings_are_bounded_and_nonfatal(capsys):
    audit = check_content.Audit()
    source = "# Тема\n\n1. Что?\n\n   **Ответ:**\n\n" + "2. Что?\n\n" * 7
    assert audit.source(PATH, source) == 8
    assert audit.counts == {"Повторы": 7, "Нет ответа": 7, "Пустой ответ": 1}
    assert audit.report() == 0
    assert capsys.readouterr().out.count(" = ") == 5


def test_distinct_exercises_and_code_headings():
    audit = check_content.Audit()
    source = "# Тема\n\n" + "".join(
        f"1. Что выведет код?\n\n   **Условие:** {x}\n\n"
        "   **Ответ:**\n\n   ```\n   # code\n   ```\n\n"
        for x in ("A", "B")
    )
    assert audit.source(PATH, source) == 2
    assert not audit.counts


def test_invalid_metadata_and_missing_source_entry():
    audit = check_content.Audit()
    audit.index([{"path": PATH, "id": "wrong"}], {PATH: 1, "other.md": 0})
    for category in ("Схема", "Структура", "Идентификаторы", "Метаданные"):
        assert audit.counts[category]
    assert audit.report() == 1


def test_broken_link_and_invalid_layout_fail_audit(tmp_path, monkeypatch, capsys):
    folder = tmp_path / "content"
    folder.mkdir()
    (folder / "bad.md").write_text("[нет](missing.md)", encoding="utf-8")
    monkeypatch.setattr(check_content.build_index, "ROOT", tmp_path)
    monkeypatch.setattr(check_content.build_index, "CONTENT_DIR", folder)
    monkeypatch.setattr(check_content.validate_meta, "load_index", lambda: [])
    assert check_content.main() == 1
    output = capsys.readouterr().out
    assert "Ссылки: 1" in output
    assert "Заголовки H1: 1" in output
    assert "Структура: 2" in output
