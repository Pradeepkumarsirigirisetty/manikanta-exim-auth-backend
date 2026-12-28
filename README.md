# Secure User Authentication and Authorization System for Manikanta International Exim

A complete, modular RESTful backend built with **Node.js**, **Express.js**, **MongoDB** (**Mongoose** + **Native MongoDB Driver**), **SQLite**, **bcrypt**, **JSON Web Tokens (JWT)**, and **Node.js `fs` & Streams**.

This project is designed for a college backend demonstration (B.Tech curriculum) and future integration with the Manikanta International Exim company website.

---

## Architecture Overview

- **MongoDB (Primary User Database)** stores registered user accounts (`_id`, `name`, `email`, `passwordHash`, `role`, `createdAt`, `updatedAt`).
  - **Mongoose** handles schema definition, email normalization, validation, timestamps, and user CRUD queries.
  - **Native MongoDB Driver (`MongoClient`)** verifies database connectivity (`ping`), creates the unique index on `users.email`, and executes aggregation pipelines for admin role summaries.
- **SQLite (Activity Audit Database)** maintains relational activity logs across two tables:
  - `activity_types` (parent lookup table with `CHECK` constraints)
  - `activity_logs` (child table with `PRIMARY KEY`, `NOT NULL`, `DEFAULT`, and `FOREIGN KEY` constraints)
  - All SQL statements use parameterized `?` placeholders and `INNER JOIN` queries.
- **Node.js `fs` & Streams**:
  - `utils/fileHandler.js` uses `fs/promises` to asynchronously append and read sanitized activity logs and JSON export summaries.
  - `utils/csvStreamExporter.js` uses custom `Readable`, `Transform`, and `Writable` stream classes with `stream/promises.pipeline` to export SQLite audit records as CSV both to disk and to the HTTP response.
- **Security**:
  - Passwords are hashed with `bcrypt` (10 salt rounds) and `passwordHash` has `select: false` plus `toJSON`/`toSafeObject()` stripping.
  - Authentication uses signed JWT Bearer tokens.
  - Role-based authorization (`user` vs `admin`) restricts administrative APIs and blocks admin self-assignment during registration.
  - Passwords and JWT tokens are never logged to SQLite, local log files, CSV exports, or console logs.

---

## Project Structure

```text
manikanta-exim-auth-backend/
├── config/
│   ├── env.js                   # Loads and validates .env variables
│   ├── mongodb.js               # Mongoose + Native MongoClient connections and helpers
│   └── sqlite.js                # SQLite schema, FK constraints, seed data, Promise query helpers
├── middleware/
│   ├── authMiddleware.js        # JWT Bearer token verification
│   ├── roleMiddleware.js        # Role-based access control (authorizeRoles)
│   ├── validateMiddleware.js    # Payload, query, and ObjectId validation
│   └── errorMiddleware.js       # Safe logger, 404 handler, centralized error handler
├── models/
│   ├── userModel.js             # Mongoose User model
│   └── activityModel.js         # SQLite parameterized CRUD + JOIN operations
├── routes/
│   ├── authRoutes.js            # POST /signup, POST /login
│   ├── userRoutes.js            # GET /dashboard, GET/PATCH/DELETE /users/me
│   └── adminRoutes.js           # GET /admin/users, /admin/users/:id, /admin/audit, /admin/audit/export
├── utils/
│   ├── fileHandler.js           # Asynchronous fs/promises read/write/append helpers
│   └── csvStreamExporter.js     # Readable, Transform, Writable streams for CSV export
├── scripts/
│   ├── seedAdmin.js             # CLI script to create/promote an admin account
│   └── demoSqliteAndFs.js       # Standalone SQLite CRUD + fs + stream export demo
├── postman/
│   └── Manikanta_Exim_Auth.postman_collection.json
├── tests/
│   └── api.test.js              # Automated integration test suite (node --test)
├── .env.example
├── .gitignore
├── app.http                     # REST Client requests covering all flows
├── app.js                       # Express app configuration
├── server.js                    # Application entry point
├── package.json
└── README.md
```

---

## Installation & Environment Setup

### 1. Prerequisites
- **Node.js** v18+ (tested on Node v24.19.0)
- **npm**
- **MongoDB** (either Local MongoDB Community Server OR a free MongoDB Atlas cluster)
- **Postman** (or VS Code REST Client extension for `app.http`)

### 2. Install Dependencies
```bash
cd manikanta-exim-auth-backend
npm install
```

### 3. Configure `.env`
Copy `.env.example` to `.env` (if `.env` is not already present) and edit the values:

```bash
cp .env.example .env
```

Required variables in `.env`:
```env
PORT=5001
NODE_ENV=development
MONGODB_URI=mongodb://127.0.0.1:27017/manikanta_exim_auth
JWT_SECRET=replace_with_a_strong_random_jwt_secret_key
JWT_EXPIRES_IN=1h
SQLITE_DB_PATH=./data/activity_audit.db
EXPORT_DIR=./logs/exports
ACTIVITY_LOG_FILE=./logs/activity-events.log
```

#### Option A: Configure Local MongoDB
1. Install and start MongoDB Community Server locally:
   - **macOS (Homebrew)**:
     ```bash
     brew tap mongodb/brew
     brew install mongodb-community
     brew services start mongodb-community
     ```
   - **Windows**: Install MongoDB Community Server and start the `MongoDB` Windows service.
   - **Ubuntu/Debian**: `sudo systemctl start mongod`
2. Set in `.env`:
   ```env
   MONGODB_URI=mongodb://127.0.0.1:27017/manikanta_exim_auth
   ```

#### Option B: Configure MongoDB Atlas (Cloud)
1. Create a free M0 cluster on [MongoDB Atlas](https://www.mongodb.com/cloud/atlas).
2. Under **Database Access**, create a database user with read/write privileges.
3. Under **Network Access**, allow your IP address (or `0.0.0.0/0` for demo testing).
4. Copy the connection string (**Drivers -> Node.js**) and set it in `.env`:
   ```env
   MONGODB_URI=mongodb+srv://<username>:<password>@<cluster-url>/manikanta_exim_auth?retryWrites=true&w=majority
   ```

---

## Running the Server & Scripts

| Command | Purpose |
| :--- | :--- |
| `npm start` | Loads `.env`, connects MongoDB + SQLite, and starts the Express server |
| `npm run dev` | Starts the server with Node's `--watch` auto-reload |
| `npm run seed:admin` | Creates/updates an admin user (`admin@manikantaexim.com` / `Admin@12345`) |
| `npm run demo:sqlite` | Runs standalone demo of SQLite constraints, CRUD, JOINs, `fs`, and CSV streams |
| `npm test` | Runs automated test suite (`node --test`) |

To create a custom admin account:
```bash
ADMIN_NAME="Srikanth Admin" ADMIN_EMAIL="admin@manikantaexim.com" ADMIN_PASSWORD="StrongPassword@123" npm run seed:admin
```

---

## API Documentation

### Summary of Endpoints

| Method | Endpoint | Auth | Role | Status Codes | Purpose |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Any | `200` | Service & DB connectivity status |
| `POST` | `/signup` | Public | Any | `201, 400, 403, 409, 500` | Register a new `user` account |
| `POST` | `/login` | Public | Any | `200, 400, 401, 500` | Authenticate and generate JWT |
| `POST` | `/logout` | JWT | `user`, `admin` | `200, 401, 500` | Record user logout audit event |
| `GET` | `/dashboard` | JWT | `user`, `admin` | `200, 401, 404, 500` | Access protected user dashboard & upcoming v2 modules |
| `GET` | `/users/me` | JWT | `user`, `admin` | `200, 401, 404, 500` | Retrieve authenticated user's profile |
| `PATCH` | `/users/me` | JWT | `user`, `admin` | `200, 400, 401, 403, 404, 409, 500` | Update own `name`, `email`, or `password` |
| `DELETE` | `/users/me` | JWT | `user`, `admin` | `204, 401, 404, 500` | Delete own account |
| `GET` | `/admin/users` | JWT | `admin` | `200, 400, 401, 403, 500` | Search, filter, sort, and paginate users |
| `GET` | `/admin/users/:id` | JWT | `admin` | `200, 400, 401, 403, 404, 500` | Retrieve specific user + SQLite activity |
| `PATCH` | `/admin/users/:id` | JWT | `admin` | `200, 400, 401, 403, 404, 409, 500` | Update any user's details, role, or password |
| `DELETE` | `/admin/users/:id` | JWT | `admin` | `204, 400, 401, 403, 404, 500` | Delete a user account (excluding self) |
| `GET` | `/admin/audit` | JWT | `admin` | `200, 400, 401, 403, 500` | Retrieve joined SQLite activity logs |
| `GET` | `/admin/audit/export` | JWT | `admin` | `200, 400, 401, 403, 500` | Stream activity records as CSV |

---

### Sample Requests & Expected Responses

#### 1. `POST /signup`
**Request:**
```json
{
  "name": "Ravi Kumar",
  "email": "ravi.kumar@manikantaexim.com",
  "password": "Password@123"
}
```
**Expected Response (`201 Created`):**
```json
{
  "success": true,
  "message": "User registered successfully.",
  "user": {
    "id": "676f1a2b3c4d5e6f7a8b9c01",
    "name": "Ravi Kumar",
    "email": "ravi.kumar@manikantaexim.com",
    "role": "user",
    "createdAt": "2026-12-27T10:00:00.000Z",
    "updatedAt": "2026-12-27T10:00:00.000Z"
  }
}
```
**Error Cases:**
- Duplicate email -> `409 Conflict`: `{"success": false, "message": "An account with this email already exists."}`
- Missing/invalid fields -> `400 Bad Request`
- Passing `"role": "admin"` -> `403 Forbidden`

#### 2. `POST /login`
**Request:**
```json
{
  "email": "ravi.kumar@manikantaexim.com",
  "password": "Password@123"
}
```
**Expected Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Login successful.",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "676f1a2b3c4d5e6f7a8b9c01",
    "name": "Ravi Kumar",
    "email": "ravi.kumar@manikantaexim.com",
    "role": "user",
    "createdAt": "2026-12-27T10:00:00.000Z",
    "updatedAt": "2026-12-27T10:00:00.000Z"
  }
}
```
**Error Case (`401 Unauthorized`):**
```json
{
  "success": false,
  "message": "Invalid email or password."
}
```

#### 3. `GET /dashboard`
**Headers:** `Authorization: Bearer <userToken>`  
**Expected Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Welcome to Manikanta International Exim Dashboard.",
  "user": {
    "id": "676f1a2b3c4d5e6f7a8b9c01",
    "name": "Ravi Kumar",
    "email": "ravi.kumar@manikantaexim.com",
    "role": "user",
    "createdAt": "2026-12-27T10:00:00.000Z",
    "updatedAt": "2026-12-27T10:00:00.000Z"
  },
  "upcomingFeatures": {
    "version": "2.0",
    "modules": ["Orders Management", "Order Tracking"]
  }
}
```

#### 4. `GET /users/me`, `PATCH /users/me`, `DELETE /users/me`
- `GET /users/me` (`200 OK`): Returns `{ "success": true, "user": { ... } }`.
- `PATCH /users/me` with `{"name": "Ravi Kumar Sharma"}` (`200 OK`): Updates profile and logs `PROFILE_UPDATE`.
- `DELETE /users/me` (`204 No Content`): Deletes user document from MongoDB and logs `PROFILE_DELETE` in SQLite.

#### 5. `GET /admin/users` (Admin Only)
**Query Parameters:**
- `search`: case-insensitive match on `name` or `email`
- `role`: `user` or `admin`
- `sortBy`: `name`, `email`, `role`, `createdAt`, `updatedAt`
- `order`: `asc` or `desc`
- `page` & `limit`: pagination

**Example:** `GET /admin/users?search=ravi&role=user&sortBy=name&order=asc`

#### 6. `GET /admin/users/:id`, `PATCH /admin/users/:id`, `DELETE /admin/users/:id` (Admin Only)
- `GET /admin/users/:id`: Returns the requested user profile from MongoDB (`400` if invalid ObjectId, `404` if not found) plus their SQLite activity records.
- `PATCH /admin/users/:id`: Allows an administrator to update any user's `name`, `email`, `role` (`user`/`admin`), or `password` (prevents removing own admin role).
- `DELETE /admin/users/:id`: Allows an administrator to delete another user account (`204 No Content`).

#### 7. `GET /admin/audit` (Admin Only)
Optional query filters: `?userId=...&action=USER_LOGIN&category=AUTH&limit=50`.  
Executes an SQL `INNER JOIN` between `activity_logs` and `activity_types`.

#### 8. `GET /admin/audit/export` (Admin Only)
Streams SQLite audit rows through `ActivityReadableStream` -> `CsvActivityTransformStream` -> `CsvDualWritableStream`, returning `Content-Type: text/csv` and writing an archival CSV + JSON export summary under `logs/exports/`.

---

## Step-by-Step Demonstration Workflow (College Viva)

1. **Start Databases & Server**:
   - Ensure MongoDB is running and `.env` is configured.
   - Run `npm run seed:admin` to create the initial admin (`admin@manikantaexim.com` / `Admin@12345`).
   - Run `npm start` to launch the server on port `5001`.
2. **Import Postman Collection**:
   - Open Postman -> **Import** -> select `postman/Manikanta_Exim_Auth.postman_collection.json`.
3. **Demonstrate Registration & Security**:
   - Run **02. Signup** (`201 Created`). Show that `passwordHash` is stored in MongoDB (never returned) and `role` defaults to `user`.
   - Run **03. Duplicate Email** (`409 Conflict`), **04. Validation Error** (`400 Bad Request`), and **05. Privilege Escalation Attempt** (`403 Forbidden`).
4. **Demonstrate Login & JWT Protected Routes**:
   - Run **06. Login** (`200 OK`) and **07. Invalid Login** (`401 Unauthorized`).
   - Run **08. Dashboard without JWT** (`401 Unauthorized`), then **09. Dashboard with JWT** (`200 OK`).
5. **Demonstrate User Profile CRUD**:
   - Run **10. Get Own Profile** (`200 OK`) and **11. Update Own Profile** (`200 OK`).
6. **Demonstrate RBAC & Admin Operations**:
   - Run **12. Admin Route as Regular User** (`403 Forbidden`).
   - Run **13. Admin Login** (`200 OK`).
   - Run **14. Search/Filter/Sort Users** (`200 OK`), **15. Get User by ID** (`200 OK`), and **16. Missing User** (`404 Not Found`).
7. **Demonstrate SQLite Audit Logs, File Handling & Streams**:
   - Run **17. Admin Audit Logs** (`200 OK`) showing SQLite `INNER JOIN` results with zero passwords/tokens.
   - Run **18. Export Audit CSV** (`200 OK`) showing streamed CSV output and files generated in `logs/exports/` and `logs/activity-events.log`.
   - Optionally run `npm run demo:sqlite` to showcase SQLite FK constraints and all 4 SQLite CRUD operations (`CREATE`, `READ`, `UPDATE`, `DELETE`) in the terminal.
8. **Demonstrate Account Deletion**:
   - Run **19. Delete Own Account** (`204 No Content`).

---

## Course Syllabus Alignment (All 10 Modules)

| Module | Topic | Implementation in Project |
| :--- | :--- | :--- |
| 1 | Node.js & Express.js fundamentals | `server.js`, `app.js`, Express routers, HTTP lifecycle, graceful shutdown |
| 2 | SQLite & relational DB operations | `config/sqlite.js`, `models/activityModel.js` (PK, FK, CHECK, parameterized SQL, JOINs, CRUD) |
| 3 | RESTful API development & validation | `routes/*.js`, `middleware/validateMiddleware.js`, HTTP status codes (`200`-`500`) |
| 4 | Authentication & user management | `routes/authRoutes.js`, `routes/userRoutes.js`, `bcrypt`, `jsonwebtoken` |
| 5 | Middleware, authorization & error handling | `authMiddleware.js`, `roleMiddleware.js`, `validateMiddleware.js`, `errorMiddleware.js` |
| 6 | File handling & asynchronous operations | `utils/fileHandler.js` (`fs/promises` async `mkdir`, `appendFile`, `writeFile`, `readFile`) |
| 7 | Streams & data processing | `utils/csvStreamExporter.js` (`Readable`, `Transform`, `Writable`, `stream/promises.pipeline`) |
| 8 | MongoDB & Node.js integration | `config/mongodb.js` (both Mongoose `connect` and Native `MongoClient`, `ping`, indexes) |
| 9 | MongoDB CRUD APIs & query operations | `models/userModel.js`, `routes/userRoutes.js`, `routes/adminRoutes.js` (search, filter, sort, aggregate) |
| 10 | Secure MongoDB APIs & backend integration | `bcrypt` hashing, `select: false`, JWT + RBAC guards, regex escaping, secret sanitization |
