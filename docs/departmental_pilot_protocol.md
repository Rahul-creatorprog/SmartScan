# Departmental College Pilot Protocol (Phase 15)

## 1. Pilot Objectives
To deploy SmartScan in a controlled departmental evaluation (e.g. Department of Computer Science & Engineering) during an official Continuous Internal Assessment (CIA) evaluation cycle.

The objective is to measure:
1. **Workload Reduction**: Average time required to enter marks for a batch of 60 students (Manual Entry vs. SmartScan).
2. **Recognition Accuracy**:
   - Register Number OMR recognition accuracy.
   - Subject Code OMR recognition accuracy.
   - Handwritten marks recognition accuracy across different examiner pens (blue ballpoint, black gel, pencil).
3. **Faculty Correction Rate**: Percentage of fields requiring manual adjustment on the desktop review panel prior to approval.
4. **Automation Reliability**: Zero data-corruption incidents into the institutional portal.

---

## 2. Experimental Setup & Batch Size

- **Target Course**: CS8501 - Theory of Computation / Data Structures.
- **Sample Size**: 2 Faculty Evaluators, 120 Corrected Answer Booklets.
- **Hardware**: Faculty's personal mobile phones (Android / iOS) + College desktop PC running Google Chrome.
- **Ground Truth**: Manual ledger records compiled by faculty prior to scanning.

---

## 3. Quantitative Evaluation Metrics

$$\text{Recognition Accuracy} = \frac{\text{Correctly Recognized Fields}}{\text{Total Fields Scanned}} \times 100\%$$

$$\text{Workload Reduction} = \frac{T_{\text{manual}} - T_{\text{smartscan}}}{T_{\text{manual}}} \times 100\%$$

$$\text{Correction Rate} = \frac{\text{Fields Modified by Faculty}}{\text{Total Approved Fields}} \times 100\%$$

---

## 4. Operational Safety Guidelines for Faculty Evaluators

1. **Always Inspect the Floating Panel**:
   - Never click "✓ Approve & Enter" without visually scanning the high-resolution crop thumbnails against the recognized numbers.
2. **Ambiguity Resolution**:
   - If a mark has an amber border (confidence $< 85\%$), double-check the student's booklet pen stroke before approving.
3. **Fallback Procedures**:
   - In the event of Wi-Fi latency or portal unresponsiveness, click **Export to Excel** to instantly generate an institutional `.xlsx` ledger without losing any scanned marks.
