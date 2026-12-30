#!/usr/bin/env python3
"""Local FastAPI server (127.0.0.1 only) for MP3 stem separation, preview, and ZIP export."""

from __future__ import annotations

import os
import re
import threading
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from separate import (
    STEM_NAMES,
    SeparatorError,
    build_export_zip,
    is_mp3_magic,
    separate_mp3,
)

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
BASE_DIR = Path(__file__).resolve().parent
JOBS_DIR = BASE_DIR / "jobs"
STATIC_DIR = BASE_DIR / "static"
SAFE_STEM_FILE_RE = re.compile(rf"^({'|'.join(STEM_NAMES)})\.ogg$")
SAFE_JOB_ID_RE = re.compile(r"^[0-9a-f]{16}$")


@dataclass
class JobRecord:
    id: str
    title: str
    status: str = "queued"  # queued | running | done | error
    stage: str = "Queued"
    error: str | None = None
    manifest: dict[str, Any] | None = None
    job_dir: Path = field(default_factory=Path)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "status": self.status,
            "stage": self.stage,
            "error": self.error,
            "manifest": self.manifest,
        }


class JobManager:
    """Enforces one active separation job at a time using server-generated folder names."""

    def __init__(self, jobs_root: Path = JOBS_DIR) -> None:
        self.jobs_root = jobs_root
        self._lock = threading.Lock()
        self._jobs: dict[str, JobRecord] = {}
        self._active_job_id: str | None = None

    def create_job(self, raw_title: str, mp3_bytes: bytes, filename: str) -> JobRecord:
        if Path(filename).suffix.lower() != ".mp3":
            raise SeparatorError("Only .mp3 files are accepted.")
        if len(mp3_bytes) == 0:
            raise SeparatorError("Uploaded MP3 file is empty.")
        if len(mp3_bytes) > MAX_UPLOAD_BYTES:
            raise SeparatorError("Uploaded MP3 exceeds the 20 MB limit.")
        if not is_mp3_magic(mp3_bytes[:16]):
            raise SeparatorError("Uploaded file is not a valid MP3.")

        with self._lock:
            if self._active_job_id is not None:
                raise SeparatorError(
                    "Another separation job is already running. Wait for it to finish."
                )
            job_id = uuid.uuid4().hex[:16]
            job_dir = self.jobs_root / job_id
            input_dir = job_dir / "input"
            output_dir = job_dir / "output"
            input_dir.mkdir(parents=True, exist_ok=True)
            output_dir.mkdir(parents=True, exist_ok=True)

            # Never use the uploaded filename as a filesystem path.
            input_path = input_dir / "source.mp3"
            input_path.write_bytes(mp3_bytes)

            title = re.sub(r"\s+", " ", raw_title).strip() or "Untitled Song"
            record = JobRecord(id=job_id, title=title[:80], job_dir=job_dir)
            self._jobs[job_id] = record
            self._active_job_id = job_id

        worker = threading.Thread(
            target=self._run_job, args=(record, input_path, output_dir), daemon=True
        )
        worker.start()
        return record

    def _run_job(self, record: JobRecord, input_path: Path, output_dir: Path) -> None:
        try:
            with self._lock:
                record.status = "running"
                record.stage = "Validating input and checking FFmpeg"

            manifest = separate_mp3(
                input_mp3=input_path,
                out_dir=output_dir,
                title=record.title,
                on_stage=lambda msg: self._update_stage(record, msg),
            )
            with self._lock:
                record.manifest = manifest
                record.status = "done"
                record.stage = "Stems ready for preview and export"
        except Exception as exc:
            with self._lock:
                record.status = "error"
                record.stage = "Failed"
                record.error = str(exc)
        finally:
            with self._lock:
                if self._active_job_id == record.id:
                    self._active_job_id = None

    def _update_stage(self, record: JobRecord, msg: str) -> None:
        with self._lock:
            record.stage = msg

    def get_job(self, job_id: str) -> JobRecord | None:
        if not SAFE_JOB_ID_RE.match(job_id):
            return None
        with self._lock:
            return self._jobs.get(job_id)

    def get_stem_path(self, job_id: str, stem_file: str) -> Path | None:
        if not SAFE_JOB_ID_RE.match(job_id) or not SAFE_STEM_FILE_RE.match(stem_file):
            return None
        record = self.get_job(job_id)
        if not record or record.status != "done":
            return None
        target = (record.job_dir / "output" / stem_file).resolve()
        root = (record.job_dir / "output").resolve()
        if not str(target).startswith(str(root) + os.sep) or not target.is_file():
            return None
        return target

    def get_or_build_zip(self, job_id: str) -> Path | None:
        record = self.get_job(job_id)
        if not record or record.status != "done" or not record.manifest:
            return None
        zip_path = record.job_dir / "export.zip"
        if not zip_path.is_file():
            stem_files = [f"{name}.ogg" for name in STEM_NAMES]
            build_export_zip(record.job_dir / "output", zip_path, stem_files)
        return zip_path


def create_app() -> Any:
    try:
        from fastapi import FastAPI, File, Form, HTTPException, UploadFile  # type: ignore
        from fastapi.responses import FileResponse, HTMLResponse  # type: ignore
    except ImportError as exc:
        raise SystemExit(
            "FastAPI is not installed. Create a Python 3.12 virtualenv and run:\n"
            "  pip install -r stem-separator/requirements.txt"
        ) from exc

    app = FastAPI(title="BandRoom Stem Separator", docs_url=None, redoc_url=None)
    manager = JobManager()

    @app.get("/", response_class=HTMLResponse)
    def index() -> HTMLResponse:
        html_path = STATIC_DIR / "index.html"
        return HTMLResponse(html_path.read_text(encoding="utf-8"))

    @app.post("/api/separate")
    async def upload_and_separate(
        file: UploadFile = File(...),
        title: str = Form(""),
    ) -> dict[str, Any]:
        # Read up to MAX_UPLOAD_BYTES + 1 to enforce cap without buffering unbounded data.
        data = await file.read(MAX_UPLOAD_BYTES + 1)
        try:
            display_title = title.strip() or Path(file.filename or "Untitled").stem
            record = manager.create_job(display_title, data, file.filename or "")
            return record.to_dict()
        except SeparatorError as exc:
            msg = str(exc)
            status_code = 409 if "already running" in msg else 400
            raise HTTPException(status_code=status_code, detail=msg) from exc

    @app.get("/api/jobs/{job_id}")
    def get_job_status(job_id: str) -> dict[str, Any]:
        record = manager.get_job(job_id)
        if not record:
            raise HTTPException(status_code=404, detail="Job not found.")
        return record.to_dict()

    @app.get("/api/jobs/{job_id}/stems/{stem_file}")
    def download_stem(job_id: str, stem_file: str) -> FileResponse:
        path = manager.get_stem_path(job_id, stem_file)
        if not path:
            raise HTTPException(status_code=404, detail="Stem not found.")
        return FileResponse(path, media_type="audio/ogg", filename=stem_file)

    @app.get("/api/jobs/{job_id}/export.zip")
    def download_zip(job_id: str) -> FileResponse:
        zip_path = manager.get_or_build_zip(job_id)
        if not zip_path:
            raise HTTPException(status_code=404, detail="Export ZIP is not ready.")
        return FileResponse(
            zip_path,
            media_type="application/zip",
            filename=f"stems-{job_id}.zip",
        )

    return app


if __name__ == "__main__":
    try:
        import uvicorn  # type: ignore
    except ImportError as exc:
        raise SystemExit(
            "uvicorn is not installed. Create a Python 3.12 virtualenv and run:\n"
            "  pip install -r stem-separator/requirements.txt"
        ) from exc

    app = create_app()
    # Bound strictly to 127.0.0.1 per PRD (local tool only).
    uvicorn.run(app, host="127.0.0.1", port=8000)
