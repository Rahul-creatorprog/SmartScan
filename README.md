# SmartScan — Complete Examination Marks Entry Automation System

SmartScan is an institutional-grade, web-based examination marks-entry automation system engineered to eliminate repetitive manual data entry for college faculty. It bridges physical examination answer booklets with digital marks-entry portals (such as NetKampuss or custom ERPs) through real-time mobile scanning, computer vision, local handwritten numeral recognition, managed cloud browser automation, and human-in-the-loop verification.

---

## Complete Multi-Subsystem Architecture

```
 [Mobile Phone Camera] (HTTPS / WebSockets / HTML5 Media)
          │
          │ Uploads Raw Answer Booklet
          ▼
 ┌─────────────────────────────────────────────────────────┐
 │               SmartScan Central Backend                 │
 │  - FastAPI Gateway & WebSocket Connection Broker        │
 │  - Session Pairing Engine (Zero-Trust Ephemeral Tokens) │
 │  - Phase 3: OpenCV Preprocessing (4-pt Warp & CLAHE)    │
 │  - Phase 4: OMR Recognition (Bubble Fill Density)       │
 │  - Phase 5: HTR Classifier (0-9 + Blank vs Zero)        │
 │  - Phase 11: Validation Engine (Max Marks & CO Checks)  │
 │  - Async MongoDB Driver (Motor) with TTL Purging        │
 └────────────────────────────┬────────────────────────────┘
                              │
               WebSocket Real-Time Broadcast
                              │
                              ▼
 ┌─────────────────────────────────────────────────────────┐
 │               SmartScan Desktop Workspace               │
 │                                                         │
 │  ┌───────────────────────────────────────────────────┐  │
 │  │        College Examination Portal (e.g. NetKampuss)│  │
 │  │                                                   │  │
 │  │   Reg.No: [2114001001] [Q1: 1.0] [Q7a: 4.5] ...   │  │
 │  └───────────────────────────────────────────────────┘  │
 │  ┌───────────────────────────────────────────────────┐  │
 │  │      Floating Review Panel (Overlay Companion UI) │  │
 │  │   - Status: Mobile Camera Paired (QR)             │  │
 │  │   - Student: 2114001001 | Subject: CS8501         │  │
 │  │   - Side-by-Side: [Examiner Crop] vs [Edit Input] │  │
 │  │   - Totals: Sec A (2.5) | Sec B (7.5) | Total (45)│  │
 │  │   - [✓ Approve & Enter] [✕ Reject / Rescan]       │  │
 │  └───────────────────────────────────────────────────┘  │
 │                            │                            │
 │            Playwright DOM Automation Engine             │
 │  - Table & Row Scoping: Locates student by Reg.No       │
 │  - Read-Back Verification: Compares written vs expected │
 │  - Persists & Scrapes Portal Toast Confirmation         │
 └─────────────────────────────────────────────────────────┘
```

---

## System Subsystems Map

| Subsystem | Implemented Module | Status |
|---|---|---|
| **1. Mobile Scanning Interface** | `frontend/mobile/` (`index.html`, `scanner.js`, `scanner.css`) | Production Ready |
| **2. Central Backend & WebSocket Broker** | `backend/` (`main.py`, `config.py`, `websocket/`) | Production Ready |
| **3. Image Preprocessing Engine** | `recognition/preprocessing/` (Canny, Warp, CLAHE, Shadow Div) | Production Ready |
| **4. OMR Recognition Engine** | `recognition/omr/` (`omr_engine.py`, `booklet_template.py`) | Production Ready |
| **5. Handwritten Marks Recognition** | `recognition/handwriting/` (`model.py`, `classifier.py`) | Production Ready |
| **6. Managed Cloud Browser** | `browser_automation/` (`browser_manager.py`, `session_manager.py`)| Production Ready |
| **7. Automatic Page Detection** | `browser_automation/page_detector.py` | Production Ready |
| **8. Floating Desktop Review Panel** | `frontend/desktop/` (`panel.html`, `panel.js`, `panel.css`) | Production Ready |
| **9. Adaptive Field Mapping** | `browser_automation/` (`dom_analyzer.py`, `field_mapper.py`) | Production Ready |
| **10. Marks Entry & Read-Back Verification** | `browser_automation/marks_entry.py` | Production Ready |
| **11. Validation Engine** | `validation/validator.py` | Production Ready |
| **12. Fallback Exporter** | `exports/exporter.py` (Excel `.xlsx` and CSV) | Production Ready |
| **13. Synthetic Testing Portals** | `testing_portals/portal_a/` (Horizontal Marks Table) | Production Ready |

---

## Live Interactive Interfaces

When running `uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000`:
- **Mobile Scanning Camera**: `http://localhost:8000/mobile/?session=faculty-101`
- **Floating Desktop Review Panel**: `http://localhost:8000/desktop/?session=faculty-101`
- **Simulated College Examination Portal**: `http://localhost:8000/test-portal-a/`
- **Interactive OpenAPI Documentation**: `http://localhost:8000/docs`
- **Diagnostic Telemetry & Health Probe**: `http://localhost:8000/api/v1/system/health`

---

## Running the Automated Test Suite

```powershell
pytest tests/ -v
```

Verifies:
1. System diagnostic health and MongoDB status reporting.
2. Isolated desktop and mobile WebSocket pairing and ping/pong handshakes.
3. Multi-part booklet upload and WebSocket broadcast.
4. Document boundary detection, 4-point homography warp, and shadow removal.
5. OMR bubble fill integration and Register Number decoding.
6. Handwritten mark classification and crop slicing.
7. Validation engine constraints (Section A/B/C maximums and arithmetic totals).
8. Fallback CSV and Excel export generation.
9. Testing portals and desktop panel serving.
