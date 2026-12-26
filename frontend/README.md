# SafeSteps mobile app

An Expo app with account registration, sign-in, a profile, a dashboard, and
authenticated SOS, incident-reporting, and emergency-contact modules.

## Requirements

- Node.js LTS and npm
- Android Studio with its Android SDK and JDK for Android development builds
- The FastAPI backend running

## Install and run

From the `frontend` directory:

```powershell
npm install
npm start
```

This app uses native MapLibre, WebView, AsyncStorage, camera, video, file-system,
and sharing modules; Expo Go does not include the complete native dependency
set. Keep Metro running on port `8083` while using the development client;
without it, the client cannot load the JavaScript app and may show a blank
screen. The `start` and `android` scripts use the same fixed port so an
installed client can reconnect to Metro consistently.

Build and install the Android development client with:

```powershell
npm run android
```

For a USB-connected phone, run `adb reverse tcp:8083 tcp:8083` before starting
Metro. If the development client is already open, reopen it after Metro starts.

## Backend connection

The Home screen calls `GET /health`, which runs a database query and reports
the actual database connection status. Authentication uses `POST /auth/register`,
`POST /auth/login`, and `GET /auth/me`. Access tokens are kept in Expo Secure
Store and removed on sign-out. Tokens expire after the configured server
timeout; password recovery is not configured.

Copy `.env.example` to `.env` and set `EXPO_PUBLIC_API_URL` to the backend
origin without a trailing path. For a physical phone, use the development
computer's reachable LAN IP address (not `localhost`). For example:

```env
EXPO_PUBLIC_API_URL=http://192.168.1.20:8000
```

Replace the example IP with your computer's actual local IP. For an Android
emulator, use `http://10.0.2.2:8000`; `localhost` is appropriate only when the
app and backend run on the same computer. Restart Expo after changing `.env`.
Run the backend so it listens on the network interface (for example,
`uvicorn app.main:app --host 0.0.0.0 --port 8000` from the backend directory);
allow the port through the local firewall if prompted.

For local Android development, the native network security configuration allows
HTTP only to the backend host listed in `frontend\.env`; all other hosts remain
HTTPS-only. If the backend host changes, update the `<domain>` in
`android\app\src\main\res\xml\network_security_config.xml`, restart Expo, and
rebuild and reinstall the Android app. Use HTTPS for production deployments.

### Backend setup and Phase 1 checks (PowerShell)

From the project root, install the backend dependencies and start FastAPI:

```powershell
Set-Location .\backend
.\.venv\Scripts\python.exe -m pip install -r .\requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

`backend\.env` must contain a `DATABASE_URL` pointing to the
`womens_security` database and a private `JWT_SECRET_KEY` of at least 32
characters. If the key is missing, generate it locally from the backend
directory (do not share or commit it):

```powershell
$secret = & .\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_urlsafe(48))"
Add-Content .\.env "JWT_SECRET_KEY=$secret"
Remove-Variable secret
```

On startup, SQLAlchemy creates the current model tables if they do not exist.
Check the database-backed health response from another PowerShell window:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health
```

The authentication endpoints are documented at `http://127.0.0.1:8000/docs`.
Use `POST /auth/register`, `POST /auth/login`, and the returned bearer token
with `GET /auth/me` to verify account creation, sign-in, and the protected
profile. Sign-out deletes the token from Secure Store on the device; this
stateless access token then expires after 60 minutes by default.

For an Android emulator, set `EXPO_PUBLIC_API_URL=http://10.0.2.2:8000` in
`frontend\.env`. For a physical phone, set it to the development computer's
reachable LAN address (for example, `http://192.168.1.20:8000`). Restart Expo
after changing this setting.

For a USB-connected Android phone, `frontend\.env` can use
`EXPO_PUBLIC_API_URL=http://127.0.0.1:8000`. Forward both the backend and Expo
development-server ports from the phone to the computer:

```powershell
adb reverse tcp:8000 tcp:8000
adb reverse tcp:8081 tcp:8081
npx expo start --dev-client --localhost
```

The backend must be running on the computer's port 8000. Rebuild and reinstall
the Android development client after adding or changing native Expo modules.
The Safety Map requests foreground location while open; SOS requests location
only after the user completes the three-second activation hold.

```powershell
npx expo run:android
```

### Safety modules and backend behavior

The authenticated safety API routes are:

- `POST /sos/alerts` — requires `client_request_id`, `latitude`, and
  `longitude`; `accuracy_meters` is optional. The server records the alert
  against the signed-in user and snapshots the current emergency contacts.
  Reusing the same request ID for that user returns the existing record.
  Recording an alert does **not** notify contacts, send SMS, or contact
  emergency services.
- `POST /incidents` — requires `incident_type`, `description`, and ISO 8601
  `occurred_at`; `latitude` and `longitude` may be supplied together.
- `GET /emergency-contacts`, `POST /emergency-contacts`,
  `PUT /emergency-contacts/{id}`, and `DELETE /emergency-contacts/{id}` —
  authenticated contact management, limited to three validated Indian mobile
  numbers per account.
- `GET /officer/portal` — checks the server-side `officer_access` authorization
  table. It returns `403` for accounts that have not been granted officer
  access. There is intentionally no self-service role-grant API.
- `POST /officer/login` — verifies the officer account password and active
  officer grant before issuing an access token.
- `POST /officer/sos/{alert_id}/evidence` — accepts one MP4 for an SOS alert
  owned by the authenticated user. The API validates the MP4 container header,
  enforces a 50 MB limit, encrypts the file at rest, and returns stored status
  only after both encrypted file and PostgreSQL metadata are committed.
- `GET /officer/evidence` and `/officer/evidence/{id}/content`,
  `DELETE /officer/evidence/{id}` — require active server-side officer
  authorization on every request. Searches support evidence ID, event date,
  and stored/deleted status. Content access and deletion are audited. Deleted
  files are removed from private storage while a metadata/audit tombstone is
  retained.

### Officer setup, encryption, and migration

Evidence is stored as authenticated Fernet-encrypted files under the backend's
private evidence directory; only encrypted media is written there. PostgreSQL
stores evidence metadata, hashes, status, and officer access/deletion audit
events. Keep this directory on persistent private storage, back it up securely,
and preserve `EVIDENCE_ENCRYPTION_KEY` across deployments and backups. Losing
the key makes stored evidence unrecoverable. Do not expose this directory via a
static web server. In production, set `ENVIRONMENT=production`, use HTTPS from
the device through the reverse proxy to the API, restrict filesystem access
and encrypt the storage volume/backups. The API also encrypts evidence at rest;
the encryption key is a server secret, never an Expo public variable.

Add these backend settings to `backend\.env` (generate a fresh key locally;
never commit it or copy it into frontend configuration):

```env
ENVIRONMENT=development
EVIDENCE_STORAGE_DIR=./private_evidence
EVIDENCE_ENCRYPTION_KEY=<Fernet key generated with the command below>
```

Generate the Fernet key without printing it to the terminal or command history:

```powershell
Set-Location .\backend
.\.venv\Scripts\python.exe -c "from pathlib import Path; from cryptography.fernet import Fernet; p=Path('.env'); s=p.read_text() if p.exists() else ''; assert 'EVIDENCE_ENCRYPTION_KEY=' not in s; p.write_text(s + ('' if not s or s.endswith('\n') else '\n') + 'EVIDENCE_ENCRYPTION_KEY=' + Fernet.generate_key().decode() + '\n')"
```

For an existing database, apply the additive migration before deployment if
the database role cannot create tables:

```powershell
psql -h <database-host> -U <database-user> -d womens_security -f .\backend\migrations\001_officer_evidence.sql
```

Apply the SOS optional-location migration to existing PostgreSQL databases:

```powershell
psql -h <database-host> -U <database-user> -d womens_security -f .\backend\migrations\002_allow_sos_without_location.sql
```

The existing application startup also uses SQLAlchemy `create_all` to create
missing model tables; it does not alter existing columns. Migration 001
idempotently creates the evidence metadata and audit tables. Migration 002
allows SOS alerts to be recorded when location is unavailable.

Provision the officer account once from the backend directory. Password entry
is hidden and never passed as a command-line argument or logged. Enter the
officer password at the prompt; repeated runs do not duplicate or reset an
active officer account. Existing accounts are not promoted unless explicitly
reviewed and provisioned with `--grant-existing-user`.
The default account identity is Indian Rescue Commander
(`indianrescuecommander@gmail.com`); the display name is not a secret, and the
password is stored only as a salted hash.

```powershell
Set-Location .\backend
.\.venv\Scripts\python.exe -m scripts.provision_officer
```

Install development test dependencies with
`.\.venv\Scripts\python.exe -m pip install -r .\requirements-dev.txt`.

The SOS page includes an explicit opt-in toggle. After consent and Android
camera/microphone permissions are granted, that preference is saved on the
device; each subsequent confirmed SOS automatically opens a visible camera
preview and records one 10-second video with audio until the user turns the
preference off. Permission denial or revocation does not disable SOS. Evidence
upload status is separate from SOS acceptance. A failed upload can be retried
from the screen; its retry reference is stored locally, but Android may remove
the temporary video before a retry. Only server-confirmed uploads are marked
Stored. Evidence saved by the server remains available in the authorized
Officer Evidence Portal until an authorized officer deletes it. Rebuilding the
Android development app is required after adding camera/video native modules
or changing permissions.

The backend creates the new safety tables on startup. The chatbot currently
provides clearly labeled local general guidance, not an AI service. The Safety
Map displays OpenStreetMap tiles through Leaflet in `react-native-webview`,
uses Nominatim for place suggestions, OSRM for driving routes, and Overpass for
public places along a route. These public services require an internet
connection and may be rate-limited or incomplete; listed places are not
verified safe.

While the Safety Map is open during a locally active SOS session, it can watch
foreground GPS and store updates on the device. It does not send live location
to the backend or contacts, and it does not track in the background. The
backend has no live-location update or SOS-cancellation endpoint. An SOS record
is not an emergency dispatch system; users needing immediate help should call
local emergency services directly.

The SOS screen requires a three-second press-and-hold; releasing early cancels.
Afterward, it requests foreground location at balanced accuracy and submits
coordinates and available accuracy through the authenticated endpoint. If
location permission is denied or GPS times out, the alert is still submitted
with no coordinates and the screen reports that location was unavailable.
The endpoint does not accept a client timestamp; the server records receipt
time. A successful response means only that SafeSteps recorded the alert; it
does not contact emergency services. Dismissing the SOS screen does not cancel
the recorded alert. Voice SOS is an optional foreground trigger: exact phrase
recognition runs only while the SOS screen is open and the app is active. The
side-key control is a simulator, not hardware button detection. SOS evidence
recording is enabled by default unless the user opts out, and only starts after
the backend confirms the alert. Authorized officers use the separate Officer
Evidence Portal; every evidence list, playback, download, and deletion request
is checked against server-side officer access.

Voice SOS defaults to “Help me, activate SOS.” The saved phrase must contain at
least three words, and activation requires an exact final transcript with
confidence of at least 0.72. Similar or incomplete phrases are ignored. Android
speech services may require network access; voice recognition does not run in
the background or on the lock screen. There is no SMS provider configured in
this backend: SOS alerts are stored and emergency contacts are snapshotted, but
the API explicitly reports that contacts and emergency services have not been
notified.

The Android debug manifest allows cleartext HTTP for local development only.
Use HTTPS for production API traffic. To inspect startup errors from the
connected device:

```powershell
adb logcat -c
adb shell monkey -p com.anonymous.womenssecurity 1
Start-Sleep -Seconds 5
adb logcat -d -v time | Select-String 'ReactNativeJS|AndroidRuntime|FATAL EXCEPTION|Expo'
```
