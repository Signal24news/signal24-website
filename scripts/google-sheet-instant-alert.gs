/**
 * Signal 24 Newsroom Board — 24/7 Autonomous Intern Trigger, Two-Way Sheet Bridge & Auto-Sync
 * (`scripts/google-sheet-instant-alert.gs`)
 *
 * Runs directly on Google's servers inside "Signal 24 Newsroom Board(Cohort-1)" (100% free, never sleeps).
 *
 * SUPER-EASY 60-SECOND ACTIVATION:
 * 1. Open "Signal 24 Newsroom Board(Cohort-1)" -> Extensions -> Apps Script.
 * 2. Replace all code in `Code.gs` with this entire file and press Ctrl+S.
 * 3. Refresh your Google Sheet tab: a new **"⚡ Signal 24 Desk"** menu appears in the top toolbar!
 * 4. Click **⚡ Signal 24 Desk -> 1. Activate 24/7 Automation (Set Secret & Triggers)**,
 *    paste your `WATCHDOG_SECRET`, and click OK. (It installs the instant + 15-min triggers automatically!)
 * 5. (Optional for instant Column L "Changes needed" write-back): In Apps Script, click
 *    **Deploy -> New deployment -> Web app** (Execute as: `Me`, Access: `Anyone`), copy the
 *    `https://script.google.com/macros/s/.../exec` URL, and send that URL here in chat (or save as
 *    `SHEET_BRIDGE_URL` in GitHub Secrets & Cloudflare Pages).
 */

const ALERT_EMAIL = 'news@signal24.info';
const SITE_URL = 'https://signal24.info';
const STORY_BOARD_TAB = 'Story Board';
const INTERNS_TAB = 'Interns';

// Column indices (1-based) on "Story Board"
const COL_ID = 1;          // A: Story ID
const COL_ASSIGNED_ON = 2; // B: Assigned on
const COL_INTERN = 3;      // C: Intern
const COL_DESK = 4;        // D: Desk
const COL_TOPIC = 5;       // E: Topic / angle (full brief + Keyword + DUE time)
const COL_SOURCES = 6;     // F: Starting sources
const COL_STORY_TYPE = 7;  // G: Story type
const COL_DEADLINE = 8;    // H: Deadline
const COL_STAGE = 9;       // I: Stage
const COL_DOC_LINK = 10;   // J: Draft link (Google Doc)
const COL_SUBMITTED = 11;  // K: Submitted on
const COL_FEEDBACK = 12;   // L: Editor feedback
const COL_PUB_LINK = 13;   // M: Published link
const COL_STATUS = 14;     // N: Status
const COL_ON_TIME = 15;    // O: On time?

/**
 * Adds the "⚡ Signal 24 Desk" toolbar menu inside Google Sheets for 1-click setup & sync.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('⚡ Signal 24 Desk')
    .addItem('1. Activate 24/7 Automation (Set Secret & Triggers)', 'activateSignal24Automation')
    .addSeparator()
    .addItem('2. Review Pending "Submitted" Rows Now', 'manualSweepSubmissions')
    .addItem('3. Sync Published URLs & Leaderboard from signal24.info', 'manualSyncPublishedAndLeaderboard')
    .addToUi();
}

/**
 * 1-Click Setup Wizard inside Google Sheets:
 * Saves WATCHDOG_SECRET, installs `onNewsroomEdit` + 15-min `sweepSubmissionsAndDeadlines` triggers
 * cleanly (removing any old duplicates), and tests connection to `signal24.info/api/intern-trigger`.
 */
function activateSignal24Automation() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const existing = props.getProperty('WATCHDOG_SECRET') || '';

  const resp = ui.prompt(
    '⚡ Activate Signal 24 24/7 Intern Desk',
    existing
      ? 'WATCHDOG_SECRET is already saved. Paste a new secret to update it, or leave blank and click OK to keep the existing secret & refresh triggers:'
      : 'Paste your WATCHDOG_SECRET (same value used in Cloudflare Pages / GitHub Secrets):',
    ui.ButtonSet.OK_CANCEL
  );

  if (resp.getSelectedButton() !== ui.Button.OK) return;
  const typed = String(resp.getResponseText() || '').trim();
  const finalSecret = typed || existing;

  if (!finalSecret) {
    ui.alert('Missing Secret', 'Please paste your WATCHDOG_SECRET to connect Google Sheets to Signal 24.', ui.ButtonSet.OK);
    return;
  }

  props.setProperty('WATCHDOG_SECRET', finalSecret);

  // Clean up old triggers for our functions so duplicates never pile up
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const triggers = ScriptApp.getProjectTriggers();
  for (let i = 0; i < triggers.length; i++) {
    const fn = triggers[i].getHandlerFunction();
    if (fn === 'onNewsroomEdit' || fn === 'checkPendingSubmissions' || fn === 'sweepSubmissionsAndDeadlines') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }

  // Install instant On-Edit trigger + 15-minute backup & deadline/RSS sync trigger
  ScriptApp.newTrigger('onNewsroomEdit').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('sweepSubmissionsAndDeadlines').timeBased().everyMinutes(15).create();

  ui.alert(
    '✓ Signal 24 24/7 Intern Desk Activated!',
    '1. Instant On-Edit submission trigger is LIVE.\n' +
      '2. 15-minute mobile-edit, overdue-deadline & RSS published-link sync is LIVE.\n\n' +
      'Whenever any intern flips Stage to "Submitted", Signal 24 will automatically verify links, check facts & photos, edit, and email you.',
    ui.ButtonSet.OK
  );
}

function manualSweepSubmissions() {
  sweepSubmissionsAndDeadlines();
  SpreadsheetApp.getUi().alert('✓ Checked Story Board for pending Submitted drafts and synced live stories.');
}

function manualSyncPublishedAndLeaderboard() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const matched = syncPublishedStoriesFromRss(ss);
  refreshInternLeaderboard(ss);
  SpreadsheetApp.getUi().alert('✓ Synced ' + matched + ' newly published story link(s) from signal24.info and refreshed the Interns leaderboard.');
}

/**
 * Extracts either a plain URL or an embedded Rich Text hyperlink from a cell.
 */
function extractCellUrl(cell) {
  let raw = '';
  const rich = cell.getRichTextValue();
  if (rich) {
    const directUrl = rich.getLinkUrl();
    if (directUrl) raw = directUrl;
    if (!raw) {
      const runs = rich.getRuns();
      for (let i = 0; i < runs.length; i++) {
        const runUrl = runs[i].getLinkUrl();
        if (runUrl) {
          raw = runUrl;
          break;
        }
      }
    }
  }
  if (!raw) {
    const text = String(cell.getDisplayValue() || '').trim();
    const match = text.match(/https?:\/\/\S+/i);
    raw = match ? match[0] : text;
  }
  const cleanMatch = String(raw || '').split(/[?#]/)[0].match(/https?:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{20,})/i);
  if (cleanMatch) {
    return 'https://docs.google.com/document/d/' + cleanMatch[1];
  }
  return String(raw || '').trim();
}

/**
 * Reads a full Story Board row into a structured object.
 */
function readRowPayload(sheet, row) {
  const vals = sheet.getRange(row, 1, 1, 15).getDisplayValues()[0];
  const docUrl = extractCellUrl(sheet.getRange(row, COL_DOC_LINK));
  return {
    row: row,
    storyId: String(vals[0] || '').trim(),
    assignedOn: String(vals[1] || '').trim(),
    intern: String(vals[2] || '').trim(),
    desk: String(vals[3] || '').trim(),
    brief: String(vals[4] || '').trim(),
    startingSources: String(vals[5] || '').trim(),
    storyType: String(vals[6] || 'News').trim(),
    deadline: String(vals[7] || '').trim(),
    stage: String(vals[8] || '').trim(),
    docUrl: String(docUrl || '').trim(),
    submittedOn: String(vals[10] || '').trim(),
    editorFeedback: String(vals[11] || '').trim(),
    publishedUrl: String(vals[12] || '').trim(),
    status: String(vals[13] || '').trim(),
    onTime: String(vals[14] || '').trim(),
  };
}

/**
 * Computes a content fingerprint so fixing a Google Doc and flipping Stage back
 * from "Changes needed" -> "Submitted" ALWAYS re-triggers verification.
 */
function buildSubmissionFingerprint(item) {
  let docRev = '';
  const m = String(item.docUrl || '').match(/\/d\/([a-zA-Z0-9_-]{20,})/);
  if (m) {
    try {
      const file = DriveApp.getFileById(m[1]);
      docRev = String(file.getLastUpdated().getTime());
    } catch (err) {
      docRev = String((item.editorFeedback || '').length);
    }
  }
  return [item.storyId, item.stage.toLowerCase(), item.docUrl, docRev].join('|');
}

/**
 * Triggers `/api/intern-trigger` on Cloudflare Pages to dispatch the GitHub Action verifier.
 */
function triggerInternPipeline(item, triggerSource) {
  const props = PropertiesService.getScriptProperties();
  const secret = props.getProperty('WATCHDOG_SECRET') || '';

  const dedupeKey = 'triggered_' + item.storyId;
  const lastFp = props.getProperty(dedupeKey) || '';
  const currentFp = buildSubmissionFingerprint(item);

  if (lastFp === currentFp) {
    return false;
  }

  if (!item.submittedOn) {
    const todayStr = Utilities.formatDate(new Date(), 'Asia/Karachi', 'dd MMM yyyy');
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(STORY_BOARD_TAB);
    if (sheet) {
      sheet.getRange(item.row, COL_SUBMITTED).setValue(todayStr);
      item.submittedOn = todayStr;
    }
  }

  if (secret) {
    try {
      const res = UrlFetchApp.fetch(SITE_URL + '/api/intern-trigger', {
        method: 'post',
        contentType: 'application/json',
        headers: {
          Authorization: 'Bearer ' + secret,
        },
        payload: JSON.stringify({
          triggerSource: triggerSource,
          submission: item,
        }),
        muteHttpExceptions: true,
      });
      const code = res.getResponseCode();
      if (code >= 200 && code < 300) {
        props.setProperty(dedupeKey, currentFp);
        return true;
      }
      Logger.log('intern-trigger HTTP ' + code + ': ' + res.getContentText());
    } catch (err) {
      Logger.log('intern-trigger error: ' + err);
    }
  }

  const sheetUrl = SpreadsheetApp.getActiveSpreadsheet().getUrl();
  MailApp.sendEmail({
    to: ALERT_EMAIL,
    subject: '[Signal 24 Intern Submitted · Run Menu Step 1] ' + item.storyId + ' · ' + item.intern,
    htmlBody:
      '<p><strong>' + item.storyId + ' (' + item.intern + ' · ' + item.desk + ')</strong> was marked Submitted.</p>' +
      '<p><em>Click <strong>⚡ Signal 24 Desk -> 1. Activate 24/7 Automation</strong> in your Google Sheet toolbar once so the AI Verifier runs automatically.</em></p>' +
      '<p><a href="' + item.docUrl + '">Open Google Doc</a> · <a href="' + sheetUrl + '">Open Story Board</a></p>',
  });
  props.setProperty(dedupeKey, currentFp);
  return false;
}

/**
 * Installable On-Edit trigger: fires within seconds whenever an intern sets
 * Stage (Col I) to "Submitted" or pastes a Google Doc link in Col J.
 */
function onNewsroomEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  if (sheet.getName() !== STORY_BOARD_TAB) return;

  const row = e.range.getRow();
  const col = e.range.getColumn();
  if (row <= 1) return;
  if (col !== COL_STAGE && col !== COL_DOC_LINK) return;

  const item = readRowPayload(sheet, row);
  if (!item.storyId || !item.intern) return;
  if (item.publishedUrl || ['approved', 'dropped', 'dismissed'].indexOf(item.stage.toLowerCase()) !== -1) {
    return;
  }

  if (item.stage.toLowerCase() === 'submitted' && item.docUrl) {
    triggerInternPipeline(item, 'onEdit');
  }
}

/**
 * Automatic RSS-to-Sheet Published Link Sync:
 * Even without deploying a Web App URL, checks `https://signal24.info/rss.xml` every 15 minutes
 * and automatically marks matching open Story Board rows Approved + Published + fills Column M!
 */
function syncPublishedStoriesFromRss(ss) {
  try {
    const board = ss.getSheetByName(STORY_BOARD_TAB);
    if (!board) return 0;
    const res = UrlFetchApp.fetch(SITE_URL + '/rss.xml', { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return 0;
    const xml = res.getContentText();
    const itemBlocks = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
    if (!itemBlocks.length) return 0;

    const rssStories = [];
    for (let i = 0; i < Math.min(itemBlocks.length, 35); i++) {
      const b = itemBlocks[i];
      const title = ((b.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i) || b.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '').trim();
      const link = ((b.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '').trim();
      const author = ((b.match(/<dc:creator><!\[CDATA\[([\s\S]*?)\]\]><\/dc:creator>/i) || b.match(/<author>([\s\S]*?)<\/author>/i) || [])[1] || '').trim();
      if (title && link && author) {
        rssStories.push({ title: title, link: link, author: author.toLowerCase() });
      }
    }

    const lastRow = board.getLastRow();
    const startRow = Math.max(2, lastRow - 35);
    let updatedCount = 0;

    for (let row = startRow; row <= lastRow; row++) {
      const item = readRowPayload(board, row);
      if (!item.storyId || !item.intern || item.publishedUrl) continue;
      if (['dropped', 'dismissed'].indexOf(item.stage.toLowerCase()) !== -1) continue;

      const internTokens = item.intern.toLowerCase().split(/\s+/).filter(function (w) { return w.length >= 3; });
      const kwMatch = item.brief.match(/Keyword:\s*["“']([^"”']+)["”']/i);
      const kwWords = (kwMatch ? kwMatch[1] : item.brief.slice(0, 90))
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(function (w) { return w.length >= 4; });

      for (let j = 0; j < rssStories.length; j++) {
        const rs = rssStories[j];
        const sameAuthor = internTokens.length > 0 && internTokens.every(function (t) { return rs.author.indexOf(t) !== -1; });
        if (!sameAuthor) continue;

        const hay = (rs.title + ' ' + rs.link).toLowerCase();
        let shared = 0;
        for (let k = 0; k < kwWords.length; k++) {
          if (hay.indexOf(kwWords[k]) !== -1) shared++;
        }

        // Check that this RSS link isn't already assigned to an earlier row
        let alreadyUsed = false;
        for (let checkR = Math.max(2, lastRow - 50); checkR <= lastRow; checkR++) {
          if (String(board.getRange(checkR, COL_PUB_LINK).getDisplayValue() || '').trim() === rs.link) {
            alreadyUsed = true;
            break;
          }
        }
        if (alreadyUsed) continue;

        if (shared >= 2) {
          board.getRange(row, COL_STAGE).setValue('Approved');
          board.getRange(row, COL_PUB_LINK).setValue(rs.link);
          // Col N (Status) is computed automatically by the N2 ARRAYFORMULA.
          if (!item.editorFeedback || item.editorFeedback.indexOf('[Desk QA Verified') === 0) {
            board.getRange(row, COL_FEEDBACK).setValue('Approved and published on Signal 24: ' + rs.link);
          }
          updatedCount++;
          break;
        }
      }
    }

    if (updatedCount > 0) {
      refreshInternLeaderboard(ss);
    }
    return updatedCount;
  } catch (err) {
    Logger.log('syncPublishedStoriesFromRss error: ' + err);
    return 0;
  }
}

/**
 * 15-Minute Time-Driven Trigger:
 * 1. Syncs any newly published intern articles from `signal24.info/rss.xml` back to `Story Board` & `Interns`.
 * 2. Sweeps recent rows for any "Submitted" story missed by mobile edits.
 * 3. Checks for overdue "Assigned" stories (> 2 hours past deadline) and emails Saad a 1-time alert.
 */
function sweepSubmissionsAndDeadlines() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  syncPublishedStoriesFromRss(ss);

  const sheet = ss.getSheetByName(STORY_BOARD_TAB);
  if (!sheet) return;
  const lastRow = sheet.getLastRow();
  const props = PropertiesService.getScriptProperties();
  const now = new Date();

  const startRow = Math.max(2, lastRow - 30);
  const overdueItems = [];

  for (let row = startRow; row <= lastRow; row++) {
    const item = readRowPayload(sheet, row);
    if (!item.storyId || !item.intern || item.publishedUrl) continue;

    const stageLower = item.stage.toLowerCase();
    if (stageLower === 'submitted' && item.docUrl) {
      triggerInternPipeline(item, 'sweep15m');
      continue;
    }

    if (stageLower === 'assigned' && item.deadline) {
      const overdueKey = 'overdue_alerted_' + item.storyId + '_' + item.deadline;
      if (props.getProperty(overdueKey)) continue;

      const parsedDeadline = parsePakistaniDeadline(item.deadline, item.brief);
      if (parsedDeadline && now.getTime() - parsedDeadline.getTime() > 2 * 60 * 60 * 1000) {
        overdueItems.push(item);
        props.setProperty(overdueKey, now.toISOString());
      }
    }
  }

  if (overdueItems.length > 0) {
    sendOverdueDigestEmail(overdueItems);
  }
}

function parsePakistaniDeadline(deadlineCell, briefText) {
  try {
    const baseDate = new Date(deadlineCell + ' 21:00:00 GMT+0500');
    if (isNaN(baseDate.getTime())) return null;

    const dueMatch = String(briefText || '').match(/DUE:[^)]*?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
    if (dueMatch) {
      let hr = parseInt(dueMatch[1], 10);
      const min = dueMatch[2] ? parseInt(dueMatch[2], 10) : 0;
      const ampm = dueMatch[3].toLowerCase();
      if (ampm === 'pm' && hr < 12) hr += 12;
      if (ampm === 'am' && hr === 12) hr = 0;
      const dateOnly = Utilities.formatDate(baseDate, 'Asia/Karachi', 'dd MMM yyyy');
      const exact = new Date(
        dateOnly + ' ' + String(hr).padStart(2, '0') + ':' + String(min).padStart(2, '0') + ':00 GMT+0500'
      );
      if (!isNaN(exact.getTime())) return exact;
    }
    return baseDate;
  } catch (e) {
    return null;
  }
}

function sendOverdueDigestEmail(items) {
  const blocks = items
    .map(function (it) {
      const firstName = it.intern.split(' ')[0];
      const nudge =
        'Hi ' +
        firstName +
        ', checking in on ' +
        it.storyId +
        ' (' +
        it.desk +
        ' desk), which passed its deadline (' +
        it.deadline +
        '). Please share your Google Doc link and flip Stage to Submitted within the next hour, or let me know if we should reassign this slot.';
      return (
        '<div style="margin-bottom:16px;padding:14px;border:1px solid #fecaca;background:#fef2f2;border-radius:10px;">' +
        '<p style="margin:0 0 6px;font-weight:700;color:#991b1b;">' +
        it.storyId +
        ' · ' +
        it.intern +
        ' (' +
        it.desk +
        ' · Deadline: ' +
        it.deadline +
        ')</p>' +
        '<p style="margin:0 0 8px;font-size:13px;color:#374151;">Copy-paste WhatsApp nudge for ' +
        it.intern +
        ':</p>' +
        '<blockquote style="margin:0;padding:10px 12px;background:#fff;border-left:4px solid #dc2626;font-size:13px;">' +
        nudge +
        '</blockquote>' +
        '</div>'
      );
    })
    .join('');

  MailApp.sendEmail({
    to: ALERT_EMAIL,
    subject: '⏰ [Intern Desk · Overdue Deadline] ' + items.map(function (i) { return i.storyId + ' (' + i.intern.split(' ')[0] + ')'; }).join(', '),
    htmlBody:
      '<div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:640px;">' +
      '<p style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.12em;color:#dc2626;">Signal 24 · Deadline Radar</p>' +
      '<h2 style="margin:4px 0 12px;">' + items.length + ' assigned story slot(s) passed deadline without submission</h2>' +
      blocks +
      '</div>',
  });
}

function refreshInternLeaderboard(ss) {
  const board = ss.getSheetByName(STORY_BOARD_TAB);
  const internsSheet = ss.getSheetByName(INTERNS_TAB);
  if (!board || !internsSheet) return;

  const boardLast = board.getLastRow();
  if (boardLast < 2) return;
  const boardVals = board.getRange(2, 1, boardLast - 1, 15).getDisplayValues();

  const statsByIntern = {};
  for (let i = 0; i < boardVals.length; i++) {
    const r = boardVals[i];
    const storyId = String(r[0] || '').trim();
    const intern = String(r[2] || '').trim();
    if (!storyId || !intern) continue;
    const key = intern.toLowerCase();
    if (!statsByIntern[key]) {
      statsByIntern[key] = { assigned: 0, submitted: 0, published: 0, onTime: 0, openNow: 0 };
    }
    const st = statsByIntern[key];
    const stage = String(r[8] || '').trim().toLowerCase();
    const docCell = String(r[9] || '').trim();
    const pubUrl = String(r[12] || '').trim();
    const status = String(r[13] || '').trim().toLowerCase();
    const onTimeCol = String(r[14] || '').trim().toLowerCase();

    st.assigned++;
    if (docCell || ['submitted', 'approved', 'changes needed'].indexOf(stage) !== -1 || pubUrl) {
      st.submitted++;
    }
    if (pubUrl || status === 'published') {
      st.published++;
    }
    if (onTimeCol === 'yes' || onTimeCol === 'on time' || onTimeCol === 'true') {
      st.onTime++;
    }
    if (['assigned', 'submitted', 'changes needed', 'in review'].indexOf(stage) !== -1 && !pubUrl && status !== 'dismissed' && status !== 'dropped') {
      st.openNow++;
    }
  }

  const intLast = internsSheet.getLastRow();
  if (intLast < 2) return;
  const intVals = internsSheet.getRange(2, 1, intLast - 1, 9).getDisplayValues();
  for (let j = 0; j < intVals.length; j++) {
    const name = String(intVals[j][0] || '').trim().toLowerCase();
    if (!name || !statsByIntern[name]) continue;
    const s = statsByIntern[name];
    internsSheet.getRange(j + 2, 5, 1, 5).setValues([[s.assigned, s.submitted, s.published, intVals[j][7] || s.onTime, s.openNow]]);
  }
}

/**
 * Two-Way Secure JSON Web App Endpoint (`POST https://script.google.com/macros/s/.../exec`)
 * Authenticated via `WATCHDOG_SECRET`.
 */
function doPost(e) {
  try {
    const props = PropertiesService.getScriptProperties();
    const expectedSecret = props.getProperty('WATCHDOG_SECRET') || '';
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const suppliedSecret = String(body.secret || '');

    if (!expectedSecret || suppliedSecret !== expectedSecret) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Unauthorized' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(STORY_BOARD_TAB);
    if (!sheet) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Story Board tab not found' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const action = String(body.action || '');

    if (action === 'list_pending') {
      const lastRow = sheet.getLastRow();
      const rows = [];
      for (let r = 2; r <= lastRow; r++) {
        const item = readRowPayload(sheet, r);
        if (!item.storyId || !item.intern || item.publishedUrl) continue;
        const st = item.stage.toLowerCase();
        if (['approved', 'dropped', 'dismissed', 'changes needed'].indexOf(st) !== -1) continue;
        if (st === 'submitted' || item.docUrl.indexOf('http') === 0) {
          rows.push(item);
        }
      }
      return ContentService.createTextOutput(JSON.stringify({ ok: true, rows: rows }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'read_doc' && body.docId) {
      try {
        const doc = DocumentApp.openById(String(body.docId));
        const text = doc.getBody().getText();
        return ContentService.createTextOutput(JSON.stringify({ ok: true, title: doc.getName(), text: text }))
          .setMimeType(ContentService.MimeType.JSON);
      } catch (err) {
        return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
          .setMimeType(ContentService.MimeType.JSON);
      }
    }

    if (action === 'update_row') {
      const targetId = String(body.storyId || '').trim().toUpperCase();
      let targetRow = Number(body.row || 0);
      const lastRow = sheet.getLastRow();

      if (!targetRow || String(sheet.getRange(targetRow, COL_ID).getDisplayValue() || '').trim().toUpperCase() !== targetId) {
        targetRow = 0;
        for (let r = lastRow; r >= 2; r--) {
          const idVal = String(sheet.getRange(r, COL_ID).getDisplayValue() || '').trim().toUpperCase();
          if (idVal === targetId) {
            targetRow = r;
            break;
          }
        }
      }

      if (!targetRow) {
        return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Story ID not found: ' + targetId }))
          .setMimeType(ContentService.MimeType.JSON);
      }

      let nextStage = body.stage != null ? String(body.stage) : null;
      let nextStatus = body.status != null ? String(body.status) : null;
      let nextFeedback = body.editorFeedback != null ? String(body.editorFeedback) : null;
      const approvedFeedbackRe = /\b(?:approved|ready)\s+(?:for|to)\s+publicat|\bapproved\s+and\s+published\b|\[Desk QA Verified/i;
      const existingFeedback = String(sheet.getRange(targetRow, COL_FEEDBACK).getDisplayValue() || '');
      const effectiveFeedback = nextFeedback != null ? nextFeedback : existingFeedback;

      if (body.publishedUrl || (nextStage && nextStage.toLowerCase() === 'approved')) {
        nextStage = 'Approved';
        nextStatus = 'Published';
      } else if (approvedFeedbackRe.test(effectiveFeedback)) {
        const curStage = nextStage != null ? nextStage : String(sheet.getRange(targetRow, COL_STAGE).getDisplayValue() || '');
        if (curStage.toLowerCase() === 'changes needed') {
          nextStage = 'Submitted';
          if (!nextStatus || nextStatus.toLowerCase() === 'changes needed') {
            nextStatus = 'Submitted';
          }
        }
      }

      if (nextStage != null) sheet.getRange(targetRow, COL_STAGE).setValue(nextStage);
      if (body.submittedOn != null) sheet.getRange(targetRow, COL_SUBMITTED).setValue(String(body.submittedOn));
      if (nextFeedback != null) sheet.getRange(targetRow, COL_FEEDBACK).setValue(nextFeedback);
      if (body.publishedUrl != null) sheet.getRange(targetRow, COL_PUB_LINK).setValue(String(body.publishedUrl));
      // Col N (Status) is computed automatically by the N2 ARRAYFORMULA — do not overwrite with static values.

      if (body.publishedUrl || body.stage === 'Approved') {
        refreshInternLeaderboard(ss);
      }

      return ContentService.createTextOutput(JSON.stringify({ ok: true, updatedRow: targetRow, storyId: targetId }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Unknown action: ' + action }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
