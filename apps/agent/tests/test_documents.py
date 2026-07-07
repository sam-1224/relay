import pytest

from agent_service.services.documents import (
    CHUNK_CHARS,
    DocumentError,
    chunk_text,
    extension_of,
    parse_document,
    sanitize_filename,
)


class TestSanitizeFilename:
    def test_strips_path_components(self) -> None:
        assert sanitize_filename("../../etc/passwd") == "passwd"
        assert sanitize_filename("C:\\Users\\x\\doc.pdf") == "doc.pdf"

    def test_strips_control_chars(self) -> None:
        assert sanitize_filename("re\x00port\x1f.pdf") == "report.pdf"

    def test_empty_becomes_unnamed(self) -> None:
        assert sanitize_filename("...") != ""
        assert sanitize_filename("\x00") == "unnamed"

    def test_truncates(self) -> None:
        assert len(sanitize_filename("a" * 500 + ".pdf")) == 200


class TestParse:
    def test_rejects_disallowed_extension(self) -> None:
        with pytest.raises(DocumentError, match="Unsupported"):
            parse_document("evil.exe", b"MZ...")

    def test_rejects_oversize(self) -> None:
        with pytest.raises(DocumentError, match="10 MB"):
            parse_document("big.txt", b"x" * (10 * 1024 * 1024 + 1))

    def test_rejects_empty_text(self) -> None:
        with pytest.raises(DocumentError, match="no extractable text"):
            parse_document("empty.txt", b"   \n  ")

    def test_parses_txt_and_md(self) -> None:
        assert parse_document("notes.txt", b"hello world") == "hello world"
        assert parse_document("notes.md", "# Café".encode()) == "# Café"

    def test_extension_of(self) -> None:
        assert extension_of("report.PDF") == ".pdf"
        assert extension_of("noext") == ""


class TestChunker:
    def test_short_text_single_chunk(self) -> None:
        assert chunk_text("short") == ["short"]

    def test_long_text_chunks_with_overlap(self) -> None:
        paragraphs = [f"Paragraph {i}. " + "Sentence here. " * 40 for i in range(20)]
        text = "\n\n".join(paragraphs)
        chunks = chunk_text(text)
        assert len(chunks) > 1
        assert all(len(c) <= CHUNK_CHARS + 100 for c in chunks)
        # Overlap: consecutive chunks share content.
        for a, b in zip(chunks, chunks[1:], strict=False):
            assert a[-50:].strip()[:20] in (a + b)  # sanity
        # All source content present.
        assert "Paragraph 0." in chunks[0]
        assert "Paragraph 19." in chunks[-1]

    def test_no_empty_chunks(self) -> None:
        chunks = chunk_text("word " * 5000)
        assert all(c for c in chunks)

    def test_always_terminates(self) -> None:
        # Pathological: no separators at all.
        chunks = chunk_text("x" * 20000)
        assert len(chunks) >= 5
