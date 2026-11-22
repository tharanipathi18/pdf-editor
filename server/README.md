# DOOM PDF High-Fidelity Conversion Backend

This dedicated, Dockerized microservice powers 99% layout-preserving document conversion for **DOOM PDF**:
1. **PDF -> Word (`.docx`)**: Powered by `pdf2docx` (`Converter`), automatically detecting and reconstructing headers, footers, margins, tables, bold/italic styles, and embedded images.
2. **Word (`.docx`) -> PDF**: Powered by native **LibreOffice Headless** (`soffice --headless --convert-to pdf`), matching Microsoft Word layout 1:1.

---

## 🚀 1-Click Deployment Options

### Option 1: Render (Recommended — Free / Low-Cost Docker)
1. Fork or push this repository to GitHub.
2. On [Render](https://render.com), click **New +** -> **Web Service**.
3. Connect your GitHub repository.
4. Set:
   - **Root Directory**: `server`
   - **Environment**: `Docker`
   - **Instance Type**: Free or Starter
5. Click **Create Web Service**.
6. Copy your service URL (e.g. `https://doom-pdf-converter.onrender.com`).
7. In your DOOM PDF frontend (`.env` or hosting settings), set:
   ```bash
   VITE_CONVERSION_API_URL=https://doom-pdf-converter.onrender.com
   ```

---

### Option 2: Railway
1. Go to [Railway.app](https://railway.app), click **New Project** -> **Deploy from GitHub repo**.
2. Select this repository.
3. In **Settings**:
   - Set **Root Directory** to `/server`.
4. Railway will automatically detect the `Dockerfile`, build LibreOffice and Python, and generate a live HTTPS endpoint.
5. Set `VITE_CONVERSION_API_URL=https://your-railway-app.up.railway.app` in your frontend.

---

### Option 3: Hugging Face Spaces (Free Docker Space)
1. Go to [Hugging Face Spaces](https://huggingface.co/spaces) -> **Create new Space**.
2. Select **Space SDK: Docker** -> **Blank**.
3. Clone the space repository locally or upload the contents of the `server/` directory (`Dockerfile`, `app.py`, `requirements.txt`).
4. Hugging Face builds and exposes your API on port 8000 for free with 16GB RAM.

---

## 💻 Local Run with Docker

To run the conversion server locally on port 8000:

```bash
cd server
docker build -t doom-pdf-converter .
docker run -d -p 8000:8000 --name doom-converter doom-pdf-converter
```

Test the health endpoint:
```bash
curl http://localhost:8000/health
```

Then in your frontend root `.env`:
```bash
VITE_CONVERSION_API_URL=http://localhost:8000
```
