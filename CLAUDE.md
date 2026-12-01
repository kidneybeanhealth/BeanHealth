# CLAUDE.md

This file is the source of truth for Claude Code when working in this repository.
**Update this file after every significant change, feature addition, or architectural decision.**

---

## Commands

```bash
# Development
npm run dev          # Start dev server at http://localhost:5173
npm run mobile       # Start dev server with host binding (for mobile device testing)
npm run build        # Production build (outputs to dist/)
npm run preview      # Preview production build locally

# Android (after npm run build)
npx cap sync android   # Sync web assets to Android project
# Then open android/ in Android Studio to build the APK
```

There are no automated tests (`npm test` exits with an error).

---

## Environment Variables

Copy `.env.example` to `.env`:
- `VITE_SUPABASE_URL` — Supabase project URL (required)
- `VITE_SUPABASE_ANON_KEY` — Supabase anonymous key (required)
- `VITE_GEMINI_API_KEY` — Google Gemini API key (optional, enables AI medical record analysis)

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, TypeScript, Vite (SPA) |
| Backend/DB | Supabase (PostgreSQL + Auth + Realtime + Storage) |
| Mobile | Capacitor 7 (Android, `com.beanhealth.app`) |
| AI | Google Gemini (medical record analysis, vitals extraction) |
| PDFs | jsPDF + @react-pdf/renderer |
| Charts | Recharts |
| Routing | React Router v7 |
| Styling | Tailwind CSS (dark/light mode via ThemeContext) |
| Notifications | react-hot-toast |
| Icons | Lucide React + custom SVG icon components |
| Email | @emailjs/browser |
| Image Cropping | react-easy-crop |
| Printing | react-to-print |

---

## User Roles & Routing

Four roles with separate dashboards:

| Role | Route | Dashboard Component | Auth Guard |
|------|-------|-------------------|-----------|
| `patient` | `/patient/*` | `PatientDashboard.tsx` | `ProtectedRoute` |
| `doctor` | `/doctor/*` | `DoctorDashboardMain.tsx` | `ProtectedRoute` |
| `admin` | `/admin-dashboard/*` | `AdminDashboardMain.tsx` | `ProtectedRoute` |
| `enterprise` | `/enterprise-dashboard*` | `EnterpriseDashboardHome.tsx` | `ProtectedRoute` |

- Dashboard components are **lazy-loaded**; auth components are eager.
- After login, `AuthContext` auto-routes users to their role dashboard.
- Enterprise role has 3 sub-dashboards, each behind department-specific auth:
  - **Reception** — `ReceptionDashboard.tsx` + `ReceptionLogin.tsx` + `DepartmentProtectedRoute`
  - **Pharmacy** — `PharmacyDashboard.tsx` + `PharmacyLogin.tsx` + `DepartmentProtectedRoute`
  - **Doctor** — `DoctorDashboardWrapper.tsx` + `DoctorLogin.tsx` + `DoctorProtectedRoute`

---

## Project Structure

```
BeanHealth-V7/
├── src/
│   ├── App.tsx                     # Root component, router setup, deep link handler
│   ├── index.tsx                   # React entry point (loaded by index.html)
│   ├── types.ts                    # Root-level shared types
│   │
│   ├── components/                 # All component files (single source of truth)
│   │   ├── (root)                  # Core components
│   │   ├── auth/                   # 9 auth components
│   │   ├── enterprise/             # 12 enterprise modules
│   │   ├── icons/                  # 54 custom SVG icon components
│   │   ├── layout/                 # 6 layout components (Sidebar, Header, BottomNav)
│   │   ├── landing/                # LandingPage.tsx + mock.ts
│   │   ├── modals/                 # 13 modal components
│   │   ├── prescriptions/          # Hospital-specific prescription modal selector + templates
│   │   ├── ui/                     # 9 shadcn/custom UI primitives
│   │   └── common/                 # TwoStepConfirmModal
│   │
│   ├── contexts/                   # 6 context providers
│   ├── services/                   # 33 service modules (all Supabase logic)
│   ├── hooks/                      # 4 custom React hooks
│   ├── utils/                      # 11 utility modules
│   ├── lib/                        # Supabase client, types, storage
│   ├── routes/                     # index.tsx — full routing config
│   └── types/                      # 4 TypeScript type definition files
│
├── android/                        # Capacitor Android native wrapper
├── public/                         # Static assets (logos, fonts, audio, images)
├── supabase/                       # Supabase project config
├── supabase_schema.sql             # Canonical DB schema
├── sql/                            # Additional SQL migration files
├── *.sql                           # 65+ schema/migration/fix SQL files (root level)
└── docs/                           # Developer documentation
```

**Important:** `index.html` loads `src/index.tsx` → `src/App.tsx`.

**`suggestions.md` is the security and fixes backlog.** Every vulnerability or fix that is found but not done goes there, with the date it was verified and how. When one is done, move it to its Done table with the commit. As of 15 Oct 2026 it holds three **Critical** items: the public `medical-records` storage bucket, the anon-open patient vitals/intake tables, and the anon-callable `debug_doctor_login`.

**BeanHealth Connect is a second front end in the same build.** `connect.html` → `src/connect/main.tsx`, served at `connect.beanhealth.in` (host rewrite in `vercel.json`) and at `/connect` on any host. It shares only the design system and `lib/supabase.ts` — no AuthProvider, no role routing, no service worker (the `beanhealth-feedback-page-html` build plugin strips the PWA registration from `connect.html`, and the SW denylists `/connect`). Structure: `src/connect/protocol/` (pure engine + report + settings, with vitest tests — run `npx vitest run src/connect`), `src/connect/services/` (all Supabase access, through `db.ts`'s `run()` with timeouts and a `SetupRequiredError` for a missing migration), `src/connect/screens/`, `src/connect/ui/kit.tsx`. Tailwind's `content` must list `src/connect/**` and `connect.html` or Connect's classes are purged. Runbook: `docs/CONNECT.md`. All components live exclusively under `src/components/`. There is no root-level `components/` or `App.tsx` — those were stale duplicates and have been deleted.

---

## Context Providers

Provider nesting order:
```
AuthProvider → DataProvider → ThemeContext → NotificationContext → UrgentCreditsContext → App UI
```

| Context | File | Responsibility |
|---------|------|---------------|
| `AuthContext` | `contexts/AuthContext.tsx` (26 KB) | Supabase session, user profile, role, loading/isInitialized flags, onboarding & terms state |
| `DataContext` | `contexts/DataContext.tsx` (10 KB) | Patient vitals, medications, records, chat messages — loads on auth |
| `ThemeContext` | `contexts/ThemeContext.tsx` | Dark/light mode toggle |
| `NotificationContext` | `contexts/NotificationContext.tsx` (13 KB) | Real-time toast notifications for new messages |
| `UrgentCreditsContext` | `contexts/UrgentCreditsContext.tsx` (3.4 KB) | Live urgent message credit balance |
| `TenantContext` | `contexts/TenantContext.tsx` | Multi-tenant hospital config — used by `PrescriptionModalSelector` to route to hospital-specific prescription modal |

---

## Services Layer (`services/`)

All Supabase interactions go through service modules (never call Supabase directly from components).

### Core Services
| Service | Size | Responsibility |
|---------|------|---------------|
| `authService.ts` | 14 KB | User auth, profile CRUD |
| `dataService.ts` | 8 KB | Patient vitals, medications, medical records CRUD |
| `chatService.ts` | 11 KB | Messaging functionality |
| `geminiService.ts` | 30 KB | Google Gemini AI — vitals extraction, health summaries, record analysis |

### Clinical Services
| Service | Size | Responsibility |
|---------|------|---------------|
| `medicationService.ts` | 20 KB | Medication CRUD and management |
| `visitHistoryService.ts` | 18 KB | Visit records |
| `labResultsService.ts` | 14 KB | Lab test results |
| `caseDetailsService.ts` | 7 KB | Patient case details |
| `prescriptionService.ts` | 8 KB | Prescription creation and delivery |
| `visitMedicationService.ts` | 9 KB | Visit-specific medications |
| `fluidIntakeService.ts` | 6 KB | Fluid intake tracking |
| `upcomingTestsService.ts` | 7 KB | Upcoming lab tests |
| `patientLabThresholdsService.ts` | 7 KB | Lab result threshold management |

### CDS / Alert Services
| Service | Size | Responsibility |
|---------|------|---------------|
| `alertService.ts` | 8 KB | Clinical alert notifications |
| `alertVersioningService.ts` | 14 KB | Alert versioning and tracking |
| `ruleEngineService.ts` | 22 KB | Clinical Decision Support rules management |
| `ruleEvaluator.ts` | 17 KB | Rule evaluation logic |
| `customLabTypesService.ts` | 12 KB | Custom lab type definitions |

### Enterprise / Admin Services
| Service | Size | Responsibility |
|---------|------|---------------|
| `adminApiService.ts` | 11 KB | Admin-specific API calls |
| `hospitalCatalogService.ts` | — | Hospital-shared saved drugs and diagnoses catalog CRUD |
| `snapshotLogicService.ts` | 23 KB | Snapshot logic for enterprise views |
| `categorizationService.ts` | 11 KB | Patient categorization |
| `impersonationService.ts` | 8 KB | Admin impersonation of patients |
| `beanhealthIdService.ts` | — | BeanHealth ID management |
| `referralService.ts` | 7 KB | Referral system |
| `patientInvitationService.ts` | 3 KB | Patient invitations |
| `doctorNotesService.ts` | 5 KB | Doctor notes |

### Support Services
| Service | Size | Responsibility |
|---------|------|---------------|
| `onboardingService.ts` | 10 KB | User onboarding flow |
| `termsService.ts` | 6 KB | Terms and conditions |
| `storageService.ts` | 14 KB | File/image storage |
| `medicalRecordsService.ts` | 3 KB | Medical records |
| `acknowledgmentService.ts` | 5 KB | Acknowledgments |

### Hardware / Specialized Services
| Service | Size | Responsibility |
|---------|------|---------------|
| `BluetoothPrinterService.ts` | 10 KB | Bluetooth printer for enterprise queue tokens |
| `VoiceAnnouncementService.ts` | 17 KB | Voice announcements for queue system |

---

## Components Reference

### Core Patient-Facing
- `PatientDashboard.tsx` — Patient main dashboard
- `Dashboard.tsx` — Dashboard overview widget
- `Records.tsx` — Medical records display
- `Messages.tsx` — Chat/messaging
- `Notes.tsx` — Patient notes
- `Upload.tsx` — File uploads
- `MedicationCard.tsx`, `EnhancedMedicationCard.tsx`, `MedicationTimeline.tsx` — Medication display
- `FluidIntakeTracker.tsx` — Fluid intake monitoring
- `LabResultsCard.tsx`, `LabTrendGraph.tsx` — Lab results and trends
- `CKDDashboard.tsx` — Chronic Kidney Disease dashboard
- `AlertsPage.tsx`, `AlertSummaryWidget.tsx` — Clinical alerts
- `UpcomingTestsCard.tsx` — Upcoming tests

### Doctor-Facing
- `DoctorDashboardMain.tsx` — Doctor main dashboard
- `DoctorActionPanel.tsx` — Doctor actions panel
- `DoctorPatientViewRedesign.tsx` — Patient view for doctors
- `PatientProfileForDoctor.tsx` — Patient profile view
- `PatientDoctorNotes.tsx` — Doctor notes on patient
- `NephrologistScratchpad.tsx`, `NephrologistSnapshot.tsx` — Nephrology specialty views
- `NephrologistSnapshotView.tsx` — Snapshot display
- `DoctorReferralCard.tsx`, `DoctorReferralCodeCard.tsx` — Referral system

### Admin-Facing
- `AdminDashboardMain.tsx` — Admin dashboard
- `AdminLabTypesPanel.tsx` — Lab types management
- `AdminVisitEditModal.tsx` — Visit editing
- `RuleBuilder.tsx`, `RuleEngineAdmin.tsx` — CDS rule management

### Enterprise-Facing (`components/enterprise/`)
- `EnterpriseDashboardHome.tsx` — Main enterprise dashboard
- `ReceptionDashboard.tsx` (113 KB) — Reception workflow
- `TrackPatientsPage.tsx` (87 KB) — Patient tracking
- `PrescriptionPage.tsx` (58 KB) — Prescription management
- `PharmacyDashboard.tsx` — Pharmacy workflow
- `PharmacyQueueDisplay.tsx` (20 KB) — Pharmacy queue display
- `EnterpriseCKDSnapshotView.tsx` — CKD snapshots for enterprise
- `EnterpriseDoctorDashboard.tsx`, `EnterprisePharmacyDashboard.tsx` — Enterprise sub-dashboards
- `AdmittedPatientsPanel.tsx` — Shared Admitted Patients list (reception + doctor): Visit History, Prescribe/Discharge Card (doctor), **Return to Queue**, Discharge, Mark Deceased (reception), Add Patient
- `DoctorPastRecordsPanel.tsx` — Doctor-side Past Records (review filters, call log, weekly report, calendar)
- `ReceptionActivityPanels.tsx` — `WeeklyOverdueReportPanel` + `ReceptionCalendarPanel` (due-cohort funnel, per-doctor print)
- `QueuePatientMetricsPanel.tsx` — OPD metrics record/view UI (form + latest cards + table⇄chart history). Entry always writes `source='opd'`; the OPD/Patient App toggle only switches what is *displayed*, and the record form is replaced by a read-only notice when viewing Patient App
- `PastRecordsMetricsSection.tsx` — Lazy collapsible wrapper putting `QueuePatientMetricsPanel` on Past Records cards in **both** dashboards. Exports `resolvePatientDoctorSpecialty()` so Reception (which has no doctor of its own) derives the department profile from the patient's treating doctor
- **`/f/*` is served as `feedback.html`, not `index.html`** (`vercel.json`). `feedback.html` is generated at build by the `beanhealth-feedback-page-html` plugin in `vite.config.ts` from the built `index.html`: own `<title>`/description/Open Graph tags (link previews never run JS, so every SPA route previewed as the home page), and **no service-worker registration or manifest** (a one-time patient form must not download the ~11.6 MB offline app). The SW also has `navigateFallbackDenylist: [/^\/f\//]`, because a phone holding an offline copy saved before `/f/:code` existed rendered that copy, hit the `*` → `/` catch-all, and landed on the home page. Do not hand-edit a `public/feedback.html` — it is derived
- `FeedbackRegisterModal.tsx` — the same register in a window, opened by the **Patient Feedback** button in the doctor dashboard header beside Team & Audit (every doctor, not chief-only). Renders `FeedbackRegisterPanel`; it is a second entry point, not a second view
- `FeedbackRegisterPanel.tsx` — Patient Feedback register (both dashboards): period selector, stat strip, needs-attention strip, responses, by-question averages. Opens `FeedbackPosterModal.tsx`, the one QR preview + print
- `AddToQueueModal.tsx` — doctor/PA dashboard **Add Patient** (queue header): search-first, new-patient form only after a search, refuses an MR already on file. Gets its token from `queueRegistrationService.addPatientToQueue` → RPC `queue_add_patient`, the same path Reception's registration uses. **Never insert into `hospital_queues` with a client-chosen token** — go through that service
- `PastRecordsPatientCard.tsx` — **The** Past Records patient card, used by Reception and the Doctor dashboard. Role differences are props, not forks (`onDelete` is Reception-only; `metricsDoctorSpecialty` differs by caller). Also the single home of `getReviewFilterLabel` / `getReviewBadgeClass` / `formatPastDate` / `PastRecordsView`, which both panels import — they used to hold byte-identical private copies

### Prescription Modals (`components/prescriptions/`)
Multi-tenant prescription modal routing — selects the right prescription UI per hospital config.
- `PrescriptionModalSelector.tsx` — Traffic cop; reads `TenantContext` to render the correct modal
- `templates/StandardPrescriptionModal.tsx` — Generic (hospital-agnostic) prescription template
- `templates/KKCPrescriptionModal.tsx` — KKC clinic-specific prescription template

### Modals (`components/modals/`)
- `PrescriptionModal.tsx` (121 KB) — Main prescription modal
- `DischargeCardModal.tsx` — Discharge card for admitted patients (desktop A4 layout + print/PDF); shares the drug catalog and send-to-pharmacy flow with `PrescriptionModal`
- `MobileDischargeCardInput.tsx` — Mobile/tablet input surface for `DischargeCardModal` (rendered instead of the A4 layout below the mobile breakpoint)
- `DoctorTeamAuditModal.tsx` (50 KB) — Team audit
- `MobilePrescriptionInput.tsx` (39 KB) — Mobile prescription input
- `ManageDrugsModal.tsx` (22 KB) — Drug management
- `PrescriptionListModal.tsx` (19 KB) — Prescription list
- `DoctorSettingsModal.tsx` (16 KB) — Doctor settings
- `VisitHistoryModal.tsx` (13 KB) — Visit history
- `TermsAndConditionsModal.tsx` (13 KB) — T&C
- `AddPatientModal.tsx` — Add patient
- `ManageDiagnosesModal.tsx` — Diagnosis management
- `LabDrilldownModal.tsx` — Lab details
- `MedicationDrilldownModal.tsx` — Medication details
- `ProfileModal.tsx` — Profile modal

### Layout (`components/layout/`)
- `Sidebar.tsx` — Main sidebar (patient/doctor)
- `DoctorSidebar.tsx` — Doctor-specific sidebar
- `Header.tsx` — Header component
- `SimpleHeader.tsx` — Minimal header
- `MobileBottomNav.tsx` — Mobile bottom navigation
- `DoctorMobileBottomNav.tsx` — Doctor mobile nav

### Other Root-Level Components
- `PrinterSetupModal.tsx` — Bluetooth printer configuration modal with live ESC/POS preview (includes dummy MR number for layout testing)
- `ProfilePhotoUploader.tsx` — Profile photo upload with image cropping (react-easy-crop)

### Auth (`components/auth/`)
- `Auth.tsx` — Base auth component
- `AuthChooser.tsx` — Auth type selector
- `Login.tsx` — Patient login
- `AdminLogin.tsx` — Admin login
- `EnterpriseLogin.tsx` — Enterprise login
- `HospitalPatientLogin.tsx` — Hospital patient login
- `ProfileSetup.tsx`, `ProfileSetupNew.tsx` — Profile setup
- `TrialCodeVerification.tsx` — Trial code verification

---

## Hooks (`hooks/`)

| Hook | Size | Purpose |
|------|------|---------|
| `useRealTimeChatV2.ts` | 15 KB | Real-time chat with Supabase subscriptions |
| `useRealTimePatients.ts` | 10 KB | Real-time patient list updates |
| `useHospitalName.ts` | 1.1 KB | Hospital name retrieval |
| `useDocumentTitle.ts` | 496 B | Document title management |

---

## Utilities (`utils/`)

| Utility | Size | Purpose |
|---------|------|---------|
| `requestUtils.ts` | 7.1 KB | `withTimeout` — **all Supabase calls must use this** |
| `pdfGenerator.ts` | 8.2 KB | Standard prescription PDFs (jsPDF) |
| `kkcPdfGenerator.ts` | 18 KB | KKC clinic-specific PDF format |
| `tokenReceiptGenerator.ts` | 5.7 KB | Patient token receipts for enterprise queue |
| `ckdUtils.ts` | 11 KB | CKD calculations (GFR, staging, etc.) |
| `presetMedications.ts` | 14 KB | Preset medication list |
| `toastUtils.ts` | — | `showSuccessToast` / `showErrorToast` wrappers |
| `avatarUtils.ts` | — | Avatar generation |
| `tamilFontHelper.ts` | — | Tamil language font support for PDFs |
| `doctorActorSession.ts` | 2.2 KB | Doctor actor session management |
| `enterpriseCacheUtils.ts` | 4.3 KB | Enterprise caching utilities |

---

## Lib (`lib/`)

| File | Purpose |
|------|---------|
| `supabase.ts` (22 KB) | Supabase singleton client — PKCE auth, CapacitorStorage on native, 30s fetch timeout |
| `supabase.types.ts` (6.7 KB) | Database Row/Insert/Update TypeScript types |
| `CapacitorStorage.ts` | Session storage for native (Capacitor) instead of localStorage |
| `canvasUtils.ts` | Canvas/drawing utilities |
| `utils.ts` | General utilities |

---

## Types

- `types.ts` (root) — Shared app-level TypeScript types
- `src/types/index.ts` (11,706 lines) — Main type definitions including all DB types
- `src/types/alerts.ts` — Alert-related types
- `src/types/prescription.ts` — Prescription types
- `src/types/visitHistory.ts` — Visit history types

**Important:** The `User` type has both camelCase fields (app convention) and snake_case aliases (DB field names). When reading from Supabase, use snake_case; map to camelCase for app state.

---

## Database

- **Canonical schema:** `supabase_schema.sql` / `supabase/migrations/supabase_schema.sql`
- **Rule engine schema:** `rule_engine_schema.sql`
- **65+ SQL files** at root and in `supabase/migrations/` covering migrations, fixes, schema extensions
- RLS (Row-Level Security) enabled on all tables
- **Supabase project:** `https://ektevcxubbtuxnaapyam.supabase.co`

See `DATABASE.md` for setup details.

### Table Inventory

#### Core (supabase_schema.sql)
| Table | Key Columns | Notes |
|-------|-------------|-------|
| `users` | `id`, `email`, `name`, `role` (patient/doctor/admin/enterprise), `specialty`, `date_of_birth`, `condition`, `subscription_tier`, `urgent_credits`, `beanhealth_id` | Extended by CKD extension: `age`, `ckd_stage`, `comorbidities`, `baseline_weight`, `daily_fluid_target` |
| `vitals` | `patient_id`, `blood_pressure_value`, `heart_rate_value`, `temperature_value`, `glucose_value`, `weight_value`, `spo2_value`, `recorded_at` | Extended by CKD extension with weight & SpO2 |
| `medications` | `patient_id`, `name`, `dosage`, `frequency` | Basic patient medications |
| `medical_records` | `patient_id`, `date`, `type`, `summary`, `doctor`, `category`, `file_url` | Uploaded records |
| `patient_doctor_relationships` | `patient_id`, `doctor_id` | M:M link table |
| `chat_messages` | `sender_id`, `recipient_id`, `text`, `audio_url`, `is_urgent`, `timestamp` | Realtime enabled via pg_notify |

#### CKD Extension (ckd_schema_extension.sql)
| Table | Key Columns | Notes |
|-------|-------------|-------|
| `fluid_intake` | `patient_id`, `amount_ml`, `fluid_type`, `recorded_at` | Daily fluid tracking |
| `lab_results` | `patient_id`, `test_type` (creatinine/egfr/bun/potassium/hemoglobin/bicarbonate/acr), `value`, `unit`, `status`, `test_date` | Trigger `trigger_auto_update_ckd_stage` auto-updates `users.ckd_stage` on eGFR insert |
| `upcoming_tests` | `patient_id`, `test_name`, `scheduled_date`, `completed` | Scheduled lab tests |

#### Prescriptions (prescriptions_schema.sql)
| Table | Key Columns | Notes |
|-------|-------------|-------|
| `prescriptions` | `doctor_id`, `patient_id`, `medications` (JSONB array), `notes`, `status` | JSONB format: `[{name, dosage, frequency, duration, instructions, timing}]` |

#### Enterprise / Hospital
| Table | Key Columns | Notes |
|-------|-------------|-------|
| `hospital_patients` | `hospital_id`, `name`, `age`, `token_number`, `linked_user_id`, `phone`, `mr_number` | Walk-in patients; `linked_user_id → users.id` for BeanHealth ID cross-linking |
| `hospital_queues` | `hospital_id`, `patient_id`, `doctor_id`, `queue_number`, `status` (pending/in_progress/completed/cancelled) | Reception → doctor queue |
| `hospital_doctors` | `hospital_id`, `name`, `specialty` | Enterprise doctors (not in `users` table) |
| `hospital_doctor_drugs` | `doctor_id`, `name`, `dosages[]`, `default_timing` | Per-doctor saved drug list for prescription autocomplete |
| `hospital_saved_drugs` | `hospital_id`, `name`, `normalized_name`, `drug_type`, `dosages[]`, `default_timing` | Shared hospital-level drug library (visible to all doctors in same hospital) |
| `hospital_saved_diagnoses` | `hospital_id`, `name`, `normalized_name` | Shared hospital-level diagnosis library (visible to all doctors in same hospital) |
| `hospital_prescriptions` | `hospital_id`, `doctor_id`, `patient_id`, `medications` (JSONB), `queue_id` | Enterprise prescriptions (separate from standalone `prescriptions`) |
| `hospital_pharmacy_queue` | `hospital_id`, `prescription_id`, `patient_name`, `token_number`, `status` (waiting/calling/dispensed/skipped) | Pharmacy calling system; realtime enabled |
| `hospital_patient_reviews` | `hospital_id`, `patient_id`, `review_date`, `status` | Follow-up review tracking |
| `hospital_patient_followups` | `hospital_id`, `review_id`, `patient_id`, `called_at`, `call_status` (picked/not_picked/busy/not_reachable), `attended` | Call attempt log for review patients |

#### CDS / Clinical Decision Support (cds_alerts_schema.sql)
| Table | Key Columns | Notes |
|-------|-------------|-------|
| `cds_alert_definitions` | `rule_id`, `name`, `category` (renal/electrolyte/fluid/adherence/ops), `severity` (INFO/REVIEW/URGENT), `trigger_conditions` (JSONB), `is_preset` | Admin-configurable rules; 6 built-in presets |
| `cds_alert_instances` | `rule_id`, `patient_id`, `doctor_id`, `severity`, `rationale`, `acknowledged_at`, `cooldown_expiry` | Fired alerts per patient |
| `cds_alert_audit_log` | `alert_instance_id`, `action` (fired/acknowledged/suppressed/escalated/dismissed/modified/created/disabled), `actor_id` | Immutable audit trail |
| `cds_patient_alert_overrides` | `patient_id`, `rule_id`, `enabled`, `threshold_overrides` (JSONB) | Per-patient rule customization |

#### Rule Engine (rule_engine_schema.sql)
| Table | Key Columns | Notes |
|-------|-------------|-------|
| `rule_versions` | `alert_id`, `version`, `rule_json` (JSONB), `severity` (info/review/high/critical), `enabled`, `effective_from/to`, `approved_by` | Version-controlled; governance fields for high/critical approval |
| `snapshot_rule_set` | `rule_version_ids[]` | Immutable record of which rules were active during evaluation |
| `patient_snapshot` | `patient_id`, `ckd_stage`, `risk_tier` (Stable/Watch/High-risk), `action_state` (no-action/review/immediate), `abnormal_trends` (JSONB) | Append-only; never update, always insert new row |
| `alert_events` | `patient_id`, `rule_version_id`, `fired_at`, `matched_value` (JSONB), `acknowledged_at` | Immutable alert event log |
| `current_patient_snapshot` | — | Materialized view: latest snapshot per patient (refresh via `refresh_current_snapshot()`) |

#### Identity
| Feature | Details |
|---------|---------|
| `users.beanhealth_id` | Universal patient ID (format: `BH-XXXXXX`), unique across hospitals. Function: `generate_beanhealth_id()`. Links app patients to walk-in hospital patients via `hospital_patients.linked_user_id`. |

### Key Schema Extensions (file list)
- `ckd_schema_extension.sql` — CKD features, `fluid_intake`, `lab_results`, `upcoming_tests`
- `prescriptions_schema.sql` — Standalone prescription system
- `cds_alerts_schema.sql` — Clinical Decision Support alerts
- `rule_engine_schema.sql` — Versioned rule engine + patient snapshots
- `beanhealth_id_schema.sql` — Universal patient identity across hospitals
- `enterprise_reception.sql` / `enterprise_recreate_reception_v2.sql` — Hospital walk-in queue
- `004_pharmacy_queue.sql` — Pharmacy calling queue (realtime)
- `hospital_doctor_drugs_schema.sql` — Per-doctor drug library
- `sql/20260420_hospital_shared_catalog.sql` — Hospital-shared saved drugs/diagnoses tables, RLS, and backfill from doctor-scoped catalogs
- `realtime_chat_setup.sql` — Chat pg_notify triggers
- `visit_medications_schema.sql` — Visit-specific medications
- `custom_lab_types_schema.sql` — Admin-defined custom lab types
- `20260308_patient_followup_calls.sql` — Reception follow-up call tracking
- `scratchpad_schema.sql` — Nephrology scratchpad

### DB Functions
| Function | Purpose |
|----------|---------|
| `calculate_ckd_stage(egfr)` | Returns CKD stage string from eGFR value |
| `auto_update_ckd_stage()` | Trigger: auto-updates `users.ckd_stage` on eGFR lab insert |
| `generate_beanhealth_id()` | Generates unique `BH-XXXXXX` ID |
| `get_active_rule_versions()` | Returns all currently enabled, non-deprecated rule versions |
| `refresh_current_snapshot()` | Refreshes `current_patient_snapshot` materialized view |
| `update_updated_at_column()` | Generic trigger function for `updated_at` timestamps |

---

## Mobile (Android/Capacitor)

- App ID: `com.beanhealth.app`
- App Name: `BeanHealth`
- Web directory: `dist/`
- Android scheme: HTTPS
- Splash screen: 2-second duration, color `#881337`
- OAuth deep link scheme: `com.beanhealth.app://oauth-callback`
- Handled in `App.tsx` via `DeepLinkHandler` (cold start + running app)
- `npm run mobile` — serves with host binding for LAN device access
- After web changes: `npx cap sync android` → build in Android Studio

---

## Key Coding Patterns

### 1. All Supabase calls must use `withTimeout`
```typescript
import { withTimeout } from '../utils/requestUtils';
const { data, error } = await withTimeout(
  supabase.from('table').select('*'),
  10000,
  'Descriptive timeout message'
);
```

### 2. Auth-gated components check `isInitialized` first
```typescript
const { user, profile, loading, isInitialized } = useAuth();
if (!isInitialized || loading) return <Spinner />;
```

### 3. Async effects track mount state
```typescript
const isMountedRef = useRef(true);
useEffect(() => {
  return () => { isMountedRef.current = false; };
}, []);
```

### 4. Toasts
```typescript
import { showSuccessToast, showErrorToast } from '../utils/toastUtils';
showSuccessToast('Saved successfully');
showErrorToast('Something went wrong');
```

### 5. Never call Supabase directly from components
All DB interactions go through `services/`. Components call services; services call Supabase.

### 6. Dark mode
Use Tailwind `dark:` classes. Theme state comes from `ThemeContext`.

---

## Notable Features

1. **Clinical Decision Support (CDS)** — Admin-configurable rule engine (`ruleEngineService` + `ruleEvaluator`) triggers clinical alerts based on patient vitals and lab values.
2. **AI Analysis** — Gemini integration for extracting vitals and generating health summaries from uploaded medical records (`geminiService.ts`).
3. **CKD Specialization** — Dedicated CKD dashboard, GFR/staging calculations (`ckdUtils.ts`), schema, and enterprise snapshot views.
4. **Enterprise Queue System** — Reception → token generation → Pharmacy queue flow with Bluetooth printer (`BluetoothPrinterService`) and voice announcements (`VoiceAnnouncementService`).
5. **Multi-tenant Clinic Isolation** — Each enterprise clinic isolated at DB level via RLS policies. `TenantContext` also drives hospital-specific UI variants (e.g., prescription modal templates via `PrescriptionModalSelector`).
6. **Real-time** — Live chat, patient list updates, notification toasts via Supabase Realtime subscriptions.
7. **Multi-format PDF Generation** — Standard prescriptions, KKC clinic format, and queue token receipts.
8. **Referral System** — Doctor referral codes and patient invitation flows.
9. **Admin Impersonation** — Admins can view patient data as that patient via `impersonationService`.
10. **Tamil Language Support** — `tamilFontHelper.ts` for Tamil text in PDFs.

---

## Changelog
<!-- Append entries below aft er each significant change -->

| Date | Change | Files Affected |
|------|--------|---------------|
| 2026-03-11 | Initial full architecture documentation | CLAUDE.md |
| 2026-03-12 | Deleted stale root-level duplicates (components/, App.tsx) — src/ is the only source | components/, App.tsx |
| 2026-03-12 | MR number dropdown search + autofill in reception new registration | src/components/enterprise/ReceptionDashboard.tsx |
| 2026-03-12 | Drug default food timing (nil/A/F/B/F/E/S/S/C B/F) per drug in ManageDrugsModal; auto-applied in PrescriptionModal on drug select | src/components/modals/ManageDrugsModal.tsx, PrescriptionModal.tsx |
| 2026-03-12 | Past Rx button in live queue — load previous prescription pre-filled into modal, send as new queue prescription | src/components/EnterpriseDoctorDashboard.tsx |
| 2026-03-12 | Department field autocomplete in reception new registration (18 departments, 1 suggestion at a time) | src/components/enterprise/ReceptionDashboard.tsx |
| 2026-03-12 | Pushed all local changes to new branch v8 on GitHub (unrelated history to remote main) | — |
| 2026-03-16 | Fix diagnosis duplication in mobile send preview — flush `diagnosisSearchQuery` in `handleSend()` before showing preview | `src/components/modals/PrescriptionModal.tsx` |
| 2026-03-16 | Increase prescription frequency font size `text-[9px]` → `text-[11px]` for better print legibility | `src/components/modals/PrescriptionModal.tsx` |
| 2026-03-16 | Remove phone number and Instagram footer from token receipt (ESC/POS output and visual preview) | `src/utils/tokenReceiptGenerator.ts`, `src/components/PrinterPreview.tsx` |
| 2026-03-16 | Fix duplicate `=====` divider in token print preview after footer removal | `src/components/PrinterPreview.tsx` |
| 2026-03-16 | Fix MR number not printed on queue reprint — was hardcoded `undefined`, now reads `queueItem.patient.mr_number` | `src/components/enterprise/ReceptionDashboard.tsx` |
| 2026-03-16 | Add dummy MR number to printer setup sandbox preview so MR row is always visible during layout testing | `src/components/PrinterSetupModal.tsx` |
| 2026-03-17 | Add multi-dosage support for saved drugs: dosage list input in Manage Saved Drugs, persisted `dosages` array, and per-row dosage suggestion dropdown on drug selection while still allowing manual typing | `src/components/modals/PrescriptionModal.tsx`, `src/components/modals/ManageDrugsModal.tsx`, `ADD_DOSAGES_TO_DRUGS.sql` |
| 2026-03-17 | Redesign PrescriptionModal Manage Saved Drugs with explicit Type/Drug/Dosages/Default Timing fields, persist `default_timing`, and hydrate dosage suggestions even when saved drug is typed manually before clicking dosage | `src/components/modals/PrescriptionModal.tsx` |
| 2026-03-30 | Reception delete flow only removes the patient record when explicitly deleting from Past Records, keeping single-visit queue deletes intact | `src/components/enterprise/ReceptionDashboard.tsx` |
| 2026-04-03 | Add TenantContext for multi-tenant hospital config; add prescriptions/ directory with PrescriptionModalSelector + StandardPrescriptionModal + KKCPrescriptionModal templates | `src/contexts/TenantContext.tsx`, `src/components/prescriptions/` |
| 2026-04-03 | CLAUDE.md audit: corrected icon count (56→54), enterprise count (13→12), documented prescriptions/ dir, TenantContext, PrinterSetupModal, ProfilePhotoUploader, and added @emailjs/browser / react-easy-crop / react-to-print to tech stack | `CLAUDE.md` |
| 2026-04-06 | Added scalable enterprise review workflow foundation: new shared `enterpriseReviewService` for normalized past-record retrieval with review category/date filters, wired Reception Past Records to use shared service + filter chips + calendar filter, and synced review updates from pharmacy dispense using the shared review sync helper | `src/services/enterpriseReviewService.ts`, `src/components/enterprise/ReceptionDashboard.tsx`, `src/components/EnterprisePharmacyDashboard.tsx`, `CLAUDE.md` |
| 2026-04-07 | Added Past Records New Registration workflow with no token number, optional review date, MR duplicate guard, and a time-limited review_completed bucket that falls back to review-date categorization after two days | `src/components/enterprise/ReceptionDashboard.tsx`, `src/services/enterpriseReviewService.ts`, `CLAUDE.md` |
| 2026-04-07 | Fixed review filter bucketing for legacy completed rows without `completed_at`: now uses `updated_at` fallback and re-enters date-based buckets (due_today/upcoming/not_completed) instead of sticking in review_completed | `src/services/enterpriseReviewService.ts`, `CLAUDE.md` |
| 2026-04-07 | Refined review bucketing again for unresolved filter gaps: review table `next_review_date` now takes precedence over prescription date, and legacy completed rows without `completed_at` use `created_at` fallback (then `updated_at`) before aging out to date-based buckets | `src/services/enterpriseReviewService.ts`, `CLAUDE.md` |
| 2026-04-07 | Root-cause fix for Past Records filter mismatches: per-patient review selection now prioritizes active (`pending`/`rescheduled`) review rows before deriving category, instead of taking first row by `updated_at` which could select stale completed/cancelled rows | `src/services/enterpriseReviewService.ts`, `CLAUDE.md` |
| 2026-04-07 | Fixed Supabase 400 patient-load failures in Past Records filters by chunking large `patient_id in (...)` lookups for prescriptions/reviews, preventing oversized REST query URLs | `src/services/enterpriseReviewService.ts`, `CLAUDE.md` |
| 2026-04-09 | Redesigned Past Records cards to non-collapsible stacked patient detail format (name/review date, age, S/o/W/o, bold MR), removed phone/BH ID from card display, changed View Rx to open a prescription list popup before opening individual Rx, and added Call History section inside Call Log popup showing call date/status/response | `src/components/enterprise/ReceptionDashboard.tsx`, `src/services/enterpriseReviewService.ts`, `CLAUDE.md` |
| 2026-04-09 | Fixed Past Records UX regressions: opening an individual Rx now closes the intermediate View Rx popup, and search input no longer refetches on every keystroke (prevents lag and focus loss while typing) | `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |
| 2026-04-09 | Added `Over Due` and `Followup Needed` filters in Past Records; overdue now maps to past review dates, and patients with latest follow-up call status `not_picked` are prioritized into `followup_needed` category | `src/services/enterpriseReviewService.ts`, `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |
| 2026-04-09 | Added call history preview directly on Past Records patient cards (outside popup) using latest follow-up logs with date/status/response | `src/services/enterpriseReviewService.ts`, `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |
| 2026-04-09 | Refined Past Records UX: moved call history preview into card right-side action space, added strict `Due Tomorrow` filter bucket (distinct from upcoming), and added `Print List` to print filtered patient rows (name, age, S/o/W/o, MR ID, due date, last visit date) in document-friendly table format | `src/components/enterprise/ReceptionDashboard.tsx`, `src/services/enterpriseReviewService.ts`, `CLAUDE.md` |
| 2026-04-09 | Refined Past Records card ergonomics: call history now sits close to patient details in right-side panel with latest-first preview and collapsible overflow after 2 entries; Print List moved into filter context and limited to `Due Today` / `Due Tomorrow`; call log reschedule date input no longer prefilled by latest review date | `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |
| 2026-04-09 | Polished Past Records card visual layout to reduce tightness: upgraded to breathable two-panel card with clearer hierarchy, larger action targets, improved spacing, and cleaner call-history card styling while preserving existing workflow | `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |
| 2026-04-09 | Fixed Vite/Babel JSX parse break after Past Records layout refactor by rewriting the patient-card render block with clean balanced JSX structure | `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |
| 2026-04-09 | Enabled debounced Past Records search (350ms) so typing auto-fetches results without pressing Enter, while keeping manual Enter search support | `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |
| 2026-04-12 | Imported Patient-app beta from `origin/Patient-app` onto isolated integration branch: added patient app module (components/contexts/i18n/service/styles), wired `/patient-app` route and auth chooser entry, and gated hospital phone-login records by `app_access_enabled` while preserving enterprise flow and patient-identity safeguards | `src/components/patient/`, `src/contexts/LanguageContext.tsx`, `src/contexts/PatientAppContext.tsx`, `src/i18n/patientTranslations.ts`, `src/services/patientAppService.ts`, `src/styles/patient.css`, `src/routes/index.tsx`, `src/components/auth/AuthChooser.tsx`, `src/components/auth/HospitalPatientLogin.tsx`, `src/services/authService.ts`, `sql/patient_app_schema.sql`, `sql/20260331_patient_app_access.sql`, `CLAUDE.md` |
| 2026-04-12 | Added Patient App access-control toggle in Past Records for both reception and enterprise doctor dashboards, backed by shared `updatePatientAppAccess` service and surfaced in shared past-records data model (`app_access_enabled`) | `src/services/enterpriseReviewService.ts`, `src/components/enterprise/ReceptionDashboard.tsx`, `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `CLAUDE.md` |
| 2026-04-12 | Enforced Patient App access gate in MR login flow: `lookupByMRID` now fails closed unless `app_access_enabled === true`, and persisted patient-app sessions are revalidated on app load so toggled-off users are logged out | `src/services/patientAppService.ts`, `src/contexts/PatientAppContext.tsx`, `CLAUDE.md` |
| 2026-04-12 | Hardened Patient App access control for scale: added DB migration to make `patient_app_lookup_mr` authoritative with server-side `app_access_enabled` gating (`access_denied` payload), and updated frontend guard for backward-compatible rollout with legacy RPC payloads | `sql/20260412_patient_app_lookup_access_gate.sql`, `src/services/patientAppService.ts`, `CLAUDE.md` |
| 2026-04-12 | Fixed Patient App Vitals BP value box scaling on small and large screens by replacing fixed inline sizing with responsive pill styles (clamped font/padding, adaptive min-width, and compact fallback spacing) | `src/components/patient/VitalsCard.tsx`, `src/styles/patient.css`, `CLAUDE.md` |
| 2026-04-12 | Updated Auth Chooser flow: removed legacy `I'm a Patient` and `I Visited a Hospital` cards, promoted Patient App card as the patient entry path, and preserved existing Doctor + Enterprise login flows | `src/components/auth/AuthChooser.tsx`, `CLAUDE.md` |
| 2026-04-13 | Added scalable department-isolated Active Queue patient metrics architecture: new adapter-style service for queue metrics (`nephrology` profile active, non-nephrology safely unconfigured), plus collapsible SaaS-style Patient Metrics panel in doctor queue showing vitals/consumption freshness and today's values without blocking queue actions | `src/services/departmentPatientMetricsService.ts`, `src/components/EnterpriseDoctorDashboard.tsx`, `CLAUDE.md` |
| 2026-04-13 | Upgraded doctor queue metrics from single-day snapshot to date-wise timeline from each patient's last visit to today, with tablet-optimized scrollable metric table (BP/glucose/weight/fluid/salt/urine) while preserving department-isolated adapter architecture | `src/services/departmentPatientMetricsService.ts`, `src/components/EnterpriseDoctorDashboard.tsx`, `CLAUDE.md` |
| 2026-04-13 | Adjusted queue timeline behavior for testing and visibility: removed last-visit boundary and now render all stored patient-app metric dates in descending order (latest → oldest), with header copy aligned to stored-history range | `src/services/departmentPatientMetricsService.ts`, `src/components/EnterpriseDoctorDashboard.tsx`, `CLAUDE.md` |
| 2026-04-13 | Fixed Active Queue tablet misalignment by switching queue rows to a stable two-column grid with a consistent action-button matrix, and added explicit Patient App access-disabled messaging inside the metrics panel when `app_access_enabled` is false | `src/components/EnterpriseDoctorDashboard.tsx`, `CLAUDE.md` |
| 2026-04-14 | Improved Patient App entry UX for elderly users: stabilized Auth Chooser → MR login transition to prevent scroll jump while keeping keyboard focus on MR input, and redesigned identity confirmation into a compact fixed-height layout with always-visible Confirm/Decline actions (details scroll independently when needed) | `src/components/auth/AuthChooser.tsx`, `src/components/patient/PatientMRLogin.tsx`, `src/components/patient/PatientConfirmation.tsx`, `src/styles/patient.css`, `CLAUDE.md` |
| 2026-04-14 | Refined Patient App vitals card alignment for a cleaner UI feel: unified glucose/weight rows into structured control stacks with stable action slots (Save/Saved/empty), reduced layout shift, and improved input-unit spacing on mobile widths | `src/components/patient/VitalsCard.tsx`, `src/styles/patient.css`, `CLAUDE.md` |
| 2026-04-14 | Elevated Patient App to a more premium visual system without behavior changes: enhanced shell/header/nav framing, refined card depth and spacing rhythm, responsive typography and control sizing, and preserved prior elderly-friendly login/confirmation + vitals alignment patterns | `src/styles/patient.css`, `CLAUDE.md` |
| 2026-04-16 | Added Patient Admission workflow: replaced `Call In` on doctor live queue with a red `Admit` button (confirmation popup, admits without prescribing), added `Admitted Patients` tab on both doctor and reception dashboards with View Rx / Prescribe (doctor-only) / Discharge actions, backed by a new `hospital_queues` admission schema (`admission_status`, `admitted_at`, `discharged_at`) and a shared `AdmittedPatientsPanel` component driven by new service functions (`fetchAdmittedPatients`, `admitPatientFromQueue`, `dischargePatient`, `fetchPatientPrescriptions`) | `sql/20260416_patient_admission.sql`, `src/services/enterpriseReviewService.ts`, `src/components/enterprise/AdmittedPatientsPanel.tsx`, `src/components/EnterpriseDoctorDashboard.tsx`, `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |
| 2026-04-18 | Mobile UX refresh for Auth Chooser and Patient App login/confirmation flow: redesigned chooser cards/shell for stronger app-like feel, removed forced chooser-to-patient-app scroll jump and mobile autofocus-induced card shift, and added Tamil-specific confirmation typography/button layout tuning (plus shorter Tamil CTA labels) for cleaner readability on small screens | `src/components/auth/Auth.tsx`, `src/components/auth/AuthChooser.tsx`, `src/components/patient/PatientMRLogin.tsx`, `src/components/patient/PatientConfirmation.tsx`, `src/styles/patient.css`, `src/i18n/patientTranslations.ts`, `CLAUDE.md` |
| 2026-04-18 | Follow-up responsive hardening for auth/patient-app transition: made chooser typography/card sizing more adaptive for narrow screens, added route-level scroll restoration reset on patient-app entry, and vertically centered MR login card with balanced safe-area spacing (top/bottom parity) | `src/components/auth/Auth.tsx`, `src/components/auth/AuthChooser.tsx`, `src/components/patient/PatientApp.tsx`, `src/styles/patient.css`, `CLAUDE.md` |
| 2026-04-18 | Redesigned Patient App Rx open flow: tapping an Rx now opens a medication-details modal with full tablet metadata (dose/frequency/qty/food timing/time slots) and explicit `Open PDF` action, then launches `PrescriptionModal` in read-only desktop mode via new `forceDesktop` prop to avoid mobile input UI and improve responsive PDF preview alignment | `src/components/patient/PatientPrescriptions.tsx`, `src/components/modals/PrescriptionModal.tsx`, `CLAUDE.md` |
| 2026-04-18 | Fixed Patient App Rx logo source to honor linked hospital settings only: logo fetch now resolves from `hospital_profiles` using patient `hospital_id` with fallback key support (`id` then `hospital_id`) and explicitly clears stale logo state when no logo is configured, preventing cross-hospital logo leakage in patient PDF modal | `src/components/patient/PatientPrescriptions.tsx`, `CLAUDE.md` |
| 2026-04-18 | Hardened Patient App Rx logo resolution against wrong-image race/ambiguity: switched to strict linked-hospital lookup (`session.hospital.id` fallback `patient.hospital_id`) on `hospital_profiles.id` only, added async cancellation guard, and clear-on-load behavior so stale hospital logos cannot overwrite current patient PDF modal | `src/components/patient/PatientPrescriptions.tsx`, `CLAUDE.md` |
| 2026-04-18 | Hardened Patient App Rx logo rendering path for mobile PDF modal: passed logo URL through `getProxiedUrl` before injecting into `PrescriptionModal`, preventing proxy/ISP path mismatches from showing wrong/missing image while keeping enterprise modal behavior unchanged | `src/components/patient/PatientPrescriptions.tsx`, `CLAUDE.md` |
| 2026-04-18 | Updated Patient App dashboard header logo source: replaced hardcoded `/logo.png` in `pa-header-logo` with linked hospital settings logo from `hospital_profiles.avatar_url` (proxied with `getProxiedUrl`) using strict session hospital resolution and stale-state guards | `src/components/patient/PatientApp.tsx`, `CLAUDE.md` |
| 2026-04-18 | Added patient-app-only deterministic logo fallback for linked hospital ID: when `hospital_profiles.avatar_url` is empty, fetch `users.avatar_url` for the same hospital profile user ID so header and Rx PDF modal avoid default `/logo.png` while preserving strict hospital linkage and leaving enterprise flows unchanged | `src/components/patient/PatientApp.tsx`, `src/components/patient/PatientPrescriptions.tsx`, `CLAUDE.md` |
| 2026-04-18 | Switched Patient App logo source of truth to `hospital_profiles.hospital_logo` for both dashboard header and Rx PDF modal path, removing prior avatar-based fallbacks so patient flows now use hospital settings logo field explicitly (enterprise flows unchanged) | `src/components/patient/PatientApp.tsx`, `src/components/patient/PatientPrescriptions.tsx`, `CLAUDE.md` |
| 2026-04-18 | Hardened Patient App Rx logo fetch timing and key compatibility: introduced shared `resolveHospitalLogo` helper using `hospital_profiles.hospital_logo` with key fallback (`id` then `hospital_id`) and wired `Open PDF` to resolve logo immediately before opening `PrescriptionModal`, reducing fallback-to-`/logo.png` cases caused by fetch timing mismatches | `src/components/patient/PatientPrescriptions.tsx`, `CLAUDE.md` |
| 2026-04-18 | Added direct `Download PDF` behavior in `PrescriptionModal` for read-only flows (patient app): integrated `html2canvas` + `jsPDF` export pipeline and switched read-only action labels from `Print PDF` to `Download PDF` while keeping editable enterprise flows on print | `src/components/modals/PrescriptionModal.tsx`, `package.json`, `CLAUDE.md` |
| 2026-04-18 | Updated Patient App BP interaction to auto-save on confirmation: selecting BP in `BPScrollPicker` and confirming now persists immediately, removes dependence on separate BP Save button, and keeps inline saved/loading feedback in `VitalsCard` | `src/components/patient/VitalsCard.tsx`, `CLAUDE.md` |
| 2026-04-20 | Migrated enterprise saved-drug and diagnosis catalogs from doctor-scoped tables to shared hospital-scoped catalogs: added migration + RLS/backfill, introduced `hospitalCatalogService`, and rewired enterprise prescription/manage modals to read/write shared hospital data | `sql/20260420_hospital_shared_catalog.sql`, `src/services/hospitalCatalogService.ts`, `src/components/modals/ManageDrugsModal.tsx`, `src/components/modals/ManageDiagnosesModal.tsx`, `src/components/modals/PrescriptionModal.tsx`, `src/components/prescriptions/templates/StandardPrescriptionModal.tsx`, `CLAUDE.md` |
| 2026-04-24 | Added deceased-patient workflow for admitted patients with reception-side `Mark Deceased`, cancelled active upcoming reviews on deceased mark, surfaced deceased status/date in past records, expanded past-records print support to Upcoming/Over Due, and added duplicate-medication confirmation modal in enterprise prescription send flow | `sql/20260424_deceased_patient_workflow.sql`, `src/services/enterpriseReviewService.ts`, `src/components/enterprise/AdmittedPatientsPanel.tsx`, `src/components/enterprise/ReceptionDashboard.tsx`, `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `src/components/modals/PrescriptionModal.tsx`, `CLAUDE.md` |
| 2026-08-05 | Added drug reorder (↑/↓) to the discharge card on both desktop and mobile layouts | `src/components/modals/DischargeCardModal.tsx`, `src/components/modals/MobileDischargeCardInput.tsx`, `CLAUDE.md` |
| 2026-08-05 | Hardened discharge-card reorder against wrong-drug writes: `moveMed`/`removeRow` now close every index-keyed row dropdown (the row controls live inside the drug-name cell, so the outside-click handler never fired for them and an open drug list could write into the medication that swapped into that index), mobile med cards remount via a `medOrderVersion` key so card-local overlays can't outlive the old order, and focus follows the moved row so repeated arrow presses keep moving the same drug instead of swapping the neighbour back | `src/components/modals/DischargeCardModal.tsx`, `src/components/modals/MobileDischargeCardInput.tsx`, `CLAUDE.md` |
| 2026-04-24 | Added scalable patient follow-up stop workflow for tie-up hospital leakage: new continuity-status schema (`active_followup` / `transferred_out` / `inactive_lost_followup`), shared `stopPatientFollowup` service that cancels active pending/rescheduled reviews, and `Stop Follow-up` actions surfaced in both reception and doctor past-records panels with status/date badges | `sql/20260424_patient_followup_stop_workflow.sql`, `src/services/enterpriseReviewService.ts`, `src/components/enterprise/ReceptionDashboard.tsx`, `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `CLAUDE.md` |
| 2026-08-08 | Discharge cards no longer carry an OP token anywhere. A discharge card is not an OP-queue visit, but the send path stamped `selectedPatient.token_number` — the patient's token from an *earlier* visit — onto `hospital_prescriptions` and `hospital_pharmacy_queue`, so the public pharmacy display board showed it AND `announceTokenFormatted` read it aloud, calling whoever actually held that number today. Now null at every write (RPC `p_token_number`, both prescription inserts, queue insert/update, all three resend writes) following the existing dialysis precedent; `PharmacyQueueDisplay` additionally resolves document type from the linked prescription so legacy rows are blanked and never announced (announce key moved from token to row id); pharmacy `handleCallPatient`/`handleAddToQueue` stop re-propagating it; and every discharge-card display surface drops the `\|\| patient.token_number` fallback that resurrected it (both DC modal identity banners, the mobile DC header badge, pharmacy detail modal + print pass-through, doctor View Rx / History / Edit-&-Resend props, `VisitJourneyModal`). Also fixed a related sticky-state bug: `showDischargeCardModal` was never reset after a successful send, so the next prescription was tagged `documentType: 'discharge_card'` with `queue_id: null` | `src/components/EnterpriseDoctorDashboard.tsx`, `src/components/EnterprisePharmacyDashboard.tsx`, `src/components/enterprise/PharmacyQueueDisplay.tsx`, `src/components/modals/DischargeCardModal.tsx`, `src/components/modals/MobileDischargeCardInput.tsx`, `src/components/modals/VisitJourneyModal.tsx`, `CLAUDE.md` |
| 2026-08-08 | **Return to Queue** — a patient admitted from the live queue who then asks to come another day can now be put back. New `returnAdmissionToQueue()` clears `admission_status`/`admitted_at`/`discharged_at`/`preparing_by` and sets `status='pending'`, so the row re-enters the doctor's queue holding its **original token** — no new token, nothing deleted. Eligibility lives in one exported rule, `getAdmissionReturnEligibility()`, used by both the button and the write: the admission must still be open, must have a `doctor_id` (a Reception direct-admit has none, so there is no queue to return to), and both `admitted_at` **and** `created_at` must be today. The `created_at` check is the non-obvious one — the live queue filters `created_at >= today`, so restoring an older row would leave it `pending` yet invisible in all three views (queue, History, Admitted) — a silent orphan. Re-validated server-side against the stored row, since another device may have discharged the patient while the panel sat open. Ineligible rows show a disabled button carrying the reason. `AdmittedPatientRecord` gained `createdAt` + `queueTokenNumber` (the row's own token, never the patient's stale stored one) | `src/services/enterpriseReviewService.ts`, `src/components/enterprise/AdmittedPatientsPanel.tsx`, `src/components/EnterpriseDoctorDashboard.tsx`, `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |
| 2026-08-08 | **OPD patient metrics in Past Records** — the metrics a doctor records in the live queue were unreachable once the patient left it. New shared `PastRecordsMetricsSection` puts the same record/view panel on Past Records cards in **both** the reception and doctor dashboards (one component, so this surface can't drift the way the surrounding cards did). Fetch is lazy per patient — Past Records pages 50 at a time and pulling full histories for rows nobody opens is wasted work. Reception has no doctor of its own, so `resolvePatientDoctorSpecialty()` derives the department profile from the patient's own treating doctor (latest review's doctor, else latest prescription's), returning `null` rather than defaulting — an unconfigured department must not borrow another's profile. Also closed a footgun in `QueuePatientMetricsPanel` that this exposed: `saveQueuePatientMetrics` always writes `source='opd'`, so recording while the OPD/Patient App toggle showed Patient App would save somewhere invisible. The record form is now replaced by a read-only notice unless OPD is selected, the toggle was hoisted out of the history header (it used to vanish with the header when a source had no rows, trapping the user), and an explicit empty state replaced the blank panel | `src/components/enterprise/PastRecordsMetricsSection.tsx`, `src/components/enterprise/QueuePatientMetricsPanel.tsx`, `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |


| 2026-08-09 | **One Past Records card for both dashboards.** Reception and the Doctor dashboard rendered the same card from two independently-evolved blocks of JSX, and they had drifted: different chrome (bordered gradient card vs flat hover row), different fields, and different review semantics. Extracted Reception's layout into `PastRecordsPatientCard` and pointed both at it — **−467 / +48 lines**, ~419 lines of duplicated markup gone. The headers, filter chips, Print List, review-date filter and search box were *already* identical, so only the card needed extracting. Two deliberate behaviour changes on the doctor side, both chosen by the user: review dates now show **a chip per treating doctor** (it previously resolved to only the logged-in doctor's, via `doctorReviews.find(dr => dr.doctorId === doctor.id)`), and the card no longer shows **phone / BeanHealth ID / Last visit**, since Reception's layout never carried them. `Delete Patient` stays Reception-only by omitting `onDelete`. Both panels also stopped carrying private byte-identical copies of `getReviewFilterLabel` / `getReviewBadgeClass` / `formatPastDate` / `PastRecordsView` and now import them from the card | `src/components/enterprise/PastRecordsPatientCard.tsx`, `src/components/enterprise/ReceptionDashboard.tsx`, `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `CLAUDE.md` |


| 2026-08-10 | **Discharge cards could not be sent at all** — `Failed to send: null value in column "token_number" of relation "hospital_pharmacy_queue" violates not-null constraint`. `004_pharmacy_queue.sql` declared `token_number TEXT NOT NULL` back when every pharmacy row came from the OP queue. The 2026-08-08 change correctly started writing `NULL` for the three document types that have no OP token (discharge card, in-patient Rx, dialysis) — but the constraint was never dropped, so the write began failing outright. Fix is `sql/20260810_pharmacy_queue_nullable_token.sql` (`DROP NOT NULL` + `NOTIFY pgrst`); no display surface orders by `token_number`, and all of them already fall back to `—` / DC / DIA / IP, so nothing else had to change. **The same constraint was also silently breaking dialysis**: that pharmacy insert was fire-and-forget (`await` with the result discarded), so the doctor saw "Dialysis prescription sent to Pharmacy!" while the row never reached the counter. Edit-&-Resend had the identical fire-and-forget insert, and the main send path only `console.error`-ed its `queueError`. All four now route through `reportPharmacySyncFailure()`, which logs and shows a distinct toast — deliberately *not* a throw, since the prescription is already saved by that point and a hard failure would tempt a re-send and duplicate it | `sql/20260810_pharmacy_queue_nullable_token.sql`, `src/components/EnterpriseDoctorDashboard.tsx`, `CLAUDE.md` |


| 2026-08-13 | **Past Records candidate resolution must be a superset.** `fetchFilterCandidatePatientIds` runs *before* `deriveReviewCategory`, which is the only thing entitled to decide a patient's bucket — so every rule the candidate query applies that the derivation doesn't is a patient who vanishes from the list while their card still shows the bucket they belong to. Two such rules existed: (1) `status IN ('pending','rescheduled')`, though the derivation only treats `'completed'` specially and lets every other status fall through to the date comparison; (2) reviews-only, though the derivation falls back to `hospital_prescriptions.next_review_date` when the primary review row carries no date. Both removed: date branches no longer filter on status, and the exact-date filters (Due Today / Due Tomorrow / explicit Review Date) also gather prescription-dated candidates. Deliberately **not** extended to `overdue`/`upcoming` — "every prescription dated before today" is the clinic's whole history and would undo the bound this function exists to create. Also added the missing **Upcoming** chip (the derivation returns 7 categories; the chip row rendered 5). `not_completed` still has no chip — it holds patients with *no review date at all*, which is unbounded and needs its own report rather than a chip on a paginated list | `src/services/enterpriseReviewService.ts`, `src/components/enterprise/ReceptionDashboard.tsx`, `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `CLAUDE.md` |
| 2026-08-13 | **Print List printed only the loaded page.** Past Records renders 50 at a time behind "Load More", and `handlePrintPastRecordsList` iterated `pastRecords` — the loaded array — then stamped `Total: ${pastRecords.length}`, so a 57-patient day printed 57→50 rows under a total that read as authoritative. This is the sheet the 10 AM call round works from, so the overflow was patients nobody rang. Both panels now re-fetch the complete filtered set (`PAST_RECORDS_PRINT_LIMIT`) before printing, and the doctor panel re-applies its per-doctor scoping so it doesn't start printing other doctors' patients. Also added an **"as of HH:MM" stamp + Refresh button** next to the count: the list is fetched once on mount and never updates, so a review set at 09:30 was absent from a sheet printed at 09:00 with no way to tell | `src/components/enterprise/ReceptionDashboard.tsx`, `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `CLAUDE.md` |


| 2026-08-13 | **A call log could silently overwrite the doctor's review date.** KNH/25/028475 was seen 13 Jul 14:07 IST and prescribed a **13 Aug** review; a call log entered at **17:45 IST the same day** — *"PT WILL COME TOMORROW"*, 14 Jul typed — replaced it. She then sat on a dead 14 Jul date, was auto-completed, and vanished from Due Today, Due Tomorrow **and** Missed Followup. Proof of ordering: the row still carries `source_prescription_id` = the 13 Jul Rx (which said 13 Aug) while holding a date that prescription never contained, and only the call-log path writes a date without touching the source. Root cause is the working pattern, not the person: calls are made at 10:00 and typed up after 17:00 from a Past Records list loaded that morning and never refreshed, so **every** entry writes hours-stale state. Two fixes: (1) the update patch no longer falls back to `callLogTarget.reviewDate` — the value captured from the *card* when the modal opened — so a call log with no date typed leaves the appointment alone; (2) a conflict guard re-reads the stored date on submit and, if it changed since the modal opened, halts with *"moved to 13 Aug after you opened this call log — keep it, or change it?"*. The decision flag is a **ref, not state**: the banner's buttons are `type="submit"`, so `onClick` and the form submit run in one React event and a queued `setState` would still read `null` in the handler, re-opening the prompt forever. The insert branch keeps the fallback deliberately — it runs only when no active review exists, so there is nothing to overwrite, and writing no date at all creates the dateless-review failure mode instead | `src/components/enterprise/ReceptionDashboard.tsx`, `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `CLAUDE.md` |
| 2026-08-13 | **Multi-doctor patients were filed under one bucket.** `deriveReviewCategory` produces a category **per doctor** (`doctorReviews[].reviewCategory`), but the list filter matched only the collapsed `patient.reviewCategory`, which `pickPrimaryReview` picks by sorting active reviews on `updated_at` — i.e. *most recently touched*, not most relevant. KNH/26/014560 held a pending review for tomorrow under one doctor and a 09-Aug review under the other; rescheduling the older one bumped its `updated_at`, the collapsed category flipped to `overdue`, and a patient genuinely due tomorrow disappeared from Due Tomorrow. The filter now matches against **every** doctor's category, so a patient can legitimately appear in both Due Tomorrow and Missed Followup — which is the clinical truth. The doctor panel correspondingly narrowed to *its own* doctor's category (previously "has any review with me"), or the other doctor's bucket would leak in; list and Print List now share one `belongsToThisDoctor` rule, since a printed sheet that disagrees with the screen is how a patient gets missed. Also fixed the doctor-panel count, which read `38 of 44` by pairing a doctor-scoped numerator with a hospital-wide denominator and looked like an unloaded page | `src/services/enterpriseReviewService.ts`, `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `CLAUDE.md` |


| 2026-08-19 | **Stop Follow-up became trackable, and follow-ups gained a reason.** A stopped follow-up was a dead end — the status was written but nothing listed it, so nobody could audit who had dropped out or why. Added a `followup_stopped` filter chip backed by `ReceptionReviewFilter`, and a shared `StopFollowupModal` (six presets + free text + notes + confirm step) used by both panels — stopping without a stated reason is how a patient silently disappears. `AddFollowupModal` correspondingly gained a **required reason** and a prefilled editable **age** (it previously took only a date of birth, which reception rarely knows), surfaced on the card as "Follow-up for: …" | `src/components/enterprise/StopFollowupModal.tsx`, `src/components/enterprise/AddFollowupModal.tsx`, `src/components/enterprise/PastRecordsPatientCard.tsx`, `src/services/enterpriseReviewService.ts`, `sql/20260819_followup_reason.sql`, `CLAUDE.md` |
| 2026-08-19 | **Every review now has an owner, and a visit supersedes what was assigned before it.** KNH/26/017766 and KNH/26/018041 sat in Due Tomorrow while their cards read "Upcoming — 08 Sept": discharged 11:20 with an ownerless 20 Aug review, prescribed 08 Sept at 14:44, and the 20 Aug row survived. **Four paths wrote ownerless reviews** — the discharge modal (omitted `doctor_id`), the reception call log (explicit null), past registration (explicit null *though the form already collects a doctor*), and Track Patients (null when unset). A review with `doctor_id` NULL belongs to nobody: no visit closes it, no doctor's list shows it, and it drifts into false Missed Followups. Three are fixed; **Track Patients Add Patient is still open**. The trigger now closes reviews by **assignment time** (`r.created_at < NEW.created_at`), not by whether their date had passed — that older rule missed exactly this case, a review scheduled earlier the same day for a *future* date. Closed as `completed` when its date had arrived, `cancelled` when it had not. **Consequence:** this also closes the *other* doctor's open review when a patient is seen — intended at KKC (two doctors, same-day cross-referrals, last doctor sets the plan), wrong at a site where departments book months ahead independently. Backfill `20260819_assign_unassigned_reviews.sql` is a **merge**, not an update: `idx_unique_active_review_per_doctor` permits one active review per patient+doctor, so a patient holding both an ownerless row and a live Prabhakar row would violate it — the survivor keeps the **later** date, the other is cancelled (not deleted) so history stays auditable. Dr. Divakar's owned reviews deliberately untouched | `sql/20260819_assign_unassigned_reviews.sql`, `sql/20260819_visit_supersedes_earlier_reviews.sql`, `sql/20260817_close_superseded_reviews.sql`, `src/components/enterprise/AdmittedPatientsPanel.tsx`, `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |

| 2026-08-20 | **"Dr. Unknown" and "Dr. Dr.A.Prabhakar".** Doctor names are stored inconsistently (`Dr.A.Prabhakar`, `A. Divakar`), so surfaces that prefixed `Dr. ` unconditionally double-titled them; and a review with no doctor rendered as **"Dr. Unknown"**, which reads like a real clinician nobody can identify rather than a row that needs assigning. One shared `formatDoctorLabel()` (exported from `PastRecordsPatientCard`) now drives the call-log picker, the card chip, Track Patients and the service formatter — returning the name as-is when it already carries a title, and **"Unassigned"** in amber otherwise. The card chip had been *hiding* this: an ownerless review showed as a bare date with nothing marking it ownerless, which is why these rows went unnoticed for weeks. Also closed the fourth and last ownerless-review writer (Track Patients accepted a review date with no doctor) | `src/components/enterprise/PastRecordsPatientCard.tsx`, `ReceptionDashboard.tsx`, `TrackPatientsPage.tsx`, `src/services/enterpriseReviewService.ts`, `CLAUDE.md` |
| 2026-08-20 | **Cancelled reviews were rendering as live appointments.** Due Tomorrow showed `Unassigned - 21 Aug` beside `Dr.A.Prabhakar - 21 Aug` on patients whose ownerless review the 19 Aug backfill had already cancelled. `groupReviewsByDoctor` buckets by `doctor_id` and calls `pickPrimaryReview` per bucket; that helper falls back *dated → completed → anything*, so a bucket holding only cancelled rows still produced a chip indistinguishable from a live one. Cancelled buckets are now skipped (`completed` still renders — "seen on X" is history the caller needs). Also fixed the **`set <date>` label**, which read `updated_at` and therefore reported the last time *anything* touched the row: the backfill's own UPDATE stamped today onto rows it cancelled, making a months-old review read `set 20 Aug (reception)` and look freshly created by live code. It now reports the originating visit, or the row's creation for a manually-entered review. `deriveReviewCategory` deliberately keeps the old `updated_at`-based expression — feeding it `created_at` would supersede more reviews and change who appears in Missed Followup, which is a clinical call, not a display fix | `src/services/enterpriseReviewService.ts`, `CLAUDE.md` |
| 2026-08-20 | **Past Records print list became a call-round worksheet.** Column order is now `# · Patient / MR ID · Due Date · Last Visit · Age · S/o / W/o · Remarks` — MR number moved under the name (it is only ever read *with* the name, and its own column cost width the remarks box needed), dates moved left of the identity fields, and the rightmost quarter is an empty ruled box reception writes in. Fixed widths via `<colgroup>` so a long name cannot squeeze the remarks box; 46px rows with 21px rules so a second call attempt fits; `thead` repeats per printed page (a page 3 with no headings is a page filled in the wrong column); rows never split across a break. The template also now declares its palette — it opens in a popup that follows the OS theme, and on a dark-mode machine rendered near-black on near-black in the preview the user checks before printing. Extracted to `pastRecordsPrint.ts` (**−188/+15**) since both dashboards held byte-identical copies; `formatPastDate` moved there too, because living in a `.tsx` meant the print builder dragged React and react-hot-toast in behind it | `src/components/enterprise/pastRecordsPrint.ts`, `ReceptionDashboard.tsx`, `DoctorPastRecordsPanel.tsx`, `PastRecordsPatientCard.tsx`, `CLAUDE.md` |
| 2026-08-20 | **Deleted the dead third copy of the print list.** `EnterpriseDoctorDashboard` still carried its own `handlePrintPastRecordsList` (a full divergent copy of the sheet) and `handleSubmitCallLog`; neither was referenced — `DoctorPastRecordsPanel` superseded both. The stale template is why `grep "Last Visit Date"` kept finding old columns *after* the layout change, which read as the edit having missed a call site. **−200 lines.** Note `ReceptionActivityPanels` has a separate Overdue Weekly Report sheet still on the old column style — a different document, deliberately untouched | `src/components/EnterpriseDoctorDashboard.tsx`, `CLAUDE.md` |

| 2026-09-19 | **Dialysis got a register inside Past Records.** Dialysis patients sit outside the OP queue: the doctor's Dialysis Rx writes a standalone `hospital_prescriptions` row with `queue_id`/`token_number` null and `metadata.visitType = 'dialysis'`. That row was always reaching Past Records — the prescription query has no document-type filter, so it counted toward the visit total and opened under View Rx — but **nothing read the marker**, so a dialysis patient was indistinguishable from an OP patient inside All, no chip could gather the cohort, and no surface anywhere could answer "how many came this month". The doctor's own History tab structurally cannot show one either: it reads today's completed `hospital_queues` rows, and dialysis writes none (the send handler still calls `fetchHistory` on success, refreshing a list that can never contain it). New **Dialysis** chip renders `DialysisRegisterPanel`: one row per patient with a session count, expandable to the individual dates, over This week / month / year / All time / Custom, with totals and a printable register. Deliberately **not** a `ReceptionReviewFilter` — review filters answer "is this patient due", a visit type answers "what kind of visit was this", and putting one on the other's axis would force every multi-doctor bucket match to special-case it. It is a `PastRecordsView` like `weekly_report` and `calendar`, so `enterpriseReviewService` and its twice-regressed candidate resolution are untouched. **Cancelled sessions are counted on purpose**: `supersedePreviousPharmacyDocs` cancels any other *pending* Rx for the same patient+doctor, so an undispensed Monday session is cancelled when Wednesday's is sent — the patient still attended, and filtering those out would silently undercount the register. They render struck through instead. Confirmed with the user: one prescription per session, and a dialysis Rx **keeps** superseding the OP review, because the doctor physically sees the patient before prescribing | `src/services/dialysisRegisterService.ts`, `src/components/enterprise/DialysisRegisterPanel.tsx`, `src/components/enterprise/dialysisRegisterPrint.ts`, `ReceptionDashboard.tsx`, `PastRecordsPatientCard.tsx`, `CLAUDE.md` |

| 2026-09-19 | **A stopped patient looked deleted, because search ran inside the review filter.** The hospital reported that Stop Follow-up removed patients from the database. **It does not delete anything**: `stopPatientFollowup` sets `continuity_status='transferred_out'` plus the stop reason on `hospital_patients`, and cancels active reviews with `next_review_date = NULL`. Every prescription, visit, call log and MR number survives, and the patient is still listed and searchable under **All**. But NULLing the review date removes them from every review-date candidate query, and the derivation additionally forces their category to `not_completed` — so they are absent from Due Today, Due Tomorrow, Upcoming, Missed Followup and Review Completed by construction. The trap was that `handleSearchPastRecords` and both fetch effects passed `activeListFilter`, i.e. **the chip the user happened to be standing on**, so typing a stopped patient's MR number while on Due Today searched only patients due today and returned "No patients found". Reception reasonably read that as deletion. A typed name or MR is a lookup of a *person*, not a question about a cohort, so a non-empty search box now forces the fetch to `'all'` and stands the review date aside (`chipListFilter` keeps the true cohort for everything else), with a banner saying so and a Clear search button. Print is refused while a search is active rather than silently printing the chip cohort under a label that disagrees with the screen. Note the timing: this surfaced only after 25 Aug, when `59928d2` fixed the missing `updated_at` column — before that Stop Follow-up silently failed, so no patient was ever actually marked stopped | `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |

| 2026-09-19 | **Case-record label, printed from BeanHealth instead of the HIS.** The hospital's own software prints the sticker for the physical file and will not let them re-brand or re-lay-out it, and it stamps **"MW6 Demo"** above the barcode because the barcode component in that software is an unlicensed trial. The printer is a **TSC TTP-244 Pro** on a USB cable to the reception PC: 203 dpi, TSPL, no Bluetooth and no network, so nothing from `BluetoothPrinterService` (Web Bluetooth + ESC/POS, for token receipts) applies. It prints through the TSC Windows driver already installed for their HIS, which keeps both systems on the same printer. **One builder** (`buildLabelSvg`) produces the label as SVG whose user units ARE millimetres, and the preview and the print are the same string — three divergent copies of the Past Records sheet is the precedent being avoided. **Code 128B is hand-written** (`utils/code128.ts`) rather than imported: bar widths must land on whole 0.125 mm printer dots or scan rates fall, and a library returning a canvas has already discarded that control; verified against a hand-computed vector, the 178-module count for a 13-character MRD, and a sweep of all 95 encodable characters to catch pattern-table typos. **Everything is adjustable and saved per hospital** in `hospital_profiles.label_settings`, because the token printer proved that measuring once and hard-coding does not survive a real printer. Stock confirmed at **100 x 50 mm** from ruler photos, which matched the guess. Media is a **roll of die-cut labels with a gap**, not sheets, so a batch is simply N pages of one label each, with no break after the last so no blank is ejected | `src/utils/code128.ts`, `src/components/enterprise/patientLabel.ts`, `LabelDesignerModal.tsx`, `dialysisRegisterPrint.ts`-style print wrapper, `src/services/labelPrintService.ts`, `ReceptionDashboard.tsx`, `PastRecordsPatientCard.tsx`, `sql/20260919_label_settings.sql`, `sql/20260919_patient_address_fields.sql`, `CLAUDE.md` |
| 2026-09-19 | **Patients gained structured address fields, driven by the label.** The hospital's label carries three address lines and two phone numbers; `hospital_patients` held one free-text `place` and one `phone`, so a label printed from BeanHealth was thinner than the one it replaces. Added `address_line1`, `address_line2`, `city_pincode`, `alt_phone`. **`place` is deliberately untouched** — years of data, and the registration form still writes it — so the label falls back to it whenever `address_line1` is empty. `alt_phone` gets **no generated E.164 twin**: `phone_e164` exists because the WhatsApp work needs one reliably dialable number per patient, while a second number is contact detail printed on a sticker, not a send target. Filled in through the label's batch editor: pick patients, click one, the template becomes that patient, type the missing lines while the preview redraws, save and advance. Saves write NULL for cleared fields, and deliberately **do not touch `updated_at`**, which does not exist on this table and is what made Stop Follow-up fail silently for months. The service degrades to the base columns on an un-migrated database rather than taking label printing down over four optional fields | `src/services/labelPrintService.ts`, `src/components/enterprise/LabelDesignerModal.tsx`, `sql/20260919_patient_address_fields.sql`, `CLAUDE.md` |

| 2026-09-20 | **Past Records filter row grouped, and the doctor dashboard brought back to parity.** Ten chips in one line read as ten equal choices, but seven narrow the same patient list by review state while three replace it entirely. New shared `PastRecordsFilterChips` groups them with a divider and a colour each — Follow-up orange, Reports sky, Registers violet — and is used by **both** dashboards, because reception and the doctor panel are the same surface for two roles and this codebase has already paid for letting them drift (two card copies merged in Aug, a dead third print sheet). The doctor panel also gained the **Dialysis register**, which had shipped to reception only. **Dialysis prescriptions are now reachable**: the register's rows carry a View Rx action that opens each dashboard's own Rx viewer through an `onViewRx` prop — reception gets view and download, the doctor additionally gets edit and resend to pharmacy. A dialysis Rx was always an ordinary `hospital_prescriptions` row that both viewers could already render; it was simply unreachable from the register | `src/components/enterprise/PastRecordsFilterChips.tsx`, `DialysisRegisterPanel.tsx`, `DoctorPastRecordsPanel.tsx`, `ReceptionDashboard.tsx`, `CLAUDE.md` |

| 2026-09-27 | **Registration collects the label's contact fields.** Reception's registration form now carries S/O or W/O, phone, second phone, address lines 1–2, city and pincode, and place — all optional — in **both** modes. The past-record "New Registration" insert had always written `father_husband_name`/`place`/`phone`, but the inputs sat inside the queue-only wrapper, so those columns were saved NULL on every past registration and the label had nothing to auto-fill. All writes go through `writePatientWithContact()` (labelPrintService), which retries without the address columns on a database that lacks them, and the UPDATE path **omits blank contact fields** so re-registering by typed MR number does not erase a stored address. Removed the "Capture Phone Number" settings toggle (it existed to hide this field for KKC; `features.capture_phone` is still stored) | `src/components/enterprise/ReceptionDashboard.tsx`, `src/services/labelPrintService.ts`, `CLAUDE.md` |
| 2026-09-27 | **Patient feedback by QR.** Public route `/f/:code` (outside every guard) opens a bilingual form; responses appear under Past Records ▸ Reports ▸ **Patient Feedback** on **both** Reception and the Doctor dashboard (one `FeedbackRegisterPanel`; the doctor gets an optional "shared with me" filter, aggregates stay hospital-wide). One hospital-wide QR today, but every response records a `hospital_feedback_locations` row, so splitting by dialysis station or ward later is INSERTs plus a reprint, no code. The survey lives only in `feedbackQuestions.ts`; answers are JSONB keyed by question id, so questions change without a migration — ids are permanent, never reuse or rename one. Five core questions, the rest conditional on visit type; answers to questions that stop applying are dropped. Anonymous unless the patient types an MR number **and** ticks the box; no IP/UA/geo stored. Writes only through SECURITY DEFINER RPCs (`feedback_resolve_location`, `submit_hospital_feedback`) — the table has no anon grant. Doctor scoping is in the panel, not RLS (enterprise doctors are not auth users). **Poster:** `buildFeedbackPosterHtml()` is the single builder; the modal previews it in an iframe and prints that same iframe, A4 or A5 from one layout (`--u` = 1mm or 1/√2 mm). The QR always encodes `VITE_PUBLIC_APP_URL` (default `https://beanhealth.in`), never `window.location.origin` — a poster printed from a preview link would otherwise carry a URL that changes on the next push. Logo falls back to `hospital_profiles.avatar_url`. Poster type: Times New Roman (Tinos fallback, Noto Serif Tamil for Tamil) for the hospital's content, Inter 600 for the "Powered by BeanHealth" signature — that is what beanhealth.in renders the wordmark in. **No public-review prompt**: at the hospital's request the thank-you screen does not link to Google; this is an internal feedback channel only. Tamil is machine-written and marked UNVERIFIED | `sql/20260927_patient_feedback.sql`, `sql/20260927b_feedback_logo_fallback.sql`, `src/components/feedback/`, `src/services/feedbackService.ts`, `src/components/enterprise/FeedbackRegisterPanel.tsx`, `FeedbackPosterModal.tsx`, `DoctorPastRecordsPanel.tsx`, `ReceptionDashboard.tsx`, `PastRecordsFilterChips.tsx`, `PastRecordsPatientCard.tsx`, `src/routes/index.tsx`, `.env.example`, `CLAUDE.md` |
| 2026-09-27 | **Feedback: voice notes, desk mode, delete.** The comment box leads with a record button (`VoiceNoteRecorder`, MediaRecorder, ≤2 min at ~32 kbps); the recording stays in memory until Send, then uploads to the private `feedback-audio` bucket. Storage policy lets anyone INSERT only into `incoming/`, audio only, ≤3 MB, never overwrite; only the owning hospital can read or delete, and only a file one of its rows points at. `submit_hospital_feedback` attaches a path only if the object exists, is fresh (<2 h), in `incoming/` and unclaimed. **Delete replaces "mark seen"**: `deleteFeedback()` removes the recording BEFORE the row, because the storage delete policy needs the row to exist — reversed, a failure strands an unreachable voice file. **Open form** on the dashboards opens `/f/<code>?desk=1`: desk mode sends no device key (a clinic tablet serves many patients; the per-phone daily throttle would drop all but the first) and tags `source='desk'`. The RPC gained `p_audio_path`/`p_audio_seconds`/`p_source` with defaults, and the client sends them **only when used**, so a plain poster response still matches the original eight-argument signature if the frontend ships before the SQL | `sql/20260927c_feedback_voice_and_delete.sql`, `src/components/feedback/VoiceNoteRecorder.tsx`, `feedbackLinks.ts`, `PatientFeedbackForm.tsx`, `src/services/feedbackService.ts`, `FeedbackRegisterPanel.tsx`, `FeedbackPosterModal.tsx`, `CLAUDE.md` |
| 2026-09-27 | **BeanHealth Connect** — separate front end for dialysis / kidney-care centres that keep their own hospital system, one login per centre (`hospital_profiles.product = 'connect'`; `'frontdesk'` from v12 also accepted). Pipeline: import (CSV, Excel via lazy `read-excel-file`, WhatsApp paste; preview-first, never blanks a field, phone-as-ID when a paste has no MR) → **protocol engine** (`src/connect/protocol/engine.ts`, pure, 32 tests): missed dialysis session **only when marked missed** (unmarked is listed, never assumed), recovered by a later attended session, streak → urgent; labs due from last recorded date (no record = no call); review due/overdue within a window; one call per patient per day given to the most important reason that can actually be dialled → voice calls through the live `place-review-call` → alerts raised by a **trigger** on `hospital_voice_call_attempts` (`RED_FLAG_REPORTED`, `callback_requested=yes`) so the webhook needed no change; WhatsApp forward via wa.me (API sending needs a WABA) → monthly report (`report.ts`, pure, tested) that compares reached vs not-called returns without claiming cause and treats open windows as "too recent to judge". **Call types other than review are not a centre setting**: `connect_settings.calls.purposesReady` is read-only in the UI and preserved on save, and the purpose-aware `place-review-call` refuses a non-review purpose without its own `SARVAM_APP_ID_<PURPOSE>`/`SARVAM_APP_VERSION_<PURPOSE>` — never falling back to the review script. Review calls send the exact legacy body, so they work against the currently deployed function. Ported from v12 (not merged — v12's AI Call Campaign stays off KKC production): the voice backend files, the five voice migrations, `utils/phoneUtils.ts` | `connect.html`, `src/connect/`, `sql/20260927d_connect.sql`, `supabase/functions/place-review-call/`, `docs/CONNECT.md`, `vite.config.ts`, `vercel.json`, `tailwind.config.js`, `src/utils/phoneUtils.ts`, `package.json`, `CLAUDE.md` |

| 2026-09-28 | **The review call no longer reaches patients who haven't missed anything.** Sarvam agent v9 is a *missed* follow-up script ("you missed your appointment on …, N days ago"). Connect was dialling it for upcoming reviews too, and on 27 Sep it told the demo patient, due the next day, that they had missed it, then booked them into a different day. KKC's v12 campaign has the same exposure through its Due Today / Due Tomorrow cohorts. `place-review-call` now enforces the date for every caller: `review` is refused (409) while the patient has any open review dated today or later, or has no date at all. The new purpose `review_reminder` is refused once the date has passed, and like the other Connect purposes it needs its own `SARVAM_APP_ID_REVIEW_REMINDER` agent. "Today" is IST, not the UTC edge clock; `days_overdue` now uses IST as well. In Connect, `review_due` maps to `review_reminder`, which is not in `purposesReady` by default, so upcoming reviews are listed as "ring by hand" until that agent exists. The screens read purposes from `CALL_PURPOSES` rather than their own copies | `supabase/functions/place-review-call/index.ts`, `src/connect/protocol/{engine,settings,report}.ts`, `engine.test.ts`, `ReportsScreen.tsx`, `SettingsScreen.tsx`, `docs/CONNECT.md`, `CLAUDE.md` |

| 2026-10-08 | **Feedback: KKC's own question set, a QR per place, and per-doctor ratings.** The survey now follows the hospital's list. Everyone is asked about **nursing**, **reception**, **laboratory** and **insurance/TPA**. Dialysis patients get services, staff care, cleanliness, waiting time and overall dialysis experience. Admitted patients get room or ward, food and housekeeping. The hospital's own descriptions are the hints. Lab, TPA and pharmacy are `offeredFor`: they appear only after the patient taps "I used this today", which keeps OP at seven rows. Retired ids (`staff_behaviour`, `cleanliness`, `doctor_consultation`, `dialysis_unit`, `dialysis_staff`, `room_comfort`, `night_staff`, `billing`) live in `RETIRED_LABELS`, so old responses still read as words. **Place QRs:** the location's `area` fixes the form through `fixedVisitTypeFor()` (`opd`, `ward`, `reception`, `restroom`, `dialysis`, `pharmacy`) and skips the visit chooser. `reception` and `restroom` are visit types that the chooser never offers. The restroom form has no share-with-doctor step. KKC gained `KKC-OP`, `KKC-IP`, `KKC-REC` and `KKC-RR`; the original `KKC` QR stays. **Doctor feedback:** "Which doctor did you see?" (or Not sure), then three ratings (listened, explained, answered). The pick is stored in the new `hospital_feedback.rated_doctor_id`, deliberately separate from `doctor_id`: that column is the server-derived treating doctor of a patient who identified themselves, while a doctor can be rated anonymously. `feedback_resolve_location` now returns the hospital's active doctors as **id + name only**, because `hospital_doctors` holds each doctor's `access_code` and the function is public. The register gained a By doctor view, which averages only the doctor-section ratings so a ward meal does not count against the consultant. It also groups questions by section, shows results By QR / place, and has an Everyone / About me / Shared with me switch on the doctor dashboard. "Open form" picks a place. Both the submit and the register degrade gracefully if this build ships before the SQL (`PGRST202` retry without the doctor; the read retries without the column) | `sql/20261008_feedback_places_and_doctors.sql`, `src/components/feedback/feedbackQuestions.ts`, `feedbackQuestions.test.ts`, `PatientFeedbackForm.tsx`, `src/services/feedbackService.ts`, `src/components/enterprise/FeedbackRegisterPanel.tsx`, `CLAUDE.md` |

| 2026-10-08 | **Anonymous feedback could not be saved, from launch until this fix.** Every version of `submit_hospital_feedback` since 20260927 held the patient in a PL/pgSQL `RECORD` that is filled only when "share with my doctor" is ticked with an MR number. In the default anonymous case nothing ever assigns it, and the INSERT reads `v_patient.id` anyway, raising `record "v_patient" is not assigned yet` (55000) on Send. Most patients leave the box unticked, so most responses since 27 Sep were lost. The only saved response got through because its patient ticked share with an MR number that matched nobody: the SELECT INTO ran with no row, and that alone gave the record a shape. `sql/20261008b_feedback_anonymous_submit_fix.sql` holds the patient as a `UUID`; same signature, so the grants are kept. It was verified against the live database by loading a `pg_temp` copy inside a transaction and saving an anonymous response (1 row), then rolling back (0 persisted). **Rule: never read a field off a PL/pgSQL RECORD that a branch may not have assigned. Use scalars** | `sql/20261008b_feedback_anonymous_submit_fix.sql`, `CLAUDE.md` |

| 2026-10-10 | **Feedback posters carry their place's title.** The headline read "How was your visit?" on every poster. It now comes from `posterTitleFor(area)` in `feedbackQuestions.ts`: Outpatient / Inpatient / Reception / Restroom / Dialysis / Pharmacy Feedback, or **Patient Feedback** for the hospital-wide QR, with Tamil (UNVERIFIED) underneath. It is keyed off the same `area` as `fixedVisitTypeFor()`, so a poster cannot promise one form and open another. The "Patient Review" pill above the headline was removed, because it now repeats the headline. So was the small location label under the QR on place posters, which repeated the place name; it still shows for a non-place location. The printed document's `<title>` (print header, saved file name) uses the same title. The phone form's own heading is unchanged | `src/components/feedback/feedbackQuestions.ts`, `feedbackPoster.ts`, `feedbackQuestions.test.ts`, `src/components/enterprise/FeedbackPosterModal.tsx`, `CLAUDE.md` |

| 2026-10-10 | **The OP feedback form asks about the laboratory and pharmacy outright.** KKC asked for both to be on the outpatient list rather than behind "Did you also use any of these today?". For `opd` they moved from `offeredFor` to `askedFor`, so an OP form is now 9 rows. **Insurance / TPA** stays opt-in there. Admitted and dialysis forms are unchanged: the lab and pharmacy are still opt-in for them | `src/components/feedback/feedbackQuestions.ts`, `feedbackQuestions.test.ts`, `CLAUDE.md` |

| 2026-10-10 | **Feedback poster: Download PDF, because phones printed it sideways.** The PA saved the poster from a phone and got an A4 **landscape** page with the portrait poster shrunk to its left half. Desktop Chrome honours the poster's `@page { size: A4 portrait }`; Chrome on Android does not reliably, and a phone's print dialog is outside the page's control. New `feedbackPosterPdf.ts` builds the PDF itself: it rasterises the preview iframe's `.sheet` at 3x (~290 dpi on A4) and writes it into a `jsPDF` page with **explicit** portrait A4/A5, so every device gets the same file. Verified 210×297 / 148×210 mm MediaBox, ~270 KB, under a second, and the QR decoded from the exact PDF pixels. **Font trap:** html2canvas draws onto a canvas owned by the *app* document, and a canvas can only use fonts its own document has loaded. The poster loads Tinos and Noto Serif Tamil only inside its iframe, so the first version drew a narrower fallback into the iframe's word positions and Tamil came out with gaps (English would too on Android, which has no Times New Roman). `loadPosterFontsHere()` copies the Google Fonts link into the app document and awaits each face first. Download PDF is now the primary button and Print the secondary one; the hint tells phone users to download. The PA's file was also the *old* design, cached on the phone from before that day's release | `src/components/feedback/feedbackPosterPdf.ts`, `src/components/enterprise/FeedbackPosterModal.tsx`, `CLAUDE.md` |

| 2026-10-10 | **Poster PDF is now painted by the browser, not html2canvas.** The first Download PDF matched the page size but not the design. Ticks sat on the bottom of their circles, "Powered by BeanHealth" dropped below the bean mark, and the bean was drawn small and off-centre. All three are html2canvas re-implementing text layout and approximating font metrics; nothing on the poster side fixes them. `feedbackPosterPdf.ts` now wraps the poster HTML in an SVG `<foreignObject>` and draws it to a canvas, so the browser's own engine paints the file and it matches the preview exactly. An SVG drawn as an image cannot fetch, so the Google webfonts are embedded as data URIs: latin and Tamil subsets only, 10 of 39 faces, ~0.5 MB, cached per session. That also frees the file from the device's fonts: Android has no Times New Roman and gets the embedded Tinos. It draws twice, because some engines paint an SVG image once before its embedded fonts decode. **Safari** may taint a canvas that drew a foreignObject; `toDataURL` is probed up front and the html2canvas path (with fonts loaded into the page) is the fallback. Both paths were verified: native produced a ~360 KB A4 portrait file in about 1.7 s, opened in Chrome's PDF viewer; a forced failure fell back and still produced a portrait A5. `buildPosterPdf(html, frame, size)` takes the poster HTML first. The tick is now an SVG path instead of "✓": the character came from whatever font a device had for it, so its size and baseline varied | `src/components/feedback/feedbackPosterPdf.ts`, `feedbackPoster.ts`, `src/components/enterprise/FeedbackPosterModal.tsx`, `CLAUDE.md` |

| 2026-10-13 | **Dialysis Rx: Load previous Rx, the live queue's Past Rx for dialysis.** The PA was repeating each session's dialysis prescription with **Edit & Resend**. That tool is for correcting today's prescription: it cancels the original, *dispensed or not*, and deletes its pharmacy row. So every new session marked the previous one cancelled; 306 dispensed prescriptions, 11 of them dialysis, now read cancelled. The Dialysis Rx search window now marks each result "N dialysis Rx · last DD Mon" or "No previous dialysis Rx", using one extra query per search (best-effort: on failure only the badges hide). Each result has **New Rx** and **Load previous Rx**. One previous Rx opens straight away; several open the shared prescription picker in a new `dialysis-prescribe` mode, offering every doctor's dialysis Rx for the patient, newest first, with the author shown. The chosen Rx becomes `existingData` for a **new** dialysis prescription; the old one is never modified, and the new row records `metadata.loaded_from` (not `resent_from`, which means "replaces"). `asRxTemplate()` (`utils/dialysisRx.ts`, tested) clears a review date that has already passed, in both `next_review_date` and the `Review:` notes line, so a loaded Rx cannot file the patient as overdue on send; future dates are kept. The live queue's Past Rx still carries old review dates as before. The picker's "Resent" badge now needs `metadata.resent_from`; it used to show for any row without a queue visit, which is every dialysis Rx. A "Dialysis" badge was added | `src/components/EnterpriseDoctorDashboard.tsx`, `src/utils/dialysisRx.ts`, `src/utils/dialysisRx.test.ts`, `CLAUDE.md` |

| 2026-10-13 | **Three fixes behind "the dialysis Rx won't load".** (1) **Edit & Resend opens the exact prescription clicked.** Visit History (Past Records, Admitted, Dialysis register) passed a *prescription* to `handleEditResend`, which expects a History-tab *queue visit*. It looked for `queue_id = <prescription id>`, found nothing, and fell back to "this doctor's last 5". That meant a second picker for an Rx already chosen, "No prescription found" for the other doctor's Rx, and an older Rx missing from the list. A dialysis Rx has no queue visit, so it always took that path. New `handleEditResendPrescription` loads the row by id. It keeps the existing own-prescriptions-only rule, but now says so ("Written by Dr. X…", pointing dialysis to Load previous Rx). The History tab keeps `handleEditResend`. (2) **Visit History reports a failed load.** Several callers open it with an empty list and rely on `fetchAllPatientPrescriptions`; on failure it fell back to that empty list and said "No visit history found for this patient". It now shows "Couldn't load this patient's prescriptions" with **Retry**, which re-runs the fetch. (3) **Dialysis register search covers all time.** The search filtered only the selected period, so a monthly patient searched under This month before their visit was simply absent. A typed term now searches an all-time register, fetched once on the first keystroke and then filtered in the browser, with a banner, all-time counts, and Print labelled "All time · matching". All three were verified on live data in single-component test pages (no router or dashboard): VALARMATHI found under This month (last session 26 Sep); a forced load failure showed the error and Retry then loaded Raju's three Rx; and the new queries returned the expected rows. **Caution:** loading a test page on localhost while the app holds a KKC session can get routed into a doctor dashboard, which writes `view.queue.open` audit rows. Test single components in a standalone HTML page instead | `src/components/EnterpriseDoctorDashboard.tsx`, `src/components/modals/VisitJourneyModal.tsx`, `src/components/enterprise/DialysisRegisterPanel.tsx`, `CLAUDE.md` |

| 2026-10-15 | **Patient feedback is for the chief doctors only.** At KKC's request the register (responses, by-doctor scores, QR poster, Open form) is no longer shown to reception, PAs or juniors. Reception lost the Past Records ▸ Reports ▸ Patient Feedback chip, and the panel is no longer imported there. In the doctor dashboard, `canViewFeedback` gates both the header **Patient Feedback** button and the Past Records chip. It uses the same chief check as Team & Audit (`actorSession.actorType === 'chief'` with a session token). A hospital without PA logins (`enable_pa_actor_auth` off) keeps it visible, since there the only login is the doctor's own; KKC has it on. **This is an app-level restriction, not a database one:** every KKC login sits on the same Supabase auth user, so RLS cannot tell reception from a chief, and `hospital_feedback` is still readable by that account through the API. Enforcing it needs chief-only SECURITY DEFINER RPCs (the `_doctor_require_chief_session` pattern behind `doctor_get_audit_logs`) plus removing the direct read policy. The `feedback-audio` storage policies would need rework too, because they check ownership by reading `hospital_feedback` | `src/components/enterprise/ReceptionDashboard.tsx`, `src/components/EnterpriseDoctorDashboard.tsx`, `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `CLAUDE.md` |

| 2026-10-15 | **Inpatient feedback asks for the room number (required).** Every KKC ward room carries the same generic `KKC-IP` sticker, and identical printed codes cannot be told apart by any software, so the patient now types the room. Unique per-room labels were the alternative; KKC chose the question. It shows on the IP form (and the hospital-wide form when "Admitted" is picked) as the first card, marked Required, with **no hint or example text** (KKC asked for just the question). Letters and digits are both allowed. Send is refused without it ("Please enter your room number", with focus moved to the box). The rule is `needsRoomNumber()` / `ROOM_REQUIRED_FOR` in `feedbackQuestions.ts`. `normalizeRoomNumber()` (trim, collapse spaces, uppercase, 20 chars) matches the SQL cleanup, so "  ward 2 /  14 " is stored as "WARD 2 / 14". The response stays anonymous (no MR unless shared), but the privacy line now says plainly that the room number is sent, because in a single room it can point to the writer. **"Not sure" became "Others"** in "Which doctor did you see?". Others opens an optional name box, stored in `hospital_feedback.rated_doctor_other` only when no listed doctor was picked. The register shows it as "Other: <name>", and By doctor groups those under "Other · <name>". **SQL** `sql/20261015_feedback_room_and_other_doctor.sql` adds both columns and the 14-argument `submit_hospital_feedback(..., p_room_number, p_rated_doctor_other)`. It drops both the 12- and 13-argument versions first, because overloads that differ only by defaulted arguments are ambiguous to PostgREST. It was verified on the live database inside a rolled-back transaction. **If the frontend ships before the SQL**, the submit retries without the room and the other-doctor name, moving both to the front of the comment ("Room A12 — Doctor: Dr. Kumar — …"), so a required answer is never silently lost. The register read steps back through column variants (room → rated doctor → base). The register shows a Room chip on each response and on the Needs-attention strip, plus a **By room · admitted patients** breakdown | `src/components/feedback/feedbackQuestions.ts`, `feedbackQuestions.test.ts`, `PatientFeedbackForm.tsx`, `src/services/feedbackService.ts`, `src/components/enterprise/FeedbackRegisterPanel.tsx`, `sql/20261015_feedback_room_and_other_doctor.sql`, `CLAUDE.md` |

| 2026-10-21 | **KKC usage report as one read-only query.** `reports/kkc_usage_summary.sql` returns headline usage, follow-up adherence, calling impact, feedback and revenue at risk, by month, as `section | metric | month | value`. It is one SELECT; the period, fee and the on-time/late windows sit in its `params` row. Aggregates only. Definitions that matter: a review appointment is a non-cancelled prescription's review date, deduped per patient and date, and timed from the **last** prescription that gave that date; the return is the first visit day (queue token or prescription) after it; rates use only reviews whose 30-day window has closed, because counting open ones keeps the patients who already came and drops those who have not yet. Called vs not called is compared **within the month due**: calling grew ~5x while return rates drifted, and the pooled comparison showed calling as negative. KKC is hospital `1fd98796…`; the other "Kongunad Kidney Centre" profile (`50ae939b…`) is a Jan–Mar account with no activity after 18 Mar | `reports/kkc_usage_summary.sql`, `suggestions.md`, `CLAUDE.md` |

| 2026-10-21 | **KKC retention query: old vs new patients, lost patients, who stops coming.** `reports/kkc_patient_retention.sql` (one read-only SELECT, `params` row) adds visits per month split old/new (old = MR issued before 2026, parsed loosely because MR entries carry stray spaces and missing prefixes), follow-up by patient type and call outcome, **lost patients** (latest review that came due by `end_date - 30` with no visit since, counted once in its due month), and the share lost by visits-before, age, gender, district, diagnosis group (regex over the free-text `Diagnosis:` line in `hospital_prescriptions.notes`), review gap and reception call. It leaves out test patients (place `TEST` or "test" in the name). **Do not use phone-on-file as a retention signal**: KKC hid the phone field from April to 27 Sep, so it tracks when the patient was registered, not whether they return. The lost count for recent months is biased upward (less time to come back) | `reports/kkc_patient_retention.sql`, `suggestions.md`, `CLAUDE.md` |

| 2026-10-21 | **Doctors see every admitted patient.** The doctor dashboard passed `doctorId` to `AdmittedPatientsPanel`, so `fetchAdmittedPatients` kept only rows with that `doctor_id` (or none). A patient admitted from the other doctor's queue (Xavier Raj, under Dr. Divakar, while the doctors were on Dr. Prabhakar's login) was missing from the list and from search, and could not be given a discharge card there. Reception passes no doctor and saw him. The prop is no longer passed, so both dashboards load the hospital's whole admitted list; each card already names the admitting doctor. Do not re-add the filter without a visible Mine / All switch | `src/components/EnterpriseDoctorDashboard.tsx`, `CLAUDE.md` |

| 2026-11-02 | **Missed Followup loads in seconds, and no longer drops patients.** Reception reported 10 s+ loads and frequent "Loading timed out. Please try refreshing" (the dashboards' 15 s watchdog). Opening the chip loaded **3,050 of KKC's 3,756 patients** with every prescription in full (16 MB, medicines included) to show 50, and did it twice at once, because the month strip fetched the whole set separately, then a third time when the list landed: **363 requests, 146k rows**, mostly one after another. Now: (1) **candidates are open reviews only**: `status` not completed/cancelled and the date passed or unset, since `deriveReviewCategory` can only call such a patient overdue or followup_needed (it returns before the date test for completed and cancelled). That makes 1,800 patients, not 3,050, and the separate scan of every not-picked call ever logged is gone; (2) the chip is **decided on lean columns** (no medicines, notes or signatures), and only the visible page is loaded in full; (3) the decided list is **shared**: the month strip (`detail: 'lean'`, both dashboards) and the list reuse one computation while it is in flight or under 5 s old, and Load More reuses it for 5 minutes; (4) requests run 3–4 at a time; (5) **correctness**: candidate paging now has a fixed `order('id')`, and a detail chunk that hits PostgREST's 1,000-row cap is split and refetched. Under the real cap, production's list was **1,754 instead of 1,773: 23 missing, 4 wrongly in**. Verified against KKC's real data with the old and new service on an in-memory client: with no cap every chip (Missed Followup 1,773, Due Today 63, Due Tomorrow 21, Upcoming 1,128, Review Completed 44, Stopped 104, All 3,757) is identical in members, order, per-doctor buckets and visit counts. With the cap, the new code still matches the uncapped truth. Opening Missed Followup is now 72 requests and 17k rows, and Load More is 3 requests. The lean cards are safe for the month view because a Past Records card reads only a visit's date, doctor and count, and View Rx fetches its own prescriptions | `src/services/enterpriseReviewService.ts`, `src/components/enterprise/ReceptionDashboard.tsx`, `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `CLAUDE.md` |

| 2026-11-04 | **Feedback: a photo, from the camera or the gallery.** The comment card has **Take a photo** and **From gallery** under the voice note. Take a photo opens a viewfinder inside the page (`getUserMedia`), so the browser asks for camera permission in its usual way, and after the shutter the patient sees **Is this photo okay?** with **Retake** / **Use this photo**. The gallery goes through the same step (Choose another / Use this photo), and an attached photo has **Remove**. Without `getUserMedia` the button falls back to the phone's camera app (`<input capture>`); a refused permission says to use the gallery. One photo per response, and a photo alone is a valid response. **Every photo is re-drawn through a canvas** (`feedbackPhoto.ts`): 1600 px on the long edge, JPEG, and no EXIF, so a gallery photo's GPS position never leaves the phone (the form promises it stores no location). A photo that cannot be decoded is refused, never uploaded as it was. The phone's **Back closes the viewfinder** instead of leaving the form (a pushed history entry), and the camera is switched off on the shutter, on cancel and on unmount. **Storage:** private bucket `feedback-photos`, ≤ 5 MB, JPEG/PNG/WebP only (no SVG), under the same rules as `feedback-audio`: anyone may INSERT, only into `incoming/`; only the owning hospital may read or delete, and only a file one of its rows points at. `submit_hospital_feedback` is now 15 arguments (`p_photo_path`; the 14-argument version is dropped, or PostgREST calls it ambiguous) and attaches a photo only if it is in that bucket, in `incoming/`, under 2 h old and unclaimed. Voice and photo upload in parallel at Send, and a retry after a failed submit reuses the uploaded path rather than stranding a second copy. **Register:** a Photo badge on rows and on Needs attention; opening a row loads the photo (signed URL, fetched on open only); tap for full screen, where Escape closes only the photo and not the whole Patient Feedback window. Delete removes the photo before the row, for the same reason as audio. **Verified** on the live database inside a rolled-back transaction (attached; reused, stale, outside-`incoming/` and wrong-bucket paths refused; the old call without a photo still works; only the owning hospital sees the file; anon INSERT limited to `incoming/`), HTML and SVG uploads refused by the bucket, and one real submit through the form code against a temporary location under the demo hospital, deleted afterwards. Tamil strings are machine-written, UNVERIFIED | `sql/20261104_feedback_photo.sql`, `src/components/feedback/PhotoAttachment.tsx`, `feedbackPhoto.ts`, `feedbackPhoto.test.ts`, `PatientFeedbackForm.tsx`, `src/services/feedbackService.ts`, `src/components/enterprise/FeedbackRegisterPanel.tsx`, `CLAUDE.md` |

| 2026-11-06 | **KKC October report, and AI calls kept out of reception's call numbers.** The Sarvam webhook writes each AI voice call into `hospital_patient_followups` as `created_by_name = 'AI Voice Agent'`, the same table reception's call log uses, so from 22 Oct the two report queries were counting the AI pilot's 67 October calls (and 3 August test calls) as reception calls. Both now filter that author out. New `reports/kkc_reviews_within_week.sql` judges reviews at 3 and 7 days by month due, because a month's reviews cannot be judged on the 30-day measure until 30 days after it ends; it copies the retention query's CTEs and needs `classified AS MATERIALIZED`, or the inlined plan hits the statement timeout. "Lost in a month" for comparisons = the retention query run with each month's last day as `end_date`, reading the month before: run at today's date, earlier months look better only because they had longer to return. Run these one at a time: four in parallel against production hit the statement timeout while KKC was live | `reports/kkc_usage_summary.sql`, `reports/kkc_patient_retention.sql`, `reports/kkc_reviews_within_week.sql`, `CLAUDE.md` |

| 2026-11-09 | **KKC prescription: pharmacy hand-over lines in the footer, doctors and numbers on page 1.** At KKC's request the printed footer now holds only hand-over lines filled in by hand, `BILL PREPARED BY / DRUGS PACKED BY` and `DRUGS DELIVERED BY / TO` (the staff-ID and attender labels were dropped at KKC's request the same day), and "Prior registration avoids delay" is gone. The doctors and numbers moved to an English-only strip under the diagnosis on page 1 (`KKC_DOCTORS_LINE`, `KKC_CONTACT_LINE`: chief nephrologist / chief urologist, `EMERGENCY / APPT: 0422-2494333, 73588 41555, 73588 41666 (24/7)`). **Page 1 now holds 11 drugs, not 12** (`FIRST_PAGE_ITEMS`): the strip costs ~15 mm, and 12 drugs with long names then ran off page 1, where printing cuts wherever it runs out rather than breaking cleanly. Measured in real A4 prints (headless Chrome, react-to-print's zero margin) against the longest values on KKC prescriptions since August (60-character drug names, a 207-character diagnosis): 11 drugs leave 16.4 mm on page 1, and two-page capacity fell by exactly one drug (20 long-name / 24 typical, was 21 / 25), which KKC accepted. Screen measurements disagree with print (print CSS changes font sizes), so measure layout changes in a printed PDF. `DischargeCardModal` keeps the old footer; the uncontrolled page-2 spill on very long prescriptions is backlog R9 | `src/components/modals/PrescriptionModal.tsx`, `suggestions.md`, `CLAUDE.md` |
| 2026-11-23 | **Vercel Web Analytics.** `src/lib/webAnalytics.tsx` renders `<Analytics beforeSend={cleanAnalyticsEvent}>` in `App.tsx` and Connect's `main.tsx`. Every event drops the query string and hash (sign-in callbacks carry one-time codes and tokens there) and replaces UUIDs and long numbers in the path with `:id`; tested in `webAnalytics.test.ts`. Off on Capacitor native. Commit `81ca74b`, production `dpl_Hhj4HjYRkDqkbKfPXpXqZztTk7rc` | `src/lib/webAnalytics.tsx`, `webAnalytics.test.ts`, `src/App.tsx`, `src/connect/main.tsx`, `package.json`, `CLAUDE.md` |
| 2026-12-01 | **Transplant Patients tab in Reception and the doctor dashboard**, beside Admitted Patients. It is the Past Records list narrowed to transplant recipients, so the cards, Visit History, View Rx, call log and follow-up chips (Due Today … Stopped) are the same code, not a copy; the patients also stay in every normal Past Records chip. The cohort is `fetchTransplantPatientIds()`: prescriptions whose notes contain "transplant", then the `Diagnosis:` line checked by `isTransplantRecipientDiagnosis()`, which **excludes donors** ("renal transplant donor"). KKC had 18 patients with the word in a diagnosis on 1 Dec, one a donor. `fetchReceptionPastRecords` takes `cohort: 'transplant'` and intersects it with the chip's candidates; the decided-list cache key includes the cohort, and `fetchPastRecords` drops a response that arrives after the tab changed so one tab's list cannot land on the other. Cards on this tab show a **Last review / Upcoming review / Diagnosis** strip (`showReviewSummary`). The doctor dashboard has it too, as a **Transplant** tab after Admitted: `DoctorPastRecordsPanel` with `cohort="transplant"`, which lists the **whole hospital's cohort** rather than the doctor's own patients (small register, and both KKC doctors share one login), so `inScope()` skips `belongsToThisDoctor` there | `src/services/enterpriseReviewService.ts`, `src/services/transplantCohort.test.ts`, `src/components/enterprise/ReceptionDashboard.tsx`, `DoctorPastRecordsPanel.tsx`, `src/components/EnterpriseDoctorDashboard.tsx`, `PastRecordsPatientCard.tsx`, `CLAUDE.md` |
| 2026-12-01 | **The doctor/PA dashboard can give a patient a token.** Reception at KKC is sometimes too busy to register everyone, so a doctor walked the file to reception or logged in as reception himself. The queue header now has **Add Patient**: search by name or MR, pick the patient (badges show if they are already waiting for this or the other doctor), then **Add to queue** or **Add and prescribe**, which goes through the usual "Prescribe for … with MR …?" check. A new patient can be created only after a search, with name and age required, and an MR number already on file is refused with that patient offered instead, so a returning patient keeps one record. The row lands in the normal queue tagged **"Added by <PA or doctor>"** on both dashboards, and the action is logged in the PA audit trail (`write.queue.add_patient`). **Token numbers are now chosen by the database**: new RPC `queue_add_patient` assigns the token and queue number under a per-hospital advisory lock and refuses a token already active today (`token_taken`, next free in DETAIL) or a patient already waiting for that doctor (`already_in_queue`). Reception's registration calls it too, through the shared `queueRegistrationService`; before this, reception picked max+1 from the list it had loaded, nothing in the database prevented a clash, and KKC had 3 days since August with two patients on the same active token. If reception's token is taken in the meantime the form switches to the next free one. "Today" is IST. If the build reaches a database without the function it falls back to the old client-side numbering. Also: the doctor queue now shows and prescribes with the **queue row's own token** first (`item.token_number || patient.token_number`): with a patient in two doctors' queues, `patient.token_number` is the other visit's number, which the pharmacy would have called. Migration verified on the live database in a rolled-back transaction; the modal verified on a standalone page with every request faked | `sql/20261201_queue_add_patient.sql`, `src/services/queueRegistrationService.ts`, `src/components/enterprise/AddToQueueModal.tsx`, `src/components/EnterpriseDoctorDashboard.tsx`, `src/components/enterprise/ReceptionDashboard.tsx`, `suggestions.md`, `CLAUDE.md` |
| 2026-12-01 | **Doctor dashboard header fits tablets.** Five tabs plus Patient Feedback, Team & Audit, settings and reload shared one row, so below desktop width the tabs became a sideways scroll strip that slid under the buttons. Below `xl` (1280 px) the tool buttons now sit in the header under Dialysis Rx / BeanHealth AI and the tabs get a full-width row of five equal segments (3 + 2 on a phone), with no scroll; at `xl` and above it is one row as before. On a phone Patient Feedback and Team & Audit are icon-only (name in `title`/`aria-label`). One `renderToolButtons()` is placed twice with `xl:hidden` / `hidden xl:flex`, so there is still a single definition. Checked at 375, 768, 1024, 1279, 1280 and 1440 px on a network-blocked test page: no horizontal overflow | `src/components/EnterpriseDoctorDashboard.tsx`, `CLAUDE.md` |
| 2026-12-01 | **Reception tab bar fits tablets.** Live Queue, History Log, Past Records, Admitted, Transplant and the Token Asc/Desc button shared one strip that ran off the edge below desktop width. The tabs are now a full-width grid of five equal segments (3 + 2 on a phone) with shorter names below `xl` (Past Records / Admitted / Transplant), and Token Asc/Desc moved to the right end of the Doctor filter row, which shows on Live Queue and History Log only (the two lists it sorts) and now renders even when there is one doctor. Checked at 375, 768, 1024, 1279 and 1440 px on a network-blocked test page | `src/components/enterprise/ReceptionDashboard.tsx`, `CLAUDE.md` |
---

## Review Assignment Map — every writer of `hospital_patient_reviews`

A patient's review date and treating doctor can be set from **14 places**. Before
changing any of them, check this list: several are unscoped and can silently
repoint a *different* doctor's review.

### Database (2)
| Mechanism | Date | Doctor |
|---|---|---|
| `trg_sync_hospital_review_from_prescription` — AFTER INSERT/UPDATE on `hospital_prescriptions`. **Primary path.** Current definition: `sql/20260819_visit_supersedes_earlier_reviews.sql` (NOT `supabase/migrations/20260213_*`, which would reintroduce the duplicate-key error) | `NEW.next_review_date` | `NEW.doctor_id` |
| `pharmacy_mark_dispensed()` RPC — completes a review when the Rx is dispensed *on* its review date | closes only | patient-scoped |

### Application (12)
| Where | Doctor | Notes |
|---|---|---|
| `EnterpriseDoctorDashboard.upsertReviewFromPrescription` — 4 call sites (`handleSendToPharmacy` ×2, `handleResendToPharmacy`, `handleSendDialysisToPharmacy`) | logged-in | **Duplicates the DB trigger** — two implementations of one rule, currently in agreement |
| Pharmacy dispense → `syncReviewFromPrescription()` | `prescription.doctor_id` | |
| `AddFollowupModal` → `scheduleReviewForPatient()` | required in modal | Repoints the existing active review rather than inserting |
| Reception call log | existing row; insert falls back to last treating doctor | ⚠️ lookup **not doctor-scoped**, `order(next_review_date desc)` picks the furthest-out review |
| Doctor panel call log | logged-in | Doctor-scoped |
| Reception past registration | `walkInForm.doctorId` | |
| Discharge modal (`AdmittedPatientsPanel`) | `dischargeDoctorId` | Also carries `review_reason` |
| Track Patients → Add Patient | `addPatientForm.doctorId`, required | Refuses a review date with no doctor (fixed 20 Aug) |
| Track Patients → cancel / complete / reschedule | unchanged | |
| Reception walk-in **and doctor/PA Add Patient** — auto-complete on early visit (`queueRegistrationService.completeEarlyReview`) | patient-scoped | ⚠️ `order(next_review_date asc)` closes the **earliest** review, any doctor |
| `stopPatientFollowup` / `markPatientDeceased` / `admitPatientDirectly` | — | Cancel; date → null |
| Track Patients **bulk re-sync on page load** | patient-scoped | ⚠️ **worst offender**: builds one latest-Rx per *patient*, then stamps that date onto **every** pending review including the other doctor's — automatic, silent, no user action |

All four ownerless-review writers are now closed. `EnterpriseDoctorDashboard`'s
dead `handleSubmitCallLog` — which still carried the
`next_review_date: effectiveReviewDate || callLogTarget.reviewDate` fallback that
caused the SANDHANALAKSHMI overwrite — was deleted on 20 Aug rather than left to
be revived.

---

## Known Issues (To Be Fixed)

### [OPEN] Wrong patient on prescription — mismatched patient identity in PA prescription flow
**Reported:** 2026-03-12 | **File:** `src/components/EnterpriseDoctorDashboard.tsx`

A prescription typed for patient **Vishnu Patel (KNH/17/017575)** was sent and recorded under **Prabati (KNH/25/024744)**. Root cause is likely one of:

1. **Queue reorder misclick (most probable):** Live queue reorders during use; PA clicked Prescribe on Prabati's row thinking it was Vishnu's after the list shifted.
2. **Race condition in `handlePastRxForQueueItem`:** `selectedPatient` and `selectedQueueId` are set synchronously at the start, but the async Supabase fetch completes later. If the PA clicks "Past Rx" on two different patients in quick succession, the state can end up with Patient A's identity but Patient B's prescription content (or vice versa).
3. **Prescription picker misclick:** The picker modal is non-blocking — the queue behind it stays clickable. Clicking a second patient's "Past Rx" while the picker is open overwrites `selectedPatient` before the PA selects from the picker.

**Fixes applied (2026-03-12):**
- `pastRxQueueItem` cleared at the start of `handlePastRxForQueueItem` — prevents stale modal flash
- `pastRxQueueItem` cleared in both success paths of `handleSendToPharmacy` — prevents stale state persisting after send

**Still to consider:**
- Prominent patient name/MR banner inside PrescriptionModal so mismatch is obvious before sending
- Make the prescription picker overlay block queue interaction while open
- Add a send-confirmation step showing patient name + MR number

**Delete this entry once resolved.**

---

| 2026-04-10 | Wired the enterprise doctor dashboard past-records tab to the shared reception review service so it now uses the current reception past-records data model instead of the legacy doctor-only prescription query | `src/components/EnterpriseDoctorDashboard.tsx`, `CLAUDE.md` |
| 2026-04-10 | Added reception-style past-records panel to enterprise doctor dashboard with review filters, review-date filter, print list, call log modal, call history preview, and expandable Rx history | `src/components/enterprise/DoctorPastRecordsPanel.tsx`, `src/components/EnterpriseDoctorDashboard.tsx`, `CLAUDE.md` |

## Git / Branch Notes

### This repo has two unrelated git histories
The local V7 codebase and the remote `main` branch on GitHub have **no common ancestor** (`git merge-base` returns nothing). They are separate lineages. The local snapshot was taken as a full copy — not cloned from the remote.

- **Remote `main`** — older divergent line with its own commit history
- **Local / v8** — V7 snapshot (already contains all the same fixes as remote main) + new features built here

**Do NOT assume remote `main` has features missing from local just because `git log` shows different commits. Always verify by checking the actual file contents before concluding anything is missing.**

### Lesson learned (2026-03-12)
When `git pull` showed "no common ancestor" and listed ~10 remote commits not in local history, the assumption was made that those 10 fixes were absent from the local codebase. This was **wrong** — the fixes were already present in the V7 snapshot (the code was taken after those fixes). The git history divergence does not mean the code is behind. **Always grep/read the actual files to confirm whether a fix is present before warning the user.**
