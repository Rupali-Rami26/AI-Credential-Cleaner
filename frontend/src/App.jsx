
import { useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  AlertCircle,
  CheckCircle2,
  FileImage,
  FileSearch,
  Fingerprint,
  LoaderCircle,
  LockKeyhole,
  ShieldAlert,
  ShieldCheck,
  UploadCloud,
  X
} from "lucide-react";

const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/gif"];
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function Stepper({ step }) {
  const steps = [
    "Upload & inspect",
    "Choose options",
    "Process",
    "Verify",
    "Preview & download"
  ];

  return (
    <div className="workflow-steps">
      {steps.map((label, index) => {
        const number = index + 1;

        return (
          <div
            className={`workflow-step ${
              step > number
                ? "complete"
                : step === number
                  ? "active"
                  : ""
            }`}
            key={label}
          >
            <span>
              {step > number ? <CheckCircle2 size={18} /> : number}
            </span>
            <small>{label}</small>
          </div>
        );
      })}
    </div>
  );
}

function StatusPill({ detected }) {
  return (
    <span className={`status-pill ${detected ? "status-warning" : "status-neutral"}`}>
      {detected ? <ShieldAlert size={14} /> : <ShieldCheck size={14} />}
      {detected ? "Credential evidence detected" : "No common marker detected"}
    </span>
  );
}

export default function App() {
  const inputRef = useRef(null);

  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [report, setReport] = useState(null);

  const [cleanedBlob, setCleanedBlob] = useState(null);
  const [cleanedUrl, setCleanedUrl] = useState("");
  const [cleanedName, setCleanedName] = useState("");
  const [afterReport, setAfterReport] = useState(null);

  const [step, setStep] = useState(1);
  const [isInspecting, setIsInspecting] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [cleanExif, setCleanExif] = useState(true);

  const fileDetails = useMemo(() => {
    if (!selectedFile) return null;

    return {
      name: selectedFile.name,
      size: formatBytes(selectedFile.size),
      type: selectedFile.type || "Unknown type"
    };
  }, [selectedFile]);

  function clearSelection() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);

    if (cleanedUrl && cleanedUrl !== previewUrl) {
      URL.revokeObjectURL(cleanedUrl);
    }

    setSelectedFile(null);
    setPreviewUrl("");
    setReport(null);
    setCleanedBlob(null);
    setCleanedUrl("");
    setCleanedName("");
    setAfterReport(null);
    setStep(1);
    setErrorMessage("");

    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  function acceptFile(file) {
    setErrorMessage("");

    if (!file) return;

    if (!ACCEPTED_TYPES.includes(file.type)) {
      setErrorMessage(
        "Unsupported format. Select a PNG, JPG, JPEG, or GIF file."
      );
      return;
    }

    if (file.size > MAX_FILE_SIZE) {
      setErrorMessage("The selected file exceeds the 20 MB limit.");
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);

    if (cleanedUrl && cleanedUrl !== previewUrl) {
      URL.revokeObjectURL(cleanedUrl);
    }

    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setReport(null);
    setCleanedBlob(null);
    setCleanedUrl("");
    setCleanedName("");
    setAfterReport(null);
    setStep(1);
  }

  async function inspectFile(file) {
    const formData = new FormData();
    formData.append("file", file);

    const response = await fetch(`${API_BASE_URL}/api/inspect`, {
      method: "POST",
      body: formData
    });

    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.detail || "Inspection failed.");
    }

    return payload;
  }

  async function inspectSelectedFile() {
    if (!selectedFile) return;

    setIsInspecting(true);
    setErrorMessage("");

    try {
      const payload = await inspectFile(selectedFile);
      setReport(payload);
      setStep(2);
    } catch (error) {
      setErrorMessage(
        error.message || "Unable to reach the inspection service."
      );
    } finally {
      setIsInspecting(false);
    }
  }

  const hasCredentialEvidence = Boolean(
    report?.provenance?.marker_detected ||
    report?.provenance?.c2pa_inspection?.credential_present === true
  );

  async function processImage() {
    if (!selectedFile || !report || isProcessing) return;

    setIsProcessing(true);
    setErrorMessage("");
    setStep(3);

    // Preserve embedded C2PA provenance.
    // When provenance is detected, carry the original file forward unchanged.
    if (hasCredentialEvidence || !cleanExif) {
      setCleanedBlob(selectedFile);
      setCleanedUrl(previewUrl);
      setCleanedName(selectedFile.name);
      setAfterReport(report);
      setStep(4);
      setIsProcessing(false);
      return;
    }

    try {
      const formData = new FormData();
      formData.append("file", selectedFile);

      const response = await fetch(`${API_BASE_URL}/api/clean`, {
        method: "POST",
        body: formData
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.detail || "Image processing failed.");
      }

      const blob = await response.blob();

      const disposition = response.headers.get("Content-Disposition") || "";
      const filenameMatch = disposition.match(/filename="([^"]+)"/);
      const name = filenameMatch?.[1] || `processed-${selectedFile.name}`;

      const url = URL.createObjectURL(blob);
      const processedFile = new File([blob], name, {
        type: selectedFile.type
      });

      const verification = await inspectFile(processedFile);

      if (cleanedUrl && cleanedUrl !== previewUrl) {
        URL.revokeObjectURL(cleanedUrl);
      }

      setCleanedBlob(blob);
      setCleanedUrl(url);
      setCleanedName(name);
      setAfterReport(verification);
      setStep(4);
    } catch (error) {
      setErrorMessage(error.message || "Unable to process this image.");
      setStep(3);
    } finally {
      setIsProcessing(false);
    }
  }

  function downloadBlob(blob, filename) {
    if (!blob) return;

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");

    anchor.href = url;
    anchor.download = filename;

    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadCleanedImage() {
    if (cleanedBlob) {
      downloadBlob(cleanedBlob, cleanedName);
    }
  }



  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="AI Credential Cleaner home">
          <span className="brand-mark">
            <Fingerprint size={21} />
          </span>

          <span>
            AI Credential
            <span className="brand-light">Cleaner</span>
          </span>
        </a>

        <div className="topbar-meta">
          <span className="live-dot" />
          Private image inspection
        </div>
      </header>

      <main className="main-content">
        <section className="intro">
          <div className="eyebrow">
            <Activity size={14} />
            IMAGE METADATA WORKSPACE
          </div>

          <h1>
            Understand what your
            <br />
            <span>image carries with it.</span>
          </h1>

          <p className="intro-copy">
            Inspect image provenance and manage ordinary privacy metadata
            in PNG, JPEG and GIF files.
          </p>
        </section>

        <section className="workspace">
          <div className="section-heading">
            <div>
              <h2>Image processing</h2>
              <p>Upload, inspect, review and download your image.</p>
            </div>

            <span className="format-label">PNG · JPG · GIF</span>
          </div>

          <Stepper step={step} />

          {!selectedFile ? (
            <button
              className="dropzone"
              onClick={() => inputRef.current?.click()}
              onDragOver={event => event.preventDefault()}
              onDrop={event => {
                event.preventDefault();
                acceptFile(event.dataTransfer.files?.[0]);
              }}
              type="button"
            >
              <span className="upload-icon">
                <UploadCloud size={26} />
              </span>

              <strong>Drop an image here, or browse files</strong>

              <span className="dropzone-subtitle">
                PNG, JPG, JPEG or GIF · Maximum 20 MB
              </span>

              <span className="browse-button">Choose image</span>
            </button>
          ) : (
            <>
              <div className="file-panel">
                <div className="preview-frame">
                  <img src={previewUrl} alt="Selected image preview" />
                </div>

                <div className="file-information">
                  <div className="file-title-row">
                    <div className="file-icon">
                      <FileImage size={19} />
                    </div>

                    <div className="file-name-wrap">
                      <strong title={fileDetails.name}>
                        {fileDetails.name}
                      </strong>
                      <span>
                        {fileDetails.type} · {fileDetails.size}
                      </span>
                    </div>

                    <button
                      className="icon-button"
                      onClick={clearSelection}
                      aria-label="Choose another image"
                      type="button"
                    >
                      <X size={18} />
                    </button>
                  </div>

                  <button
                    className="primary-button"
                    onClick={inspectSelectedFile}
                    disabled={isInspecting}
                    type="button"
                  >
                    {isInspecting ? (
                      <>
                        <LoaderCircle className="spin" size={17} />
                        Inspecting…
                      </>
                    ) : (
                      <>
                        <FileSearch size={17} />
                        Upload & inspect
                      </>
                    )}
                  </button>
                </div>
              </div>

              {report && (
                <>
                  {step >= 2 && (
                    <div className="report-section">
                      <div className="report-header">
                        <div>
                          <div className="eyebrow">STEP 1 COMPLETE</div>
                          <h3>Inspection results</h3>
                        </div>

                        <StatusPill detected={hasCredentialEvidence} />
                      </div>

                      <div className="metric-grid">
                        <div className="metric-card">
                          <span>Dimensions</span>
                          <strong>
                            {report.file.width} × {report.file.height}
                          </strong>
                        </div>

                        <div className="metric-card">
                          <span>File size</span>
                          <strong>{formatBytes(report.file.size_bytes)}</strong>
                        </div>

                        <div className="metric-card">
                          <span>Animation frames</span>
                          <strong>{report.file.frames}</strong>
                        </div>

                        <div className="metric-card">
                          <span>EXIF fields</span>
                          <strong>{report.metadata.exif_field_count}</strong>
                        </div>
                      </div>

                      <div className="detail-card">
                        <div className="detail-title">
                          <Fingerprint size={17} />
                          <strong>C2PA provenance inspection</strong>
                        </div>

                        <p>{report.provenance.assessment}</p>

                        {report.provenance.c2pa_inspection?.status === "success" && (
                          <p>
                            Credential:{" "}
                            <strong>
                              {report.provenance.c2pa_inspection.credential_present
                                ? "Present"
                                : "Not found"}
                            </strong>
                            {" · "}
                            Signature:{" "}
                            <strong>
                              {report.provenance.c2pa_inspection.validation?.signature_status ||
                                "Not established"}
                            </strong>
                          </p>
                        )}

                        <p className="helper-note">
                          A missing credential does not prove that an image
                          was not AI-generated.
                        </p>
                      </div>
                    </div>
                  )}

                  {step === 2 && (
                    <div className="detail-card options-card">
                      <div className="eyebrow">STEP 2 · CHOOSE OPTIONS</div>
                      <h3>Privacy metadata options</h3>

                      <label className="option-row">
                        <input
                          type="checkbox"
                          checked={cleanExif}
                          onChange={event => setCleanExif(event.target.checked)}
                        />

                        <span>
                          <strong>Standard privacy metadata</strong>
                          <small>
                            EXIF and supported ancillary metadata such as
                            camera details and embedded text.
                          </small>
                        </span>
                      </label>

                      <div className="provenance-notice">
                        <ShieldAlert size={18} />
                        <span>
                          C2PA provenance credentials are preserved.
                          This workflow does not remove AI-origin records
                          or determine a platform's AI label.
                        </span>
                      </div>

                      {hasCredentialEvidence && (
                        <div className="provenance-notice">
                          <ShieldAlert size={18} />
                          <span>
                            C2PA evidence was detected. The original file
                            will be carried forward unchanged so its signed
                            provenance remains intact.
                          </span>
                        </div>
                      )}

                      <div className="workflow-actions">
                        <button
                          className="primary-button full-button"
                          onClick={processImage}
                          disabled={isProcessing}
                          type="button"
                        >
                          {isProcessing ? (
                            <>
                              <LoaderCircle className="spin" size={17} />
                              Starting…
                            </>
                          ) : (
                            <>
                              <ShieldCheck size={17} />
                              {hasCredentialEvidence
                                ? "Continue with provenance preserved"
                                : cleanExif
                                  ? "Continue to processing"
                                  : "Continue without changes"}
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {step > 2 && (
                    <div className="detail-card step-status-card">
                      <div className="detail-title">
                        <CheckCircle2 size={17} />
                        <strong>Step 2 · Options selected</strong>
                      </div>
                      <p>
                        Standard privacy metadata:{" "}
                        <strong>{cleanExif ? "Selected" : "Not selected"}</strong>.
                        C2PA provenance credentials are preserved.
                      </p>
                    </div>
                  )}

                  {step === 3 && (
                    <div className="detail-card step-status-card">
                      <div className="detail-title">
                        <LoaderCircle
                          className={isProcessing ? "spin" : ""}
                          size={17}
                        />
                        <strong>Step 3 · Processing</strong>
                      </div>

                      <p>
                        {isProcessing
                          ? "Processing the selected image and preparing verification…"
                          : "Processing did not finish. Please try again."}
                      </p>

                      {!isProcessing && (
                        <button
                          className="primary-button"
                          onClick={processImage}
                          type="button"
                        >
                          Try again
                        </button>
                      )}
                    </div>
                  )}

                  {step > 3 && (
                    <div className="detail-card step-status-card">
                      <div className="detail-title">
                        <CheckCircle2 size={17} />
                        <strong>Step 3 · Processing complete</strong>
                      </div>
                      <p>
                        {hasCredentialEvidence
                          ? "The original image was preserved because C2PA provenance evidence was detected."
                          : cleanExif
                            ? "The image processing request completed. Review the verification results below."
                            : "No image changes were requested; the original image was carried forward."}
                      </p>
                    </div>
                  )}

                  {step >= 4 && afterReport && cleanedUrl && (
                    <div className="report-section">
                      <div className="eyebrow">STEP 4 · VERIFICATION</div>
                      <h3>Verification complete</h3>

                      <div className="detail-card verification-card">
                        <div className="detail-title">
                          <CheckCircle2 size={17} />
                          <strong>Actual metadata verification</strong>
                        </div>
                        <p className="verification-intro">
                          The output file was inspected again after processing. These counts come from the returned image, not an estimated success message.
                        </p>
                        <div className="verification-grid">
                          {[
                            ["EXIF", report?.metadata?.categories?.exif?.field_count ?? report?.metadata?.exif_field_count ?? 0, afterReport?.metadata?.categories?.exif?.field_count ?? afterReport?.metadata?.exif_field_count ?? 0],
                            ["GPS", report?.metadata?.categories?.gps?.present ? 1 : 0, afterReport?.metadata?.categories?.gps?.present ? 1 : 0],
                            ["XMP", report?.metadata?.categories?.xmp?.detected_keys?.length ?? 0, afterReport?.metadata?.categories?.xmp?.detected_keys?.length ?? 0],
                            ["IPTC", report?.metadata?.categories?.iptc?.detected_keys?.length ?? 0, afterReport?.metadata?.categories?.iptc?.detected_keys?.length ?? 0]
                          ].map(([label, before, after]) => (
                            <div className="verification-metric" key={label}>
                              <span>{label}</span>
                              <strong>{before} <small>before</small> → {after} <small>after</small></strong>
                              <em className={after === 0 ? "verified-zero" : "verified-remaining"}>
                                {after === 0 ? "None detected after processing" : `${after} item(s) still detected`}
                              </em>
                            </div>
                          ))}
                        </div>
                        <p>Provenance: {afterReport.provenance.assessment}</p>
                        <p>
                          Dimensions: <strong>{afterReport.file.width} × {afterReport.file.height}</strong>
                          {" · "}Frames: <strong>{afterReport.file.frames}</strong>
                        </p>
                        {hasCredentialEvidence && (
                          <p className="helper-note">
                            Original image preserved unchanged because C2PA provenance evidence was detected. Metadata removal was not performed on this file.
                          </p>
                        )}
                      </div>

                      <div className="workflow-actions">
                        {step === 4 && (
                          <button
                            className="primary-button full-button"
                            onClick={() => setStep(5)}
                            type="button"
                          >
                            Continue to preview & download
                          </button>
                        )}

                        <button
                          className="secondary-button"
                          onClick={() => setStep(2)}
                          type="button"
                        >
                          Back to options
                        </button>
                      </div>
                    </div>
                  )}

                  {step === 5 && afterReport && cleanedUrl && (
                    <div className="report-section">
                      <div className="eyebrow">STEP 5 · PREVIEW & DOWNLOAD</div>
                      <h3>
                        {cleanedName === selectedFile.name
                          ? "Image ready to download"
                          : "Processed image ready"}
                      </h3>

                      <div className="comparison-panel">
                        <div className="comparison-item">
                          <div className="comparison-heading"><strong>Original image</strong><span>{formatBytes(selectedFile.size)}</span></div>
                          <div className="preview-frame"><img src={previewUrl} alt="Original image preview" /></div>
                        </div>
                        <div className="comparison-item">
                          <div className="comparison-heading"><strong>Cleaned image</strong><span>{formatBytes(cleanedBlob.size)}</span></div>
                          <div className="preview-frame"><img src={cleanedUrl} alt="Cleaned image preview" /></div>
                        </div>
                      </div>

                      <div className="file-panel result-preview">
                        <div className="file-information">
                          <strong>{cleanedName}</strong>

                          <p>
                            Original size: {formatBytes(selectedFile.size)}
                          </p>

                          <p>
                            Output size: {formatBytes(cleanedBlob.size)}
                          </p>

                          <p>
                            Dimensions: {afterReport.file.width} × {afterReport.file.height}
                          </p>

                          <p>Frames: {afterReport.file.frames}</p>

                          <span className={`status-pill ${hasCredentialEvidence ? "status-warning" : "status-neutral"}`}>
                            <CheckCircle2 size={14} />
                            {hasCredentialEvidence ? "Original preserved; cleaning skipped" : "Output re-inspected after cleaning"}
                          </span>

                          <button
                            className="primary-button"
                            onClick={downloadCleanedImage}
                            type="button"
                          >
                            <ArrowDownToLine size={17} />
                            Download image
                          </button>

                          <button
                            className="secondary-button"
                            onClick={() => setStep(4)}
                            type="button"
                          >
                            Back to verification
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          <input
            ref={inputRef}
            className="visually-hidden"
            type="file"
            accept=".png,.jpg,.jpeg,.gif,image/png,image/jpeg,image/gif"
            onChange={event => acceptFile(event.target.files?.[0])}
          />

          {errorMessage && (
            <div className="error-banner">
              <AlertCircle size={17} />
              {errorMessage}
            </div>
          )}
        </section>

        <footer className="privacy-note">
          <LockKeyhole size={15} />
          <span>
            Files are processed in memory and are not stored by this demo application.
          </span>
        </footer>
      </main>
    </div>
  );
}
