// Loaded by Playwright's driver (see common.py), on Windows only: a note in each new Chrome profile, before Chrome starts.
// On a new profile, Chrome checks whether the Windows account has a password by logging on with an empty one
// (CheckBlankPasswordWithPrefs, chrome/browser/password_manager/password_manager_util_win.cc). Windows counts a failure
// each time, and our many launches ended up locking the account. Chrome keeps the answer in "Local State": here it finds
// the one it would have got, "not blank", with a date that never expires. It contains no password.
const {promises} = require('node:fs'), {basename, join} = require('node:path')

const NOTE = JSON.stringify({password_manager: {os_password_blank: false, os_password_last_changed: '9223372036854775807'}})
const mkdtemp = promises.mkdtemp

promises.mkdtemp = async (prefix, ...rest) => {
  const folder = await mkdtemp(prefix, ...rest)
  if (basename(String(prefix)).startsWith('playwright_chromiumdev_profile-')) {
    await promises.writeFile(join(folder, 'Local State'), NOTE, {flag: 'wx'}).catch(e => { if (e.code !== 'EEXIST') throw e })
  }
  return folder
}
// Chrome starts with the same environment as without this file.
if (process.env.BELAY_NODE_OPTIONS) process.env.NODE_OPTIONS = process.env.BELAY_NODE_OPTIONS
else delete process.env.NODE_OPTIONS
delete process.env.BELAY_NODE_OPTIONS
