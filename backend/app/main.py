
from __future__ import annotations

import hashlib
import io
import json
import logging
import os
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from PIL import (
    Image,
    ExifTags,
    UnidentifiedImageError,
)

from app.services.c2pa_service import inspect_c2pa_manifest


logger = logging.getLogger("ai_credential_cleaner")
logging.basicConfig(level=logging.INFO)

app = FastAPI(
    title="AI Credential Cleaner API",
    version="1.1.0",
    description=(
        "Image inspection and ordinary privacy metadata "
        "processing with C2PA provenance protection."
    ),
)

cors_origins = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173",
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


MAX_UPLOAD_BYTES = 20 * 1024 * 1024

ALLOWED_TYPES = {
    "image/png": {".png"},
    "image/jpeg": {".jpg", ".jpeg"},
    "image/gif": {".gif"},
}

C2PA_MARKERS = (
    b"c2pa",
    b"jumb",
    b"application/c2pa",
    b"c2pa.manifest",
)


async def read_upload(file: UploadFile) -> tuple[str, str, bytes]:
    filename = file.filename or "uploaded-image"
    content_type = (file.content_type or "").lower()

    extension = (
        "." + filename.rsplit(".", 1)[-1].lower()
        if "." in filename
        else ""
    )

    if (
        content_type not in ALLOWED_TYPES
        or extension not in ALLOWED_TYPES[content_type]
    ):
        raise HTTPException(
            status_code=415,
            detail="Upload a PNG, JPG, JPEG, or GIF image.",
        )

    data = await file.read(MAX_UPLOAD_BYTES + 1)

    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail="File exceeds the 20 MB upload limit.",
        )

    if not data:
        raise HTTPException(
            status_code=400,
            detail="The uploaded file is empty.",
        )

    return filename, content_type, data


def validate_image(data: bytes) -> None:
    try:
        with Image.open(io.BytesIO(data)) as image:
            image.verify()

    except (
        UnidentifiedImageError,
        OSError,
        Image.DecompressionBombError,
    ):
        raise HTTPException(
            status_code=400,
            detail="The file is not a valid supported image.",
        )


def detect_provenance_markers(image_data: bytes) -> dict[str, Any]:
    lowered_data = image_data.lower()

    matches = [
        marker.decode("ascii")
        for marker in C2PA_MARKERS
        if marker in lowered_data
    ]

    return {
        "marker_matches": matches,
        "marker_detected": bool(matches),
        "assessment": (
            "Possible C2PA/JUMBF markers detected."
            if matches
            else (
                "No common C2PA/JUMBF markers detected. "
                "This does not prove the image has no credentials."
            )
        ),
    }


def inspect_provenance(
    image_data: bytes,
    content_type: str,
) -> dict[str, Any]:

    marker_report = detect_provenance_markers(image_data)

    c2pa_report = inspect_c2pa_manifest(
        image_data=image_data,
        content_type=content_type,
    )

    return {
        **marker_report,
        "c2pa_inspection": c2pa_report,
        "credential_present": (
            c2pa_report.get("credential_present")
            if c2pa_report.get("status") == "success"
            else None
        ),
        "signature_status": (
            c2pa_report.get("validation", {}).get("state")
            if c2pa_report.get("status") == "success"
            else "Not available"
        ),
        "note": (
            "C2PA manifest inspection and signature trust "
            "are separate checks. A detected credential does "
            "not determine a platform's AI label."
        ),
    }


def extract_exif_metadata(
    image: Image.Image,
) -> dict[str, Any]:

    metadata: dict[str, Any] = {}

    try:
        raw_metadata = image.getexif()

        for tag_id, value in raw_metadata.items():
            tag_name = ExifTags.TAGS.get(
                tag_id,
                str(tag_id),
            )

            if isinstance(value, bytes):
                value = f"<binary data: {len(value)} bytes>"

            elif not isinstance(
                value,
                (str, int, float, bool, type(None)),
            ):
                value = str(value)

            metadata[tag_name] = value

    except Exception:
        logger.exception("EXIF extraction failed")

    return metadata


def summarize_metadata(
    image: Image.Image,
    exif: dict[str, Any],
) -> dict[str, Any]:

    info = getattr(image, "info", {}) or {}
    keys = [str(key).lower() for key in info.keys()]

    xmp_keys = [
        key for key in keys
        if "xmp" in key or "xml" in key
    ]

    iptc_keys = [
        key for key in keys
        if "iptc" in key or "photoshop" in key
    ]

    gps_present = False

    try:
        gps_present = bool(
            image.getexif().get_ifd(ExifTags.IFD.GPSInfo)
        )
    except Exception:
        gps_present = any(
            "gps" in str(key).lower()
            for key in image.getexif().keys()
        )

    return {
        "exif": {
            "present": bool(exif),
            "field_count": len(exif),
        },
        "gps": {
            "present": gps_present,
        },
        "xmp": {
            "present": bool(xmp_keys),
            "detected_keys": xmp_keys,
        },
        "iptc": {
            "present": bool(iptc_keys),
            "detected_keys": iptc_keys,
        },
        "other_embedded_info_keys": keys,
        "note": (
            "Metadata detection is best-effort. "
            "Some format-specific metadata may not be "
            "exposed by Pillow."
        ),
    }


@app.get("/api/health")
async def health() -> dict[str, str]:

    return {
        "status": "ok",
        "service": "ai-credential-cleaner-api",
    }


@app.post("/api/inspect")
async def inspect_image(
    file: UploadFile = File(...),
) -> Response:

    filename, content_type, image_data = await read_upload(file)

    validate_image(image_data)

    try:
        with Image.open(io.BytesIO(image_data)) as image:
            image_format = image.format or "Unknown"
            width, height = image.size
            frame_count = getattr(image, "n_frames", 1)

            exif_metadata = extract_exif_metadata(image)

            metadata_categories = summarize_metadata(
                image,
                exif_metadata,
            )

    except (
        UnidentifiedImageError,
        OSError,
        Image.DecompressionBombError,
    ):
        raise HTTPException(
            status_code=400,
            detail="Unable to inspect this image.",
        )

    file_hash = hashlib.sha256(image_data).hexdigest()

    provenance_report = inspect_provenance(
        image_data,
        content_type,
    )

    report = {
        "report_id": file_hash[:16],
        "inspected_at": datetime.now(
            timezone.utc
        ).isoformat(),
        "file": {
            "name": filename,
            "format": image_format,
            "content_type": content_type,
            "size_bytes": len(image_data),
            "sha256": file_hash,
            "width": width,
            "height": height,
            "frames": frame_count,
        },
        "provenance": provenance_report,
        "metadata": {
            "exif": exif_metadata,
            "exif_field_count": len(exif_metadata),
            "categories": metadata_categories,
        },
        "limitations": [
            "Marker detection is heuristic and may produce false positives or false negatives.",
            "C2PA signature validation and certificate trust are separate checks.",
            "A missing manifest does not establish that an image is not AI-generated.",
            "Platforms may use signals beyond embedded file metadata.",
        ],
    }

    logger.info("Image inspection completed: %s", filename)

    return Response(
        content=json.dumps(
            report,
            ensure_ascii=False,
            indent=2,
            default=str,
        ),
        media_type="application/json",
        headers={"Cache-Control": "no-store"},
    )



def clean_image_bytes(
    image_data: bytes,
) -> tuple[bytes, str, int, int, int]:

    output = io.BytesIO()

    with Image.open(io.BytesIO(image_data)) as source:
        image_format = source.format
        width, height = source.size
        frame_count = getattr(source, "n_frames", 1)

        if image_format == "PNG":

            clean_image = source.copy()

            clean_image.save(
                output,
                format="PNG",
                pnginfo=None,
                exif=b"",
                icc_profile=source.info.get("icc_profile"),
                optimize=False,
            )

        elif image_format == "JPEG":

            clean_image = source.copy()

            if clean_image.mode not in ("RGB", "L"):
                clean_image = clean_image.convert("RGB")

            clean_image.save(
                output,
                format="JPEG",
                quality=95,
                optimize=True,
                progressive=bool(
                    source.info.get("progressive", False)
                ),
                exif=b"",
                icc_profile=source.info.get("icc_profile"),
            )

        elif image_format == "GIF":

            frames = []
            durations = []
            disposals = []
            loop = source.info.get("loop", 0)

            try:
                for index in range(frame_count):
                    source.seek(index)

                    frames.append(
                        source.convert("RGBA").copy()
                    )

                    durations.append(
                        source.info.get("duration", 100)
                    )

                    disposals.append(
                        getattr(source, "disposal_method", 2)
                    )

                if not frames:
                    raise ValueError("GIF contains no frames.")

                frames[0].save(
                    output,
                    format="GIF",
                    save_all=True,
                    append_images=frames[1:],
                    duration=durations,
                    loop=loop,
                    disposal=disposals,
                    optimize=False,
                )

            finally:
                for frame in frames:
                    frame.close()

        else:
            raise HTTPException(
                status_code=415,
                detail="Unsupported image encoding.",
            )

    return (
        output.getvalue(),
        image_format,
        width,
        height,
        frame_count,
    )


@app.post("/api/clean")
async def clean_privacy_metadata(
    file: UploadFile = File(...),
) -> Response:

    filename, content_type, data = await read_upload(file)

    validate_image(data)

    provenance = inspect_provenance(data, content_type)

    c2pa_report = provenance.get("c2pa_inspection", {})

    has_provenance = (
        provenance.get("marker_detected", False)
        or c2pa_report.get("credential_present") is True
    )

    if has_provenance:
        raise HTTPException(
            status_code=409,
            detail=(
                "Possible C2PA/JUMBF provenance was detected. "
                "The image was not rewritten, to preserve its "
                "authenticity record. You can keep the original "
                "image and its inspection results."
            ),
        )

    try:
        (
            cleaned,
            image_format,
            width,
            height,
            frame_count,
        ) = clean_image_bytes(data)

    except HTTPException:
        raise

    except (
        UnidentifiedImageError,
        OSError,
        Image.DecompressionBombError,
        ValueError,
    ):
        logger.exception("Image processing failed")

        raise HTTPException(
            status_code=400,
            detail="Unable to process this image safely.",
        )

    if not cleaned:
        raise HTTPException(
            status_code=500,
            detail="Image processing produced an empty output.",
        )

    cleaned_hash = hashlib.sha256(cleaned).hexdigest()
    original_hash = hashlib.sha256(data).hexdigest()

    safe_stem = filename.rsplit(".", 1)[0]
    extension = {
        "PNG": ".png",
        "JPEG": ".jpg",
        "GIF": ".gif",
    }.get(image_format, ".img")

    output_name = f"{safe_stem}-metadata-reviewed{extension}"

    media_type = {
        "PNG": "image/png",
        "JPEG": "image/jpeg",
        "GIF": "image/gif",
    }[image_format]

    logger.info("Image processing completed: %s", filename)

    return Response(
        content=cleaned,
        media_type=media_type,
        headers={
            "Content-Disposition": (
                f'attachment; filename="{output_name}"'
            ),
            "X-Original-SHA256": original_hash,
            "X-Processed-SHA256": cleaned_hash,
            "X-Image-Width": str(width),
            "X-Image-Height": str(height),
            "X-Image-Frames": str(frame_count),
            "X-Processing-Note": (
                "Ordinary metadata rewrite. "
                "C2PA-bearing files are not rewritten."
            ),
            "Cache-Control": "no-store",
        },
    )
