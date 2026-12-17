
import io
import json
import logging
from typing import Any

from c2pa import Context, Reader

logger = logging.getLogger(__name__)


def inspect_c2pa_manifest(
    image_data: bytes,
    content_type: str,
) -> dict[str, Any]:
    """
    Read and inspect an embedded C2PA manifest.

    Reports manifest presence, signature validation,
    certificate trust, and timestamp trust separately.
    """

    try:
        image_stream = io.BytesIO(image_data)

        with Context() as context:
            with Reader(
                content_type,
                image_stream,
                context=context,
            ) as reader:

                manifest_store = json.loads(reader.json())

                active_manifest = reader.get_active_manifest()

                validation_results = (
                    reader.get_validation_results()
                )

                active_validation = (
                    validation_results.get(
                        "activeManifest", {}
                    )
                )

                success_results = active_validation.get(
                    "success", []
                )

                failure_results = active_validation.get(
                    "failure", []
                )

                informational_results = (
                    active_validation.get(
                        "informational", []
                    )
                )

                all_results = (
                    success_results
                    + failure_results
                    + informational_results
                )

                result_codes = {
                    item.get("code")
                    for item in all_results
                }

                signature_valid = (
                    "claimSignature.validated"
                    in result_codes
                )

                certificate_untrusted = (
                    "signingCredential.untrusted"
                    in result_codes
                )

                timestamp_untrusted = (
                    "timeStamp.untrusted"
                    in result_codes
                )

                timestamp_valid = (
                    "timeStamp.validated"
                    in result_codes
                )

                if certificate_untrusted:
                    certificate_trust = "Untrusted"
                else:
                    certificate_trust = "Not reported as untrusted"

                if timestamp_untrusted:
                    timestamp_trust = "Untrusted"
                elif timestamp_valid:
                    timestamp_trust = "Validated"
                else:
                    timestamp_trust = "Not established"

                if (
                    signature_valid
                    and not certificate_untrusted
                ):
                    overall_trust = "Signature valid; no untrusted signing certificate reported"
                elif signature_valid:
                    overall_trust = "Signature valid, certificate untrusted"
                else:
                    overall_trust = "Signature not validated"

                return {
                    "status": "success",

                    "credential_present": bool(
                        active_manifest
                    ),

                    "active_manifest_id": (
                        manifest_store.get(
                            "active_manifest"
                        )
                    ),

                    "active_manifest": active_manifest,

                    "manifest_count": len(
                        manifest_store.get(
                            "manifests", {}
                        )
                    ),

                    "is_embedded": reader.is_embedded(),

                    "validation": {
                        "state": reader.get_validation_state(),
                        "signature_status": (
                            "Valid"
                            if signature_valid
                            else "Not validated"
                        ),
                        "certificate_trust": certificate_trust,
                        "timestamp_trust": timestamp_trust,
                        "overall_trust": overall_trust,
                        "results": validation_results,
                    },
                }

    except Exception:
        logger.exception(
            "C2PA manifest inspection failed"
        )

        return {
            "status": "unavailable",
            "credential_present": None,
            "active_manifest_id": None,
            "active_manifest": None,
            "manifest_count": 0,
            "is_embedded": None,
            "validation": {
                "state": "unavailable",
                "signature_status": "Unknown",
                "certificate_trust": "Unknown",
                "timestamp_trust": "Unknown",
                "overall_trust": "Unknown",
                "results": None,
            },
            "message": (
                "C2PA manifest inspection could not "
                "be completed."
            ),
        }
