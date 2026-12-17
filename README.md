# AI Credential Cleaner

A React + FastAPI application for inspecting image provenance and managing ordinary privacy metadata.

## Features
- Upload PNG, JPG/JPEG, and GIF files (20 MB limit).
- Inspect EXIF fields, best-effort GPS/XMP/IPTC indicators, image dimensions, frame count, SHA-256, and possible C2PA/JUMBF provenance.
- Read C2PA manifests and display SDK validation information when available.
- Remove ordinary embedded metadata exposed through the image decoder by re-encoding supported files only when no C2PA/JUMBF markers or readable C2PA credential are detected. This strips EXIF and common ancillary metadata; XMP/IPTC discovery is best-effort and varies by file format.
- Preserve GIF frames, durations, loop count, and dimensions during the supported metadata-processing path (visual fidelity should be checked with representative GIFs).
- Re-inspect the processed output before download.

## Provenance safety behavior
This app does **not** remove C2PA Content Credentials or attempt to bypass platform AI disclosures. If C2PA/JUMBF evidence is detected, the processing endpoint returns HTTP 409 and refuses to rewrite the file. The user can still download the unchanged original and its inspection report.

A missing C2PA manifest does not prove an image is not AI-generated. Marker scanning is heuristic. Re-encoding JPEG may introduce minor compression differences. The processing path is intended for ordinary privacy metadata. PNG/JPEG/GIF outputs should be validated with representative files before production use; JPEG re-encoding can cause minor quality changes.

## Run locally (Windows)

### Backend
```powershell
cd backend
py -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### Frontend (new terminal)
```powershell
cd frontend
npm install
npm run dev
```
Open http://localhost:5173.

Vite proxies `/api` to `http://localhost:8000` in development.

## Deploy backend to Render
- Root Directory: `backend`
- Build Command: `pip install -r requirements.txt`
- Start Command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- Environment variable `CORS_ORIGINS`: exact deployed frontend origin, e.g. `https://your-app.vercel.app`

Check `https://YOUR-API.onrender.com/api/health`.

## Deploy frontend to Vercel
- Root Directory: `frontend`
- Framework: Vite
- Build Command: `npm run build`
- Output Directory: `dist`
- Environment variable `VITE_API_BASE_URL=https://YOUR-API.onrender.com`

Redeploy after setting the variable, then test upload, inspect, and (for files without detected C2PA provenance) processing and download.

Do not commit `.env`, credentials, `.venv`, `node_modules`, or build output.
