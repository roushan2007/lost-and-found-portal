# Campus Lost & Found Portal

The portal uses a FastAPI and SQLite backend with a static HTML, CSS and JavaScript frontend. Public item browsing and AI matching remain available without an account. Reporting items, uploading images and submitting claims require a user session. Claim administration and database seeding require an administrator session.

The existing purple frontend, page layouts and styles are preserved.

## Backend setup (Windows PowerShell)

From the project directory:

```powershell
cd D:\lost_and_Found\lost-and-found-portal\backend
py -3.14 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
Copy-Item .env.example .env
alembic upgrade head
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The first model-backed AI match request may download the Sentence Transformers model. The API docs are at `http://127.0.0.1:8000/docs`.

### Configuration

Edit `backend/.env` before starting the API:

- `DATABASE_URL`: SQLite database path. Relative SQLite paths resolve from `backend/`, regardless of the PowerShell working directory. The default points to the existing project-root `lost_and_found.db`; Alembic and FastAPI use the same normalized URL.
- `CORS_ORIGINS`: comma-separated exact browser origins, including scheme and port, such as `http://localhost:3000,http://127.0.0.1:3000`.
- `SESSION_TTL_MINUTES`: server-side session lifetime (default 480 minutes).
- `MATCH_MIN_SCORE`: minimum weighted AI ranking score from 0 to 100 (default 50).
- `MATCH_MIN_SEMANTIC_SIMILARITY`: independent cosine-similarity floor from 0 to 1 (default 0.40). Candidates also need opposite lost/found statuses and compatible categories. The score is a ranking signal, not a probability of a genuine match.
- For HTTPS deployments, set `APP_ENV=production`, `SESSION_COOKIE_SECURE=true`, and use a strong, unique cookie name beginning `__Host-` (the default secure name is `__Host-lf_session`). Keep `SESSION_COOKIE_SAMESITE=lax` for same-site deployments. For a frontend on a different site, configure `SESSION_COOKIE_SAMESITE=none` and HTTPS; the backend enforces secure cookies for this setting.

No password or signing secret is stored in the application configuration. Passwords use Argon2id. The browser session cookie is HttpOnly; write requests also require a CSRF token returned by login, registration or `/api/auth/me`.

### Create the first administrator

After applying migrations and before starting the service, run:

```powershell
python -m app.create_admin
```

The command prompts for the administrator name, email and password without echoing the password. It refuses to create another administrator after one exists. User registration always assigns the `user` role; roles are enforced by the backend.

### Start the frontend

In a second PowerShell window:

```powershell
cd D:\lost_and_Found\lost-and-found-portal
npm.cmd run start:frontend:dev
```

Open `http://127.0.0.1:3000`. The frontend defaults to the local Node API on port 3001. To override it for another deployment, set `window.API_BASE_URL` to the API base ending in `/api` before loading `frontend/js/api.js`. Configure that origin in backend `CORS_ORIGINS`. For cross-site production hosting, use HTTPS on both frontend and API.

## Database migrations

Alembic manages schema version `0001_auth_sessions`. Run `alembic upgrade head` from `backend/` after configuring `.env`. The migration preserves existing users, items and claims; adds the `previous_item_status` field when missing; normalizes unsupported or missing legacy roles to `user`; and creates the session table and normalized-email uniqueness index. If legacy records contain duplicate email addresses after trimming and case-folding, migration stops without deleting data; resolve those duplicates deliberately, then retry. Re-running the migration is safe. Do not use `create_all` as a production migration mechanism.

## Authentication and access

- Register at `login.html` or log in there. The browser keeps only the CSRF value in memory; session tokens are not exposed to JavaScript or local storage.
- Log out through the navigation menu; the server revokes the session.
- Public item responses omit reporter contact details. Signed-in users can view their own reports and claims through `/api/items/mine` and `/api/claims/mine`.
- Admins review claims in `admin.html`. Claim proof and claimant details are returned only to the owning claimant or an administrator.
- The admin dashboard reads live database counts from `GET /api/admin/stats`, which requires an administrator session.
- The admin seed API is protected. To seed sample records, sign in as an administrator and submit the request through the API with its CSRF token.

## Tests

From `backend/`:

```powershell
python -m pytest -q
git diff --check
```

The suite includes unit/API and isolated live-server HTTP integration coverage.

## Node backend AI matching service (migration phase)

The Node matching routes call a separate private FastAPI service. That service imports the existing `app.services.matching` implementation and keeps its `all-MiniLM-L6-v2` model cached in process memory. It does not connect to either database and has no browser CORS or interactive API documentation. The Node API sends only item IDs, titles, descriptions, categories, statuses, locations, and approval flags; it does not send contact details or claim data.

For local development, set the same random `MATCHING_SERVICE_TOKEN` (at least 32 characters) in `backend-node/.env` and `backend/matching_service_api/.env`; these local environment files must not be committed. Set `MATCHING_SERVICE_URL=http://127.0.0.1:8100` in `backend-node/.env`. The final score threshold is configured on the Node API with `MATCH_MIN_SCORE` (default `50`); the Python service uses `MATCH_MIN_SEMANTIC_SIMILARITY` (default `0.40`). Both retain the existing score semantics: a ranking signal, not an ownership probability.

Start the private Python service in one PowerShell window:

```powershell
cd D:\lost_and_Found\lost-and-found-portal\backend
.\.venv\Scripts\python.exe -m uvicorn matching_service_api.main:app --host 127.0.0.1 --port 8100
```

Start the Node API in another window from the project root:

```powershell
cd D:\lost_and_Found\lost-and-found-portal
npm.cmd run start:node-backend
```

The Python service binds to loopback by default. For separately hosted services, use a private network and HTTPS for `MATCHING_SERVICE_URL`; the Node configuration rejects non-loopback HTTP URLs. This phase does not switch the frontend away from FastAPI.
