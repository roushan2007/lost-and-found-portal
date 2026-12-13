# 🎒 Campus Lost & Found Portal

A web-based Lost & Found platform designed to help students report, discover and recover misplaced belongings within a campus community.

The platform provides a centralized place to publish lost and found item reports, browse listings, receive AI-assisted matching suggestions and submit ownership claims.

---

## 📌 Overview

Losing personal belongings on campus can be frustrating. Traditional methods of finding lost items, such as notice boards, messaging groups and word of mouth, can make it difficult to connect the person who lost an item with the person who found it.

The **Campus Lost & Found Portal** addresses this problem through a centralized web application where students can report items, explore listings and submit claims.

The system also incorporates semantic text matching to identify potentially related lost and found reports, helping users discover possible matches beyond exact keyword searches.

## ✨ Features

### 👤 User Features
- User registration and login.
- Browse available lost and found reports.
- Search and filter item listings.
- Submit lost and found item reports.
- Upload item photographs for visual reference.
- View personal reports and submitted claims.
- Submit claims to establish ownership.
- Receive AI-assisted matching suggestions.

### 🤖 AI-Powered Matching
- Semantic similarity matching between item descriptions.
- Uses the Sentence Transformers model `all-MiniLM-L6-v2`.
- Identifies potentially related lost and found reports.
- Considers item categories and lost/found statuses.
- Uses configurable similarity and ranking thresholds.

**Note:** AI matching is text-based. Uploaded photographs are provided for visual reference and are not analysed by the AI model. Matching scores are ranking signals, not probabilities that two reports refer to the same item.

### 🛡️ Administrator Features
- Administrator authentication and role-based access.
- Review submitted ownership claims.
- Approve or reject claims.
- Manage reported item statuses.
- Access administrative dashboard statistics.
- Manage sample data through protected administrative functionality.

## 🛠️ Technology Stack

| Component | Technologies |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Main Backend | Node.js, Express.js |
| Database | Neon PostgreSQL |
| ORM | Prisma |
| AI Matching Service | Python, FastAPI |
| Machine Learning | Sentence Transformers |
| Embedding Model | all-MiniLM-L6-v2 |
| Authentication | Argon2id, server-side sessions |
| API Communication | HTTP / REST |

## 🏗️ System Architecture

The application uses a separate Python service for AI matching while the Node.js backend handles the main application logic.

```mermaid
flowchart TD
    A["Frontend<br/>HTML, CSS, JavaScript"]
    B["Node.js Backend<br/>Express.js"]
    C[("Neon PostgreSQL")]
    D["Prisma ORM"]
    E["Private Python Service<br/>FastAPI"]
    F["Sentence Transformers<br/>all-MiniLM-L6-v2"]

    A -->|"REST API Requests"| B
    B --> D
    D --> C
    B -->|"Private Matching Requests"| E
    E --> F
    F --> E
    E -->|"Matching Results"| B
    B -->|"API Responses"| A
```

### How AI Matching Works

1. A user submits a lost or found item report.
2. The Node.js backend requests matching suggestions from the Python service.
3. The Python service processes item descriptions using Sentence Transformers.
4. Semantic similarity is calculated between relevant reports.
5. Candidate matches are ranked using the matching criteria.
6. The results are returned to the Node.js backend for the application to display.

The AI service is private and communicates with the Node.js backend using authenticated requests.

## 🔐 Authentication & Security

Security is an important part of the application.

- Passwords are hashed using **Argon2id**.
- Authentication uses server-side sessions.
- Session tokens are stored in HttpOnly cookies.
- Session tokens are not exposed to browser JavaScript or local storage.
- Write operations require CSRF protection.
- Role-based authorization separates regular users from administrators.
- Public item responses do not expose reporter contact information.
- Claim details are restricted to the relevant claimant and administrators.
- The AI matching service uses private token-based authentication.

## ⚙️ Local Installation & Setup

### Prerequisites

Install the following before running the project:

- [Node.js](https://nodejs.org/)
- [Python](https://www.python.org/)
- [Git](https://git-scm.com/)
- A Neon PostgreSQL database
- Visual Studio Code (recommended)

### 1. Clone the Repository

```bash
git clone <https://github.com/roushan2007/lost-and-found-portal.git>
cd lost-and-found-portal
```

### 2. Install Node.js Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create the required environment files using the provided example files, where available.

Configure the following:

**Node.js backend**
- Database connection
- Session and authentication settings
- Frontend allowed origins
- Private AI matching service URL
- AI matching service authentication token

**Python AI matching service**
- Matching service authentication token
- AI matching configuration

Keep actual `.env` files private. Never commit database URLs, passwords, API keys or authentication tokens to GitHub.

### 4. Set Up the Python AI Service

Open a terminal in the backend directory:

```powershell
cd backend

py -3.14 -m venv .venv

.\.venv\Scripts\Activate.ps1

python -m pip install --upgrade pip

python -m pip install -r requirements.txt
```

### 5. Start the AI Matching Service

From the project root:

```powershell
cd backend
.\.venv\Scripts\python.exe -m matching_service_api.main
```

The private AI service runs locally on:

```text
http://127.0.0.1:8100
```

### 6. Start the Node.js Backend

Open another terminal in the project root:

```bash
npm run start:node-backend:dev
```

The Node.js API runs locally on:

```text
http://127.0.0.1:3001
```

Health check:

```text
http://127.0.0.1:3001/api/health
```

### 7. Start the Frontend

Open the `frontend` folder in Visual Studio Code.

1. Open `frontend/index.html`.
2. Right-click inside the editor.
3. Select **Open with Live Server**.

The frontend is available at:

```text
http://127.0.0.1:5500
```

Keep the frontend, Node.js backend and Python AI service running while testing the application.

> **Note:** Database setup and Prisma schema synchronization must be completed using the project's configured Prisma scripts and environment settings before starting the application.

## 🧪 Testing

The project has been tested across backend, frontend and AI matching components.

Previously recorded test results:

| Component | Result |
|---|---:|
| Node.js Backend | 64 passed, 0 failed, 2 skipped |
| Python Backend | 65 passed |
| Frontend | 9 passed |
| JavaScript Syntax Checks | 47 files passed |
| Build | Passed |

Additional manual testing covered:

- User registration and login.
- Session persistence and logout.
- Access control and invalid login attempts.
- Lost and found item reporting.
- Item browsing and filtering.
- Image uploads.
- AI matching suggestions.
- Claim submission and tracking.
- Administrator claim approval and rejection.
- Item status management.
- Responsive layout and keyboard accessibility.

Test results describe the recorded test runs and may change as the project develops.

## 📂 Project Structure

```text
lost-and-found-portal/
│
├── frontend/
│   ├── index.html
│   ├── login.html
│   ├── admin.html
│   ├── css/
│   └── js/
│
├── backend/
│   ├── matching_service_api/
│   ├── app/
│   ├── requirements.txt
│   └── .env.example
│
├── backend-node/
│   ├── src/
│   ├── prisma/
│   └── .env.example
│
├── package.json
└── README.md
```

*The structure above highlights the main application components; individual files and directories may vary.*

## 🚧 Limitations & Future Improvements

Potential future enhancements include:

- Email-based updates for claim status changes.
- Improved search and filtering capabilities.
- More detailed administrative analytics.
- Improved AI matching and ranking.
- Additional usability and accessibility improvements.
- Deployment for use across a wider campus community.

These are possible future improvements, not claims about existing functionality.

## 🎯 Project Objective

The primary objective of the Campus Lost & Found Portal is to make recovering misplaced belongings easier by providing students with a centralized, accessible and organized platform.

By combining conventional web technologies with semantic text matching, the project aims to improve the way lost and found information is reported, discovered and managed within a campus environment.

---

**Developed as an academic project.**
