# Campus Lost & Found Portal

An AI-Powered Lost & Found Portal for College Campuses — a web application that enables students, faculty, and campus security to report, search, match, and claim lost or found items.

---

## 📁 Project Structure

```text
lost-and-found/
│
├── frontend/
│   ├── index.html         # Main portal dashboard (search, report, AI match, claims)
│   ├── login.html         # User and Administrator authentication page
│   ├── admin.html         # Moderation & claims management panel
│   ├── css/
│   │   └── style.css      # Responsive styles with Light & Dark mode support
│   └── js/
│       ├── app.js         # Core UI interactions, theme toggle, item rendering
│       ├── auth.js        # Authentication helpers, session handling & route guards
│       └── api.js         # Centralized API service connecting frontend to FastAPI
│
├── backend/
│   ├── app/
│   │   ├── main.py        # FastAPI application entry point, CORS & startup seed
│   │   ├── database.py    # SQLAlchemy database configuration and session manager
│   │   ├── models.py      # ORM models (User, Item, Claim)
│   │   ├── routes/
│   │   │   ├── __init__.py
│   │   │   ├── auth.py    # Authentication routes (login, register, profile)
│   │   │   ├── items.py   # Item CRUD, image upload, smart matching, and claims
│   │   │   └── admin.py   # Admin statistics, claims review, and item moderation
│   │   └── services/
│   │       ├── __init__.py
│   │       └── matching_service.py # AI similarity score algorithm between lost & found items
│   ├── uploads/           # Uploaded item images storage
│   ├── .env               # Environment configuration
│   └── requirements.txt   # Backend Python dependencies
│
├── .gitignore             # Git ignore patterns for Python, uploads, node, and env
└── README.md              # Project documentation and setup instructions
```

---

## 🚀 Features

- **Smart Item Matching (AI Service)**: Automatically calculates confidence similarity scores between lost reports and found items based on categories, titles, locations, and descriptions.
- **Reporting Workflow**: Students can report lost or found items with title, category, campus location, date, contact info, and image upload.
- **Verification & Claims**: Owners can submit detailed proof of ownership (distinct marks, serial numbers, wallpapers).
- **Admin Moderation Portal**: Campus administrators can review pending claims, approve/reject them, and track campus statistics.
- **Modern UI with Light / Dark Theme**: Clean UI with responsive layout, status tags, and theme persistence.

---

## 🛠️ Getting Started

### 1. Prerequisites
- Python 3.8+
- Modern Web Browser (Chrome, Firefox, Edge, Safari)

### 2. Backend Setup
1. Open a terminal in the `backend/` directory:
   ```bash
   cd backend
   ```
2. Create and activate a virtual environment:
   ```bash
   # On Windows
   python -m venv venv
   .\venv\Scripts\activate

   # On macOS / Linux
   python3 -m venv venv
   source venv/bin/activate
   ```
3. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```
4. Start the backend server:
   ```bash
   uvicorn app.main:app --reload --port 8000
   ```
   *The API will start at `http://127.0.0.1:8000`. Automatic OpenAPI documentation is available at `http://127.0.0.1:8000/docs`.*

---

### 3. Frontend Setup
You can serve the `frontend/` directory using any static file server (such as Python's built-in HTTP server, VS Code Live Server, or Nginx):

```bash
cd frontend
python -m http.server 3000
```
Open your browser and navigate to `http://localhost:3000` (or `http://localhost:3000/index.html`).

---

### 🔑 Demo Credentials

When the backend starts up for the first time, it automatically creates default test accounts:

| Role | Email | Password |
|---|---|---|
| **Administrator** | `admin@campus.edu` | `admin123` |
| **Student** | `student@campus.edu` | `student123` |

---

## 📄 License
MIT License.
