# Aether | AI-Enhanced Collaborative Digital Asset Management Platform

Aether helps independent game developers organise, find and review game assets in shared workspaces. It keeps file versions, comments and activity history together. Members review AI suggestions before adding them to the repository.

## Run locally with Docker Compose

Install Docker Desktop with Linux containers or Docker Engine with the Compose v2 plugin. Start Docker before continuing. The first build downloads several gigabytes of dependencies and model files. Allow extra disk space for the images and build cache, and keep the internet connection available during the first worker startup.

The default configuration uses host ports 80, 3000, 5432, 9000 and 9001. Use a local development machine. The Compose file includes development credentials and publishes database and storage ports.

### 1. Get the source

[Download the main branch as a ZIP](https://github.com/forplay200/AssetManagementSystem/archive/refs/heads/main.zip) and open the extracted folder containing `docker-compose.yml`, or run the following commands.

```sh
git clone https://github.com/forplay200/AssetManagementSystem.git
cd AssetManagementSystem
```

### 2. Configure a fresh installation

In the project root, copy `.env.example` to `.env` once. Keep any existing configuration if you are updating an installation.

**PowerShell**

```powershell
Copy-Item .env.example .env
```

**macOS or Linux**

```sh
cp .env.example .env
```

Edit the following entries in the root `.env` file before starting the containers.

| Setting | Local configuration |
| --- | --- |
| `JWT_SECRET` | Replace the example value with a unique random secret of at least 32 bytes. Keep it private. |
| `ASSET_GOVERNANCE_ENABLED` | Set to `true` on a new installation to enable editing sessions, the recycle bin and workspace audit features. |
| `ASSET_PURGE_ENABLED` | Leave at `false` to keep automatic permanent cleanup off during evaluation. |
| `CORS_ORIGINS` | Keep `http://localhost` for the default frontend. |

### 3. Build and start the application

```sh
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

Compose builds the React frontend, Express backend, FastAPI service and Python worker. It also starts PostgreSQL, Redis and MinIO. No separate host installation of Node.js, Python or FFmpeg is needed for this setup.

| Resource | Local URL |
| --- | --- |
| Aether web application | [http://localhost](http://localhost) |
| Backend health check | [http://localhost:3000/api/health](http://localhost:3000/api/health) |
| Swagger API documentation | [http://localhost:3000/api-docs](http://localhost:3000/api-docs) |

The AI service listens on port 8000 inside the Compose network. The worker processes queued jobs separately. Check that the health response reports `ok` for PostgreSQL, Redis and MinIO and `online` for the AI worker. Model loading can take longer than web startup.

### 4. Verify the first upload

1. Open [Aether](http://localhost), register an account and sign in. A fresh database has no demonstration assets.
2. Create a workspace to become its Workspace Owner.
3. Upload a small English text file with several descriptive sentences. Open the asset and check its preview.
4. Check **AI enrichment** after processing finishes. Review any suggestions before accepting them.
5. Search for the file by name and open it from the results.

If startup or processing stalls, inspect the service logs.

```sh
docker compose logs --tail=100 backend ai-service ai-worker
```

Stop the application with `docker compose down`. The named database and object storage volumes persist. Run `docker compose up -d` to start it again.

## Workspace features

- **Access and collaboration.** Workspace Owners manage membership and roles. Managers can edit assets they uploaded. Collaborators can preview assets and comment. System Administrators manage platform accounts and monitor services separately.
- **Organisation and retrieval.** Organise assets in folders and search by name, metadata, tags, file type, upload date or creator. Search suggestions help complete queries.
- **Version history.** Start an editing session to replace a file, review older versions or restore a previous version. Other members can see who is editing. The recycle bin supports recovery of deleted assets, and the audit log records workspace actions.
- **AI suggestions.** Aether uses CLIP for visual suggestions, KeyBERT for text, YAMNet for audio classification and Whisper for transcription. Video analysis samples frames. Users can review suggested tags and image naming suggestions.

### Visual vocabulary

Visual tagging uses `openai/clip-vit-base-patch32` with a versioned core vocabulary and approved workspace concepts. The initial vocabulary contains 93 image concepts, including 67 usable with geometry-based 3D previews.

In an asset's **AI enrichment** panel, open **Visual vocabulary** to approve a concept such as `katana`. Workspace Owners and Managers can select applicable asset types and remove unused custom concepts. Use **Regenerate tags**, then **Refresh results**, to apply the current vocabulary to an existing asset.

### Selected file formats and limits

- Text assets include TXT, Markdown, JSON, XML, CSV, TSV, YAML, C#, JavaScript and GDScript. Excel workbook previews support `.xlsx`.
- Static TTF and OTF fonts have protected sample previews. PNG sprite sheets support single-clip grid playback and representative-frame suggestions.
- Supported RGB PSD files retain the original artwork and expose saved-composite previews and read-only layer lists.
- Video uploads support H.264 MP4 and MOV with optional AAC-LC audio, and VP8 or VP9 WebM with optional Opus or Vorbis audio. Limits are 100 MiB, 180 seconds and 1080p in either orientation.

## Development and tests

For frontend and backend development, use the Node.js 24 version specified in `.nvmrc`. Run the following from the project root.

```sh
cd backend
npm ci
npm test
cd ../frontend
npm ci
npm test -- --watchAll=false --runInBand
npm run build
```

Some backend integration tests require an isolated test database. See `.env.example` before enabling them. Never point these tests at a working database.

For AI tests, use Python 3.11 in a fresh virtual environment with FFmpeg and ffprobe on the system path. From the project root, run the same commands as the AI test job.

```sh
cd ai-service
python -m pip install -r requirements-test.txt
python -m pytest
```

The test dependencies include the audio, text and PDF requirements. The tests do not require model checkpoints. For the full runtime, see `Dockerfile.ai`. The service entry point is `uvicorn main:app` and the separate worker entry point is `python -u worker.py`, both relative to `ai-service/`.

For workbook uploads outside Docker, install `openpyxl==3.1.5` and `defusedxml==0.7.1` in the backend Python environment. Set `WORKBOOK_PYTHON` to that interpreter if needed.

## Contributing

Fork the repository, create a feature branch and open a pull request with the relevant test results.

## License

This project is licensed under the MIT License.
