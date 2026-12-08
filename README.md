# AI-Enhanced Collaborative Digital Asset Management Platform

A web-based platform for managing digital assets with AI-assisted tagging, version control, and role-based access control.

## Features

- User authentication (JWT-based)
- Role-based access control (System Administrator, Workspace Owner, Workspace Manager, Collaborator, User)
- Asset upload/download with validation for images, audio, 3D models, scripts, and data files
- AI-powered auto-tagging:
  - Image tagging using CLIP
  - Text tagging using KeyBERT
  - Audio classification using YAMNet and transcription via Whisper
  - 3D model metadata extraction
- Advanced search and filtering by filename, metadata, tags, type, date, creator
- Version management with change logs
- Collaboration through comments and replies
- Dashboard with analytics and recent activity
- RESTful API with Swagger/OpenAPI documentation
- Dockerized deployment with PostgreSQL, MinIO, and Redis

## Extensible CLIP vocabulary

Visual tagging uses the existing `openai/clip-vit-base-patch32` checkpoint with a versioned core vocabulary and explicitly approved workspace concepts. The initial vocabulary contains 93 image concepts, including 67 concepts usable with geometry-based 3D previews. The worker no longer reads `ai-service/tags.py`.

In an asset's **AI enrichment** panel, open **Visual vocabulary** to approve a visible concept such as `katana`. Workspace Owners and Managers can select its applicable asset types and remove unused custom concepts. Use **Regenerate tags**, then **Refresh results**, to apply the current vocabulary to an existing asset.

See [the vocabulary implementation and deployment notes](docs/clip-vocabulary.md) and [the Chapter 2 manual editing guide](docs/chapter2-clip-vocabulary-notes.md).

## Architecture

The system follows a microservices-inspired architecture:

- **Frontend**: React.js with React Router and Axios
- **Backend**: Node.js with Express.js, JWT authentication, Sequelize ORM
- **AI Service**: Python FastAPI with ML models (CLIP, KeyBERT, YAMNet, Whisper)
- **Database**: PostgreSQL for relational data
- **Object Storage**: MinIO S3-compatible storage for binary assets
- **Caching/Queue**: Redis for job queuing
- **Communication**: REST APIs over HTTP/HTTPS

## Prerequisites

- Node.js 24.22.1 LTS or a newer patched Node.js 24 release (see `.nvmrc`)
- Python (v3.11+)
- Docker and Docker Compose (optional for containerized setup)
- Git

Node.js versions for local development, Docker builds, and CI are aligned. See
[the Node.js runtime update notes](docs/node-runtime.md) for security updates and rebuilding existing services.

## Setup

### 1. Clone the repository

`ash
git clone <repository-url>
cd AssetManagementSystem
`

### 2. Environment Setup

Copy the example environment file and configure it:

`ash
cp .env.example .env
# Edit .env to set your secrets and configuration
`

### 3. Install Dependencies

#### Backend

For local Excel workbook uploads, install `openpyxl==3.1.5` and `defusedxml==0.7.1` in the backend Python environment. Set `WORKBOOK_PYTHON` to that interpreter if needed. The backend Docker image includes both packages.

`ash
cd backend
npm install
`

#### AI Service
`ash
cd ../ai-service
pip install -r requirements.txt
`

#### Frontend
`ash
cd ../frontend
npm install
`

### 4. Start the Services

#### Option A: Using Docker Compose (recommended for development)
`ash
cd ..
docker-compose up --build
`

#### Option B: Manual Start
1. Start the backend:
   `ash
   cd backend
   npm start
   `
2. Start the AI service:
   `ash
   cd ../ai-service
   uvicorn app.main:app --reload
   `
3. Start the frontend:
   `ash
   cd ../frontend
   npm start
   `

### 5. Access the Application

- Frontend: http://localhost:3000
- Backend API: http://localhost:3000/api
- API Documentation: http://localhost:3000/api-docs
- AI Service: http://localhost:8000

## API Documentation

Once the backend is running, visit http://localhost:3000/api-docs to view the interactive Swagger UI with all available endpoints.

## Usage

Text assets support TXT, Markdown, JSON, XML, CSV, TSV, YAML, C#, JavaScript and GDScript. See [text asset formats and limits](docs/text-assets.md).

Static TTF and OTF fonts have protected sample previews. Static PNGs can opt into single-clip grid playback and representative-frame CLIP suggestions. See [fonts and PNG sprite sheets](docs/font-sprite-assets.md).

Standard RGB PSD assets preserve the original and expose protected saved-composite previews and read-only layer lists. See [PSD source artwork](docs/psd-assets.md).

Video assets support H.264/AAC-LC MP4 and MOV, and VP8/VP9 WebM uploads (optional
Opus/Vorbis audio for WebM; 100 MiB, 180 seconds, 1080p in either orientation), protected current/history playback and sampled-frame
CLIP suggestions. Suggestions require Owner/original-uploader Manager review
before becoming searchable tags. See [video setup and validation](docs/video-assets.md)
for codec limits, migration, deployment, permissions and remaining evaluation work.
See [expanded media formats](docs/expanded-media-formats.md) for WebP, TIFF, AAC M4A and MOV limits and AI behavior.

1. Register a new account or log in with existing credentials.
2. Upload assets through the interface.
3. View AI-generated tags and edit them as needed.
4. Organize assets with folders/categories (if implemented).
5. Collaborate by leaving comments on assets.
6. View version history and revert to previous versions if needed.
7. Use the search bar to find assets quickly.

## Contributing

1. Fork the repository
2. Create a feature branch (git checkout -b feature/amazing-feature)
3. Commit your changes (git commit -m 'Add amazing feature')
4. Push to the branch (git push origin feature/amazing-feature)
5. Open a Pull Request

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
