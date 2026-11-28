# UCU Student Appointment and Tele-Counselling System

A full-stack web application for Uganda Christian University (Mukono Main Campus) that enables students to book counselling appointments and conduct browser-based tele-counselling sessions.

## Tech Stack

- **Frontend**: React + Vite + TypeScript, React Router, Axios
- **Backend**: Node.js + Express, Socket.IO
- **Database**: MySQL
- **Auth**: JWT in HttpOnly cookies + bcrypt
- **Real-time**: WebRTC (audio/video) + Socket.IO signalling
- **Email**: Nodemailer

## Project Structure

```
UCU-Tele-Counselling-System/
├── frontend/        # React frontend
├── backend/         # Express backend
├── database/        # Additional SQL scripts (optional)
├── docs/
├── .env.example
└── README.md
```

## Prerequisites

- Node.js 18+
- MySQL 8+
- npm or yarn

## Setup

### 1. Clone / open the project

```bash
cd UCU-Tele-Counselling-System
```

### 2. Backend

```bash
cd backend
cp ../.env.example .env
# Edit .env with your MySQL credentials and other settings
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

Server runs on http://localhost:5000

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

Client runs on http://localhost:5173

### Testing from a phone on the local network

Browser camera and microphone access requires HTTPS outside localhost. The Vite development server can use a local certificate and proxies `/api` and `/socket.io` to the backend:

```powershell
$env:UCU_LOCAL_TLS_PFX = "C:\path\to\local-server.pfx"
$env:UCU_LOCAL_TLS_PASSPHRASE_FILE = "C:\path\to\pfx-passphrase.txt"
node .\node_modules\vite\bin\vite.js --host 192.168.1.20 --port 5174
```

Replace the example address with the computer's trusted LAN IP. In development the API binds to localhost; only the Vite frontend is exposed on the selected LAN interface. Set the backend's `CLIENT_URL` to the exact HTTPS origin (for example, `https://192.168.1.20:5174`) and restart it. Keep the PFX and passphrase private; share only the public CA certificate. Install and trust the local CA certificate on the test phone, open the HTTPS URL while the phone and computer are on the same trusted Wi-Fi, and remove that CA from the phone after testing. Do not expose this development server or its certificate through a public tunnel.

## Hosted deployment (Vercel + Render)

The root `render.yaml` configures the API on Render's free web-service plan. Free services spin down after 15 minutes without traffic, so the first request after idle can be delayed. Render's free plan blocks outbound SMTP, so email verification, appointment notifications, and reminders will not be delivered from this deployment. This is suitable only for a synthetic-data presentation; use an always-on paid service and a supported email delivery path for reliable operation. Import the GitHub repository into Render and review the service plan before creating it. Import `frontend/` as the Vercel project root; its `vercel.json` supports client-side routes.

Use a managed MySQL service for production, not a local XAMPP instance. Set the database host, port, user, password, database, and provider CA certificate (`DB_SSL_CA`) in Render's environment settings. The API uses the CA certificate to verify the TLS connection. Configure `CLIENT_URL` to the exact deployed frontend origin, and set Vercel's `VITE_API_URL` to `https://<render-service-host>/api`.

Render also needs a generated `JWT_SECRET`, `COOKIE_SECURE=true`, and the SMTP settings described above. Production authentication cookies use `SameSite=None; Secure` because the default Vercel and Render hostnames are cross-site. For browsers that restrict third-party cookies, use custom frontend/API hostnames under the same registered domain. Configure a TURN provider for reliable calls on networks that block direct peer connections.

The Render Blueprint runs `npm run db:migrate` during each build, so configure the Aiven database environment variables before deploying. The migration script is repeatable and does not create accounts. For other hosts, run `npm run db:migrate` once against the production database before enabling sign-in. Do not run `npm run db:seed` in production: it creates public, predictable demo credentials. Keep all service credentials in the hosting providers' environment settings; never commit `.env` files. Keep the GitHub repository under the project owner's account so project history and commits appear on that profile.

### Email delivery setup

For Gmail, enable Google 2-Step Verification and create an App Password. In `backend/.env`, set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_SECURE=false`, `SMTP_USER` to the sending Gmail address, and `SMTP_PASS` to its App Password. Set `EMAIL_FROM` to the same authorized address, or leave it empty to use `SMTP_USER`. Set `CLIENT_URL` to the exact frontend origin in use (including its port), then restart the server. Do not use a normal Gmail password or commit SMTP credentials.

Test provider connectivity and delivery to an inbox you control with `npm run email:test -- recipient@example.com` from the `server` directory. Gmail or the receiving provider may still place accepted messages in Spam.

## Demo Accounts (after seed)

| Role       | Email                              | Password        |
|------------|------------------------------------|-----------------|
| Admin      | admin@ucu.ac.ug                    | Admin123!       |
| Counsellor | grace.nakato@ucu.ac.ug             | Counsellor123!  |
| Student    | john.mugisha@student.ucu.ac.ug     | Student123!     |

## Current Status

Implemented workflows:

- Student, counsellor, and administrator workspaces with role-based access.
- Student counsellor discovery with name/department and support-category filters, availability lookup, 60-minute appointment requests at the selected start time, cancellation, and counsellor-approved rescheduling.
- Transactional reservation of the selected hour; unused portions of the counsellor's availability window remain available for other bookings.
- Counsellor department, office, specialization, bio, and accepting-appointments profile; availability publishing/blocking; appointment review; and completion tracking.
- Separate IT System Admin and Counsellor Manager workspaces, assigned through the Admin Department field on admin accounts.
- System Admin account management, aggregate analytics, API/database health, login-attempt auditing classified across students, counsellors, admins, and unlinked emails, account-status reports, and suspicious-login review. Appointment outcomes drill down to source records with counsellor, schedule, status, appointment timestamps, and session timestamps, but no student identity. Login attempts are retained for 180 days; review flags use five failures for one account/IP pair or ten failures across at least three accounts from one IP within 15 minutes.
- Counsellor Manager counsellor-request review, account status, professional profiles, schedules, and date-filtered counsellor performance analytics with session, duration, and appointment-outcome drill-downs. Appointment records include involved accounts, student contact details, scheduled times, statuses, and appointment/session timestamps.
- Counsellors can request accounts from the sign-in page using **Request access**. Submit one request per counsellor; an authorized Counsellor Manager must approve each request before the counsellor can sign in. Approved counsellors then publish availability before students can book them.
- Counsellor Managers can see student names and contact details in operational appointment drill-downs, but not appointment reasons, notes, or counselling content. System Admin appointment drill-downs exclude student identity.
- The seeded `admin@ucu.ac.ug` account is assigned to IT. Other unassigned admins temporarily retain legacy full access until classified. Keep at least one active IT or unassigned admin before assigning the remaining admins to Counselling.
- Admins are not publicly self-registered. An IT System Admin can open the protected `/admin-signup` page from the dashboard to create a fresh IT or Counselling admin account, or promote an existing active, email-verified account. New accounts are active immediately after IT confirms the staff member’s identity; share their initial password through a secure channel.
- Counsellor applicants must be notified through an approved staff contact channel after their request is approved; the system does not currently email approval decisions.
- Recipient-scoped real-time in-app notifications, live availability refresh, and student appointment-status refresh when a counsellor reviews a request.
- Appointment-scoped WebRTC signaling for voice-only or video sessions, with browser microphone/camera controls; both participants use the call type chosen by the first person to join. Sessions open 10 minutes before their appointment and end at the scheduled end. Media is not recorded; session metadata is stored.
- Appointment request, approval/decline, cancellation, and reschedule request/decision emails are attempted synchronously for both the student and counsellor. Confirmed appointments receive email reminders approximately 30 and 10 minutes before their start; retries target only participant addresses that have not yet received that reminder. Emails include appointment status and schedule only, never counselling reasons or notes. Delivery outcomes are recorded in `email_logs`; configure SMTP for delivery.
- Student self-registration asks only for name, email, and password, then creates an unverified student profile and sends a one-click email confirmation link. Student number and study details are not required to complete signup; students can request a replacement confirmation link from signup or login.
- JWT authentication in HttpOnly cookies and bcrypt password hashing.

Deployment and integration boundaries:

- In-app notifications appear in real time. Appointment workflow emails use the configured SMTP provider; FCM push delivery is not wired up.
- STUN is configured by default. Configure `TURN_URL`, `TURN_USERNAME`, and `TURN_CREDENTIAL` for networks that require a relay.
- Cloudflare Realtime TURN is also supported: configure `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_API_TOKEN` on the backend. The backend requests short-lived ICE credentials only when an authorized participant opens a call; never put the TURN key or API token in the frontend or commit them. `CLOUDFLARE_TURN_CREDENTIAL_TTL_SECONDS` defaults to four hours and must be no more than 48 hours. Cloudflare currently lists 1,000 GB of TURN usage free, then $0.05/GB; confirm current pricing before use. Prefer these short-lived credentials over the legacy static `TURN_USERNAME`/`TURN_CREDENTIAL`, which are exposed to authorized browsers when a call starts.
- Metered TURN can be configured with `METERED_TURN_DOMAIN` (the hostname shown under Developers, without `https://`) and `METERED_TURN_API_KEY` (the API key for the TURN credential). The backend requests the ICE server array only for authorized call participants; keep the API key server-side and out of the frontend and source control. Allow up to two minutes for newly created credentials to propagate.
- Local development uses HTTP on localhost. Production must terminate HTTPS/TLS 1.3 at a configured reverse proxy before exposing credentials or media workflows.
- Student email confirmation verifies control of the supplied login email, not current university enrollment; enrollment and staff-role verification require an approved UCU identity provider or authorized roster integration. Configure a real SMTP provider for delivery (Ethereal only captures preview mail); `cd backend && npm run email:test -- recipient@example.com` verifies SMTP connectivity and recipient acceptance. Use a provider-authorized `EMAIL_FROM`, or leave it unset to use `SMTP_USER`. Administrator MFA shown in design diagrams is not implemented.
- Recurring weekly availability, password recovery, and formal SUS/penetration/stress testing remain future work.
- Use only synthetic or approved test data until institutional privacy, access-control, and deployment requirements have been reviewed.

## Colour Palette

- Deep Navy: `#002147`
- Soft Gold: `#D4AF37`
- Background: `#F0F4F8`
- White: `#FFFFFF`
- Dark text: `#263238`

## Licence

Academic / research use – Uganda Christian University student project.
