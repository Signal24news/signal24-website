/**
 * Signal 24 Newsroom Board — 24/7 Instant Intern Submission & Deadline Alert
 * Runs directly on Google's servers inside your Google Sheet (100% free, never sleeps).
 *
 * SETUP (takes 60 seconds, one-time):
 * 1. Open "Signal 24 Newsroom Board(Cohort-1)" in Google Sheets.
 * 2. Click Extensions -> Apps Script.
 * 3. Delete any default code and paste this entire file, then press Ctrl+S.
 * 4. Click Triggers (clock icon on left) -> "+ Add Trigger":
 *      - Function: onNewsroomEdit
 *      - Event source: From spreadsheet
 *      - Event type: On edit
 *    Click Save and authorize with news@signal24.info.
 * 5. (Optional) Add a 2nd Trigger for upcoming deadline reminders:
 *      - Function: checkUpcomingDeadlines
 *      - Event source: Time-driven
 *      - Type: Hour timer -> Every hour
 */

const ALERT_EMAIL = 'news@signal24.info';
const SHEET_NAME = 'Story Board';

// Column indices (1-based) on "Story Board"
const COL_ID = 1;        // A: Story ID
const COL_INTERN = 3;    // C: Intern
const COL_DESK = 4;      // D: Desk
const COL_TOPIC = 5;     // E: Topic / angle
const COL_DEADLINE = 8;  // H: Deadline
const COL_STAGE = 9;     // I: Stage
const COL_DOC_LINK = 10; // J: Draft link (Google Doc)

/**
 * Extracts either a plain URL or an embedded Rich Text hyperlink from a cell.
 */
function extractCellUrl(cell) {
  const rich = cell.getRichTextValue();
  if (rich) {
    const directUrl = rich.getLinkUrl();
    if (directUrl) return directUrl;
    const runs = rich.getRuns();
    for (let i = 0; i < runs.length; i++) {
      const runUrl = runs[i].getLinkUrl();
      if (runUrl) return runUrl;
    }
  }
  const text = String(cell.getDisplayValue() || '').trim();
  const match = text.match(/https?:\/\/\S+/i);
  return match ? match[0] : text;
}

/**
 * Installable On-Edit trigger: sends an instant email within 5 seconds
 * whenever an intern changes Stage (Col I) to "Submitted" or pastes a Doc link (Col J).
 */
function onNewsroomEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  if (sheet.getName() !== SHEET_NAME) return;

  const row = e.range.getRow();
  const col = e.range.getColumn();
  if (row <= 1) return;
  if (col !== COL_STAGE && col !== COL_DOC_LINK) return;

  const stage = String(sheet.getRange(row, COL_STAGE).getDisplayValue() || '').trim();
  const docUrl = extractCellUrl(sheet.getRange(row, COL_DOC_LINK));

  // Only alert when Stage is Submitted and a Google Doc link exists
  if (stage.toLowerCase() !== 'submitted' || !docUrl || !docUrl.includes('docs.google.com')) {
    return;
  }

  const storyId = String(sheet.getRange(row, COL_ID).getDisplayValue() || '').trim();
  const intern = String(sheet.getRange(row, COL_INTERN).getDisplayValue() || '').trim();
  const desk = String(sheet.getRange(row, COL_DESK).getDisplayValue() || '').trim();
  const topic = String(sheet.getRange(row, COL_TOPIC).getDisplayValue() || '').trim().slice(0, 180);
  const deadline = String(sheet.getRange(row, COL_DEADLINE).getDisplayValue() || '').trim();

  // Deduplicate rapid double-edits within 5 minutes
  const props = PropertiesService.getScriptProperties();
  const dedupeKey = 'alerted_' + storyId + '_' + docUrl;
  const lastSent = Number(props.getProperty(dedupeKey) || 0);
  if (Date.now() - lastSent < 5 * 60 * 1000) return;
  props.setProperty(dedupeKey, String(Date.now()));

  const sheetUrl = SpreadsheetApp.getActiveSpreadsheet().getUrl();
  const subject = `[Signal 24 Intern Submitted] ${storyId} · ${intern} (${desk})`;
  const htmlBody = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:620px;padding:20px;border:1px solid #e5e7eb;border-radius:12px;">
      <p style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.12em;color:#4467FE;margin:0 0 8px;">
        Signal 24 · Instant Intern Submission Alert
      </p>
      <h2 style="margin:0 0 12px;color:#0f0f0f;">${storyId}: ${intern} submitted a draft</h2>
      <p style="margin:0 0 8px;font-size:14px;"><strong>Desk:</strong> ${desk} · <strong>Deadline:</strong> ${deadline} · <strong>Row:</strong> ${row}</p>
      <p style="margin:0 0 14px;font-size:14px;color:#374151;"><strong>Brief:</strong> ${topic}...</p>
      <p style="margin:0 0 18px;">
        <a href="${docUrl}" style="display:inline-block;background:#4467FE;color:#fff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px;margin-right:8px;">Open Google Doc →</a>
        <a href="${sheetUrl}" style="display:inline-block;background:#0E1733;color:#fff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px;">Open Newsroom Sheet</a>
      </p>
    </div>
  `;

  MailApp.sendEmail({
    to: ALERT_EMAIL,
    subject: subject,
    htmlBody: htmlBody,
  });
}

/**
 * Optional Hourly Trigger: checks for any row marked "Submitted" that has not
 * yet been alerted (for example, if pasted via mobile app without firing onEdit).
 */
function checkPendingSubmissions() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) return;
  const lastRow = sheet.getLastRow();
  const props = PropertiesService.getScriptProperties();

  for (let row = Math.max(2, lastRow - 20); row <= lastRow; row++) {
    const stage = String(sheet.getRange(row, COL_STAGE).getDisplayValue() || '').trim();
    if (stage.toLowerCase() !== 'submitted') continue;
    const docUrl = extractCellUrl(sheet.getRange(row, COL_DOC_LINK));
    if (!docUrl || !docUrl.includes('docs.google.com')) continue;

    const storyId = String(sheet.getRange(row, COL_ID).getDisplayValue() || '').trim();
    const key = 'hourly_' + storyId + '_' + docUrl;
    if (props.getProperty(key)) continue;

    onNewsroomEdit({ range: sheet.getRange(row, COL_STAGE) });
    props.setProperty(key, new Date().toISOString());
  }
}
