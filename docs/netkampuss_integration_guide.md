# NetKampuss Integration Audit & Safety Playbook

## 1. Executive Summary & Zero-Risk Directive

SmartScan is architected to operate independently of any single institutional website. Since the original NetKampuss source code is proprietary and developers cannot be expected to make bespoke API modifications, integration must be executed via non-intrusive browser automation with **zero risk to official student records**.

> [!CAUTION]
> Never test automation scripts against live production student databases. All initial verification must take place in an authorized staging or sandbox environment.

---

## 2. Authorized Integration Workflow

When college administrators grant authorized faculty access to NetKampuss:

```
[Phase 14.1: Authorized Reconnaissance]
         │
         ▼
[Phase 14.2: DOM Schema Capture via DOMAnalyzer]
         │
         ▼
[Phase 14.3: Learning Mode Field Proposal]
         │
         ▼
[Phase 14.4: Staging Sandbox Verification]
         │
         ▼
[Phase 14.5: Immutable PortalConfig Persistence in MongoDB]
```

### Step 1: DOM Reconnaissance
1. Log into the NetKampuss portal inside the SmartScan-managed browser.
2. Navigate to the active Continuous Internal Assessment (CIA) marks entry page.
3. Open Developer Tools (or run `DOMAnalyzer.analyze_marks_table(page)`).
4. Identify the layout paradigm:
   - **Type A**: Horizontal table (Student Rows $\times$ Question Columns).
   - **Type B**: Individual candidate card/modal.
   - **Type C**: Vertical question-wise list.

### Step 2: Learning Mode Registration
Register the verified schema in the `portal_configs` MongoDB collection:
```json
{
  "portal_id": "netkampuss_v1_cia",
  "portal_name": "NetKampuss CIA Evaluation Portal",
  "base_url": "https://erp.college.edu/netkampuss",
  "layout_type": "horizontal_table",
  "student_row_selector": "table.marks-grid tr",
  "reg_no_locator": {
    "selector_type": "column_index",
    "selector_value": "1"
  },
  "question_field_locators": {
    "Q1": { "selector_type": "column_index", "selector_value": "3" },
    "Q2": { "selector_type": "column_index", "selector_value": "4" },
    "Q7a": { "selector_type": "column_index", "selector_value": "7" },
    "Q10a": { "selector_type": "column_index", "selector_value": "10" }
  },
  "save_button_locator": {
    "selector_type": "role_button",
    "selector_value": "Save Marks"
  },
  "is_verified": true
}
```

### Step 3: Read-Back Verification Rule
In production NetKampuss integration, the **Read-Back Verification** loop is mandatory:
1. Every input filled by Playwright must immediately be read back from the DOM.
2. If the read-back value differs by even one decimal point from the faculty-approved mark, execution halts instantly.
3. The original Save button is only triggered after all student fields pass read-back checks.
