"""Audit source questions and their generated index without rewriting either."""

import re
from collections import Counter, defaultdict
from html import unescape

from jsonschema import Draft202012Validator

from scripts import build_index, validate_links, validate_meta
from scripts.build_web import parse_questions

WARNINGS = ("Повторы", "Нет ответа", "Пустой ответ", "Заголовки H1")
ERRORS = ("Структура", "Идентификаторы", "Ссылки", "Схема", "Метаданные")


def plain(markup):
    return " ".join(unescape(re.sub(r"<[^>]*>", "", markup)).split())


class Audit:
    def __init__(self):
        self.counts = Counter()
        self.examples = defaultdict(list)
        self.seen = {}
        self.ids = set()
        self.files = self.questions = 0

    def add(self, category, detail):
        self.counts[category] += 1
        if len(self.examples[category]) < 5:
            self.examples[category].append(" ".join(detail.split())[:220])

    def source(self, path, text):
        self.files += 1
        if not re.fullmatch(r"content/\d+_[^/]+/[^/]+\.md", path):
            self.add("Структура", path)
        headings = re.findall(
            r"^# [ \t]*\S", validate_links.strip_fenced_code(text), re.M
        )
        if len(headings) != 1:
            self.add("Заголовки H1", f"{path}: {len(headings)}")
        questions = parse_questions(text, path)
        if not text.strip():
            self.add("Структура", f"{path}: пустой файл")
        self.questions += len(questions)
        for q in questions:
            location = f"{path}:{q['line']}"
            uid = q["id"]
            if uid in self.ids or not re.fullmatch(
                re.escape(path) + r":[0-9a-f]{16}:[1-9]\d*", uid
            ):
                self.add("Идентификаторы", location)
            self.ids.add(uid)
            # Include the exercise context and preserve case in code examples.
            key = plain(q["question"])
            if key in self.seen:
                self.add("Повторы", f"{location} = {self.seen[key]}")
            else:
                self.seen[key] = location
            if not q["answer"]:
                self.add("Нет ответа", location)
            elif not re.sub(r"^Ответ\s*:", "", plain(q["answer"])).strip():
                self.add("Пустой ответ", location)
        return len(questions)

    def index(self, records, sources):
        validator = Draft202012Validator(validate_meta.load_schema())
        seen_ids = set()
        remaining = dict(sources)
        for i, record in enumerate(records):
            for error in validate_meta.validate_record(record, seen_ids, i):
                category = (
                    "Идентификаторы"
                    if "'id'" in error or "duplicate id" in error
                    else "Метаданные"
                )
                self.add(category, error)
            for error in validator.iter_errors(record):
                self.add("Схема", f"#{i} {error.json_path}: {error.message}")
            if not isinstance(record, dict):
                continue
            path = record.get("path")
            if not isinstance(path, str) or path not in remaining:
                self.add("Структура", f"#{i}: неизвестный или повторный путь {path}")
                continue
            if record.get("id") != path.removeprefix("content/").removesuffix(".md"):
                self.add("Идентификаторы", f"#{i}: id не соответствует {path}")
            if record.get("question_count") != remaining.pop(path):
                self.add("Метаданные", f"{path}: неверное число вопросов")
        for path in remaining:
            self.add("Структура", f"{path}: отсутствует в индексе")

    def report(self):
        print(f"Файлов: {self.files}, вопросов: {self.questions}")
        for category in WARNINGS + ERRORS:
            print(f"{category}: {self.counts[category]}")
            for example in self.examples[category]:
                print(f"  {example}")
        return int(any(self.counts[key] for key in ERRORS))


def main():
    audit = Audit()
    sources = {}
    for file in build_index.iter_markdown_files(build_index.CONTENT_DIR):
        path = file.relative_to(build_index.ROOT).as_posix()
        sources[path] = audit.source(path, file.read_text(encoding="utf-8"))
    if not sources:
        audit.add("Структура", "Нет файлов content/*.md")
    for error in validate_links.validate_links(root=build_index.ROOT):
        audit.add("Ссылки", error)
    try:
        audit.index(validate_meta.load_index(), sources)
    except (OSError, ValueError) as error:
        audit.add("Схема", str(error))
    return audit.report()


if __name__ == "__main__":
    raise SystemExit(main())
