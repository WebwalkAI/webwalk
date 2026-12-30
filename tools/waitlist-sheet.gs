// Keeps the list of people who asked to hear about Webwalk. It is a Google Apps Script that sits in
// front of one Google Sheet: the "get Webwalk" page (get.html) sends it an address, and it adds a row.
// It is not run from this project; it is kept here so that what runs at Google can be read and checked.
//
// Setting it up (once, by the owner of the sheet, signed in to their own Google account):
//   1. Make a new Google Sheet. Its first row can be: When, Address, Came from, Has.
//   2. In the sheet: Extensions > Apps Script. Replace what is there with this file, and save.
//   3. Deploy > New deployment > Web app. Run it as: Me. Who has access: Anyone.
//   4. Google asks for permission for the script to change this sheet. Allow it.
//   5. Copy the web app's address (https://script.google.com/macros/s/…/exec). That is all there is to
//      do at Google. The address then goes into this project: it is the value of LIST_AT, a line near
//      the top of the script in get.html, and the page is published again.
// After a change to this script: Deploy > Manage deployments > edit > New version, or the old one keeps running.
//
// Everything that arrives is untrusted. Only an address of a plain shape is kept, cut to 200 letters;
// it starts with a letter or a digit, so a sheet never takes it for a formula. The other answers are
// kept as one of a few fixed words each: where the person came from ("link" for a feed's link, or
// nothing), and which they have ("chatgpt", "claude" or "neither"). Anything else that arrives is
// dropped. The sheet stops growing at MOST rows.
//
// Until 2026-12-30 there was a column between the address and "Came from" that said "yes" or "no" to
// having Claude Code. "Has" says more, so that column is gone: a sheet that still has it has to lose
// it before this script is put up, or the new rows stand one column to the left of the old ones.

const MOST = 20000;
const EMAIL = /^[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$/;
const done = () => ContentService.createTextOutput('ok');

function doPost(e) {
  const said = (e && e.parameter) || {};
  const email = String(said.email || '').trim();
  // (The box called "website" is one no person sees; only a program fills it in.)
  if (email.length > 200 || !EMAIL.test(email) || said.website) return done();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    if (sheet.getLastRow() < MOST) {
      const has = ['chatgpt', 'claude', 'neither'].includes(said.has) ? said.has : '';
      sheet.appendRow([new Date(), email, said.from === 'link' ? 'link' : '', has]);
    }
  } finally {
    lock.releaseLock();
  }
  return done();
}
